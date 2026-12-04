/* adeahub website Worker. Static assets are served by the ASSETS binding; this script runs only for /api/*
   (assets.run_worker_first in wrangler.jsonc), so pages never wait on code.

   POST /api/forms/<intent>  checks the origin, size and rate, drops honeypot hits, verifies Cloudflare Turnstile,
                             validates and cleans every field against src/forms.json, then delivers the submission:
                             to HubSpot's Forms API (portal HS_PORTAL, one HubSpot form per intent), or, for an intent
                             with "delivery": "email" (careers), by deliverApplication: saved in the D1 database
                             CAREERS_DB (CV file in the KV namespace CAREERS_FILES) and emailed through Microsoft Graph
                             from MAIL_FROM to the intent's recipient, CV attached. It never reaches HubSpot.
                             Forms with a file field (careers) may be sent as multipart/form-data: a "payload" part
                             holding the usual JSON body, plus one part per file.
   POST /api/csp-report      receives Content-Security-Policy reports and logs them (Workers Logs).

   Settings (wrangler.jsonc vars; secrets in the dashboard or with `wrangler versions secret put`):
     TURNSTILE_SECRET  secret of the "adeahub website" Turnstile widget; unset = tokens are not verified (logged).
     HS_FORM_<INTENT>  HubSpot form GUID per intent; empty = that form answers 503 "not_configured".
     MS_TENANT_ID, MS_CLIENT_ID  Microsoft Entra tenant id and application (client) id of the "adeahub website mailer"
                       app, which Exchange allows to send as MAIL_FROM only (docs/CAREERS-EMAIL-SETUP.md).
     MS_CLIENT_SECRET  secret: that app's client secret.
     MAIL_FROM         the mailbox emails are sent from (marketing@adeahub.co).
     CAREERS_MAIL_TO   where job applications are sent (careers@adeahub.co).
                       Any of these empty = applications are not emailed (they are still saved).
     CAREERS_DB, CAREERS_FILES  bindings (wrangler.jsonc): the D1 database adeahub-careers and the KV namespace
                       adeahub-careers-files, read by the applications page (src/careers-admin.js). Without them
                       applications are only emailed; with neither, the careers form answers 503 "not_configured".
     CAREERS_ADMIN_URL the applications page; each email links to the saved application there.
     PRODUCTION_HOSTS  hosts whose submissions are real; anywhere else (staging, version previews) they reach
                       HubSpot marked "[TEST: staging]" and without the visitor cookie.
     CONSENT_FORWARD   "hubspot" once the consent properties exist on the HubSpot forms (docs/FORMS-AND-SECURITY.md);
                       anything else = consent is required from the visitor but not written to HubSpot.
     HS_SUBSCRIPTION_NEWSLETTER  HubSpot subscription type id of the newsletter; set = newsletter sign-ups are sent with
                       that subscription opted in (legalConsentOptions), empty = no subscription status is sent.
   Modelled on the entomo website's Worker (same account, separate Worker); see docs/FORMS-AND-SECURITY.md. */
import SCHEMA from "./forms.json";
import { FILE_TYPES, crc32, fileKind, safeFileName, sizeText, base64 } from "./files.js";

const MAX_BODY = 16 * 1024;
const HUBSPOT = "https://api-na2.hsforms.com/submissions/v3/integration/submit/";
const MS_LOGIN = "https://login.microsoftonline.com/";
const MS_GRAPH = "https://graph.microsoft.com/v1.0";
const TURNSTILE_VERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const TEST_PREFIX = "[TEST: staging] ";
const HONEYPOT = "hs_website";
const CONSENT = "website_consent_given";

// C0/C1 controls, zero-width characters, the Unicode line and paragraph separators, bidi overrides
const CONTROL = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u200B-\u200D\uFEFF\u2028\u2029\u202A-\u202E\u2066-\u2069]/g;
const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[A-Za-z]{2,}$/;
const LETTER = /\p{L}/u;
const IP = /^[0-9A-Fa-f:.]{2,45}$/;

function json(status, body, extra) {
  const h = Object.assign({ "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }, extra || {});
  return new Response(JSON.stringify(body), { status, headers: h });
}
function hostList(env) {
  return (env.PRODUCTION_HOSTS || "").split(",").map(s => s.trim().toLowerCase()).filter(Boolean);
}
function clean(value, multiline) {
  // Unicode line/paragraph separators and NEL are line breaks, not junk: keep the break (a space on one-line fields)
  let v = String(value == null ? "" : value).normalize("NFC").replace(/[\u2028\u2029\u0085]/g, "\n").replace(CONTROL, "");
  if (multiline) {
    v = v.replace(/\r\n?/g, "\n").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n");
    return v.split("\n").map(l => l.trim()).join("\n").trim();
  }
  return v.replace(/\s+/g, " ").trim();
}
function validateOne(name, raw) {
  const rule = SCHEMA.fields[name];
  const multi = rule.kind === "enum-multi";
  const values = Array.isArray(raw) ? raw : [raw];
  if (!multi && values.length > 1) return { error: "one value expected" };
  if (values.length > 20) return { error: "too many values" };
  const out = [];
  for (const r of values) {
    if (r !== null && typeof r === "object") return { error: "is not valid" };
    let v = clean(r, rule.kind === "multiline");
    if (!v) continue;
    if (rule.max && v.length > rule.max) return { error: "must be " + rule.max + " characters or fewer" };
    switch (rule.kind) {
      case "name":
      case "text":
        if (!LETTER.test(v)) return { error: "must contain letters" };
        if (/[<>]/.test(v) || /:\/\//.test(v)) return { error: "contains characters that are not allowed" };
        break;
      case "email":
        if (!EMAIL.test(v)) return { error: "is not a valid email address" };
        break;
      case "multiline":
        if ((v.match(/https?:\/\//gi) || []).length > 3) return { error: "contains too many links" };
        if (/[<>]/.test(v)) return { error: "contains characters that are not allowed" };
        break;
      case "phone":
        if (!/^\+?[0-9()\-.\s]{6,30}$/.test(v) || (v.match(/[0-9]/g) || []).length < 6) return { error: "is not a valid phone number" };
        break;
      case "url": {
        // people paste "linkedin.com/in/name": complete it, then insist on a plain web address
        if (/[<>"'\s]/.test(v)) return { error: "is not a valid link" };
        let u; try { u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(v) ? v : "https://" + v); } catch (e) { return { error: "is not a valid link" }; }
        if (u.protocol !== "https:" && u.protocol !== "http:") return { error: "is not a valid link" };
        if (u.username || u.password || !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(u.hostname)) return { error: "is not a valid link" };
        v = u.href;
        break;
      }
      case "enum":
      case "enum-multi":
        if (!(SCHEMA.options[name] || []).includes(v)) return { error: "is not one of the offered options" };
        break;
    }
    if (!out.includes(v)) out.push(v);
  }
  return { value: multi ? out.join(";") : (out[0] || "") };
}
function validate(intent, fields) {
  const spec = SCHEMA.intents[intent], errors = [], cleaned = {};
  const allowed = new Set([...spec.required, ...spec.optional]);
  let consent = false;
  for (const name of Object.keys(fields)) {
    if (name === HONEYPOT) continue;
    if (name === CONSENT) { consent = fields[name] === "true"; continue; }
    if (!allowed.has(name)) { errors.push({ field: name, reason: "is not a field on this form" }); continue; }
    const r = validateOne(name, fields[name]);
    if (r.error) errors.push({ field: name, reason: r.error });
    else if (r.value) cleaned[name] = r.value;
  }
  for (const name of spec.required) if (!cleaned[name] && !errors.some(e => e.field === name)) errors.push({ field: name, reason: "is required" });
  if (spec.consent && !consent) errors.push({ field: CONSENT, reason: "please tick the consent box" });
  return { errors, cleaned };
}
async function turnstileOk(env, token, ip, hostname) {
  if (!env.TURNSTILE_SECRET) { console.log("turnstile: not configured, skipping"); return true; }
  if (!token || typeof token !== "string" || token.length > 2048) return false;
  const body = new URLSearchParams({ secret: env.TURNSTILE_SECRET, response: token });
  if (ip) body.set("remoteip", ip);
  try {
    const r = await fetch(TURNSTILE_VERIFY, { method: "POST", body, signal: AbortSignal.timeout(8000) });
    const d = await r.json();
    if (!d.success) { console.log("turnstile: rejected", JSON.stringify(d["error-codes"] || [])); return false; }
    // a token only counts on the address it was solved on, so one earned on adeahub.co can't be replayed against
    // another copy of the site (workers.dev, staging) that sits outside the zone's firewall rules.
    // Cloudflare's public test secrets (1x000..., 2x000..., 3x000...) answer with a dummy hostname, so they are exempt.
    if (hostname && d.hostname && d.hostname !== hostname && !/^[123]x0{20,}/.test(env.TURNSTILE_SECRET)) {
      console.log("turnstile: hostname mismatch", d.hostname, hostname); return false;
    }
    return true;
  } catch (e) { console.log("turnstile: verify failed", String(e)); return false; }
}
// ---- email delivery (careers): Microsoft Graph, app-only. The app has no tenant-wide permission in Entra ID; Exchange
// RBAC for Applications lets it send as MAIL_FROM and nothing else (docs/CAREERS-EMAIL-SETUP.md).
let graphToken = null;   // { value, expires }, reused while this isolate lives
function mailConfigured(env, spec) {
  return !!(env.MS_TENANT_ID && env.MS_CLIENT_ID && env.MS_CLIENT_SECRET && env.MAIL_FROM && spec.email && env[spec.email.toVar]);
}
async function graphAccessToken(env) {
  if (graphToken && graphToken.expires > Date.now() + 60000) return graphToken.value;
  const body = new URLSearchParams({ client_id: env.MS_CLIENT_ID, client_secret: env.MS_CLIENT_SECRET,
                                     scope: "https://graph.microsoft.com/.default", grant_type: "client_credentials" });
  const r = await fetch((env.MS_LOGIN_URL || MS_LOGIN) + encodeURIComponent(env.MS_TENANT_ID) + "/oauth2/v2.0/token",
                        { method: "POST", body, signal: AbortSignal.timeout(10000) });
  let d = {}; try { d = await r.json(); } catch (e) {}
  if (!r.ok || !d.access_token) {   // e.g. 401 invalid_client = the client secret expired or was replaced
    console.log("mail: token rejected", r.status, d.error || "", (d.error_codes || []).join(","));
    return "";
  }
  graphToken = { value: d.access_token, expires: Date.now() + (Number(d.expires_in) || 3000) * 1000 };
  return graphToken.value;
}
// Plain text, one labelled line per answer, then the free text and how it was sent. Plain text keeps anything the
// applicant typed from being rendered as HTML in the recipient's mail client.
function emailText(spec, cleaned, files, meta) {
  const m = spec.email, out = [m.title, ""];
  for (const [label, name] of m.lines) if (cleaned[name]) out.push(label + ": " + cleaned[name]);
  for (const f of files) out.push(spec.files[f.field].label + ": " + f.name + " (" + sizeText(f.size) + "), attached");
  if (cleaned[m.body[1]]) out.push("", m.body[0] + ":", cleaned[m.body[1]]);
  out.push("", "--", "Sent from " + meta.pageUri + " on " + meta.when + " UTC.");
  if (spec.consent) out.push("The applicant ticked the consent box: \"" + meta.consentText + "\" (version " + meta.consentVersion + ").");
  if (meta.id && /^https:\/\//.test(meta.adminUrl || "")) out.push("Saved with the other applications: " + meta.adminUrl.replace(/\/+$/, "") + "/a/" + meta.id);
  out.push("Reply to this email to answer the applicant. The links above were typed by the applicant: check them before opening.");
  return out.join("\n");
}
// true = Graph accepted the email, false = it did not (logged)
async function sendApplicationEmail(env, intent, spec, cleaned, files, meta, production) {
  let token = "";
  try { token = await graphAccessToken(env); } catch (e) { console.log("mail: sign-in unreachable", String(e)); }
  if (!token) return false;
  const name = [cleaned.firstname, cleaned.lastname].filter(Boolean).join(" ");
  const subject = (production ? "" : TEST_PREFIX) + spec.email.subject + ": " + name + (cleaned.job_area ? " (" + cleaned.job_area + ")" : "");
  const message = {
    subject: subject.slice(0, 250),
    body: { contentType: "Text", content: emailText(spec, cleaned, files, meta) },
    toRecipients: [{ emailAddress: { address: env[spec.email.toVar] } }],
    replyTo: [{ emailAddress: { address: cleaned.email, name } }]
  };
  // files are at most 3,000,000 bytes (src/forms.json), so the request stays under Graph's 4 MB limit for sendMail
  if (files.length) message.attachments = files.map(f => ({ "@odata.type": "#microsoft.graph.fileAttachment", name: f.name, contentType: f.type, contentBytes: base64(f.bytes) }));
  let r;
  try {   // no copy in MAIL_FROM's Sent Items: the application lives in the recipient's mailbox (and the database)
    r = await fetch((env.MS_GRAPH_URL || MS_GRAPH) + "/users/" + encodeURIComponent(env.MAIL_FROM) + "/sendMail", {
      method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify({ message, saveToSentItems: false }), signal: AbortSignal.timeout(15000)
    });
  } catch (e) { console.log("mail: graph unreachable", String(e)); return false; }
  if (r.status === 202 || r.ok) { console.log("mail: sent", intent); return true; }
  let detail = {}; try { detail = await r.json(); } catch (e) {}
  if (r.status === 401) graphToken = null;
  // 403 ErrorAccessDenied = Exchange has not (yet) allowed the app to send as MAIL_FROM; changes take up to 2 hours
  console.log("mail: rejected", intent, r.status, (detail.error && detail.error.code) || "");
  return false;
}

// ---- saving applications (careers): one row in D1, the CV file in KV under cv/<id>. Read by src/careers-admin.js.
function storeConfigured(env, spec) { return !!(spec.store && env.CAREERS_DB && env.CAREERS_FILES); }
async function storeApplication(env, id, cleaned, files, meta, production) {
  const cv = files[0] || null;   // the form has one file field
  try {
    if (cv) await env.CAREERS_FILES.put("cv/" + id, cv.bytes, { metadata: { name: cv.name, type: cv.type, size: cv.size } });
    await env.CAREERS_DB.prepare(
      "INSERT INTO applications (id, received_at, test, name, email, job_area, fields, cv_name, cv_type, cv_size, cv_crc32, page_uri, consent_text, consent_version, email_status) " +
      "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')"
    ).bind(id, meta.iso, production ? 0 : 1, [cleaned.firstname, cleaned.lastname].filter(Boolean).join(" "), cleaned.email || "",
           cleaned.job_area || null, JSON.stringify(cleaned), cv ? cv.name : null, cv ? cv.type : null, cv ? cv.size : null,
           cv ? cv.crc : null, meta.pageUri, meta.consentText || null, meta.consentVersion || null).run();
    console.log("careers: saved", id, cv ? "with " + cv.type : "without a file");
    return true;
  } catch (e) {
    console.log("careers: save failed", String(e));
    if (cv) { try { await env.CAREERS_FILES.delete("cv/" + id); } catch (x) {} }
    return false;
  }
}
// Saved first, so an application is never lost to a mail failure; then emailed. The applicant sees success when
// either worked. The applications page shows whether the email went (email_status).
async function deliverApplication(env, intent, spec, cleaned, files, meta, production) {
  const storeOn = storeConfigured(env, spec), mailOn = mailConfigured(env, spec);
  if (!storeOn && !mailOn) { console.log("careers: neither saving nor mail is configured"); return json(503, { ok: false, code: "not_configured" }); }
  const id = crypto.randomUUID();
  const stored = storeOn ? await storeApplication(env, id, cleaned, files, meta, production) : false;
  const mailed = mailOn ? await sendApplicationEmail(env, intent, spec, cleaned, files, Object.assign({ id: stored ? id : "", adminUrl: env.CAREERS_ADMIN_URL }, meta), production) : null;
  if (stored) {
    try { await env.CAREERS_DB.prepare("UPDATE applications SET email_status = ? WHERE id = ?").bind(mailed === null ? "off" : mailed ? "sent" : "failed", id).run(); }
    catch (e) { console.log("careers: status update failed", String(e)); }
  }
  if (stored || mailed) return json(200, { ok: true });
  return json(502, { ok: false, code: mailOn ? "mail" : "store" });
}
// a file part of a multipart post, checked against its rule in src/forms.json ("files")
async function checkFile(rule, file) {
  if (!file || typeof file === "string" || typeof file.arrayBuffer !== "function") return { error: "is not a file" };
  if (!file.size) return { error: "is empty" };
  if (file.size > rule.maxBytes) return { error: "must be " + sizeText(rule.maxBytes) + " or smaller" };
  const bytes = new Uint8Array(await file.arrayBuffer());
  const t = fileKind(bytes, rule.types);
  if (!t) return { error: "must be a " + rule.types.map(k => FILE_TYPES[k].label).join(" or ") + " file" };
  if (t.error) return { error: t.error };
  return { bytes, type: FILE_TYPES[t.kind].mime, name: safeFileName(file.name, FILE_TYPES[t.kind].ext, "CV"), size: bytes.length, crc: crc32(bytes) };
}

function cookieValue(request, name) {
  const m = (request.headers.get("Cookie") || "").match("(?:^|; )" + name + "=([^;]*)");
  try { return m ? decodeURIComponent(m[1]) : ""; } catch (e) { return ""; }
}

async function handleForm(request, env, url, intent) {
  if (request.method !== "POST") return json(405, { ok: false, code: "method" }, { Allow: "POST" });
  if (!Object.prototype.hasOwnProperty.call(SCHEMA.intents, intent)) return json(404, { ok: false, code: "intent" });
  const production = hostList(env).includes(url.hostname);
  // same-origin browser posts only: the Origin header must be this address (or https:// on a production host),
  // and Sec-Fetch-Site, when the browser sends it, must say same-origin
  const origin = request.headers.get("Origin"), sfs = request.headers.get("Sec-Fetch-Site");
  const origins = [url.origin, ...hostList(env).map(h => "https://" + h)];
  if (!origins.includes(origin) || (sfs && sfs !== "same-origin")) return json(403, { ok: false, code: "origin" });
  const spec = SCHEMA.intents[intent], fileRules = spec.files || {};
  // JSON, or multipart/form-data for a form with a file field (a "payload" part with the JSON, one part per file)
  const ctype = (request.headers.get("Content-Type") || "").toLowerCase();
  const multipart = ctype.startsWith("multipart/form-data");
  if (!ctype.startsWith("application/json") && !(multipart && Object.keys(fileRules).length)) return json(415, { ok: false, code: "content_type" });
  const maxLen = multipart ? MAX_BODY + Object.values(fileRules).reduce((s, r) => s + r.maxBytes, 0) + 16 * 1024 : MAX_BODY;
  const len = Number(request.headers.get("Content-Length") || 0);
  if (len > maxLen) return json(413, { ok: false, code: "too_large" });
  if (multipart && !len) return json(411, { ok: false, code: "length_required" });
  const ip = request.headers.get("CF-Connecting-IP") || "";
  // soft guard: the counters are per Cloudflare machine; Turnstile (a fresh token per post) is the real one
  if (env.RL_GLOBAL && !(await env.RL_GLOBAL.limit({ key: "forms" })).success) return json(429, { ok: false, code: "rate_limited", retryAfter: 60 }, { "Retry-After": "60" });
  if (env.RL_INTENT && !(await env.RL_INTENT.limit({ key: intent + ":" + ip })).success) return json(429, { ok: false, code: "rate_limited", retryAfter: 60 }, { "Retry-After": "60" });
  let text = "";
  const uploads = {};
  if (multipart) {
    let form; try { form = await request.formData(); } catch (e) { return json(400, { ok: false, code: "multipart" }); }
    for (const [key, value] of form.entries()) {
      if (key === "payload") continue;
      if (!fileRules[key] || typeof value === "string" || uploads[key]) return json(400, { ok: false, code: "validation", errors: [{ field: key, reason: "is not a file field on this form" }] });
      uploads[key] = value;
    }
    text = form.get("payload");
    if (typeof text !== "string") return json(400, { ok: false, code: "json" });
  } else {
    text = await request.text();
  }
  if (text.length > MAX_BODY) return json(413, { ok: false, code: "too_large" });
  let body; try { body = JSON.parse(text); } catch (e) { return json(400, { ok: false, code: "json" }); }
  if (!body || typeof body !== "object") return json(400, { ok: false, code: "json" });
  const fields = body.fields && typeof body.fields === "object" && !Array.isArray(body.fields) ? body.fields : {};
  if (fields[HONEYPOT]) { console.log("honeypot: dropped", intent); return json(200, { ok: true }); }
  if (!(await turnstileOk(env, body.turnstile, ip, url.hostname))) return json(403, { ok: false, code: "turnstile" });
  const { errors, cleaned } = validate(intent, fields);
  if (errors.length) return json(400, { ok: false, code: "validation", errors });
  const files = [];
  for (const [name, file] of Object.entries(uploads)) {
    if (!file.size && !file.name) continue;   // an empty file input
    const r = await checkFile(fileRules[name], file);
    if (r.error) return json(400, { ok: false, code: "validation", errors: [{ field: name, reason: r.error }] });
    files.push(Object.assign({ field: name }, r));
  }

  const page = body.page && typeof body.page === "object" ? body.page : {};
  const pageUri = typeof page.uri === "string" && page.uri.startsWith(origin + "/") ? page.uri.split("#")[0].slice(0, 500) : origin + "/";
  if (spec.delivery === "email") {
    const iso = new Date().toISOString();
    return deliverApplication(env, intent, spec, cleaned, files,
      { pageUri, iso, when: iso.replace("T", " ").slice(0, 16), consentText: env.CONSENT_TEXT || "", consentVersion: env.CONSENT_TEXT_VERSION || "" }, production);
  }
  const guid = env[spec.hubspotVar];
  if (!guid || !env.HS_PORTAL) { console.log("hubspot: form not configured", intent); return json(503, { ok: false, code: "not_configured" }); }
  const pageName = (production ? "" : TEST_PREFIX) + clean(page.title || "").slice(0, 200);
  const hsFields = Object.entries(cleaned).map(([name, value]) => ({ objectTypeId: "0-1", name, value }));
  const payload = { submittedAt: Date.now(), fields: hsFields, context: { pageUri, pageName } };
  const hutk = production ? cookieValue(request, "hubspotutk") : "";
  if (hutk && /^[0-9a-f]{32}$/.test(hutk)) payload.context.hutk = hutk;
  if (IP.test(ip)) payload.context.ipAddress = ip;
  // newsletter sign-ups opt in to HubSpot's newsletter subscription type once its id is set (docs/FORMS-AND-SECURITY.md)
  const subId = intent === "subscribe" && /^\d+$/.test(env.HS_SUBSCRIPTION_NEWSLETTER || "") ? Number(env.HS_SUBSCRIPTION_NEWSLETTER) : 0;
  if (SCHEMA.intents[intent].consent && env.CONSENT_FORWARD === "hubspot") {
    hsFields.push({ objectTypeId: "0-1", name: CONSENT, value: "true" });
    hsFields.push({ objectTypeId: "0-1", name: "website_consent_text_version", value: env.CONSENT_TEXT_VERSION || "" });
    hsFields.push({ objectTypeId: "0-1", name: "website_consent_timestamp", value: new Date().toISOString() });
  }
  if (SCHEMA.intents[intent].consent && (env.CONSENT_FORWARD === "hubspot" || subId)) {
    const communications = subId ? [{ value: true, subscriptionTypeId: subId, text: env.CONSENT_TEXT || "" }] : [];
    payload.legalConsentOptions = { consent: { consentToProcess: true, text: env.CONSENT_TEXT || "", communications } };
  }
  let r;
  try {
    r = await fetch((env.HS_SUBMIT_URL || HUBSPOT) + env.HS_PORTAL + "/" + guid, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload), signal: AbortSignal.timeout(10000)
    });
  } catch (e) { console.log("hubspot: unreachable", String(e)); return json(502, { ok: false, code: "hubspot" }); }
  if (r.ok) return json(200, { ok: true });
  let detail = {}; try { detail = await r.json(); } catch (e) {}
  console.log("hubspot: rejected", intent, r.status, JSON.stringify(detail).slice(0, 500));
  if (r.status >= 400 && r.status < 500) return json(400, { ok: false, code: "upstream", errors: (detail.errors || []).map(e => ({ field: "", reason: e.errorType || "rejected" })) });
  return json(502, { ok: false, code: "hubspot" });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      const m = url.pathname.match(/^\/api\/forms\/([a-z_]{1,32})\/?$/);
      if (m) {
        const res = await handleForm(request, env, url, m[1]);
        // on staging and version previews only: which guards this deployment actually has
        if (!hostList(env).includes(url.hostname)) {
          res.headers.set("X-Adeahub-Guards", "ratelimit=" + (env.RL_INTENT && env.RL_GLOBAL ? "on" : "off") + "; turnstile=" + (env.TURNSTILE_SECRET ? "on" : "off") + "; consent-forward=" + (env.CONSENT_FORWARD || "off") + "; careers-mail=" + (mailConfigured(env, SCHEMA.intents.careers) ? "on" : "off") + "; careers-store=" + (storeConfigured(env, SCHEMA.intents.careers) ? "on" : "off"));
        }
        return res;
      }
      if (url.pathname === "/api/csp-report") {
        if (request.method !== "POST") return json(405, { ok: false }, { Allow: "POST" });
        const t = await request.text();
        console.log("csp-report", t.slice(0, 2000));
        return new Response(null, { status: 204 });
      }
      return json(404, { ok: false, code: "not_found" });
    }
    return env.ASSETS.fetch(request);
  }
};
