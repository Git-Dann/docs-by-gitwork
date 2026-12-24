/**
 * DocuSeal API integration module.
 *
 * Interacts with DocuSeal cloud (https://api.docuseal.com) or self-hosted DocuSeal instance.
 * Reads config from process.env.DOCUSEAL_API_KEY and process.env.DOCUSEAL_URL.
 */

export interface DocuSealSubmitterInput {
  name: string;
  email: string;
  role: "gitwork" | "client" | string;
  variableName?: string;
  fields?: Array<{
    name: string;
    type: string;
    required?: boolean;
  }>;
}

export interface CreateDocuSealSubmissionInput {
  title: string;
  html?: string;
  pdfBase64?: string;
  pdfUrl?: string;
  templateId?: string | number;
  submitters: DocuSealSubmitterInput[];
}

export interface DocuSealSubmitterResult {
  id: number | string;
  slug: string;
  embed_src: string;
  role: string;
  email: string;
  name: string;
  status: string;
}

export interface DocuSealSubmissionResult {
  id: number | string;
  name: string;
  submitters: DocuSealSubmitterResult[];
}

/**
 * Mock submitters are for local work only. In production a blank `DOCUSEAL_API_KEY` must not hand
 * out signing links that look real but that DocuSeal will never complete, so signing is refused.
 */
export function docuSealMockAllowed(): boolean {
  return process.env.NODE_ENV !== "production";
}

/** Signing refused because DocuSeal has no API key on this server. `status` is what the route answers. */
export class DocuSealNotConfigured extends Error {
  readonly status = 503;
  constructor() {
    super("Signing isn't set up on this server yet: DocuSeal has no API key (DOCUSEAL_API_KEY). Ask an admin to add it.");
    this.name = "DocuSealNotConfigured";
  }
}

export function getDocuSealConfig() {
  const apiKey = process.env.DOCUSEAL_API_KEY?.trim() || "";
  const rawUrl = process.env.DOCUSEAL_URL?.trim() || "https://api.docuseal.com";
  let baseUrl = rawUrl.replace(/\/+$/, "");

  // Normalize common URLs
  if (baseUrl === "https://docuseal.com" || baseUrl === "https://docuseal.co") {
    baseUrl = "https://api.docuseal.com";
  }

  const defaultTemplateId = process.env.DOCUSEAL_TEMPLATE_ID?.trim() || "";
  const webhookUrl =
    process.env.DOCUSEAL_WEBHOOK_URL?.trim() ||
    (process.env.NEXT_PUBLIC_APP_URL
      ? `${process.env.NEXT_PUBLIC_APP_URL.replace(/\/+$/, "")}/api/webhooks/docuseal`
      : process.env.APP_URL
      ? `${process.env.APP_URL.replace(/\/+$/, "")}/api/webhooks/docuseal`
      : undefined);

  return { apiKey, baseUrl, defaultTemplateId, webhookUrl };
}

/**
 * Creates a submission on DocuSeal API using PDF base64 or HTML.
 * If DOCUSEAL_API_KEY is omitted or blank, local dev and tests get mock submitter tokens so the
 * embedded UI still works; production throws `DocuSealNotConfigured` (503) instead.
 */
export async function createDocuSealSubmission(
  input: CreateDocuSealSubmissionInput,
): Promise<DocuSealSubmissionResult> {
  const { apiKey, baseUrl, defaultTemplateId, webhookUrl } = getDocuSealConfig();

  const formattedSubmitters = input.submitters.map((s) => {
    const isGitwork = s.role.toLowerCase().startsWith("gitwork");
    const defaultVarName = isGitwork ? "Gitwork Signature" : "Client Signature";
    let varName = s.variableName?.trim() || defaultVarName;
    if (varName === "gitwork_sig" || varName === "gitwork_signature") {
      varName = "Gitwork Signature";
    } else if (varName === "client_sig" || varName === "client_signature") {
      varName = "Client Signature";
    }
    return {
      name: s.name.trim(),
      email: s.email.trim().toLowerCase(),
      role: s.role.trim().toLowerCase(),
      send_email: false,
      fields: s.fields ?? [
        {
          name: varName,
          type: "signature",
          required: true,
        },
      ],
    };
  });

  // Ensure gitwork submitters are placed first so DocuSeal sequential ordering has Gitwork sign first
  formattedSubmitters.sort((a, b) => {
    const aIsGitwork = a.role.startsWith("gitwork");
    const bIsGitwork = b.role.startsWith("gitwork");
    if (aIsGitwork && !bIsGitwork) return -1;
    if (!aIsGitwork && bIsGitwork) return 1;
    return 0;
  });

  // Offline / fallback mode if no external API key is set (never in production)
  if (!apiKey) {
    if (!docuSealMockAllowed()) throw new DocuSealNotConfigured();
    const mockSubmissionId = `mock_ds_${Date.now()}`;
    return {
      id: mockSubmissionId,
      name: input.title,
      submitters: formattedSubmitters.map((s, index) => {
        const mockSlug = `ds_slug_${s.role}_${Date.now()}_${index}`;
        return {
          id: `sub_${Date.now()}_${index}`,
          slug: mockSlug,
          embed_src: `${baseUrl}/s/${mockSlug}`,
          role: s.role,
          email: s.email,
          name: s.name,
          status: "pending",
        };
      }),
    };
  }

  // Determine template ID:
  // 1) Explicit input templateId or DOCUSEAL_TEMPLATE_ID from env
  // 2) PDF template creation via POST /templates/pdf
  // 3) Or HTML template creation via POST /templates/html
  let targetTemplateId: string | number | undefined =
    input.templateId ?? (defaultTemplateId || undefined);

  if (!targetTemplateId && input.pdfBase64) {
    const base64File = input.pdfBase64.startsWith("data:")
      ? input.pdfBase64
      : `data:application/pdf;base64,${input.pdfBase64}`;

    // PDF template creation — omit explicit fields so DocuSeal parses {{role:type:name}} text tags
    let pdfRes = await fetch(`${baseUrl}/templates/pdf`, {
      method: "POST",
      headers: {
        "X-Auth-Token": apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        name: input.title,
        documents: [
          {
            name: `${input.title.replace(/[^a-zA-Z0-9_-]/g, "_")}.pdf`,
            file: base64File,
          },
        ],
      }),
    });

    if (!pdfRes.ok && pdfRes.status === 404) {
      pdfRes = await fetch(`${baseUrl}/templates`, {
        method: "POST",
        headers: {
          "X-Auth-Token": apiKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          name: input.title,
          documents: [
            {
              name: `${input.title.replace(/[^a-zA-Z0-9_-]/g, "_")}.pdf`,
              file: base64File,
            },
          ],
        }),
      });
    }

    if (pdfRes.ok) {
      const pdfJson = await pdfRes.json();
      targetTemplateId = pdfJson.id ?? pdfJson.template_id;
    }
  }

  // Fallback to HTML template creation if PDF creation wasn't used or failed
  if (!targetTemplateId) {
    let htmlContent = input.html || `<h1>${input.title}</h1><p>Document generated by Gitwork</p>`;

    // Ensure HTML contains at least one field tag {{role:signature:name}} for DocuSeal parsing
    if (!/\{\{.*\}\}/.test(htmlContent)) {
      const fieldTagsHtml = formattedSubmitters
        .map(
          (s) =>
            `<div style="margin-top:20px;"><p><strong>${s.name} (${s.role.toUpperCase()})</strong></p><p>{{${s.role}:signature:${s.fields[0]?.name || "signature"}}}</p></div>`,
        )
        .join("");
      htmlContent += `<div style="margin-top:40px;border-top:1px solid #ccc;padding-top:20px;"><h2>Signatures</h2>${fieldTagsHtml}</div>`;
    }

    let tplRes = await fetch(`${baseUrl}/templates/html`, {
      method: "POST",
      headers: {
        "X-Auth-Token": apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        name: input.title,
        html: htmlContent,
      }),
    });

    if (!tplRes.ok && tplRes.status === 404) {
      tplRes = await fetch(`${baseUrl}/templates`, {
        method: "POST",
        headers: {
          "X-Auth-Token": apiKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          name: input.title,
          documents: [
            {
              name: `${input.title.replace(/[^a-zA-Z0-9_-]/g, "_")}.html`,
              html: htmlContent,
            },
          ],
        }),
      });
    }

    const tplJson = await tplRes.json();

    if (!tplRes.ok) {
      const errorMsg =
        typeof tplJson?.error === "string"
          ? tplJson.error
          : Array.isArray(tplJson?.errors)
          ? tplJson.errors.join(", ")
          : `DocuSeal Template Creation failed (${tplRes.status})`;
      throw new Error(`DocuSeal Template Error: ${errorMsg}`);
    }

    targetTemplateId = tplJson.id ?? tplJson.template_id;
  }

  if (!targetTemplateId) {
    throw new Error("DocuSeal Template Error: Unable to obtain valid template ID from DocuSeal API.");
  }

  // Create submission using template_id with send_email: false
  const subPayload: Record<string, unknown> = {
    template_id: Number(targetTemplateId) || targetTemplateId,
    submitters: formattedSubmitters,
    send_email: false,
  };

  if (webhookUrl) {
    subPayload.webhook_url = webhookUrl;
  }

  const res = await fetch(`${baseUrl}/submissions`, {
    method: "POST",
    headers: {
      "X-Auth-Token": apiKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(subPayload),
  });

  const json = await res.json();

  if (!res.ok) {
    const errorMsg =
      typeof json?.error === "string"
        ? json.error
        : Array.isArray(json?.errors)
        ? json.errors.join(", ")
        : `DocuSeal API request failed with status ${res.status}`;
    throw new Error(errorMsg);
  }

  const rawSubmitters = Array.isArray(json)
    ? json
    : Array.isArray(json.submitters)
    ? json.submitters
    : [json];

  return {
    id: json.id ?? json.submission_id ?? (rawSubmitters[0] as { submission_id?: string })?.submission_id ?? `ds_${Date.now()}`,
    name: input.title,
    submitters: rawSubmitters.map((sub: Record<string, unknown>) => {
      const slug = String(sub.slug ?? sub.id ?? "");
      const embedSrc = String(sub.embed_src ?? `${baseUrl}/s/${slug}`);
      return {
        id: String(sub.id ?? ""),
        slug,
        embed_src: embedSrc,
        role: String(sub.role ?? "client"),
        email: String(sub.email ?? ""),
        name: String(sub.name ?? ""),
        status: String(sub.status ?? "pending"),
      };
    }),
  };
}

/**
 * Cancel a submission in DocuSeal, so a signing page someone already has open stops working too.
 * Best effort: our own /sign link is closed first, and the webhook ignores a closed request, so a
 * failure here is logged and never stops the withdrawal.
 */
export async function archiveDocuSealSubmission(submissionId: string | number): Promise<boolean> {
  const { apiKey, baseUrl } = getDocuSealConfig();
  if (!apiKey || !/^\d+$/.test(String(submissionId))) return false;
  try {
    const res = await fetch(`${baseUrl}/submissions/${submissionId}`, {
      method: "DELETE",
      headers: { "X-Auth-Token": apiKey },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) console.warn(`[DocuSeal] Couldn't archive submission ${submissionId}. Status: ${res.status}`);
    return res.ok;
  } catch (err) {
    console.warn(`[DocuSeal] Couldn't archive submission ${submissionId}:`, err);
    return false;
  }
}

/**
 * Downloads the official signed PDF document from DocuSeal API for a completed submission.
 */
export async function downloadDocuSealSignedPdf(
  submissionId: string | number,
): Promise<Buffer | null> {
  const { apiKey, baseUrl } = getDocuSealConfig();
  if (!apiKey) return null;

  try {
    const res = await fetch(`${baseUrl}/submissions/${submissionId}`, {
      headers: {
        "X-Auth-Token": apiKey,
        "Content-Type": "application/json",
      },
    });

    if (!res.ok) {
      console.warn(`[DocuSeal PDF Fetch] Failed to fetch submission ${submissionId}. Status: ${res.status}`);
      return null;
    }

    const data = await res.json();
    const doc = Array.isArray(data.documents) ? data.documents[0] : data.document;
    const pdfUrl = doc?.url || doc?.download_url;

    if (!pdfUrl) {
      console.warn(`[DocuSeal PDF Fetch] No document URL found for submission ${submissionId}.`);
      return null;
    }

    const pdfRes = await fetch(pdfUrl);
    if (!pdfRes.ok) {
      console.warn(`[DocuSeal PDF Fetch] Failed to download PDF binary from ${pdfUrl}. Status: ${pdfRes.status}`);
      return null;
    }

    const arrayBuffer = await pdfRes.arrayBuffer();
    return Buffer.from(arrayBuffer);
  } catch (err) {
    console.error(`[DocuSeal PDF Fetch Error] Error downloading signed PDF for submission ${submissionId}:`, err);
    return null;
  }
}

/**
 * Press (§344): a submission straight from a .docx whose signature fields are DocuSeal text tags
 * (`{{Name;role=Client;type=signature}}`, written by Insert → Signature). DocuSeal turns the tags
 * into fields itself, so there is no field list to send and no PDF to render first. Roles are sent
 * exactly as the document spells them, since DocuSeal matches a submitter to its tags by role.
 * With no API key this answers with mock submitters outside production, and throws
 * `DocuSealNotConfigured` in production, as `createDocuSealSubmission` does.
 */
export async function createDocuSealDocxSubmission(input: {
  title: string;
  docxBase64: string;
  submitters: { role: string; name: string; email: string }[];
}): Promise<DocuSealSubmissionResult> {
  const { apiKey, baseUrl, webhookUrl } = getDocuSealConfig();
  const submitters = input.submitters.map((s) => ({
    role: s.role,
    name: s.name.trim(),
    email: s.email.trim().toLowerCase(),
    send_email: false,
  }));

  if (!apiKey) {
    if (!docuSealMockAllowed()) throw new DocuSealNotConfigured();
    const stamp = Date.now();
    return {
      id: `mock_ds_${stamp}`,
      name: input.title,
      submitters: submitters.map((s, index) => {
        const slug = `ds_slug_${index}_${stamp}`;
        return { id: `sub_${stamp}_${index}`, slug, embed_src: `${baseUrl}/s/${slug}`, role: s.role, email: s.email, name: s.name, status: "pending" };
      }),
    };
  }

  const headers = { "X-Auth-Token": apiKey, "Content-Type": "application/json" };
  const failure = (json: Record<string, unknown> | null, status: number, step: string) =>
    new Error(
      typeof json?.error === "string"
        ? json.error
        : Array.isArray(json?.errors)
          ? (json!.errors as unknown[]).join(", ")
          : `DocuSeal could not ${step} (status ${status}).`,
    );

  const tplRes = await fetch(`${baseUrl}/templates/docx`, {
    method: "POST",
    headers,
    body: JSON.stringify({ name: input.title, documents: [{ name: `${input.title}.docx`, file: input.docxBase64 }] }),
  });
  const tpl = (await tplRes.json().catch(() => null)) as Record<string, unknown> | null;
  if (!tplRes.ok || !tpl?.id) throw failure(tpl, tplRes.status, "read the document's signature fields");

  const subRes = await fetch(`${baseUrl}/submissions`, {
    method: "POST",
    headers,
    body: JSON.stringify({ template_id: tpl.id, send_email: false, submitters, ...(webhookUrl ? { webhook_url: webhookUrl } : {}) }),
  });
  const json = (await subRes.json().catch(() => null)) as unknown;
  if (!subRes.ok) throw failure(json as Record<string, unknown> | null, subRes.status, "create the signing request");

  const raw = (Array.isArray(json) ? json : ((json as { submitters?: unknown[] })?.submitters ?? [json])) as Record<string, unknown>[];
  return {
    id: String((json as { id?: unknown })?.id ?? raw[0]?.submission_id ?? `ds_${Date.now()}`),
    name: input.title,
    submitters: raw.map((sub) => {
      const slug = String(sub.slug ?? sub.id ?? "");
      return {
        id: String(sub.id ?? ""),
        slug,
        embed_src: String(sub.embed_src ?? `${baseUrl}/s/${slug}`),
        role: String(sub.role ?? ""),
        email: String(sub.email ?? ""),
        name: String(sub.name ?? ""),
        status: String(sub.status ?? "pending"),
      };
    }),
  };
}
