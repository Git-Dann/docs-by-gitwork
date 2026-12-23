/**
 * A stored chat, made safe to replay (§461). The AI refuses a history where a tool call has no
 * answer straight after it, or where a message is empty, and it refuses it on every later question,
 * so one interrupted turn (a deploy, or two questions at once) used to end the chat for good.
 *
 * Pure. A history that's fine comes back with its messages untouched, so its cached prefix still matches.
 */
type Message = { role: "user" | "assistant"; content: unknown };
type Block = { type?: string; id?: string; tool_use_id?: string; text?: string };

const blocks = (m: Message | undefined): Block[] => (Array.isArray(m?.content) ? (m.content as Block[]) : []);
const idsOf = (m: Message | undefined, type: "tool_use" | "tool_result") =>
  new Set(blocks(m).flatMap((b) => (b.type === type ? [(type === "tool_use" ? b.id : b.tool_use_id) ?? ""] : [])));

export function repairHistory<M extends Message>(history: readonly M[]): M[] {
  return history.map((m, i) => {
    if (!Array.isArray(m.content)) return m;
    const all = blocks(m);
    const answered = m.role === "assistant" && history[i + 1]?.role === "user" ? idsOf(history[i + 1], "tool_result") : new Set<string>();
    const asked = m.role === "user" && history[i - 1]?.role === "assistant" ? idsOf(history[i - 1], "tool_use") : new Set<string>();
    const kept = all.filter((b) => {
      if (b.type === "tool_use") return answered.has(b.id ?? "");
      if (b.type === "tool_result") return asked.has(b.tool_use_id ?? "");
      return true;
    });
    if (all.length && kept.length === all.length) return m;
    const real = kept.filter((b) => !(b.type === "text" && !b.text?.trim()));
    const says = real.some((b) => b.type !== "thinking" && b.type !== "redacted_thinking");
    return { ...m, content: says ? real : [...real, { type: "text", text: "(This turn was interrupted.)" }] };
  });
}
