"use client";

/**
 * Hiring → Import CSV. Bulk-adds developers to the roster from a CSV (or, behind a disclosure, a
 * JSON array). Admins only, matching `/api/codeclear/admin/bulk-import-candidates`. The endpoint
 * dedupes by GitHub handle in this workspace and reports each row's outcome.
 *
 * Moved here from Settings → Developer, where it sat among API keys although it writes the
 * Hiring roster.
 */

import { useRef, useState } from "react";
import { ArrowDownTrayIcon, ArrowUpTrayIcon } from "@heroicons/react/24/outline";
import { useQueryClient } from "@tanstack/react-query";
import { bulkImportCandidates, type BulkImportCandidateRow, type BulkImportResult } from "@/lib/api";
import { refreshStaff } from "@/hooks/staff-refresh";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { Segmented } from "@/components/ui/segmented";
import { useToast } from "@/components/ui/toast";

type Origin = "EXTERNAL" | "INTERNAL";

const ORIGIN_OPTIONS = [
  { value: "INTERNAL", label: "Teammates" },
  { value: "EXTERNAL", label: "Catalogue devs" },
] as const;

const TEMPLATE_HEADERS = [
  "name",
  "githubHandle",
  "primaryStack",
  "techStacks",
  "email",
  "linkedinUrl",
  "cvUrl",
  "portfolioUrl",
  "yearsExperience",
  "hourlyRate",
  "currency",
  "timezone",
  "location",
  "bio",
];

const PREVIEW_ROWS = 5;

/**
 * Lightweight CSV parser: the first row is the header, double-quoted values may hold commas.
 * Enough for a sourcing export; not a full RFC 4180 parser. Rows missing name, githubHandle or
 * primaryStack are dropped.
 */
export function parseCandidateCsv(text: string): BulkImportCandidateRow[] {
  const lines = text.split(/\r?\n/).filter((line) => line.trim().length > 0);
  if (lines.length < 2) return [];
  const splitRow = (line: string): string[] => {
    const out: string[] = [];
    let current = "";
    let quoted = false;
    for (let i = 0; i < line.length; i += 1) {
      const char = line[i];
      if (char === '"' && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else if (char === '"') {
        quoted = !quoted;
      } else if (char === "," && !quoted) {
        out.push(current);
        current = "";
      } else {
        current += char;
      }
    }
    out.push(current);
    return out.map((v) => v.trim());
  };

  const headers = splitRow(lines[0]).map((h) => h.toLowerCase());
  const parsed: BulkImportCandidateRow[] = [];
  for (let i = 1; i < lines.length; i += 1) {
    const cells = splitRow(lines[i]);
    const row: Record<string, string> = {};
    headers.forEach((header, index) => {
      const value = cells[index] ?? "";
      if (value !== "") row[header] = value;
    });
    if (!row.name || !row.githubhandle || !row.primarystack) continue;
    parsed.push({
      name: row.name,
      githubHandle: row.githubhandle,
      primaryStack: row.primarystack,
      techStacks: row.techstacks ? row.techstacks.split("|").map((s) => s.trim()) : undefined,
      email: row.email || undefined,
      linkedinUrl: row.linkedinurl || undefined,
      cvUrl: row.cvurl || undefined,
      portfolioUrl: row.portfoliourl || undefined,
      yearsExperience: toNumber(row.yearsexperience),
      hourlyRate: toNumber(row.hourlyrate),
      currency: row.currency || undefined,
      timezone: row.timezone || undefined,
      location: row.location || undefined,
      bio: row.bio || undefined,
    });
  }
  return parsed;
}

/** "5" → 5. Anything that isn't a plain number ("5+", "£75") is left blank, not saved as 0. */
function toNumber(cell: string | undefined): number | undefined {
  const n = cell ? Number(cell) : NaN;
  return Number.isFinite(n) ? n : undefined;
}

function downloadTemplate() {
  const example = `"Jane Doe",janedoe,TypeScript,React|Next.js|Node.js,jane@example.com,https://linkedin.com/in/janedoe,,,5,75,USD,Europe/London,London,Senior full-stack engineer.`;
  const csv = `${TEMPLATE_HEADERS.join(",")}\n${example}\n`;
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = "developer-import-template.csv";
  a.click();
  URL.revokeObjectURL(url);
}

export function CandidateImportModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const fileInput = useRef<HTMLInputElement>(null);
  const [origin, setOrigin] = useState<Origin>("INTERNAL");
  const [rows, setRows] = useState<BulkImportCandidateRow[]>([]);
  const [source, setSource] = useState<string | null>(null);
  const [jsonText, setJsonText] = useState("");
  const [parseError, setParseError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<BulkImportResult | null>(null);

  function reset() {
    setRows([]);
    setSource(null);
    setJsonText("");
    setParseError(null);
    setResult(null);
  }

  function close() {
    if (submitting) return;
    reset();
    onClose();
  }

  async function handleFile(file: File) {
    setParseError(null);
    setResult(null);
    try {
      const parsed = parseCandidateCsv(await file.text());
      if (parsed.length === 0) {
        setRows([]);
        setSource(null);
        setParseError("No rows found. The CSV needs name, githubHandle and primaryStack columns.");
        return;
      }
      setRows(parsed);
      setSource(file.name);
      setJsonText("");
    } catch (e) {
      setParseError(e instanceof Error ? e.message : "Couldn't read that file.");
    }
  }

  function handleJsonChange(text: string) {
    setJsonText(text);
    setParseError(null);
    setResult(null);
    if (!text.trim()) {
      setRows([]);
      setSource(null);
      return;
    }
    try {
      const parsed: unknown = JSON.parse(text);
      if (!Array.isArray(parsed)) {
        setParseError("Expected a JSON array of developers.");
        return;
      }
      setRows(parsed as BulkImportCandidateRow[]);
      setSource("pasted JSON");
    } catch (e) {
      setParseError(e instanceof Error ? e.message : "That isn't valid JSON.");
    }
  }

  async function handleImport() {
    if (rows.length === 0) return;
    setSubmitting(true);
    try {
      const res = await bulkImportCandidates({ candidates: rows, origin });
      setResult(res);
      void refreshStaff(queryClient);
      const extra = res.skipped.length + res.errors.length;
      if (extra === 0) {
        toast.success(`Imported ${res.created.length} developer${res.created.length === 1 ? "" : "s"}`);
        setRows([]);
        setSource(null);
        setJsonText("");
      } else {
        toast.info(
          `Imported ${res.created.length} of ${res.total}`,
          `${res.skipped.length} skipped, ${res.errors.length} failed. Details are in the dialog.`,
        );
      }
    } catch (e) {
      toast.error("Import failed", e instanceof Error ? e.message : "Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal open={open} onClose={close} title="Import developers" panelClassName="app-dialog-fixed w-full max-w-2xl">
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-6 py-5">
        <p className="text-sm text-[var(--text-3)]">
          Up to 500 at a time. Anyone whose GitHub handle is already on the roster is skipped.
        </p>

        <div className="space-y-1.5">
          <span className="app-field-label">Adding</span>
          <Segmented label="Adding" options={ORIGIN_OPTIONS} value={origin} onChange={setOrigin} />
          <p className="text-[12px] text-[var(--text-4)]">
            {origin === "INTERNAL"
              ? "They show on Staff straight away, under Developers."
              : "They're saved as outside developers, and don't show on Staff."}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInput}
            type="file"
            accept=".csv,text/csv"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void handleFile(file);
              event.target.value = "";
            }}
          />
          <Button
            type="button"
            variant="secondary"
            size="sm"
            leadingIcon={<ArrowUpTrayIcon className="h-4 w-4" />}
            onClick={() => fileInput.current?.click()}
          >
            Upload CSV
          </Button>
          <Button
            type="button"
            variant="tertiary"
            size="sm"
            leadingIcon={<ArrowDownTrayIcon className="h-4 w-4" />}
            onClick={downloadTemplate}
          >
            Download template
          </Button>
        </div>

        <details className="group">
          <summary className="cursor-pointer text-sm font-medium text-[var(--text-2)]">Paste JSON instead</summary>
          <textarea
            value={jsonText}
            onChange={(event) => handleJsonChange(event.target.value)}
            rows={6}
            aria-label="Developers as JSON"
            placeholder='[{"name":"Jane Doe","githubHandle":"janedoe","primaryStack":"TypeScript"}]'
            className="app-textarea mt-2 font-mono text-xs"
            spellCheck={false}
          />
        </details>

        {parseError ? <p className="text-sm text-[var(--danger-500)]">{parseError}</p> : null}

        {rows.length > 0 ? (
          <div className="space-y-2">
            <p className="text-sm text-[var(--text-2)]">
              {rows.length} developer{rows.length === 1 ? "" : "s"} ready from {source}.
            </p>
            <div className="app-table-shell overflow-x-auto">
              <table className="app-table min-w-[420px]">
                <thead>
                  <tr>
                    <th className="text-left">Name</th>
                    <th className="text-left">GitHub</th>
                    <th className="text-left">Main stack</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.slice(0, PREVIEW_ROWS).map((row, index) => (
                    <tr key={`${row.githubHandle}-${index}`}>
                      <td className="text-sm">{row.name}</td>
                      <td className="font-mono text-xs">@{row.githubHandle}</td>
                      <td className="text-sm">{row.primaryStack}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {rows.length > PREVIEW_ROWS ? (
              <p className="text-xs text-[var(--text-4)]">and {rows.length - PREVIEW_ROWS} more</p>
            ) : null}
          </div>
        ) : null}

        {result && (result.skipped.length > 0 || result.errors.length > 0) ? (
          <div className="space-y-2 text-sm">
            <p className="text-[var(--text-2)]">
              Imported {result.created.length} of {result.total}.
            </p>
            {result.skipped.length > 0 ? (
              <details>
                <summary className="cursor-pointer font-medium text-[var(--text-2)]">Skipped ({result.skipped.length})</summary>
                <ul className="mt-2 space-y-1 text-xs text-[var(--text-3)]">
                  {result.skipped.map((row) => (
                    <li key={row.githubHandle}>
                      <span className="font-mono">@{row.githubHandle}</span>: {row.reason}
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
            {result.errors.length > 0 ? (
              <details>
                <summary className="cursor-pointer font-medium text-[var(--danger-500)]">Failed ({result.errors.length})</summary>
                <ul className="mt-2 space-y-1 text-xs text-[var(--text-3)]">
                  {result.errors.map((row) => (
                    <li key={row.githubHandle}>
                      <span className="font-mono">@{row.githubHandle}</span>: {row.error}
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="flex shrink-0 justify-end gap-2 border-t border-[var(--border-2)] px-6 py-4">
        <Button type="button" variant="secondary" size="sm" onClick={close} disabled={submitting}>
          {result ? "Close" : "Cancel"}
        </Button>
        <Button type="button" variant="primary" size="sm" loading={submitting} disabled={rows.length === 0} onClick={() => void handleImport()}>
          {rows.length > 0 ? `Import ${rows.length}` : "Import"}
        </Button>
      </div>
    </Modal>
  );
}
