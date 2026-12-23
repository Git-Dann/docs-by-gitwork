"use client";

import { useState } from "react";
import imageCompression from "browser-image-compression";
import {
  useBackstageTeam,
  useCreateExpense,
  useUploadReceipt,
} from "@/hooks/use-backstage";
import { DatePicker } from "@/components/ui/date-picker";
import { useBackstageAccess } from "@/components/backstage/access";
import { BackstageModal } from "@/components/backstage/modal";
import { Button } from "@/components/ui/button";
import type { ExpenseCategory } from "@/types/backstage";
import { localToday } from "@/lib/my-work/views";

const CATEGORIES: Array<{ value: ExpenseCategory; label: string }> = [
  { value: "TRAVEL", label: "Travel" },
  { value: "EQUIPMENT", label: "Equipment" },
  { value: "SOFTWARE", label: "Software" },
  { value: "MEALS", label: "Meals" },
  { value: "ACCOMMODATION", label: "Accommodation" },
  { value: "OTHER", label: "Other" },
];

const CURRENCIES = ["GBP", "USD", "EUR", "PKR"];

const COMPRESSION_OPTS: Parameters<typeof imageCompression>[1] = {
  maxSizeMB: 0.4,
  maxWidthOrHeight: 1600,
  useWebWorker: true,
  fileType: "image/jpeg",
  initialQuality: 0.85,
};

function todayISO(): string {
  // §430: the person's own calendar day, not UTC's (which is yesterday before 1am in BST).
  return localToday();
}

export function ExpenseForm({
  onSubmitted,
  onCancel,
}: {
  onSubmitted: () => void;
  onCancel: () => void;
}) {
  const create = useCreateExpense();
  const upload = useUploadReceipt();
  const { canApprove, userId } = useBackstageAccess();
  const team = useBackstageTeam();
  const [forUserId, setForUserId] = useState<string>(userId ?? "");
  const [amount, setAmount] = useState("");
  const [currency, setCurrency] = useState("GBP");
  const [category, setCategory] = useState<ExpenseCategory>("TRAVEL");
  const [vendor, setVendor] = useState("");
  const [occurredOn, setOccurredOn] = useState(todayISO());
  const [notes, setNotes] = useState("");
  const [receipt, setReceipt] = useState<File | null>(null);
  const [compressedSize, setCompressedSize] = useState<number | null>(null);
  const [compressing, setCompressing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Set once the expense is filed. If only its receipt then failed to upload, submitting again
  // sends the receipt alone: it used to file the expense a second time.
  const [filedId, setFiledId] = useState<string | null>(null);

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setCompressing(true);
    try {
      const compressed = await imageCompression(file, COMPRESSION_OPTS);
      setReceipt(compressed);
      setCompressedSize(compressed.size);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to compress image");
    } finally {
      setCompressing(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const amountNum = Number(amount);
    if (!Number.isFinite(amountNum) || amountNum <= 0) {
      setError("Amount must be a positive number.");
      return;
    }
    let expenseId = filedId;
    try {
      expenseId ??= (await create.mutateAsync({
        amount: amountNum,
        currency,
        category,
        vendor: vendor.trim() || undefined,
        occurredOn,
        notes: notes.trim() || undefined,
        // Only send userId when filing on behalf of someone else.
        userId: forUserId && forUserId !== userId ? forUserId : undefined,
      })).id;
      setFiledId(expenseId);
      if (receipt) {
        await upload.mutateAsync({ expenseId, file: receipt });
      }
      onSubmitted();
    } catch (err) {
      const why = err instanceof Error ? err.message : "Failed to submit";
      setError(expenseId ? `The expense is filed, but its receipt didn't upload (${why}). Try again, or choose another image.` : why);
    }
  }

  return (
    <BackstageModal eyebrow="Backstage" title="New expense" onClose={onCancel}>
      <form onSubmit={handleSubmit}>
        <div className="grid grid-cols-1 gap-4 px-6 py-5 sm:grid-cols-2">
          {/* Once it's filed, only the receipt can still change here. */}
          <fieldset className="contents" disabled={Boolean(filedId)}>
          {canApprove ? (
            <label className="block sm:col-span-2">
              <span className="text-sm font-medium text-[var(--text-2)]">For</span>
              <select
                value={forUserId}
                onChange={(ev) => setForUserId(ev.target.value)}
                className="app-input mt-1 block w-full"
              >
                {(team.data ?? []).map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                    {m.id === userId ? " (me)" : ""}
                  </option>
                ))}
              </select>
              <span className="mt-1 block text-xs text-[var(--text-4)]">
                As an approver you can file an expense on behalf of any team member.
              </span>
            </label>
          ) : null}

          <label className="block">
            <span className="text-sm font-medium text-[var(--text-2)]">Amount</span>
            <div className="mt-1 flex gap-1.5">
              <input
                type="number"
                step="0.01"
                min="0"
                value={amount}
                onChange={(ev) => setAmount(ev.target.value)}
                required
                className="app-input block w-full"
                placeholder="0.00"
              />
              <select
                value={currency}
                onChange={(ev) => setCurrency(ev.target.value)}
                className="app-input"
              >
                {CURRENCIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          </label>

          <label className="block">
            <span className="text-sm font-medium text-[var(--text-2)]">Category</span>
            <select
              value={category}
              onChange={(ev) => setCategory(ev.target.value as ExpenseCategory)}
              className="app-input mt-1 block w-full"
            >
              {CATEGORIES.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>

          <label className="block">
            <span className="text-sm font-medium text-[var(--text-2)]">
              Vendor <span className="text-[var(--text-4)]">(optional)</span>
            </span>
            <input
              type="text"
              value={vendor}
              onChange={(ev) => setVendor(ev.target.value)}
              maxLength={120}
              className="app-input mt-1 block w-full"
              placeholder="Trainline, Apple, Pret…"
            />
          </label>

          <label className="block">
            <span className="text-sm font-medium text-[var(--text-2)]">Date</span>
            <DatePicker value={occurredOn} onChange={setOccurredOn} required className="mt-1 w-full" />
          </label>

          <label className="block sm:col-span-2">
            <span className="text-sm font-medium text-[var(--text-2)]">
              Notes <span className="text-[var(--text-4)]">(optional)</span>
            </span>
            <textarea
              value={notes}
              onChange={(ev) => setNotes(ev.target.value)}
              rows={2}
              maxLength={1000}
              className="app-input mt-1 block w-full"
            />
          </label>

          </fieldset>

          <label className="block sm:col-span-2">
            <span className="text-sm font-medium text-[var(--text-2)]">Receipt</span>
            <input
              type="file"
              accept="image/*"
              // capture=environment hints to mobile browsers to use the rear camera by default;
              // desktop browsers fall back to a normal file picker.
              capture="environment"
              onChange={handleFileChange}
              className="mt-1 block w-full text-sm text-[var(--text-2)] file:mr-2 file:rounded-[6px] file:border-0 file:bg-[var(--surface-1)] file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-[var(--text-1)]"
            />
            <p className="mt-1 text-xs text-[var(--text-4)]">
              {compressing ? "Compressing…" : null}
              {compressedSize
                ? `Compressed to ${(compressedSize / 1024).toFixed(0)} KB`
                : null}
              {!compressing && !compressedSize ? "Optional — image is compressed in the browser before upload." : null}
            </p>
          </label>

          {error ? <p role="alert" className="text-sm text-[var(--danger-500)] sm:col-span-2">{error}</p> : null}
        </div>

        <div className="flex items-center justify-end gap-3 border-t border-[var(--border-2)] px-6 py-4">
          <Button
            type="button"
            variant="secondary"
            onClick={filedId ? onSubmitted : onCancel}
            disabled={create.isPending || upload.isPending}
          >
            {filedId ? "Close" : "Cancel"}
          </Button>
          <Button
            type="submit"
            variant="primary"
            loading={create.isPending || upload.isPending}
            disabled={compressing}
          >
            {filedId ? "Send receipt" : "Submit expense"}
          </Button>
        </div>
      </form>
    </BackstageModal>
  );
}
