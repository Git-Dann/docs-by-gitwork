"use client";
import { useState, useEffect } from "react";
import Link from "next/link";
import { AppShell } from "@/components/app-shell";
import { Button } from "@/components/ui/button";
import { viewAsHeaders } from "@/lib/api";
type Status = { state: "idle" | "linked" | "pending"; fingerprint?: string };
async function connection(action: string, fingerprint?: string) {
  const r = await fetch("/api/v1/atlas/pair", {
    method: "POST",
    credentials: "same-origin",
    redirect: "error",
    cache: "no-store",
    headers: { "content-type": "application/json", ...viewAsHeaders() },
    body: JSON.stringify({ action, fingerprint }),
    signal: AbortSignal.timeout(12000),
  });
  if (!r.ok) throw Error();
  const data: Status = await r.json();
  if (data.state !== "idle" && !/^[a-f0-9]{12}$/.test(data.fingerprint ?? "")) throw Error();
  return data;
}
export default function WorkConnect() {
  const [info, set] = useState<Status>();
  const [busy, pending] = useState(true);
  const [error, failed] = useState(false);
  const [remove, ask] = useState(false);
  async function update(action: string) {
    pending(true);
    failed(false);
    ask(false);
    try {
      set(await connection(action, action === "status" ? undefined : info?.fingerprint));
    } catch {
      set(undefined);
      failed(true);
    } finally {
      pending(false);
    }
  }
  useEffect(() => {
    let alive = true;
    void connection("status")
      .then((x) => {
        if (alive) set(x);
      })
      .catch(() => {
        if (alive) failed(true);
      })
      .finally(() => {
        if (alive) pending(false);
      });
    return () => {
      alive = false;
    };
  }, []);
  return (
    <AppShell title="Work connection">
      <section className="mx-auto my-8 max-w-xl space-y-5 rounded-xl border border-[var(--border-2)] bg-[var(--surface-0)] p-6">
        <Link href="/app/work-intelligence" className="text-sm font-medium underline">
          ← Work intelligence
        </Link>
        <h1 className="text-xl font-semibold">Work connection</h1>
        <div role="status" className="space-y-3 text-sm">
          {busy
            ? "Checking connection…"
            : error
              ? "Connection unavailable. Check your account and refresh."
              : info?.state === "idle"
                ? "No pending connection. Start a request on the Work Mac, then refresh."
                : info?.state === "linked"
                  ? "Device linked. Open Work intelligence to check the live feed."
                  : "Compare this code with the one on the Work Mac. Only connect if every character matches. The request expires after ten minutes."}
          {!busy && info?.fingerprint && (
            <p className="font-mono text-lg tracking-widest">{info.fingerprint}</p>
          )}
        </div>
        {info?.state === "pending" && (
          <p className="text-sm">
            Staff can see business totals including received email counts. The Mac will process
            client questions and permitted excerpts. Each person’s Foundry access still applies.
          </p>
        )}
        {remove && (
          <p className="text-sm">
            Disconnecting stops new reads and removes pending questions for the whole team.
          </p>
        )}
        <div className="flex flex-wrap gap-3">
          <Button
            size="sm"
            variant="secondary"
            disabled={busy}
            onClick={() => void update("status")}
          >
            Refresh
          </Button>
          {info?.state === "pending" && (
            <Button
              size="sm"
              variant="primary"
              disabled={busy}
              onClick={() => void update("confirm")}
            >
              Connect this Mac
            </Button>
          )}
          {info?.state === "linked" && (
            <Button
              size="sm"
              variant="secondary"
              disabled={busy}
              onClick={() => (remove ? void update("disconnect") : ask(true))}
            >
              {remove ? "Confirm disconnect" : "Disconnect"}
            </Button>
          )}
        </div>
      </section>
    </AppShell>
  );
}
