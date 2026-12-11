"use client";

import { useState } from "react";
import { ArrowUpRight, Check, FileInput, Loader2, MessagesSquare, SearchCheck, UserRoundCheck } from "lucide-react";
import { useLang, useT } from "@/i18n/provider";
import { agent } from "@/lib/agent";
import type { Approval, ClaimDetail } from "@/lib/types";
import type { EvaluationCase } from "@/lib/evaluation-types";
import { causeDialogue, causeForClaim, checkingIntent, holdReason, holdTitle, needsCauseVerification, paymentCause, type CauseAssessment } from "@/lib/cause-verification";
import { EvidenceRefs } from "./claims-team/evidence";
import { isObject } from "./flow/inspection-data";
import { QuestionOrigin } from "./question-origin";
import { Button } from "./ui/button";

const fieldLabels = {
  policy_number: "policyNumber", loss_location: "lossLocation", loss_date: "lossDate",
  description: "description", police_report: "policeReport",
} as const;

export function CauseEvidence({ cause, detail }: { cause: CauseAssessment; detail?: ClaimDetail }) {
  const t = useT();
  const intent = cause.intent_status && cause.intent_status !== "not_indicated" ? cause.intent_status : null;
  const quotes = [
    { label: "intentQuote", value: cause.intent_quote }, { label: "mechanismQuote", value: cause.mechanism_quote },
    { label: "reportQuote", value: cause.evidence_quote },
  ] as const;
  const citations = cause.policy_citations ?? [];
  return <div className="space-y-2 text-sm leading-relaxed">
    <p className="font-medium text-amber-100">{intent ? t(`claim.intent.${intent}`) : t(`claim.causeStatuses.${cause.status}`)}</p>
    {quotes.filter((q, i) => q.value && quotes.findIndex((other) => other.value === q.value) === i).map((q) =>
      <blockquote key={q.label} className="border-l-2 border-amber-400/50 pl-3 text-slate-200">
        <span className="block text-xs text-slate-400">{t(`claim.${q.label}`)}</span><q>{q.value}</q>
      </blockquote>)}
    {!!citations.length && <div><small className="text-slate-400">{t("claim.policySources")}</small>
      {detail ? <EvidenceRefs detail={detail} ids={[...(cause.policy_retrieval_tool_call_id != null ? [`tool:${cause.policy_retrieval_tool_call_id}`] : []), ...citations]} />
        : <p className="break-words font-mono text-xs">{citations.join(" · ")}</p>}
    </div>}
    {cause.reason && <details className="text-slate-300"><summary className="cursor-pointer text-xs text-slate-300">{t("claim.recordedAssessment")}</summary><p className="mt-1">{cause.reason}</p></details>}
  </div>;
}

/** Both the live studio and the case history resume the same recorded checkpoint. */
export function ClaimActions({ detail, followUp }: { detail: ClaimDetail; followUp?: EvaluationCase["follow_up"] }) {
  const t = useT();
  const awaiting = detail.claim.state === "INFO_PENDING" ? detail.events.findLast((e) => e.type === "claim.parked" || e.type === "claim.document_received") : undefined;
  const dialogue = causeDialogue(detail.events).filter((turn) => turn.answer || awaiting?.type !== "claim.parked" || turn.askedAt !== awaiting.ts);
  return <>
    <ActiveCheckpoint detail={detail} followUp={followUp} />
    {dialogue.length > 0 && <details open className="my-3 rounded-lg border border-slate-600/70 bg-slate-950/25 p-3 text-sm text-slate-200">
      <summary className="cursor-pointer font-semibold text-slate-200"><MessagesSquare size={15} className="mr-1 inline-block" />{t("claim.causeHistory")} · {dialogue.length}</summary>
      <ol className="mt-3 space-y-3">{dialogue.map((turn, i) => <li key={turn.askedAt+i} className="space-y-2 border-l-2 border-slate-600 pl-3">
        <div><small className="text-slate-400">{t("claim.asked")}</small><p className="whitespace-pre-wrap break-words">{turn.question || t("claim.questionUnavailable")}</p>
          <QuestionOrigin value={turn.source} detail={detail} askedAt={turn.askedAt} /></div>
        <div><small className="text-emerald-300">{t("claim.answered")}</small><p className="whitespace-pre-wrap break-words">{turn.answer || t("claim.unanswered")}</p></div>
      </li>)}</ol>
    </details>}
  </>;
}

function ActiveCheckpoint({ detail, followUp }: { detail: ClaimDetail; followUp?: EvaluationCase["follow_up"] }) {
  const { claim, events } = detail;
  const documents = claim.state === "INFO_PENDING" && claim.workflow === "W4";
  const review = claim.state === "REVIEW_PENDING" && claim.workflow === "W2";
  if (!documents && !review) return null;
  const checkpoint = events.findLast(e => documents
    ? e.type === "claim.parked" || e.type === "claim.document_received"
    : e.type === "approval.requested" || e.type === "approval.resolved");
  if (!checkpoint || (documents ? checkpoint.type !== "claim.parked" : checkpoint.type !== "approval.requested")) return null;
  const { action, approval_id, doc_types } = checkpoint.data;
  const fields = documents && Array.isArray(doc_types)
    ? doc_types.filter((key): key is string => typeof key === "string")
    : undefined;
  const alreadyAnswered = followUp && events.some(({ type, data }) => type === "claim.document_received" &&
    ((Array.isArray(data.provided) && data.provided.includes(followUp.field)) ||
     (isObject(data.fields) && typeof data.fields[followUp.field] === "string" && String(data.fields[followUp.field]).trim() !== "")));
  return <CheckpointForm key={claim.id + checkpoint.ts} claimId={claim.id} fields={fields}
    question={typeof checkpoint.data.question === "string" ? checkpoint.data.question : undefined} followUp={alreadyAnswered ? undefined : followUp}
    questionSource={checkpoint.data.question_source} askedAt={checkpoint.ts}
    detail={detail} action={action as Approval["requested_action"] | undefined}
    cause={review ? paymentCause(detail) : fields?.includes("loss_cause") ? causeForClaim(detail) : null}
    allowedResolutions={detail.allowed_resolutions} checkingEvidence={detail.approval_check_failed ? "error" : undefined} paid={claim.paid}
    approvalId={typeof approval_id === "string" ? approval_id : undefined} />;
}

export function CheckpointForm({ claimId, detail, fields, action, approvalId, onResolved, question, questionSource, askedAt, followUp, cause, paid, allowedResolutions, checkingEvidence }: {
  claimId: string; detail?: ClaimDetail; fields?: string[]; action?: Approval["requested_action"]; approvalId?: string; onResolved?: () => void;
  question?: string; questionSource?: unknown; askedAt?: string; followUp?: EvaluationCase["follow_up"];
  cause?: CauseAssessment | null; paid?: number | null;
  allowedResolutions?: Approval["allowed_resolutions"]; checkingEvidence?: "pending" | "error";
}) {
  const t = useT();
  const { lang } = useLang();
  const docs = fields !== undefined;
  const askingCause = fields?.includes("loss_cause");
  const closeOnly = action?.type === "close_without_payment";
  const held = action?.type === "pay" && (needsCauseVerification(cause) ||
    (allowedResolutions?.includes("reject") && !allowedResolutions.some((r) => r === "approve" || r === "modify")));
  const permits = (kind: "approve" | "reject" | "modify") => (!allowedResolutions || allowedResolutions.includes(kind))
    && (kind === "reject" || action?.type !== "pay" || (!held && !checkingEvidence));
  const canApprove = permits("approve");
  const canChange = action?.type === "pay" && permits("modify");
  const canReject = permits("reject");
  const [values, setValues] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState(false);
  const [amount, setAmount] = useState(String(action?.amount ?? ""));
  const [reason, setReason] = useState("depreciation");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const supplied = Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v.trim()]).filter(([, v]) => v));
  const money = new Intl.NumberFormat(lang === "pt" ? "pt-PT" : "en-US", { style: "currency", currency: "USD" });
  const inputStyle = "mt-1.5 w-full rounded-md border border-slate-600 bg-slate-950/60 px-3 py-2 text-sm text-slate-100";

  async function submit(resolution?: "approve" | "reject" | "modify") {
    if (busy || (!docs && (!resolution || !permits(resolution)))) return;
    setBusy(true);
    setFailed(false);
    try {
      if (docs) {
        await agent.submitDocuments(claimId, supplied);
      } else if (typeof approvalId === "string" && resolution) {
        await agent.resolve(approvalId, {
          resolution,
          ...(resolution === "modify" && { delta: { amount: Number(amount) }, reason_code: reason }),
          ...(resolution === "reject" && { reason_code: held ? "cause_verification_required" : "needs_senior_review" }),
        });
      }
      onResolved?.();
    } catch {
      setFailed(true);
      setBusy(false);
    }
  }

  if (docs ? fields.length === 0 : !approvalId || (!closeOnly && !["pay", "deny"].includes(action?.type ?? ""))) return null;
  const modifying = editing && canChange;
  const primary = checkingEvidence === "pending" ? undefined : modifying ? "modify" : canApprove ? "approve" : canReject ? "reject" : undefined;
  const confirmLabel = docs ? "claim.resume" : modifying ? "inbox.saveSettle" : primary === "reject" ? (held ? "claim.sendForVerification" : "claim.escalateProposal") : closeOnly ? "claim.confirmClosure"
    : action?.type === "deny" ? "claim.approveDenial" : "claim.approvePayout";
  return (
    <section className="my-4 rounded-lg border border-amber-400/30 bg-amber-400/[0.05] p-4 text-slate-100">
      <h3 className="flex items-center gap-2 text-sm font-semibold text-amber-200">
        {docs ? <FileInput size={17} /> : held ? <SearchCheck size={17} /> : <UserRoundCheck size={17} />}
        {held ? holdTitle(t, cause) : t(askingCause ? checkingIntent(cause) ? "claim.intentQuestion" : "claim.causeQuestion" :
          docs ? "claim.supplyInfo" : checkingEvidence === "error" ? "claim.controlsUnavailable" : "claim.operatorReview")}
      </h3>
      <form className="mt-3 space-y-3" onSubmit={(e) => {
        e.preventDefault();
        void submit(docs ? undefined : primary);
      }}>
        <fieldset disabled={busy} className="space-y-3">
          {docs && question && <div>
            <p className="whitespace-pre-wrap break-words text-base leading-relaxed text-amber-100">{question}</p>
            <QuestionOrigin value={questionSource} detail={detail} askedAt={askedAt} />
          </div>}
          {docs ? <div className={askingCause ? "grid gap-3" : "grid gap-3 sm:grid-cols-2"}>
            {fields.map(key => <label key={key} className="block text-xs text-slate-300">
              {key === "loss_cause" ? t("claim.answer") : key === "vehicle_exposure" ? t("evaluation.exposure") : key in fieldLabels ? t(`claim.${fieldLabels[key as keyof typeof fieldLabels]}`) : key.replaceAll("_", " ")}
              {key === "loss_cause" ? <textarea className={inputStyle} rows={2} placeholder={t("claim.answerHint")}
                value={values[key] ?? ""} onChange={(e) => setValues({...values, [key]:e.target.value})} /> :
              <input className={inputStyle} type={key === "loss_date" ? "date" : "text"}
                placeholder={key === "loss_location" ? "I-80, Sacramento" : key === "policy_number" ? "POL-88341" : undefined}
                value={values[key] ?? ""} onChange={e => setValues({ ...values, [key]: e.target.value })} />}
            </label>)}
          </div> : held || checkingEvidence ? <>
            {held && <p className="text-sm text-slate-200">{holdReason(t, cause)}</p>}
            {held && cause && <CauseEvidence cause={cause} detail={detail} />}
            <dl className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
              {typeof action?.amount === "number" && <div><dt className="text-xs text-slate-400">{t("claim.recordedProposal")}</dt><dd>{money.format(action.amount)}</dd></div>}
              {typeof paid === "number" && <div><dt className="text-xs text-slate-400">{t("evidence.paid")}</dt><dd>{money.format(paid)}</dd></div>}
            </dl>
          </> : <p className="text-sm leading-relaxed text-slate-200">
            {closeOnly ? t("claim.closeProposal") : action?.type === "deny" ? action.reason || t("claim.denialProposal")
              : t("claim.payoutProposal", { amount: money.format(action?.amount ?? 0) })}
          </p>}
          {checkingEvidence && <p className="text-xs text-amber-100" role="status">{t(checkingEvidence === "pending" ? "claim.verificationPending" : "claim.verificationError")}</p>}
          {docs && followUp && fields.includes(followUp.field) && <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-slate-300">{t("evaluation.tryAnswer")}</span>
            {followUp.choices.map((choice) => <button key={choice.value} type="button" className="rounded border border-amber-300/30 px-2 py-1 text-amber-100"
              onClick={() => setValues((v) => ({ ...v, [followUp.field]: choice.value }))}>{choice.label[lang]}</button>)}
          </div>}
          {action?.letter_body && <details className="text-sm text-slate-300">
            <summary className="cursor-pointer text-slate-100">{t("claim.reviewLetter")}</summary>
            <p className="mt-2 whitespace-pre-wrap">{action.letter_body}</p>
          </details>}
          {modifying && <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-xs text-slate-300">{t("inbox.newAmount")} (USD)
              <input className={inputStyle} type="number" step="0.01" min="0.01"
                max={action?.payout_calculation?.coverage_limit ?? undefined}
                required value={amount} onChange={e => setAmount(e.target.value)} />
            </label>
            <label className="text-xs text-slate-300">{t("claim.reason")}
              <select className={inputStyle} value={reason} onChange={e => setReason(e.target.value)}>
                {(["depreciation", "policy_limit", "duplicate_charge"] as const).map(key =>
                  <option key={key} value={key}>{t(`inbox.reason.${key}`)}</option>)}
              </select>
            </label>
          </div>}
          <div className="flex flex-wrap gap-2">
            {(docs || primary) && <Button type="submit" size="sm" disabled={busy || (docs && Object.keys(supplied).length === 0)}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : primary === "reject" && !docs ? <ArrowUpRight size={15} /> : <Check size={15} />}
              {t(busy ? "claim.resuming" : confirmLabel)}
            </Button>}
            {!docs && canChange && <Button type="button" size="sm" variant="outline" onClick={() => setEditing(!modifying)}>
              {t(modifying ? "inbox.cancel" : "inbox.modify")}
            </Button>}
            {!docs && checkingEvidence !== "pending" && !modifying && canReject && primary !== "reject" && <Button type="button" size="sm" variant="outline" onClick={() => void submit("reject")}>
              {t("claim.escalateProposal")}
            </Button>}
          </div>
        </fieldset>
        {failed && <p role="alert" className="text-sm text-rose-300">{t("claim.actionFailed")}</p>}
      </form>
    </section>
  );
}
