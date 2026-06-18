// `console` namespace — user-facing copy for the Agent console page.
// Values are STRINGS ONLY. `{count}` is interpolated at call time via the t() vars arg.
// Event-type codes (e.g. "claim.received") and the TYPE_COLOR map carry no human copy
// and intentionally live only in the page, not here.
export const consoleEn = {
  title: "Agent console",
  subtitle: "Live event stream across all claims (mission control). {count} recent events.",
  empty: "No events yet.",
};

export const consolePt: typeof consoleEn = {
  title: "Consola do agente",
  subtitle:
    "Fluxo de eventos ao vivo em todas as reclamações (centro de comando). {count} eventos recentes.",
  empty: "Ainda não há eventos.",
};
