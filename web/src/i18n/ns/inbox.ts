// Namespace: inbox — Approval inbox page copy.
// Strings only (no arrays); lists modelled as keyed objects. Interpolated values use
// `{token}` placeholders resolved by t("inbox.key", { token }). Short codes (risk tiers,
// reason_code values, claim IDs) are NOT translated.
export const inboxEn = {
  title: "Approval inbox",
  pending:
    "{n} pending. Approve / Modify / Reject resumes the paused claim (durable interrupt + checkpointer).",
  empty: "Nothing pending — the agent is keeping up.",
  badge: {
    denial: "Denial",
    payout: "Payout",
  },
  action: {
    pay: "Pay ${amount} to {payee}",
    deny: "Deny the claim — {reason}",
    defaultPayee: "claimant",
    defaultReason: "see record",
  },
  meta: "confidence {confidence} · risk tier T{tier}",
  newAmount: "New amount",
  reason: {
    depreciation: "depreciation",
    policy_limit: "policy limit",
    duplicate_charge: "duplicate charge",
  },
  saveSettle: "Save & settle",
  cancel: "Cancel",
  approve: "Approve",
  modify: "Modify",
  reject: "Reject",
};

export const inboxPt: typeof inboxEn = {
  title: "Caixa de aprovações",
  pending:
    "{n} pendente(s). Aprovar / Modificar / Rejeitar retoma o processo em pausa (interrupção durável + checkpointer).",
  empty: "Nada pendente — o agente está a dar conta do recado.",
  badge: {
    denial: "Recusa",
    payout: "Pagamento",
  },
  action: {
    pay: "Pagar ${amount} a {payee}",
    deny: "Recusar a reclamação — {reason}",
    defaultPayee: "reclamante",
    defaultReason: "ver registo",
  },
  meta: "confiança {confidence} · nível de risco T{tier}",
  newAmount: "Novo montante",
  reason: {
    depreciation: "depreciação",
    policy_limit: "limite da apólice",
    duplicate_charge: "cobrança duplicada",
  },
  saveSettle: "Guardar e liquidar",
  cancel: "Cancelar",
  approve: "Aprovar",
  modify: "Modificar",
  reject: "Rejeitar",
};
