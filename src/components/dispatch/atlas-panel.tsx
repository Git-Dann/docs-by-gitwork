"use client";

import { useEffect, useRef, useState } from "react";
import { viewAsHeaders } from "@/lib/api";
import Link from "next/link";
import { Button } from "@/components/ui/button";

type Evidence = { title: string; date: string; text: string; type: string };
export type Month = {
  start: string;
  until: string;
  mail: number | null;
  created: number;
  done: number;
  clients: number;
};
export type Report = {
  first: string;
  through: string;
  boards: number;
  missing: number;
  partial: number;
  months: Month[];
};
export type ClientRow = {
  slug: string;
  name: string;
  created: number;
  done: number;
  open: number;
  linked: boolean;
};
export type Directory = {
  state: "directory";
  online: boolean;
  through: string;
  limited: boolean;
  clients: ClientRow[];
  sources: string[];
};
export type Folder = {
  state: "folder";
  limited: boolean;
  crumbs: { id: string; name: string }[];
  items: { name: string; id: string | null; kind: string }[];
};
export type Reply =
  | Directory
  | Folder
  | { state: "unavailable" }
  | { state: "access"; online: boolean; business: boolean }
  | { state: "waiting"; id?: string }
  | { state: "ready"; sources: Evidence[] }
  | { state: "ready"; year: Report };

const offline = "Work intelligence is unavailable. Try again in a minute.";
const unavailable = "This request is unavailable. Check your access and try again.";
export async function post(body: Record<string, string>, signal: AbortSignal): Promise<Reply> {
  const response = await fetch("/api/v1/atlas", {
    method: "POST",
    signal,
    body: JSON.stringify(body),
    cache: "no-store",
    redirect: "error",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json", ...viewAsHeaders() },
  });
  if (!response.ok) {
    if (response.status === 503) throw Error(offline);
    if ([409, 429].includes(response.status))
      throw Error("Another request is in progress. Try again shortly.");
    if (response.status === 401) throw Error("Sign in to Foundry again to ask a question.");
    throw Error(unavailable);
  }
  return response.json();
}

export function date(value: string) {
  return new Date(value + "T12:00Z").toLocaleDateString("en-GB", {
    timeZone: "Europe/London",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}
export const fmt = (n: number | null) => (n == null ? "—" : n.toLocaleString("en-GB"));
export function AtlasPanel({ client, company }: { client: string; company: boolean }) {
  const [access, setAccess] = useState<Extract<Reply, { state: "access" }>>();
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState<Extract<Reply, { state: "ready" }>>();
  const [working, setWorking] = useState(false);
  const [status, setStatus] = useState("");
  const active = useRef<AbortController | null>(null);
  const job = useRef<string | undefined>(undefined);
  function stop() {
    active.current?.abort();
    active.current = null;
    const id = job.current;
    job.current = undefined;
    if (id) void post({ action: "cancel", id }, AbortSignal.timeout(5000)).catch(() => {});
  }
  useEffect(() => {
    let accessCheck: AbortController | undefined;
    const reset = () => {
      accessCheck?.abort();
      stop();
      setStatus("");
      setWorking(false);
      setAnswer(undefined);
      setAccess(undefined);
      if (document.hidden) return;
      const ctl = new AbortController();
      accessCheck = ctl;
      void post({ action: "access", client }, ctl.signal)
        .then((r) => {
          if (!ctl.signal.aborted && r.state === "access") setAccess(r);
        })
        .catch(() => {});
    };
    reset();
    document.addEventListener("visibilitychange", reset);
    return () => {
      document.removeEventListener("visibilitychange", reset);
      accessCheck?.abort();
      stop();
    };
  }, [client]);

  async function ask() {
    if (active.current || question.trim().length < 3) return;
    const ctl = new AbortController();
    active.current = ctl;
    const timer = window.setTimeout(() => ctl.abort(), 110000);
    setWorking(true);
    setAnswer(undefined);
    setStatus("Checking the evidence…");
    try {
      const packet: Record<string, string> = { action: "ask", client, question: question.trim() };
      let r = await post(packet, ctl.signal);
      if (r.state === "waiting") {
        const id = r.id;
        if (!id || ctl.signal.aborted) throw Error(unavailable);
        job.current = id;
        while (r.state === "waiting") {
          await new Promise((resolve) => window.setTimeout(resolve, 2200));
          ctl.signal.throwIfAborted();
          r = await post({ action: "result", id }, ctl.signal);
        }
      }
      if (r.state !== "ready" || !("sources" in r)) throw Error(unavailable);
      if (active.current !== ctl || ctl.signal.aborted) return;
      job.current = undefined;
      setAnswer(r);
      setStatus(
        r.sources.length
          ? "From your client sources"
          : "No matching evidence found. Try a project name or a more specific phrase.",
      );
    } catch (e) {
      if (active.current === ctl)
        setStatus(
          ctl.signal.aborted
            ? "This took too long. Try again."
            : e instanceof Error && e.name === "Error"
              ? e.message
              : "Couldn’t reach Foundry. Check your connection.",
        );
    } finally {
      window.clearTimeout(timer);
      if (active.current === ctl) {
        stop();
        setWorking(false);
      }
    }
  }
  if (!access) return null;
  if (company)
    return (
      <Link
        href="/app/work-intelligence"
        className="mx-4 my-3 block rounded-lg border border-[var(--border-2)] px-4 py-3 text-sm font-medium"
      >
        Open Work intelligence →
      </Link>
    );
  return (
    <details className="mx-4 my-3 rounded-xl border border-[var(--border-2)] p-3 text-sm">
      <summary className="cursor-pointer font-medium">Ask about this client</summary>
      {!access.online && !working && !status && (
        <p className="mt-2 text-xs">No recent check-in. You can retry below.</p>
      )}
      {!company && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            e.stopPropagation();
            void ask();
          }}
        >
          <input
            aria-label="Ask about this client"
            className="app-input my-2 w-full"
            value={question}
            autoComplete="off"
            required
            placeholder="What did we agree about testing?"
            minLength={3}
            maxLength={400}
            disabled={working}
            onChange={(e) => {
              setQuestion(e.target.value);
              setStatus("");
              setAnswer(undefined);
            }}
          />
          <Button
            type="submit"
            size="sm"
            variant="tertiary"
            disabled={working || question.trim().length < 3}
          >
            Ask about this client
          </Button>
        </form>
      )}

      <div role="status" className="mt-2 text-xs">
        {status}
      </div>
      {working && (
        <button
          className="mt-2 underline"
          type="button"
          onClick={() => {
            stop();
            setWorking(false);
            setStatus("");
          }}
        >
          Cancel
        </button>
      )}
      {answer &&
        "sources" in answer &&
        answer.sources.map((s, i) => (
          <figure key={i} className="mt-3 border-l-2 pl-3">
            <blockquote className="break-words">{s.text}</blockquote>
            <figcaption className="mt-1 text-xs">
              {s.title} · {s.type} · {date(s.date)}
            </figcaption>
          </figure>
        ))}
    </details>
  );
}
