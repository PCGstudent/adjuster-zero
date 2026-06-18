import { redirect } from "next/navigation";

// "How it works" was absorbed into the Academy hub. Keep this route as a thin
// server-side redirect so existing links (and the landing CTA) still land on the
// pipeline chapter. No client conversion needed.
export default function How() {
  redirect("/academy#pipeline");
}
