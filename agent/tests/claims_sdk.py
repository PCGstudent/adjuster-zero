"""Isolated claims graph and SDK-boundary provider fixtures shared by workflow tests."""

import json
import re
from types import SimpleNamespace

from adjuster_zero.api import service
from adjuster_zero.graph.lifecycle import LifecycleDeps
from adjuster_zero.llm import GeminiClient
from adjuster_zero.rag import InMemoryGuidelineIndex, LocalHashEmbedder
from adjuster_zero.router import RoutingConfig
from adjuster_zero.tools import RagContext, ToolExecutor, build_registry


class ScriptedProvider:
    """Only replaces generate_content. All schemas, tools, checkpoints and model-call traces are real."""

    def __init__(self, *, bad_tool=False, bad_ref=False, bad_ref_once=False, ignore_authority=False, injury=False, photo=""):
        self.bad_tool, self.bad_ref = bad_tool, bad_ref
        self.bad_ref_once = bad_ref_once
        self.ignore_authority, self.injury = ignore_authority, injury
        self.photo = photo
        self.client = GeminiClient(api_key="test-key")
        self.client._client = SimpleNamespace(aio=SimpleNamespace(
            models=SimpleNamespace(generate_content=self.generate)))
        self.schemas = []

    async def generate(self, *, config, contents, model):
        schema = config.response_schema.__name__
        self.schemas.append(schema)
        repaired = isinstance(contents, str) and "\n\nYour previous response was invalid JSON" in contents
        if repaired:
            contents = contents.split("\n\nYour previous response was invalid JSON", 1)[0]
        if schema == "VisionFnol":
            if not self.photo:
                raise TimeoutError("controlled vision failure")
            data = {"peril": "glass" if "windshield" in self.photo.casefold() else "hail",
                    "description": self.photo, "visible_damage": ["visible damage"]}
        elif schema == "FnolExtraction":
            facts = {"loss_location": "Oakland"}
            for name, pattern in (("policy_number", r"POL-\d+"), ("loss_date", r"\d{4}-\d{2}-\d{2}(?=[, ])")):
                if match := re.search(pattern, contents):
                    facts[name] = match.group()
            data = {"fields": [{"name": k, "value": v, "confidence": 0.99} for k, v in facts.items()],
                    "overall_completeness": 1}
        elif schema == "LiveClaimClassification":
            peril = "glass" if "windshield" in contents.casefold() else "hail"
            data = {"line": "auto", "peril": peril, "severity": 4 if self.injury else 2, "injury_flag": self.injury,
                    "complexity": "low", "confidence": 0.99, "reported_event": True, "intent_status": "not_indicated", "intent_quote": "",
                    "mechanism_quote": contents.split('"""')[1].strip()}
        elif schema == "CoverageDetermination":
            chunk = re.search(r"Guideline chunks:\n\[([^\]]+)\]", contents).group(1)
            active = "covered=False" not in contents
            data = {"covered": active, "confidence": 0.99, "applicable_coverage": "AUTO-COMP", "citations": [chunk],
                    "exclusions_triggered": [] if active else ["POLICY_INACTIVE"]}
        elif schema == "LiveNarrativeAssessment":
            account = contents.split('"""')[1].strip()
            data = {"plausible": "sealed garage" not in account, "coherence": 0.98, "peril_supported": True,
                    "evidence_quote": account, "question": "What did you observe at the time of the incident?",
                    "reported_event": True, "intent_status": "not_indicated", "intent_quote": "", "mechanism_quote": account}
        elif schema == "LetterDraft":
            data = {"subject": "Claim update", "body": "The policy was inactive on the reported date."}
        elif schema == "ToolSelection":
            options = json.loads(contents)["available_tools"]
            if "weather_event_verify" in options:
                tool = "payment_execute" if self.bad_tool else "weather_event_verify"
            else:
                tool = "guideline_search"
            data = {"tool": tool, "query": "hail comprehensive insurance clause", "summary": "Check the relevant record."}
        elif schema == "SpecialistFinding":
            request = json.loads(contents)
            reply = request["case"]["claimant_follow_up"] or ""
            exposure = "sheltered" if "sealed garage" in reply else "outdoors" if "outdoors" in reply else "uncertain"
            refs = request["available_evidence_refs"]
            quote = reply
            if "claimant_photo_note" in request["case"] and not reply and "outdoors" in request["case"]["notice"]:
                # Deliberately conflate the photographed scene with the incident.
                exposure, quote = "outdoors", "outdoors"
            citations = [*refs[:1], "made-up"] if self.bad_ref or self.bad_ref_once and not repaired else refs
            data = {"summary": "I reviewed the selected source.", "evidence_refs": citations,
                    "exposure_status": exposure, "exposure_quote": quote}
        elif schema == "ManagerFinding":
            request = json.loads(contents)
            authority = request["authority"]
            assert request["coverage_handoff"]["call_id"] != request["investigation_handoff"]["call_id"]
            data = {"coverage_ref": request["coverage_handoff"]["evidence_refs"][0],
                    "investigation_ref": request["investigation_handoff"]["evidence_refs"][0],
                    "summary": "The two evidence records inform this decision."}
            if self.ignore_authority:
                data.update(action="refer", recommendation="W3")
            elif authority["may_clarify_vehicle_exposure"]:
                data.update(action="clarify", question="Where was your vehicle during the hailstorm?")
            elif authority["may_recommend_W2_or_W3"]:
                data.update(action="refer", recommendation="W2")
            else:
                data.update(action="confirm")
        else:
            raise AssertionError(f"Unexpected provider call to {schema}")
        return SimpleNamespace(text=json.dumps(data), usage_metadata=SimpleNamespace(
            prompt_token_count=51, candidates_token_count=12))


async def _dependencies(store, client):
    embeddings = LocalHashEmbedder()
    rag = RagContext(index=await InMemoryGuidelineIndex.build(embeddings), embedder=embeddings,
                     narratives=service._narratives())
    return LifecycleDeps(store, client, ToolExecutor(build_registry(rag), recorder=store.record_tool_call),
                         RoutingConfig(), config_version=1, ground_coverage=True)
