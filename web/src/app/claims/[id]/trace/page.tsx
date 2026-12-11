import { TraceRecord } from "./trace-record";
import { parseTraceStage } from "@/lib/trace-stage";

export default async function ClaimTracePage({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ stage?: string }>;
}) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  return <TraceRecord id={id} initialStage={parseTraceStage(query.stage)} />;
}
