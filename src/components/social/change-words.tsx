"use client";

/** Change a post by asking (§451): the four things people ask for most, or anything in a sentence. */

import { useState } from "react";
import { SparklesIcon } from "@heroicons/react/24/outline";
import { Button } from "@/components/ui/button";

const FROM_NOTES = {
  label: "Turn notes into a post",
  ask: "Treat the text as rough notes, not a finished post. Write the whole post from them: a first line that is hard to scroll past, short lines, one clear point, a question or next step to end on, then 3 hashtags. Add nothing the notes or the facts don't say.",
};
const ASKS = [
  { label: "Stronger opening", ask: "Write a stronger first line: under 60 characters, concrete, and hard to scroll past. Leave the rest alone unless it no longer follows." },
  { label: "Shorter", ask: "Make it about a third shorter. Keep the best lines and cut the rest." },
  { label: "Punchier", ask: "Make it punchier: shorter sentences, stronger verbs, no padding." },
  { label: "Warmer", ask: "Make it warmer and more human, as if talking to one person." },
];

export function ChangeWords({ notes, busy, disabled, onAsk }: { /** The words may still be notes. */ notes: boolean; busy: boolean; disabled: boolean; onAsk: (ask: string) => Promise<boolean> }) {
  const [own, setOwn] = useState("");
  const [which, setWhich] = useState<string | null>(null);
  const send = async (id: string, ask: string) => {
    setWhich(id);
    const ok = await onAsk(ask);
    setWhich(null);
    if (ok && id === "own") setOwn("");
  };
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <SparklesIcon className="size-4 text-[var(--brand-600)]" aria-hidden />
        {(notes ? [FROM_NOTES, ...ASKS.slice(0, 3)] : ASKS).map((a) => (
          <Button key={a.label} size="xs" loading={busy && which === a.label} disabled={busy || disabled} onClick={() => void send(a.label, a.ask)}>
            {a.label}
          </Button>
        ))}
      </div>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (own.trim()) void send("own", own.trim());
        }}
      >
        <input className="app-input min-w-0 flex-1" aria-label="Say what to change" placeholder="Or say what to change…" maxLength={300} value={own} onChange={(e) => setOwn(e.target.value)} />
        <Button type="submit" loading={busy && which === "own"} disabled={busy || disabled || !own.trim()}>
          Change
        </Button>
      </form>
    </div>
  );
}
