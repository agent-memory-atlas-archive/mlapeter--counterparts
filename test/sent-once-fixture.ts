/**
 * A RESULT'S WHOLE PAYLOAD, as a host that reads the text sees it (DIR3b,
 * 2026-12-15, `mcp/server.ts#resultOnce`): on claude.ai the night's `prompt`
 * and a question's `answer` ride in the text alone, and `structuredContent`
 * names the field in `inText`. A test that reads the payload reads it here:
 * the text item that carries the field, with the structured copy's extras over
 * it. Anything else is the structured copy as it came.
 */
export function wholePayload(result: { readonly content?: readonly { readonly text: string }[]; readonly structuredContent: Record<string, unknown> }): Record<string, unknown> {
  const structured = result.structuredContent;
  const field = structured["inText"];
  if (typeof field !== "string") return structured;
  for (const item of result.content ?? []) {
    try {
      const payload = JSON.parse(item.text) as unknown;
      if (payload !== null && typeof payload === "object" && field in payload) return { ...(payload as Record<string, unknown>), ...structured };
    } catch {
      /* a line a decoration added, not the payload */
    }
  }
  throw new Error(`${field} is in neither copy`);
}
