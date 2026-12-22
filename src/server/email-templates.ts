/**
 * HTML Email Templates for Gitwork E-Signatures.
 *
 * 1. renderSignatureRequestEmailHtml: Initial request email sent to client/signatory.
 * 2. renderLinkExpiredEmailHtml: Notification/re-issue email sent when a link expires.
 */

import { GITWORK } from "@/lib/gitwork";
import type { WorkspaceIdentity } from "@/lib/workspace-identity";
import { brandScale } from "@/lib/brand-scale";
import { docAccentHex, type DocTheme } from "@/lib/doc-theme";

/**
 * The business an e-sign email is from (CLAUDE.md §271). Gitwork's is the exact text these
 * templates carried before, so a Gitwork email is byte-for-byte what it was.
 */
export interface EmailBrand {
  /** Shown as the logo alt, the sign-off line and in the request email's title. */
  name: string;
  /** The small print at the foot of the email. Trusted HTML: build it with emailBrandFor. */
  footerHtml: string;
  /** The round mark at the top. Null leaves it out. Gitwork's is the inline `cid:` image smtp.ts attaches. */
  logoUrl: string | null;
  /**
   * `#RRGGBB` in place of the house violet (§423): the eyebrow and the button. Already darkened
   * so white text on the button passes AA. Never set for Gitwork.
   */
  accentHex?: string;
}

/** The house violet, swapped for a business's own accent when its brand carries one (§423). */
const HOUSE_ACCENT = "#6B52FF";

function withAccent(brand: EmailBrand, html: string): string {
  return brand.accentHex ? html.split(HOUSE_ACCENT).join(brand.accentHex) : html;
}

export const GITWORK_EMAIL_BRAND: EmailBrand = Object.freeze({
  name: "Gitwork",
  logoUrl: "cid:gitwork-logo",
  footerHtml: `Gitwork Group Ltd · Company no. ${GITWORK.companyNumber} · VAT no. ${GITWORK.vatNumber}<br>3rd Floor, Anchorage One, Anchorage Quay, Salford Quays, Manchester M50 3YJ<br><a href="https://gitwork.co.uk" style="color:#6B6B6B;text-decoration:none;">gitwork.co.uk</a>`,
});

/**
 * The email brand for a workspace. Gitwork gets GITWORK_EMAIL_BRAND itself. Any other business
 * gets its own name and only the legal details it has filled in, never Gitwork's.
 */
export function emailBrandFor(identity: WorkspaceIdentity, origin?: string, theme?: DocTheme | null): EmailBrand {
  if (identity.isGitwork) return GITWORK_EMAIL_BRAND;
  const legal = identity.legal;
  const firstLine = [
    legal.legalName,
    legal.companyNumber ? `Company no. ${legal.companyNumber}` : "",
    legal.vatNumber ? `VAT no. ${legal.vatNumber}` : "",
  ]
    .filter(Boolean)
    .map(escapeHtml)
    .join(" · ");
  const lines: string[] = [];
  if (firstLine) lines.push(firstLine);
  if (legal.address) lines.push(escapeHtml(legal.address));
  if (identity.emailFooter) {
    for (const line of identity.emailFooter.split(/\r?\n/)) {
      if (line.trim()) lines.push(escapeHtml(line));
    }
  }
  if (legal.url && /^https?:\/\//i.test(legal.url)) {
    lines.push(
      `<a href="${escapeHtml(legal.url)}" style="color:#6B6B6B;text-decoration:none;">${escapeHtml(legal.website || legal.url)}</a>`,
    );
  }
  // The document's primary colour, else the accent (§423), clamped so the white button text reads.
  const accent = docAccentHex(identity, theme ?? null);
  const accentHex = accent ? brandScale(accent)?.light["--brand-700"] : undefined;
  return {
    name: identity.companyName,
    footerHtml: lines.join("<br>"),
    logoUrl: emailImageUrl(identity.markUrl ?? identity.logoLightUrl, origin),
    ...(accentHex ? { accentHex } : {}),
  };
}

/**
 * Mail clients load only absolute http(s) images, and most refuse `data:` ones, so a site path
 * is made absolute against the app's origin and anything else is left out.
 */
function emailImageUrl(url: string | null, origin?: string): string | null {
  if (!url) return null;
  if (/^https:\/\//i.test(url)) return url;
  if (url.startsWith("/") && !url.startsWith("//") && origin && /^https?:\/\//i.test(origin)) {
    return `${origin.replace(/\/$/, "")}${url}`;
  }
  return null;
}

export interface SignatureRequestEmailParams {
  /** Whose email this is (§271). Omitted means Gitwork, exactly as before. */
  brand?: EmailBrand;
  documentTitle: string;
  clientFirstName: string;
  signingUrl: string;
  senderName: string;
  expiresAtFormatted?: string;
  logoUrl?: string;
}

export interface LinkExpiredEmailParams {
  /** Whose email this is (§271). Omitted means Gitwork, exactly as before. */
  brand?: EmailBrand;
  documentTitle: string;
  clientFirstName: string;
  reissueUrl: string;
  senderName?: string;
  logoUrl?: string;
}


/**
 * Renders the Signature Request HTML email template.
 */
export function renderSignatureRequestEmailHtml(params: SignatureRequestEmailParams): string {
  const {
    documentTitle,
    clientFirstName,
    signingUrl,
    senderName,
    expiresAtFormatted = "30 days from send",
    brand = GITWORK_EMAIL_BRAND,
    logoUrl = brand.logoUrl ?? "",
  } = params;

  return withAccent(brand, `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<meta name="color-scheme" content="light only">
<meta name="supported-color-schemes" content="light only">
<title>${escapeHtml(documentTitle)} for signature, from ${escapeHtml(brand.name)}</title>
<!--[if !mso]><!--><link href="https://fonts.googleapis.com/css2?family=Fraunces:ital,opsz,wght@0,9..144,700&amp;family=Inter:wght@300;400;500;600&amp;family=JetBrains+Mono:wght@400;600&amp;family=Playfair+Display:ital@1&amp;display=swap" rel="stylesheet"><!--<![endif]-->
<!--[if mso]><style>body,table,td,p,a,h1{font-family:Arial,Helvetica,sans-serif !important;}</style><![endif]-->
<style>a[x-apple-data-detectors]{color:inherit !important;text-decoration:none !important;}</style>
</head>
<body bgcolor="#F2EDE4" style="margin:0;padding:0;width:100%;background-color:#F2EDE4;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#F2EDE4" style="background-color:#F2EDE4;margin:0;padding:0;">
<tbody><tr><td align="center" style="padding:38px 16px;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;font-size:1px;line-height:1px;color:#F2EDE4;">Two minutes, any device, no account needed.</div>
<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" bgcolor="#FFFFFF" style="width:600px;max-width:600px;background-color:#FFFFFF;border:1px solid #EAE5DC;border-radius:6px;">
<tbody><tr><td style="padding:32px 36px 0 36px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tbody><tr>
${logoUrl ? `<td valign="middle" style="width:46px;"><img src="${logoUrl}" width="42" height="42" alt="${escapeHtml(brand.name)}" style="display:block;width:42px;height:42px;border:0;border-radius:50%;"></td>` : ""}
<td valign="middle" align="right"></td>
</tr></tbody></table></td></tr>
<tr><td style="padding:30px 36px 8px 36px;">
<p style="margin:0 0 14px 0;font-family:'JetBrains Mono', Menlo, Consolas, 'Courier New', monospace;font-size:11px;font-weight:600;letter-spacing:1.6px;text-transform:uppercase;color:#6B52FF;">Signature requested</p>
<h1 style="margin:0 0 20px 0;font-family:'Fraunces', Georgia, 'Times New Roman', serif;font-size:31px;font-weight:700;line-height:1.16;letter-spacing:-0.4px;color:#0C0C18;">${escapeHtml(documentTitle)} is<br>ready to sign.</h1>
<p style="margin:0px 0 18px 0;font-family:'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif;font-size:16px;line-height:1.62;color:#1A1A1E;">Hi ${escapeHtml(clientFirstName)},</p>
<p style="margin:0px 0 18px 0;font-family:'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif;font-size:16px;line-height:1.62;color:#1A1A1E;">Everything we agreed is in here. Two minutes on any device, no account needed.</p>
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 20px 0;">
<tbody><tr><td align="center" bgcolor="#6B52FF" style="border-radius:4px;">
<a href="${signingUrl}" style="display:inline-block;padding:17px 34px;font-family:'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif;font-size:15px;font-weight:600;letter-spacing:0.2px;color:#FFFFFF;text-decoration:none;border-radius:4px;">Review and sign</a>
</td></tr></tbody></table>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#EAE5DC" style="border-radius:4px;margin:6px 0 22px 0;">
<tbody><tr><td style="padding:18px 20px 11px 20px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tbody><tr><td style="padding:0 0 7px 0;font-family:'JetBrains Mono', Menlo, Consolas, 'Courier New', monospace;font-size:11px;letter-spacing:1.1px;text-transform:uppercase;color:#6B6B6B;width:118px;">Document</td><td style="padding:0 0 7px 0;font-family:'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif;font-size:14px;color:#1A1A1E;font-weight:500;">${escapeHtml(documentTitle)}</td></tr><tr><td style="padding:0 0 7px 0;font-family:'JetBrains Mono', Menlo, Consolas, 'Courier New', monospace;font-size:11px;letter-spacing:1.1px;text-transform:uppercase;color:#6B6B6B;width:118px;">Sent by</td><td style="padding:0 0 7px 0;font-family:'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif;font-size:14px;color:#1A1A1E;font-weight:500;">${escapeHtml(senderName)}</td></tr><tr><td style="padding:0 0 7px 0;font-family:'JetBrains Mono', Menlo, Consolas, 'Courier New', monospace;font-size:11px;letter-spacing:1.1px;text-transform:uppercase;color:#6B6B6B;width:118px;">Expires</td><td style="padding:0 0 7px 0;font-family:'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif;font-size:14px;color:#1A1A1E;font-weight:500;">${escapeHtml(expiresAtFormatted)}</td></tr></tbody></table></td></tr></tbody></table>
<p style="margin:0px 0 18px 0;font-family:'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif;font-size:16px;line-height:1.62;color:#1A1A1E;">You get a signed PDF copy the moment everyone has signed.</p>
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:26px 0 0 0;"><tbody><tr><td><p style="margin:0;font-family:'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif;font-size:16px;line-height:1.5;color:#1A1A1E;font-weight:600;">${escapeHtml(senderName)}</p><p style="margin:2px 0 0 0;font-family:'JetBrains Mono', Menlo, Consolas, 'Courier New', monospace;font-size:11px;letter-spacing:1.3px;text-transform:uppercase;color:#6B6B6B;">${escapeHtml(brand.name)}</p></td></tr></tbody></table>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-top:1px solid #EAE5DC;margin:28px 0 0 0;"><tbody><tr><td style="padding:18px 0 0 0;"><p style="margin:0;font-family:'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif;font-size:14px;line-height:1.6;color:#6B6B6B;">Anything in it you want changed, reply to this email and we will sort it. Do not sign something you are not happy with.</p></td></tr></tbody></table>
</td></tr>
<tr><td style="padding:0 36px 34px 36px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-top:1px solid #EAE5DC;">
<tbody><tr><td style="padding:20px 0 0 0;font-family:'JetBrains Mono', Menlo, Consolas, 'Courier New', monospace;font-size:10px;line-height:1.9;letter-spacing:0.4px;color:#6B6B6B;">${brand.footerHtml}</td></tr>
</tbody></table></td></tr>
</tbody></table>
</td></tr></tbody></table>
</body></html>`);
}

/**
 * Renders the Link Expired HTML email template.
 */
export function renderLinkExpiredEmailHtml(params: LinkExpiredEmailParams): string {
  const {
    documentTitle,
    clientFirstName,
    reissueUrl,
    senderName = "Harry",
    brand = GITWORK_EMAIL_BRAND,
    logoUrl = brand.logoUrl ?? "",
  } = params;

  return withAccent(brand, `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<meta name="color-scheme" content="light only">
<meta name="supported-color-schemes" content="light only">
<title>${escapeHtml(documentTitle)} has expired</title>
<!--[if !mso]><!--><link href="https://fonts.googleapis.com/css2?family=Fraunces:ital,opsz,wght@0,9..144,700&amp;family=Inter:wght@300;400;500;600&amp;family=JetBrains+Mono:wght@400;600&amp;family=Playfair+Display:ital@1&amp;display=swap" rel="stylesheet"><!--<![endif]-->
<!--[if mso]><style>body,table,td,p,a,h1{font-family:Arial,Helvetica,sans-serif !important;}</style><![endif]-->
<style>a[x-apple-data-detectors]{color:inherit !important;text-decoration:none !important;}</style>
</head>
<body bgcolor="#F2EDE4" style="margin:0;padding:0;width:100%;background-color:#F2EDE4;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#F2EDE4" style="background-color:#F2EDE4;margin:0;padding:0;">
<tbody><tr><td align="center" style="padding:38px 16px;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;font-size:1px;line-height:1px;color:#F2EDE4;">Nothing lost. I can re issue in a minute.</div>
<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" bgcolor="#FFFFFF" style="width:600px;max-width:600px;background-color:#FFFFFF;border:1px solid #EAE5DC;border-radius:6px;">
<tbody><tr><td style="padding:32px 36px 0 36px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tbody><tr>
${logoUrl ? `<td valign="middle" style="width:46px;"><img src="${logoUrl}" width="42" height="42" alt="${escapeHtml(brand.name)}" style="display:block;width:42px;height:42px;border:0;border-radius:50%;"></td>` : ""}
<td valign="middle" align="right"></td>
</tr></tbody></table></td></tr>
<tr><td style="padding:30px 36px 8px 36px;">
<p style="margin:0 0 14px 0;font-family:'JetBrains Mono', Menlo, Consolas, 'Courier New', monospace;font-size:11px;font-weight:600;letter-spacing:1.6px;text-transform:uppercase;color:#6B6B6B;">Link expired</p>
<h1 style="margin:0 0 20px 0;font-family:'Fraunces', Georgia, 'Times New Roman', serif;font-size:31px;font-weight:700;line-height:1.16;letter-spacing:-0.4px;color:#0C0C18;">The signing link<br>has expired.</h1>
<p style="margin:0px 0 18px 0;font-family:'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif;font-size:16px;line-height:1.62;color:#1A1A1E;">Hi ${escapeHtml(clientFirstName)},</p>
<p style="margin:0px 0 18px 0;font-family:'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif;font-size:16px;line-height:1.62;color:#1A1A1E;">Nothing lost. I can re issue ${escapeHtml(documentTitle)} in a minute.</p>
<p style="margin:0px 0 18px 0;font-family:'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif;font-size:16px;line-height:1.62;color:#1A1A1E;">Want it sent again as it stands, or has something changed on your side that we should update first?</p>
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 20px 0;">
<tbody><tr><td align="center" bgcolor="#6B52FF" style="border-radius:4px;">
<a href="${reissueUrl}" style="display:inline-block;padding:17px 34px;font-family:'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif;font-size:15px;font-weight:600;letter-spacing:0.2px;color:#FFFFFF;text-decoration:none;border-radius:4px;">Send it again</a>
</td></tr></tbody></table>
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:26px 0 0 0;"><tbody><tr><td><p style="margin:0;font-family:'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif;font-size:16px;line-height:1.5;color:#1A1A1E;font-weight:600;">${escapeHtml(senderName)}</p><p style="margin:2px 0 0 0;font-family:'JetBrains Mono', Menlo, Consolas, 'Courier New', monospace;font-size:11px;letter-spacing:1.3px;text-transform:uppercase;color:#6B6B6B;">${escapeHtml(brand.name)}</p></td></tr></tbody></table>
</td></tr>
<tr><td style="padding:0 36px 34px 36px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-top:1px solid #EAE5DC;">
<tbody><tr><td style="padding:20px 0 0 0;font-family:'JetBrains Mono', Menlo, Consolas, 'Courier New', monospace;font-size:10px;line-height:1.9;letter-spacing:0.4px;color:#6B6B6B;">${brand.footerHtml}</td></tr>
</tbody></table></td></tr>
</tbody></table>
</td></tr></tbody></table>
</body></html>`);
}

export interface SignedCompletionEmailParams {
  /** Whose email this is (§271). Omitted means Gitwork, exactly as before. */
  brand?: EmailBrand;
  documentTitle: string;
  clientFirstName: string;
  senderName?: string;
  logoUrl?: string;
}

/**
 * Renders the "Signed by everyone" Completion HTML email template (Gitwork Template N4).
 */
export function renderSignedCompletionEmailHtml(params: SignedCompletionEmailParams): string {
  const {
    documentTitle,
    clientFirstName,
    senderName = "Harry Brown",
    brand = GITWORK_EMAIL_BRAND,
    logoUrl = brand.logoUrl ?? "",
  } = params;

  return withAccent(brand, `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<meta name="color-scheme" content="light only">
<meta name="supported-color-schemes" content="light only">
<title>Signed, ${escapeHtml(documentTitle)}</title>
<!--[if !mso]><!--><link href="https://fonts.googleapis.com/css2?family=Fraunces:ital,opsz,wght@0,9..144,700&amp;family=Inter:wght@300;400;500;600&amp;family=JetBrains+Mono:wght@400;600&amp;family=Playfair+Display:ital@1&amp;display=swap" rel="stylesheet"><!--<![endif]-->
<!--[if mso]><style>body,table,td,p,a,h1{font-family:Arial,Helvetica,sans-serif !important;}</style><![endif]-->
<style>a[x-apple-data-detectors]{color:inherit !important;text-decoration:none !important;}</style>
</head>
<body bgcolor="#F2EDE4" style="margin:0;padding:0;width:100%;background-color:#F2EDE4;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#F2EDE4" style="background-color:#F2EDE4;margin:0;padding:0;">
<tbody><tr><td align="center" style="padding:38px 16px;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;font-size:1px;line-height:1px;color:#F2EDE4;">Your copy and the audit log are attached.</div>
<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" bgcolor="#FFFFFF" style="width:600px;max-width:600px;background-color:#FFFFFF;border:1px solid #EAE5DC;border-radius:6px;">
<tbody><tr><td style="padding:32px 36px 0 36px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tbody><tr>
${logoUrl ? `<td valign="middle" style="width:46px;"><img src="${logoUrl}" width="42" height="42" alt="${escapeHtml(brand.name)}" style="display:block;width:42px;height:42px;border:0;border-radius:50%;"></td>` : ""}
<td valign="middle" align="right"></td>
</tr></tbody></table></td></tr>
<tr><td style="padding:30px 36px 8px 36px;">
<p style="margin:0 0 14px 0;font-family:'JetBrains Mono', Menlo, Consolas, 'Courier New', monospace;font-size:11px;font-weight:600;letter-spacing:1.6px;text-transform:uppercase;color:#6B52FF;">Complete</p>
<h1 style="margin:0 0 20px 0;font-family:'Fraunces', Georgia, 'Times New Roman', serif;font-size:31px;font-weight:700;line-height:1.16;letter-spacing:-0.4px;color:#0C0C18;">Signed by everyone.</h1>
<p style="margin:0px 0 18px 0;font-family:'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif;font-size:16px;line-height:1.62;color:#1A1A1E;">Hi ${escapeHtml(clientFirstName)},</p>
<p style="margin:0px 0 18px 0;font-family:'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif;font-size:16px;line-height:1.62;color:#1A1A1E;">${escapeHtml(documentTitle)} is signed by all parties. Your copy is attached, along with the audit log showing who signed, when and from where.</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid #EAE5DC;border-radius:4px;margin:4px 0 22px 0;">
<tbody><tr>
<td valign="middle" style="padding:16px 18px;width:34px;font-family:'JetBrains Mono', Menlo, Consolas, 'Courier New', monospace;font-size:10px;letter-spacing:1px;color:#6B52FF;">PDF</td>
<td valign="middle" style="padding:16px 18px 16px 0;font-family:'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif;font-size:14px;color:#1A1A1E;font-weight:500;">${escapeHtml(documentTitle)}.pdf<br><span style="font-size:13px;color:#6B6B6B;font-weight:400;">Attached, with the signing audit log</span></td>
</tr></tbody></table>
<p style="margin:0px 0 18px 0;font-family:'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif;font-size:16px;line-height:1.62;color:#1A1A1E;">Keep it somewhere safe. You can ask us for a fresh copy at any point.</p>
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:26px 0 0 0;"><tbody><tr><td><p style="margin:0;font-family:'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif;font-size:16px;line-height:1.5;color:#1A1A1E;font-weight:600;">${escapeHtml(senderName)}</p><p style="margin:2px 0 0 0;font-family:'JetBrains Mono', Menlo, Consolas, 'Courier New', monospace;font-size:11px;letter-spacing:1.3px;text-transform:uppercase;color:#6B6B6B;">${escapeHtml(brand.name)}</p></td></tr></tbody></table>
</td></tr>
<tr><td style="padding:0 36px 34px 36px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-top:1px solid #EAE5DC;">
<tbody><tr><td style="padding:20px 0 0 0;font-family:'JetBrains Mono', Menlo, Consolas, 'Courier New', monospace;font-size:10px;line-height:1.9;letter-spacing:0.4px;color:#6B6B6B;">${brand.footerHtml}</td></tr>
</tbody></table></td></tr>
</tbody></table>
</td></tr></tbody></table>
</body></html>`);
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
