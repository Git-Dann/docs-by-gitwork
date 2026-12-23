"use client";

import { useEffect, useRef, useState } from "react";

/**
 * A text box whose value lives somewhere that answers a moment late, or tidies what was typed
 * (§451). Bound straight to such a value, React puts the old text back after each key and the
 * cursor jumps to the end, so a word typed mid-sentence lands at the bottom. This shows what was
 * typed until the box is left, and still takes any change that came from somewhere else.
 *
 * `onType` returns the value it stored, when that isn't what was typed.
 */
export function useTyped(value: string, onType: (typed: string) => string | void) {
  const [own, setOwn] = useState<string | null>(null);
  // What was stored for each key pressed, until the newest one comes back.
  const sent = useRef<string[]>([]);
  useEffect(() => {
    const i = sent.current.lastIndexOf(value);
    if (i < 0) setOwn(null);
    else if (i === sent.current.length - 1) sent.current = [value];
  }, [value]);
  return {
    value: own ?? value,
    onChange: (e: { target: { value: string } }) => {
      const typed = e.target.value;
      setOwn(typed);
      sent.current.push(onType(typed) ?? typed);
    },
    onBlur: () => setOwn(null),
  };
}
