"""GeminiClient — the single funnel for every LLM call.

Responsibilities (CLAUDE.md free-tier rules + theses 3 & 9):
  * model tiering (flash vs flash-lite) via TaskKind
  * token-bucket rate limiting per model (never self-inflict a 429)
  * structured output validated against a Pydantic schema, with exactly ONE
    repair retry (validator errors fed back), then EscalateToHuman
  * 429 → exponential backoff → automatic flash→flash-lite downgrade, each step
    surfaced through an optional event sink so the claim timeline can show
    "rate-limited, retrying"
  * persisted daily RPD/token counters in llm_usage

The client is process-global (get_client) but takes an optional per-call event
sink so a running claim can route limiter events onto its own timeline.
"""

from __future__ import annotations

import asyncio
import hashlib
import time
import uuid
from collections.abc import Awaitable, Callable, Sequence
from dataclasses import dataclass, field
from typing import Any, TypeVar

from pydantic import BaseModel, ValidationError

from .. import db
from ..config import get_settings
from .errors import EscalateToHuman, SchemaRepairFailed
from .models import EMBEDDING_MODEL, RPM_LIMITS, ModelName, TaskKind, downgrade, model_for_task
from .rate_limiter import TokenBucket

T = TypeVar("T", bound=BaseModel)

# Async event sink: (event_type, data) -> awaitable. Optional everywhere.
EventSink = Callable[[str, dict[str, Any]], Awaitable[None]]

_MAX_429_ATTEMPTS = 4
_BASE_BACKOFF_SEC = 1.0


@dataclass
class LLMCallMeta:
    """Everything the decision log needs about one LLM call (thesis 9)."""

    model: str
    tokens_in: int = 0
    tokens_out: int = 0
    latency_ms: int = 0
    repaired: bool = False
    downgraded: bool = False
    rate_limited_waits: int = 0
    # The exact request we sent — captured for the decision log so the walkthrough
    # can show the prompt verbatim (thesis 9: provenance, not a log line).
    prompt: str | None = None
    system: str | None = None
    extra: dict[str, Any] = field(default_factory=dict)
    call_id: str | None = None  # absent for offline planners and historical decisions
    attempt_count: int = 0
    repair_attempted: bool = False

    def trace_refs(self, retrieval_id: int | None = None) -> dict[str, Any]:
        refs: dict[str, Any] = {}
        if self.call_id:
            refs["call_id"] = self.call_id
        if retrieval_id is not None:
            refs["retrieval_tool_call_id"] = retrieval_id
        return refs


def image_manifest(body: bytes, mime: str) -> dict[str, Any]:
    """Public description of the submitted bytes, shared by intake and the model trace."""
    return {"mime_type": mime, "byte_length": len(body), "sha256": hashlib.sha256(body).hexdigest()}


class GeminiClient:
    def __init__(self, api_key: str | None = None) -> None:
        settings = get_settings()
        self._api_key = api_key if api_key is not None else settings.gemini_api_key
        self._client: Any | None = None  # lazily created google.genai.Client
        self._buckets: dict[ModelName, TokenBucket] = {
            m: TokenBucket(rpm) for m, rpm in RPM_LIMITS.items()
        }

    # -- google-genai client is created lazily so the module imports without a key
    def _genai(self) -> Any:
        if self._client is None:
            if not self._api_key:
                raise EscalateToHuman(
                    "LLM_UNCONFIGURED", "GEMINI_API_KEY is not set; cannot call the model"
                )
            from google import genai  # imported lazily to keep import-time light

            self._client = genai.Client(api_key=self._api_key, http_options={"timeout": 60_000})
        return self._client

    async def _emit(self, sink: EventSink | None, event_type: str, data: dict[str, Any]) -> None:
        if sink is not None:
            await sink(event_type, data)

    async def _invoke(
        self,
        model: ModelName,
        contents: Any,
        schema: type[BaseModel],
        system: str | None,
        temperature: float,
        sink: EventSink | None,
        meta: LLMCallMeta,
    ) -> str:
        """One generate_content call wrapped in rate-limiting + 429 backoff +
        downgrade. Returns the raw JSON text; validation happens in the caller
        so a schema failure can be distinguished from a transport failure."""
        from google.genai import errors as genai_errors
        from google.genai import types

        current = model
        for attempt in range(_MAX_429_ATTEMPTS):
            await self._buckets[current].acquire()
            config = types.GenerateContentConfig(
                response_mime_type="application/json",
                response_schema=schema,
                system_instruction=system,
                temperature=temperature,
            )
            api = self._genai().aio.models
            meta.model = current.value
            meta.attempt_count += 1
            attempt_data = {"attempt": meta.attempt_count, "model": current.value,
                            "request_kind": "repair" if meta.repair_attempted else "initial"}
            await self._emit(sink, "llm.attempt_started", attempt_data)
            started = time.perf_counter()
            try:
                resp = await api.generate_content(
                    model=current.value, contents=contents, config=config
                )
            except Exception as exc:
                status = exc.code if isinstance(exc, genai_errors.APIError) else None
                # Provider error messages can include request details. Persist
                # only the status and the stable reason code for failed requests.
                await self._emit(sink, "llm.attempt_finished", {
                    **attempt_data, "status": "error", "reason_code": "LLM_TRANSPORT",
                    "http_status": status, "latency_ms": int((time.perf_counter() - started) * 1000)})
                retryable = status == 429 or (isinstance(status, int) and 500 <= status < 600)
                if not retryable or attempt == _MAX_429_ATTEMPTS - 1:
                    message = f"Gemini call failed ({status})" if status else "The model request could not be completed."
                    raise EscalateToHuman("LLM_TRANSPORT", message) from exc
                meta.rate_limited_waits += 1
                backoff = _BASE_BACKOFF_SEC * (2**attempt)
                await self._emit(
                    sink, "llm.rate_limited",
                    {**attempt_data, "status": status, "retry_in_s": backoff},
                )
                # On the second strike, downgrade flash → flash-lite (more quota).
                if attempt >= 1 and current is ModelName.FLASH:
                    current = downgrade(current)
                    meta.downgraded = True
                    await self._emit(sink, "llm.downgraded", {**attempt_data, "to": current.value})
                await asyncio.sleep(backoff)
                continue

            # success
            usage = getattr(resp, "usage_metadata", None)
            meta.model = current.value
            tokens_in = getattr(usage, "prompt_token_count", 0) or 0
            tokens_out = getattr(usage, "candidates_token_count", 0) or 0
            meta.tokens_in += tokens_in
            meta.tokens_out += tokens_out
            text = resp.text  # public candidate text; do not capture thought parts or signatures
            candidates = getattr(resp, "candidates", None) or []
            finish_reason = getattr(candidates[0], "finish_reason", None) if candidates else None
            await self._emit(sink, "llm.attempt_finished", {
                **attempt_data, "status": "response", "raw_response": text,
                "latency_ms": int((time.perf_counter() - started) * 1000),
                "tokens_in": tokens_in, "tokens_out": tokens_out,
                "model_version": getattr(resp, "model_version", None),
                "provider_response_id": getattr(resp, "response_id", None),
                "finish_reason": getattr(finish_reason, "value", finish_reason)})
            await db.increment_rpd(
                current.value, tokens_in=tokens_in, tokens_out=tokens_out
            )
            if text is None:
                raise EscalateToHuman("LLM_EMPTY", "Gemini returned no text")
            return text

        # Unreachable in practice (the final retryable attempt raises above);
        # kept so the function provably returns str on all paths.
        raise EscalateToHuman("LLM_RATE_LIMITED", "Exhausted 429 backoff attempts")

    def _contents(self, text_prompt: str, images: list[tuple[bytes, str]] | None) -> Any:
        """Build generate_content contents — a plain string, or a multimodal list
        of (image parts + text) when images are supplied (Gemini is multimodal)."""
        if not images:
            return text_prompt
        from google.genai import types

        parts = [types.Part.from_bytes(data=b, mime_type=m) for (b, m) in images]
        return [*parts, text_prompt]

    async def generate_structured(
        self,
        task: TaskKind,
        prompt: str,
        schema: type[T],
        *,
        system: str | None = None,
        temperature: float = 0.0,
        images: list[tuple[bytes, str]] | None = None,
        event_sink: EventSink | None = None,
    ) -> tuple[T, LLMCallMeta]:
        """Generate JSON validated against ``schema``. Exactly one repair retry,
        then SchemaRepairFailed (an EscalateToHuman subclass). Pass ``images`` as
        (bytes, mime) pairs for multimodal extraction."""
        model = model_for_task(task)
        meta = LLMCallMeta(model=model.value, prompt=prompt, system=system, call_id=uuid.uuid4().hex)
        started = time.perf_counter()

        async def emit(kind: str, data: dict[str, Any]) -> None:
            await self._emit(event_sink, kind, {"task": task.value, "call_id": meta.call_id,
                                                "model": meta.model, **data})

        await emit("llm.started", {
            "prompt": prompt, "system_prompt": system, "schema_name": schema.__name__, "temperature": temperature,
            "response_mime_type": "application/json", "response_schema": schema.model_json_schema(mode="validation"),
            "attachments": [image_manifest(body, mime) for body, mime in (images or [])]})
        try:
            result = await self._validated_response(
                model, prompt, schema, system, temperature, images, emit, meta)
        except Exception as exc:
            reason = exc.reason_code if isinstance(exc, EscalateToHuman) else "LLM_TRANSPORT"
            await emit("llm.failed", {"reason_code": reason, "attempt_count": meta.attempt_count,
                                      "latency_ms": int((time.perf_counter() - started) * 1000),
                                      "tokens_in": meta.tokens_in, "tokens_out": meta.tokens_out})
            if isinstance(exc, EscalateToHuman):
                raise
            raise EscalateToHuman(reason, "The model request could not be completed.") from exc
        meta.latency_ms = int((time.perf_counter() - started) * 1000)
        await emit("llm.completed", {"latency_ms": meta.latency_ms, "tokens_in": meta.tokens_in,
                                    "tokens_out": meta.tokens_out, "repaired": meta.repaired,
                                    "downgraded": meta.downgraded, "attempt_count": meta.attempt_count})
        return result, meta

    async def _validated_response(
        self, model: ModelName, prompt: str, schema: type[T], system: str | None,
        temperature: float, images: list[tuple[bytes, str]] | None, emit: EventSink,
        meta: LLMCallMeta,
    ) -> T:
        contents: Any = self._contents(prompt, images)
        last_errors = ""
        last_raw = ""
        # iteration 0 = original, iteration 1 = the single repair attempt
        for iteration in range(2):
            text = await self._invoke(model, contents, schema, system, temperature, emit, meta)
            last_raw = text
            try:
                obj = schema.model_validate_json(text)
                meta.repaired = iteration > 0
                return obj
            except ValidationError as exc:
                last_errors = exc.json()
                if iteration == 0:
                    repair = (
                        f"{prompt}\n\nYour previous response was invalid JSON for the "
                        f"required schema. Validator errors:\n{last_errors}\n\n"
                        f"Previous response:\n{text}\n\n"
                        "Return ONLY corrected JSON that satisfies the schema."
                    )
                    await emit("llm.schema_repair", {"repair_prompt": repair, "after_attempt": meta.attempt_count})
                    meta.repair_attempted = True
                    contents = self._contents(repair, images)
        raise SchemaRepairFailed(last_errors, raw=last_raw)

    async def embed(
        self, texts: Sequence[str], *, task_type: str = "RETRIEVAL_DOCUMENT"
    ) -> list[list[float]]:
        """Embed texts with gemini-embedding-001 at EMBED_DIM (768) to match the
        pgvector column. <3072-dim outputs need re-normalizing for cosine."""
        import math

        from google.genai import types

        from ..rag.embed import EMBED_DIM

        await self._buckets[ModelName.FLASH_LITE].acquire()
        resp = await self._genai().aio.models.embed_content(
            model=EMBEDDING_MODEL,
            contents=list(texts),
            config=types.EmbedContentConfig(
                task_type=task_type, output_dimensionality=EMBED_DIM
            ),
        )
        await db.increment_rpd(EMBEDDING_MODEL)
        out: list[list[float]] = []
        for e in resp.embeddings:
            v = list(e.values)
            norm = math.sqrt(sum(x * x for x in v)) or 1.0
            out.append([x / norm for x in v])
        return out


_client: GeminiClient | None = None


def get_client() -> GeminiClient:
    global _client
    if _client is None:
        _client = GeminiClient()
    return _client
