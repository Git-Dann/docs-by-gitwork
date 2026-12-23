"use client";

/**
 * Settings → Documents → Bank details (§340). Super Admins only: the page refuses anyone else and
 * so does `/api/settings/billing`. What is saved here is printed on every invoice, quote and payment
 * reminder the business suite writes; until it is, those documents ask for it in `[brackets]`.
 *
 * Stored encrypted. Saved with an explicit button rather than on blur: these are the numbers a
 * client pays into, and a half-typed account number should never be live.
 */

import { useEffect, useState } from "react";
import { SettingsCard } from "@/components/settings/settings-card";
import {
  BillingSettingsSchema,
  DEFAULT_BILLING,
  formatIban,
  formatSortCode,
  type BillingSettings,
} from "@/lib/press-billing";

type Field = {
  key: keyof BillingSettings;
  label: string;
  hint?: string;
  placeholder?: string;
  inputMode?: "numeric" | "text" | "decimal";
  maxLength?: number;
};

const BANK_FIELDS: Field[] = [
  {
    key: "accountName",
    label: "Account name",
    hint: "As the bank has it. Leave empty to use the registered company name.",
    maxLength: 120,
  },
  {
    key: "bankName",
    label: "Bank",
    placeholder: "e.g. Starling Bank",
    maxLength: 120,
  },
  {
    key: "sortCode",
    label: "Sort code",
    placeholder: "12-34-56",
    inputMode: "numeric",
    maxLength: 8,
  },
  {
    key: "accountNumber",
    label: "Account number",
    placeholder: "12345678",
    inputMode: "numeric",
    maxLength: 10,
  },
  {
    key: "iban",
    label: "IBAN",
    hint: "For clients paying from outside the UK.",
    placeholder: "GB29 NWBK 6016 1331 9268 19",
    maxLength: 42,
  },
  { key: "bic", label: "BIC / SWIFT", placeholder: "NWBKGB2L", maxLength: 11 },
];

export function BankDetailsPanel() {
  const [value, setValue] = useState<BillingSettings>(DEFAULT_BILLING);
  const [saved, setSaved] = useState<BillingSettings | null>(null);
  const [state, setState] = useState<
    "loading" | "idle" | "saving" | "saved" | "error"
  >("loading");
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    fetch("/api/settings/billing")
      .then(async (r) => {
        const j = await r.json().catch(() => null);
        if (!r.ok)
          throw new Error(j?.error ?? "Could not load the bank details.");
        return j;
      })
      .then((j) => {
        if (!live) return;
        const b = { ...DEFAULT_BILLING, ...(j?.billing ?? {}) };
        setValue(b);
        setSaved(b);
        setState("idle");
      })
      .catch((e: Error) => {
        if (!live) return;
        setMessage(e.message);
        setState("error");
      });
    return () => {
      live = false;
    };
  }, []);

  const dirty =
    saved !== null && JSON.stringify(saved) !== JSON.stringify(value);
  const check = BillingSettingsSchema.safeParse(value);
  const problem = check.success
    ? null
    : (check.error.issues[0]?.message ?? "Check the details.");

  async function save() {
    if (!check.success) return;
    setState("saving");
    setMessage(null);
    try {
      const r = await fetch("/api/settings/billing", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(value),
      });
      const j = await r.json().catch(() => null);
      if (!r.ok)
        throw new Error(j?.error ?? "Could not save the bank details.");
      const b = { ...DEFAULT_BILLING, ...j.billing };
      setValue(b);
      setSaved(b);
      setState("saved");
    } catch (e) {
      setMessage(
        e instanceof Error ? e.message : "Could not save the bank details.",
      );
      setState("error");
    }
  }

  const set = (key: keyof BillingSettings, v: string | number) => {
    setValue((prev) => ({ ...prev, [key]: v }));
    if (state === "saved") setState("idle");
  };

  // Tidy the spelling when the field is left, so what is saved is what is shown.
  const tidy = (key: keyof BillingSettings) => {
    const v = value[key];
    if (typeof v !== "string" || !v) return;
    if (key === "sortCode") set(key, formatSortCode(v));
    if (key === "iban") set(key, formatIban(v));
    if (key === "bic") set(key, v.toUpperCase());
  };

  if (state === "loading")
    return <p className="text-[13px] text-[var(--text-3)]">Loading…</p>;

  return (
    <div className="space-y-8">
      <SettingsCard
        title="Bank account"
        description="Printed in the “How to pay” box on invoices and payment reminders, with the document number as the reference."
      >
        <div className="grid gap-4 sm:grid-cols-2">
          {BANK_FIELDS.map((f) => (
            <label key={f.key} className="flex flex-col gap-1.5">
              <span className="text-[13px] font-medium text-[var(--text-2)]">
                {f.label}
              </span>
              <input
                className="app-input h-10 text-[16px] sm:text-[14px]"
                value={String(value[f.key] ?? "")}
                placeholder={f.placeholder}
                inputMode={f.inputMode}
                maxLength={f.maxLength}
                autoComplete="off"
                spellCheck={false}
                onChange={(e) => set(f.key, e.target.value)}
                onBlur={() => tidy(f.key)}
              />
              {f.hint ? (
                <span className="text-[12px] text-[var(--text-4)]">
                  {f.hint}
                </span>
              ) : null}
            </label>
          ))}
        </div>
      </SettingsCard>

      <SettingsCard
        title="Payment terms"
        description="Used for due dates and totals on new documents. Documents already written keep their own."
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="flex flex-col gap-1.5">
            <span className="text-[13px] font-medium text-[var(--text-2)]">
              Days to pay
            </span>
            <input
              className="app-input h-10 w-32 text-[16px] sm:text-[14px]"
              type="number"
              min={0}
              max={120}
              value={value.paymentDays}
              onChange={(e) =>
                set("paymentDays", Math.round(Number(e.target.value) || 0))
              }
            />
            <span className="text-[12px] text-[var(--text-4)]">
              From the invoice date. 30 is the UK default.
            </span>
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-[13px] font-medium text-[var(--text-2)]">
              VAT rate (%)
            </span>
            <input
              className="app-input h-10 w-32 text-[16px] sm:text-[14px]"
              type="number"
              min={0}
              max={100}
              step="0.5"
              value={value.vatRate}
              onChange={(e) => set("vatRate", Number(e.target.value) || 0)}
            />
            <span className="text-[12px] text-[var(--text-4)]">
              0 if the business isn&rsquo;t VAT registered.
            </span>
          </label>
        </div>
      </SettingsCard>

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          className="app-button app-button-primary app-button-md"
          disabled={!dirty || !!problem || state === "saving"}
          onClick={() => void save()}
        >
          {state === "saving" ? "Saving…" : "Save bank details"}
        </button>
        {dirty && problem ? (
          <span className="text-[13px] text-[var(--danger-500)]">
            {problem}
          </span>
        ) : null}
        {state === "saved" && !dirty ? (
          <span className="text-[13px] text-[var(--success-text)]">Saved</span>
        ) : null}
        {state === "error" && message ? (
          <span className="text-[13px] text-[var(--danger-500)]">
            {message}
          </span>
        ) : null}
      </div>
    </div>
  );
}
