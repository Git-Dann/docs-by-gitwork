"use client";

/** Ask for new posts (§444): how many, about what, one image or a carousel. Each lands as it's ready. */

import { useState } from "react";
import { SparklesIcon } from "@heroicons/react/24/outline";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";

export interface WriteAsk {
  topic: string;
  brief: string;
  carousel: boolean;
  count: number;
}

export function WritePanel({ topics, busy, number, onWrite }: { topics: string[]; busy: boolean; /** Its place on the page, "01". */ number: string; onWrite: (ask: WriteAsk) => void }) {
  const [topic, setTopic] = useState("");
  const [brief, setBrief] = useState("");
  const [format, setFormat] = useState<"one" | "carousel">("one");
  const [count, setCount] = useState(3);

  return (
    <section className="widget-card">
      <div className="widget-header">
        <span className="widget-header-label">{number} {"// WRITE"}</span>
      </div>
      <form
        className="space-y-3 p-4"
        onSubmit={(e) => {
          e.preventDefault();
          onWrite({ topic, brief, carousel: format === "carousel", count });
        }}
      >
        <div className="space-y-1">
          <label htmlFor="social-brief" className="block text-xs font-medium text-[var(--text-2)]">
            Anything it should cover? (optional)
          </label>
          <textarea id="social-brief" className="app-input min-h-[60px] w-full resize-y" value={brief} maxLength={1500} onChange={(e) => setBrief(e.target.value)} placeholder="Something you noticed this week, a question you keep getting asked…" />
        </div>
        <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
          <div className="min-w-[180px] flex-1 space-y-1 sm:max-w-xs">
            <label htmlFor="social-topic" className="block text-xs font-medium text-[var(--text-2)]">
              About
            </label>
            <select id="social-topic" className="app-select w-full" value={topic} onChange={(e) => setTopic(e.target.value)}>
              <option value="">A mix</option>
              {topics.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <label htmlFor="social-count" className="block text-xs font-medium text-[var(--text-2)]">
              How many
            </label>
            <select id="social-count" className="app-select !w-20" value={count} onChange={(e) => setCount(Number(e.target.value))}>
              {[1, 2, 3, 4, 5].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <p className="text-xs font-medium text-[var(--text-2)]">Each with</p>
            <Segmented
              label="Each with"
              className="h-9"
              value={format}
              onChange={setFormat}
              options={[
                { value: "one", label: "1 image" },
                { value: "carousel", label: "Carousel" },
              ]}
            />
          </div>
          <Button type="submit" variant="primary" size="sm" className="h-9" loading={busy} leadingIcon={<SparklesIcon className="size-4" />}>
            {busy ? "Writing…" : count === 1 ? "Write 1 post" : `Write ${count} posts`}
          </Button>
        </div>
      </form>
    </section>
  );
}
