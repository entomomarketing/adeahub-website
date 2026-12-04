/* The applications page: Worker "adeahub-careers-admin" (wrangler.careers-admin.jsonc), separate from the website.
   Lists the job applications sent through the careers page form, shows each one, serves its CV file, exports them
   as an Excel workbook (optionally in a ZIP with every CV), deletes one on request, and once a day deletes what is
   past the retention period. The website Worker (src/worker.js) writes the applications; schema in
   migrations/careers. Guide: docs/JOB-APPLICATIONS.md.

   Who can open it: Cloudflare Access protects this Worker (dashboard: Workers & Pages > adeahub-careers-admin >
   Access > Protect this Worker behind Access, All traffic) and lets in only the people its policy names. The Worker
   checks again on every request: it serves nothing unless Access signed the person in, read from ctx.access (set by
   the platform, never by the visitor) or, failing that, from the Access token (Cf-Access-Jwt-Assertion) verified
   against the team's signing keys (ACCESS_TEAM_DOMAIN, ACCESS_AUD; the local tests use this). With neither, the page
   shows nothing. ACCESS_AUD, when set, must match. ADMIN_EMAILS (optional, comma-separated) narrows it further.

   Routes:  GET /               the list, with search and filters (?q, area, from, to, tests=hide, page)
            GET /a/<id>         one application
            GET /a/<id>/cv      its CV file (download)
            POST /a/<id>/delete delete it and its file
            GET /export.xlsx    the filtered list as an Excel workbook (CV column links to this page)
            GET /export.zip     the same workbook plus a CVs folder; the CV column links to the files in the ZIP
   Every export, CV download and deletion is written to the audit table and Workers Logs. */
import SCHEMA from "./forms.json";
import { crc32, safeFileName, sizeText } from "./files.js";

const SPEC = SCHEMA.intents.careers;
const PAGE_SIZE = 100;
const MAX_EXPORT_ROWS = 5000;
const MAX_ZIP_FILES = 400;          // each CV is one KV read; a Worker invocation may make 1,000
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const STATUS = { sent: ["Sent", "ok"], failed: ["Not sent", "bad"], off: ["Email not set up", "off"], pending: ["Not sent", "bad"] };

// ---------------------------------------------------------------- responses
function esc(s) {
  return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function nonce() { const b = new Uint8Array(16); crypto.getRandomValues(b); return btoa(String.fromCharCode.apply(null, b)); }
function baseHeaders(extra) {
  return Object.assign({
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "X-Frame-Options": "DENY",
    "X-Robots-Tag": "noindex, nofollow",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    "Strict-Transport-Security": "max-age=31536000"
  }, extra || {});
}
function page(status, title, user, content) {
  const n = nonce();
  const body = "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">" +
    "<meta name=\"robots\" content=\"noindex, nofollow\"><title>" + esc(title) + " | adeahub</title><style nonce=\"" + n + "\">" + CSS + "</style></head><body>" +
    "<header class=\"top\"><div class=\"wrap\"><a class=\"brand\" href=\"/\">adeahub<span>Job applications</span></a>" +
    (user ? "<span class=\"who\">Signed in as " + esc(user) + "</span>" : "") + "</div></header>" +
    "<main class=\"wrap\">" + content + "</main></body></html>";
  return new Response(body, { status, headers: baseHeaders({
    "Content-Type": "text/html; charset=utf-8",
    "Content-Security-Policy": "default-src 'none'; style-src 'nonce-" + n + "'; img-src data:; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"
  }) });
}
function message(status, title, text) {
  return page(status, title, "", "<div class=\"msg\"><h1>" + esc(title) + "</h1><p>" + text + "</p></div>");
}
function download(body, type, filename, length) {
  const ascii = filename.replace(/[^\x20-\x7E]/g, "_").replace(/["\\]/g, "_");
  const h = baseHeaders({
    "Content-Type": type,
    "Content-Disposition": "attachment; filename=\"" + ascii + "\"; filename*=UTF-8''" + encodeURIComponent(filename),
    "Content-Security-Policy": "default-src 'none'; sandbox"
  });
  if (length != null) h["Content-Length"] = String(length);
  return new Response(body, { headers: h });
}

// ---------------------------------------------------------------- Cloudflare Access
let accessKeys = null;   // { team, at, keys: Map(kid -> CryptoKey) }
function teamDomain(env) {
  let t = String(env.ACCESS_TEAM_DOMAIN || "").trim().replace(/\/+$/, "");
  if (t && !/^https?:\/\//.test(t)) t = "https://" + t;
  // http only for the local test stand-in (tools/test_forms.py)
  return /^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(t) || /^http:\/\/127\.0\.0\.1:\d+$/.test(t) ? t : "";
}
function b64url(s) {
  const b = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  const out = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i);
  return out;
}
async function keysFor(team, refresh) {
  if (!refresh && accessKeys && accessKeys.team === team && Date.now() - accessKeys.at < 3600000) return accessKeys.keys;
  const r = await fetch(team + "/cdn-cgi/access/certs", { signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error("certs " + r.status);
  const d = await r.json(), keys = new Map();
  for (const k of d.keys || []) {
    if (k.kty !== "RSA" || !k.kid) continue;
    keys.set(k.kid, await crypto.subtle.importKey("jwk", { kty: "RSA", n: k.n, e: k.e, alg: "RS256", ext: true },
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]));
  }
  accessKeys = { team, at: Date.now(), keys };
  return keys;
}
function allowed(env, email) {
  const allow = String(env.ADMIN_EMAILS || "").toLowerCase().split(",").map(s => s.trim()).filter(Boolean);
  return allow.length && !allow.includes(email) ? { problem: "not_allowed" } : { email };
}
// { email } when Cloudflare Access signed this person in; { problem } otherwise
async function signedIn(request, env, ctx) {
  const aud = String(env.ACCESS_AUD || "").trim();
  // Access protects this Worker (Workers & Pages > adeahub-careers-admin > Access): the platform hands over who it is
  if (ctx && ctx.access) {
    const auds = Array.isArray(ctx.access.aud) ? ctx.access.aud : [ctx.access.aud];
    if (aud && !auds.includes(aud)) return { problem: "invalid" };
    let identity = null;
    try { identity = await ctx.access.getIdentity(); } catch (e) { console.log("access: identity unavailable", String(e)); }
    const email = String((identity && identity.email) || "").toLowerCase();
    if (!email) return { problem: "invalid" };   // service tokens carry no email: people only
    return allowed(env, email);
  }
  // otherwise the Access token itself, checked against the team's signing keys (also how the local tests sign in)
  const team = teamDomain(env);
  if (!team || !/^[0-9a-f]{32,128}$/.test(aud)) return { problem: "not_configured" };
  const token = request.headers.get("Cf-Access-Jwt-Assertion") || "";
  const parts = token.split(".");
  if (parts.length !== 3) return { problem: "signed_out" };
  try {
    const head = JSON.parse(new TextDecoder().decode(b64url(parts[0])));
    if (head.alg !== "RS256" || !head.kid) return { problem: "invalid" };
    let key = (await keysFor(team, false)).get(head.kid);
    if (!key) key = (await keysFor(team, true)).get(head.kid);   // Access rotates its keys every six weeks
    if (!key) return { problem: "invalid" };
    const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64url(parts[2]), new TextEncoder().encode(parts[0] + "." + parts[1]));
    if (!ok) return { problem: "invalid" };
    const c = JSON.parse(new TextDecoder().decode(b64url(parts[1])));
    const now = Date.now() / 1000, auds = Array.isArray(c.aud) ? c.aud : [c.aud];
    if (c.iss !== team || !auds.includes(aud) || !(c.exp > now) || (c.nbf && c.nbf > now + 60)) return { problem: "invalid" };
    const email = String(c.email || "").toLowerCase();
    if (!email) return { problem: "invalid" };   // service tokens carry no email: people only
    return allowed(env, email);
  } catch (e) {
    console.log("access: check failed", String(e));
    return { problem: "invalid" };
  }
}

// ---------------------------------------------------------------- data
function filtersFrom(url) {
  const p = url.searchParams, date = v => /^\d{4}-\d{2}-\d{2}$/.test(v || "") ? v : "";
  const area = p.get("area") || "";
  return {
    q: (p.get("q") || "").replace(/\s+/g, " ").trim().slice(0, 40),
    area: (SCHEMA.options.job_area || []).includes(area) ? area : "",
    from: date(p.get("from")), to: date(p.get("to")),
    hideTests: p.get("tests") === "hide",
    page: Math.max(1, Math.min(1000, parseInt(p.get("page") || "1", 10) || 1))
  };
}
function filterQuery(f, extra) {
  const p = new URLSearchParams();
  if (f.q) p.set("q", f.q);
  if (f.area) p.set("area", f.area);
  if (f.from) p.set("from", f.from);
  if (f.to) p.set("to", f.to);
  if (f.hideTests) p.set("tests", "hide");
  for (const [k, v] of Object.entries(extra || {})) p.set(k, v);
  const s = p.toString();
  return s ? "?" + s : "";
}
function where(f) {
  const w = [], args = [];
  if (f.hideTests) w.push("test = 0");
  if (f.area) { w.push("job_area = ?"); args.push(f.area); }
  if (f.from) { w.push("received_at >= ?"); args.push(f.from + "T00:00:00.000Z"); }
  if (f.to) { const d = new Date(f.to + "T00:00:00.000Z"); d.setUTCDate(d.getUTCDate() + 1); w.push("received_at < ?"); args.push(d.toISOString()); }
  if (f.q) {
    let q = f.q, like;
    do { like = "%" + q.replace(/[\\%_]/g, "\\$&") + "%"; q = q.slice(0, -1); } while (new TextEncoder().encode(like).length > 50);
    w.push("(name LIKE ? ESCAPE '\\' OR email LIKE ? ESCAPE '\\' OR fields LIKE ? ESCAPE '\\')");
    args.push(like, like, like);
  }
  return { sql: w.length ? " WHERE " + w.join(" AND ") : "", args };
}
function withFields(row) {
  let f = {};
  try { f = JSON.parse(row.fields || "{}"); } catch (e) {}
  return Object.assign({}, row, { f });
}
async function audit(env, who, action, detail) {
  console.log("audit", action, who, detail || "");
  try { await env.CAREERS_DB.prepare("INSERT INTO audit (at, who, action, detail) VALUES (?, ?, ?, ?)").bind(new Date().toISOString(), who, action, detail || null).run(); }
  catch (e) { console.log("audit: write failed", String(e)); }
}
const WHEN = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
function when(iso) { const d = new Date(iso); return isNaN(d) ? "" : WHEN.format(d).replace(",", "") + " UTC"; }

// ---------------------------------------------------------------- pages
const ICON = {
  download: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V3"/><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/></svg>',
  file: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/></svg>',
  mail: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-10 6L2 7"/></svg>'
};
function testChip(r) { return r.test ? '<span class="chip" title="Sent from the staging site or a preview, not the live website">Test</span>' : ""; }
function statusCell(r) { const s = STATUS[r.email_status] || STATUS.pending; return '<span class="status ' + s[1] + '">' + s[0] + "</span>"; }

async function listPage(env, url, user) {
  const f = filtersFrom(url), w = where(f);
  const [count, rows] = await env.CAREERS_DB.batch([
    env.CAREERS_DB.prepare("SELECT COUNT(*) AS n FROM applications" + w.sql).bind(...w.args),
    env.CAREERS_DB.prepare("SELECT id, received_at, test, name, email, job_area, fields, cv_name, cv_size, email_status FROM applications" + w.sql +
      " ORDER BY received_at DESC LIMIT ? OFFSET ?").bind(...w.args, PAGE_SIZE, (f.page - 1) * PAGE_SIZE)
  ]);
  const total = count.results[0].n, list = rows.results.map(withFields);
  const filtered = !!(f.q || f.area || f.from || f.to || f.hideTests);
  const areas = (SCHEMA.options.job_area || []).map(a => "<option" + (a === f.area ? " selected" : "") + ">" + esc(a) + "</option>").join("");
  let out = "<div class=\"head\"><h1>Job applications</h1><p class=\"sub\">Sent through the form on the careers page, newest first. Times are UTC.</p></div>";
  if (url.searchParams.get("deleted") === "1") out += "<p class=\"notice\" role=\"status\">The application and its CV file were deleted.</p>";
  out += "<form class=\"filters\" method=\"get\" action=\"/\">" +
    "<label class=\"grow\">Search<input type=\"search\" name=\"q\" value=\"" + esc(f.q) + "\" placeholder=\"Name, email or any answer\" maxlength=\"40\"></label>" +
    "<label class=\"area\">Area of interest<select name=\"area\"><option value=\"\">All areas</option>" + areas + "</select></label>" +
    "<label class=\"date\">From<input type=\"date\" name=\"from\" value=\"" + esc(f.from) + "\"></label>" +
    "<label class=\"date\">To<input type=\"date\" name=\"to\" value=\"" + esc(f.to) + "\"></label>" +
    "<label class=\"check\"><input type=\"checkbox\" name=\"tests\" value=\"hide\"" + (f.hideTests ? " checked" : "") + "> Hide test submissions</label>" +
    "<div class=\"filter-actions\"><button class=\"btn\" type=\"submit\">Apply</button>" + (filtered ? "<a class=\"link\" href=\"/\">Clear</a>" : "") + "</div></form>";
  out += "<div class=\"bar\"><p class=\"count\"><strong>" + total.toLocaleString("en-GB") + "</strong> " + (total === 1 ? "application" : "applications") + (filtered ? " match" + (total === 1 ? "es" : "") + " these filters" : "") + "</p>";
  if (total) out += "<div class=\"downloads\"><a class=\"btn\" href=\"/export.xlsx" + filterQuery(f) + "\">" + ICON.download + "Excel</a>" +
    "<a class=\"btn primary\" href=\"/export.zip" + filterQuery(f) + "\">" + ICON.download + "Excel and CVs (.zip)</a></div>";
  out += "</div>";
  if (!list.length) {
    out += "<div class=\"table empty\">" + (filtered ? "No applications match these filters." : "No applications yet. When someone sends the form on the careers page, it appears here.") + "</div>";
    return page(200, "Job applications", user, out);
  }
  out += "<div class=\"table\"><table><thead><tr><th scope=\"col\" class=\"hide-sm\">Received</th><th scope=\"col\">Applicant</th><th scope=\"col\" class=\"hide-sm\">Area of interest</th>" +
    "<th scope=\"col\" class=\"hide-sm\">Based in</th><th scope=\"col\">CV</th><th scope=\"col\" class=\"hide-sm\">Email</th></tr></thead><tbody>";
  for (const r of list) {
    const cv = r.cv_name ? "<a class=\"file-link\" href=\"/a/" + r.id + "/cv\">" + ICON.file + "<span>" + esc(r.cv_name.split(".").pop().toUpperCase()) + ", " + sizeText(r.cv_size || 0) + "</span></a>"
      : r.f.cv_url ? "<span class=\"small\">Link</span>" : "<span class=\"small\">None</span>";
    out += "<tr><td class=\"nowrap hide-sm\">" + esc(when(r.received_at)) + "</td>" +
      "<td class=\"name\"><a href=\"/a/" + r.id + "\">" + esc(r.name) + "</a>" + testChip(r) + "<div class=\"small\">" + esc(r.email) + "</div><div class=\"small show-sm\">" + esc(when(r.received_at)) + (r.job_area ? " &middot; " + esc(r.job_area) : "") + "</div></td>" +
      "<td class=\"hide-sm\">" + esc(r.job_area || "") + "</td><td class=\"hide-sm\">" + esc(r.f.region || "") + "</td><td>" + cv + "</td><td class=\"hide-sm\">" + statusCell(r) + "</td></tr>";
  }
  out += "</tbody></table></div>";
  const pages = Math.ceil(total / PAGE_SIZE);
  if (pages > 1) {
    out += "<nav class=\"pager\" aria-label=\"Pages\"><span class=\"small\">Page " + f.page + " of " + pages + "</span>" +
      (f.page > 1 ? "<a class=\"btn\" href=\"/" + filterQuery(f, { page: f.page - 1 }) + "\">Newer</a>" : "") +
      (f.page < pages ? "<a class=\"btn\" href=\"/" + filterQuery(f, { page: f.page + 1 }) + "\">Older</a>" : "") + "</nav>";
  }
  return page(200, "Job applications", user, out);
}

function valueHtml(name, v) {
  if (!v) return "";
  const kind = (SCHEMA.fields[name] || {}).kind;
  if (kind === "email") return "<a href=\"mailto:" + esc(v) + "\">" + esc(v) + "</a>";
  if (kind === "url" && /^https?:\/\//.test(v)) return "<a href=\"" + esc(v) + "\" target=\"_blank\" rel=\"noopener noreferrer nofollow\">" + esc(v) + "</a>";
  return esc(v);
}
async function detailPage(env, id, user) {
  const row = await env.CAREERS_DB.prepare("SELECT * FROM applications WHERE id = ?").bind(id).first();
  if (!row) return message(404, "Not found", "There is no application with this address. It may have been deleted. <a href=\"/\">All applications</a>");
  const r = withFields(row);
  let details = "";
  for (const [label, name] of SPEC.email.lines) {
    if (name === "firstname" || name === "lastname") continue;
    details += "<dt>" + esc(label) + "</dt><dd>" + (valueHtml(name, r.f[name]) || "<span class=\"small\">Not given</span>") + "</dd>";
  }
  const hasLinks = r.f.linkedin_url || r.f.cv_url;
  let out = "<a class=\"back\" href=\"/\">&larr; All applications</a>" +
    "<div class=\"head\"><h1>" + esc(r.name) + testChip(r) + "</h1><p class=\"sub\">Received " + esc(when(r.received_at)) + "</p></div>" +
    "<div class=\"grid\"><div class=\"col\">" +
    "<section class=\"card\"><h2>Details</h2><dl>" + details + "</dl>" +
    (hasLinks ? "<p class=\"small note\">Links were typed by the applicant. Check where they go before opening them.</p>" : "") + "</section>" +
    "<section class=\"card\"><h2>" + esc(SPEC.email.body[0]) + "</h2><p class=\"about\">" + esc(r.f[SPEC.email.body[1]] || "") + "</p></section>" +
    "</div><div class=\"col\">";
  out += "<section class=\"card\"><h2>CV</h2>" + (r.cv_name
    ? "<div class=\"file\"><span class=\"file-icon\">" + ICON.file + "</span><div><div class=\"file-name\">" + esc(r.cv_name) + "</div><div class=\"small\">" + sizeText(r.cv_size || 0) + "</div></div></div>" +
      "<a class=\"btn primary block\" href=\"/a/" + r.id + "/cv\">" + ICON.download + "Download CV</a>"
    : "<p class=\"small\">No file attached." + (r.f.cv_url ? " The applicant gave a link instead (see Details)." : "") + "</p>") + "</section>";
  out += "<section class=\"card\"><h2>Reply</h2><a class=\"btn block\" href=\"mailto:" + esc(r.email) + "\">" + ICON.mail + "Email " + esc(r.f.firstname || r.name) + "</a></section>";
  out += "<section class=\"card\"><h2>Record</h2><dl class=\"stack\">" +
    "<dt>Email to the careers mailbox</dt><dd>" + statusCell(r) + "</dd>" +
    "<dt>Consent</dt><dd>Ticked: &ldquo;" + esc(r.consent_text || "") + "&rdquo;" + (r.consent_version ? " <span class=\"small\">(version " + esc(r.consent_version) + ")</span>" : "") + "</dd>" +
    "<dt>Sent from</dt><dd>" + esc(r.page_uri || "") + "</dd>" +
    "<dt>Application ID</dt><dd class=\"small\">" + esc(r.id) + "</dd></dl></section>";
  out += "<details class=\"card danger\"><summary>Delete this application</summary><p class=\"small\">Deletes these details and the CV file from this page for good, for example when the applicant asks. " +
    "It does not delete the email in the careers mailbox: delete that there.</p>" +
    "<form method=\"post\" action=\"/a/" + r.id + "/delete\"><button class=\"btn red\" type=\"submit\">Delete for good</button></form></details>";
  out += "</div></div>";
  return page(200, r.name, user, out);
}

// ---------------------------------------------------------------- ZIP (stored, no compression) and Excel
function dosTime(d) {
  return { time: (d.getUTCHours() << 11) | (d.getUTCMinutes() << 5) | (d.getUTCSeconds() >> 1),
           date: ((d.getUTCFullYear() - 1980) << 9) | ((d.getUTCMonth() + 1) << 5) | d.getUTCDate() };
}
class Zip {
  constructor() { this.entries = []; this.offset = 0; this.stamp = dosTime(new Date()); }
  // the bytes to write for one file: local header then the data
  add(name, bytes, crc) {
    const nb = new TextEncoder().encode(name), h = new Uint8Array(30 + nb.length), v = new DataView(h.buffer);
    const c = crc == null ? crc32(bytes) : crc;
    v.setUint32(0, 0x04034b50, true); v.setUint16(4, 20, true); v.setUint16(6, 0x0800, true); v.setUint16(8, 0, true);
    v.setUint16(10, this.stamp.time, true); v.setUint16(12, this.stamp.date, true); v.setUint32(14, c, true);
    v.setUint32(18, bytes.length, true); v.setUint32(22, bytes.length, true); v.setUint16(26, nb.length, true); v.setUint16(28, 0, true);
    h.set(nb, 30);
    this.entries.push({ nb, crc: c, size: bytes.length, offset: this.offset });
    this.offset += h.length + bytes.length;
    return [h, bytes];
  }
  finish() {
    const parts = [];
    let size = 0;
    for (const e of this.entries) {
      const h = new Uint8Array(46 + e.nb.length), v = new DataView(h.buffer);
      v.setUint32(0, 0x02014b50, true); v.setUint16(4, 20, true); v.setUint16(6, 20, true); v.setUint16(8, 0x0800, true); v.setUint16(10, 0, true);
      v.setUint16(12, this.stamp.time, true); v.setUint16(14, this.stamp.date, true); v.setUint32(16, e.crc, true);
      v.setUint32(20, e.size, true); v.setUint32(24, e.size, true); v.setUint16(28, e.nb.length, true);
      v.setUint32(42, e.offset, true); h.set(e.nb, 46);
      parts.push(h); size += h.length;
    }
    const end = new Uint8Array(22), v = new DataView(end.buffer);
    v.setUint32(0, 0x06054b50, true); v.setUint16(8, this.entries.length, true); v.setUint16(10, this.entries.length, true);
    v.setUint32(12, size, true); v.setUint32(16, this.offset, true);
    parts.push(end);
    return parts;
  }
}
function concat(parts) {
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

// text that is safe inside XML: no characters XML 1.0 forbids
function xml(s) {
  return String(s == null ? "" : s).replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
function colName(i) { let s = ""; for (i++; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + (i - 1) % 26) + s; return s; }
const WIDTHS = { firstname: 14, lastname: 16, email: 30, phone: 18, company: 28, job_area: 24, region: 28, linkedin_url: 36, cv_url: 36 };
// columns: when it arrived, every answer in the email's order, the CV file, the free text, then the record
function columns() {
  const cols = [{ head: "Received (UTC)", width: 18, cell: r => ({ date: r.received_at }) }];
  for (const [label, name] of SPEC.email.lines) {
    const kind = (SCHEMA.fields[name] || {}).kind;
    cols.push({ head: label, width: WIDTHS[name] || 20, cell: r => {
      const v = r.f[name] || "";
      if (v && kind === "email") return { text: v, link: "mailto:" + v };
      if (v && kind === "url" && /^https?:\/\//.test(v)) return { text: v, link: v };
      return { text: v };
    } });
  }
  cols.push({ head: "CV file", width: 34, cell: (r, ctx) => ctx.cv(r) });
  cols.push({ head: SPEC.email.body[0], width: 80, wrap: true, cell: r => ({ text: r.f[SPEC.email.body[1]] || "" }) });
  cols.push({ head: "Consent", width: 26, cell: r => ({ text: r.consent_version ? "Ticked (version " + r.consent_version + ")" : "Ticked" }) });
  cols.push({ head: "Email to careers mailbox", width: 22, cell: r => ({ text: (STATUS[r.email_status] || STATUS.pending)[0] }) });
  cols.push({ head: "Test submission", width: 15, cell: r => ({ text: r.test ? "Yes" : "" }) });
  cols.push({ head: "Sent from", width: 36, cell: r => ({ text: r.page_uri || "" }) });
  cols.push({ head: "Application ID", width: 38, cell: r => ({ text: r.id }) });
  return cols;
}
// a one-sheet .xlsx: frozen, filterable header row; dates as real dates; links as real hyperlinks; every value
// written as text (never a formula), so nothing an applicant typed can run in Excel
function xlsx(rows, ctx) {
  const cols = columns(), links = [];
  const last = colName(cols.length - 1) + (rows.length + 1);
  let sheet = "<row r=\"1\">" + cols.map((c, i) => "<c r=\"" + colName(i) + "1\" t=\"inlineStr\" s=\"1\"><is><t>" + xml(c.head) + "</t></is></c>").join("") + "</row>";
  rows.forEach((r, ri) => {
    const n = ri + 2;
    sheet += "<row r=\"" + n + "\">";
    cols.forEach((c, ci) => {
      const ref = colName(ci) + n, v = c.cell(r, ctx) || {};
      if (v.date) {
        const t = Date.parse(v.date);
        if (!isNaN(t)) sheet += "<c r=\"" + ref + "\" s=\"2\"><v>" + (t / 86400000 + 25569).toFixed(6) + "</v></c>";
        return;
      }
      if (!v.text) return;
      if (v.link) links.push({ ref, target: v.link });
      sheet += "<c r=\"" + ref + "\" t=\"inlineStr\" s=\"" + (v.link ? 4 : c.wrap ? 3 : 5) + "\"><is><t xml:space=\"preserve\">" + xml(String(v.text).slice(0, 32000)) + "</t></is></c>";
    });
    sheet += "</row>";
  });
  const ws = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n" +
    "<worksheet xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\">" +
    "<dimension ref=\"A1:" + last + "\"/>" +
    "<sheetViews><sheetView workbookViewId=\"0\"><pane ySplit=\"1\" topLeftCell=\"A2\" activePane=\"bottomLeft\" state=\"frozen\"/></sheetView></sheetViews>" +
    "<sheetFormatPr defaultRowHeight=\"16\"/><cols>" + cols.map((c, i) => "<col min=\"" + (i + 1) + "\" max=\"" + (i + 1) + "\" width=\"" + c.width + "\" customWidth=\"1\"/>").join("") + "</cols>" +
    "<sheetData>" + sheet + "</sheetData>" +
    "<autoFilter ref=\"A1:" + last + "\"/>" +
    (links.length ? "<hyperlinks>" + links.map((l, i) => "<hyperlink ref=\"" + l.ref + "\" r:id=\"rId" + (i + 1) + "\"/>").join("") + "</hyperlinks>" : "") +
    "<pageMargins left=\"0.5\" right=\"0.5\" top=\"0.75\" bottom=\"0.75\" header=\"0.3\" footer=\"0.3\"/></worksheet>";
  const rels = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">" +
    links.map((l, i) => "<Relationship Id=\"rId" + (i + 1) + "\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink\" Target=\"" + xml(l.target) + "\" TargetMode=\"External\"/>").join("") + "</Relationships>";
  const files = {
    "[Content_Types].xml": "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\">" +
      "<Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/><Default Extension=\"xml\" ContentType=\"application/xml\"/>" +
      "<Override PartName=\"/xl/workbook.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml\"/>" +
      "<Override PartName=\"/xl/worksheets/sheet1.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml\"/>" +
      "<Override PartName=\"/xl/styles.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml\"/>" +
      "<Override PartName=\"/docProps/core.xml\" ContentType=\"application/vnd.openxmlformats-package.core-properties+xml\"/></Types>",
    "_rels/.rels": "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">" +
      "<Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"xl/workbook.xml\"/>" +
      "<Relationship Id=\"rId2\" Type=\"http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties\" Target=\"docProps/core.xml\"/></Relationships>",
    "docProps/core.xml": "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n<cp:coreProperties xmlns:cp=\"http://schemas.openxmlformats.org/package/2006/metadata/core-properties\" xmlns:dc=\"http://purl.org/dc/elements/1.1/\" xmlns:dcterms=\"http://purl.org/dc/terms/\" xmlns:xsi=\"http://www.w3.org/2001/XMLSchema-instance\">" +
      "<dc:title>adeahub job applications</dc:title><dc:creator>adeahub website</dc:creator><dcterms:created xsi:type=\"dcterms:W3CDTF\">" + new Date().toISOString().slice(0, 19) + "Z</dcterms:created></cp:coreProperties>",
    "xl/workbook.xml": "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n<workbook xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\">" +
      "<sheets><sheet name=\"Applications\" sheetId=\"1\" r:id=\"rId1\"/></sheets>" +
      "<definedNames><definedName name=\"_xlnm._FilterDatabase\" localSheetId=\"0\" hidden=\"1\">Applications!$A$1:$" + colName(cols.length - 1) + "$" + (rows.length + 1) + "</definedName></definedNames></workbook>",
    "xl/_rels/workbook.xml.rels": "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">" +
      "<Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet\" Target=\"worksheets/sheet1.xml\"/>" +
      "<Relationship Id=\"rId2\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles\" Target=\"styles.xml\"/></Relationships>",
    "xl/styles.xml": "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n<styleSheet xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\">" +
      "<numFmts count=\"1\"><numFmt numFmtId=\"164\" formatCode=\"yyyy-mm-dd hh:mm\"/></numFmts>" +
      "<fonts count=\"3\"><font><sz val=\"11\"/><name val=\"Calibri\"/><family val=\"2\"/></font><font><b/><sz val=\"11\"/><name val=\"Calibri\"/><family val=\"2\"/></font>" +
      "<font><u/><sz val=\"11\"/><color rgb=\"FF186BDC\"/><name val=\"Calibri\"/><family val=\"2\"/></font></fonts>" +
      "<fills count=\"3\"><fill><patternFill patternType=\"none\"/></fill><fill><patternFill patternType=\"gray125\"/></fill>" +
      "<fill><patternFill patternType=\"solid\"><fgColor rgb=\"FFEAF2FE\"/><bgColor indexed=\"64\"/></patternFill></fill></fills>" +
      "<borders count=\"2\"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top/><bottom style=\"thin\"><color rgb=\"FFBFD8FC\"/></bottom><diagonal/></border></borders>" +
      "<cellStyleXfs count=\"1\"><xf numFmtId=\"0\" fontId=\"0\" fillId=\"0\" borderId=\"0\"/></cellStyleXfs>" +
      "<cellXfs count=\"6\">" +
      "<xf numFmtId=\"0\" fontId=\"0\" fillId=\"0\" borderId=\"0\" xfId=\"0\"/>" +
      "<xf numFmtId=\"0\" fontId=\"1\" fillId=\"2\" borderId=\"1\" xfId=\"0\" applyFont=\"1\" applyFill=\"1\" applyBorder=\"1\" applyAlignment=\"1\"><alignment vertical=\"center\"/></xf>" +
      "<xf numFmtId=\"164\" fontId=\"0\" fillId=\"0\" borderId=\"0\" xfId=\"0\" applyNumberFormat=\"1\" applyAlignment=\"1\"><alignment horizontal=\"left\" vertical=\"top\"/></xf>" +
      "<xf numFmtId=\"49\" fontId=\"0\" fillId=\"0\" borderId=\"0\" xfId=\"0\" applyNumberFormat=\"1\" applyAlignment=\"1\"><alignment vertical=\"top\" wrapText=\"1\"/></xf>" +
      "<xf numFmtId=\"49\" fontId=\"2\" fillId=\"0\" borderId=\"0\" xfId=\"0\" applyNumberFormat=\"1\" applyFont=\"1\" applyAlignment=\"1\"><alignment vertical=\"top\"/></xf>" +
      "<xf numFmtId=\"49\" fontId=\"0\" fillId=\"0\" borderId=\"0\" xfId=\"0\" applyNumberFormat=\"1\" applyAlignment=\"1\"><alignment vertical=\"top\"/></xf>" +
      "</cellXfs><cellStyles count=\"1\"><cellStyle name=\"Normal\" xfId=\"0\" builtinId=\"0\"/></cellStyles></styleSheet>",
    "xl/worksheets/sheet1.xml": ws,
    "xl/worksheets/_rels/sheet1.xml.rels": rels
  };
  const zip = new Zip(), parts = [], enc = new TextEncoder();
  for (const [name, text] of Object.entries(files)) parts.push(...zip.add(name, enc.encode(text)));
  parts.push(...zip.finish());
  return concat(parts);
}

async function exportRows(env, f) {
  const w = where(f);
  const { results } = await env.CAREERS_DB.prepare("SELECT * FROM applications" + w.sql + " ORDER BY received_at DESC LIMIT ?").bind(...w.args, MAX_EXPORT_ROWS + 1).all();
  return results.map(withFields);
}
function stamp() { return new Date().toISOString().slice(0, 10); }
function filterNote(f) {
  return [f.q && "search \"" + f.q + "\"", f.area, f.from && "from " + f.from, f.to && "to " + f.to, f.hideTests && "no tests"].filter(Boolean).join(", ") || "all";
}

async function exportXlsx(env, url, user) {
  const f = filtersFrom(url), rows = await exportRows(env, f);
  if (rows.length > MAX_EXPORT_ROWS) return message(413, "Too many to download at once", "More than " + MAX_EXPORT_ROWS.toLocaleString("en-GB") + " applications match. Choose a shorter date range and try again. <a href=\"/\">Back</a>");
  const bytes = xlsx(rows, { cv: r => r.cv_name ? { text: r.cv_name, link: url.origin + "/a/" + r.id + "/cv" } : { text: "" } });
  await audit(env, user, "export-xlsx", rows.length + " rows (" + filterNote(f) + ")");
  return download(bytes, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "adeahub-job-applications-" + stamp() + ".xlsx", bytes.length);
}

// Excel and every CV in one ZIP, streamed: the CVs first (one KV read each), then the workbook, whose CV column
// links to the files beside it, so the links work once the ZIP is unpacked.
async function exportZip(env, url, user, ctx) {
  const f = filtersFrom(url), rows = await exportRows(env, f);
  const withCv = rows.filter(r => r.cv_name);
  if (rows.length > MAX_EXPORT_ROWS || withCv.length > MAX_ZIP_FILES)
    return message(413, "Too many to download at once", "This download is limited to " + MAX_ZIP_FILES + " CVs. Choose a shorter date range and try again. <a href=\"/\">Back</a>");
  const base = "adeahub-job-applications-" + stamp();
  const { readable, writable } = new TransformStream();
  const writer = writable.getWriter();
  const work = (async () => {
    const zip = new Zip(), used = new Set(), paths = new Map();
    try {
      for (const r of withCv) {
        const data = await env.CAREERS_FILES.get("cv/" + r.id, "arrayBuffer");
        if (!data || data.byteLength !== r.cv_size) { console.log("export: CV missing", r.id); continue; }
        const ext = r.cv_name.split(".").pop();
        const stem = safeFileName(r.received_at.slice(0, 10) + " " + r.name, ext, "CV").replace(/\.[^.]+$/, "");
        let name = stem + "." + ext;
        for (let i = 2; used.has(name.toLowerCase()); i++) name = stem + " (" + i + ")." + ext;
        used.add(name.toLowerCase());
        paths.set(r.id, name);
        for (const p of zip.add("CVs/" + name, new Uint8Array(data), r.cv_crc32 >>> 0)) await writer.write(p);
      }
      const book = xlsx(rows, { cv: r => paths.has(r.id) ? { text: paths.get(r.id), link: "CVs/" + encodeURIComponent(paths.get(r.id)) }
                                                    : { text: r.cv_name ? "Not in this download: " + r.cv_name : "" } });
      for (const p of zip.add(base + ".xlsx", book)) await writer.write(p);
      for (const p of zip.finish()) await writer.write(p);
      await writer.close();
    } catch (e) {
      console.log("export: zip failed", String(e));
      try { await writer.abort(e); } catch (x) {}
    }
  })();
  ctx.waitUntil(work);
  await audit(env, user, "export-zip", rows.length + " rows, " + withCv.length + " CVs (" + filterNote(f) + ")");
  return download(readable, "application/zip", base + ".zip");
}

async function cvFile(env, id, user) {
  const row = await env.CAREERS_DB.prepare("SELECT cv_name, cv_type FROM applications WHERE id = ?").bind(id).first();
  if (!row || !row.cv_name) return message(404, "Not found", "This application has no CV file. <a href=\"/\">All applications</a>");
  const obj = await env.CAREERS_FILES.getWithMetadata("cv/" + id, "stream");
  if (!obj || !obj.value) return message(404, "Not found", "The CV file is not available. If it was sent in the last minute, try again shortly. <a href=\"/a/" + id + "\">Back</a>");
  await audit(env, user, "download-cv", id);
  const type = row.cv_type === "application/pdf" ? "application/pdf" : "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  return download(obj.value, type, row.cv_name, obj.metadata && obj.metadata.size);
}

async function deleteApplication(env, request, url, id, user) {
  const origin = request.headers.get("Origin");
  if (origin && origin !== url.origin) return message(403, "Not allowed", "This request did not come from the applications page.");
  if (request.headers.get("Sec-Fetch-Site") && request.headers.get("Sec-Fetch-Site") !== "same-origin") return message(403, "Not allowed", "This request did not come from the applications page.");
  const row = await env.CAREERS_DB.prepare("SELECT id, cv_name FROM applications WHERE id = ?").bind(id).first();
  if (!row) return Response.redirect(url.origin + "/", 303);
  if (row.cv_name) await env.CAREERS_FILES.delete("cv/" + id);
  await env.CAREERS_DB.prepare("DELETE FROM applications WHERE id = ?").bind(id).run();
  await audit(env, user, "delete", id);
  return new Response(null, { status: 303, headers: baseHeaders({ Location: "/?deleted=1" }) });
}

// once a day: applications older than RETENTION_MONTHS (the privacy policy's limit) and test submissions older than
// TEST_RETENTION_DAYS are deleted with their files; audit entries go after the same period
async function purge(env) {
  const months = Number(env.RETENTION_MONTHS) || 36, testDays = Number(env.TEST_RETENTION_DAYS) || 30;
  const cutoff = new Date(); cutoff.setUTCMonth(cutoff.getUTCMonth() - months);
  const testCutoff = new Date(Date.now() - testDays * 86400000);
  const { results } = await env.CAREERS_DB.prepare("SELECT id, cv_name FROM applications WHERE received_at < ? OR (test = 1 AND received_at < ?) LIMIT 400")
    .bind(cutoff.toISOString(), testCutoff.toISOString()).all();
  for (const r of results) if (r.cv_name) await env.CAREERS_FILES.delete("cv/" + r.id);
  const stmts = [];
  for (let i = 0; i < results.length; i += 50) {
    const ids = results.slice(i, i + 50).map(r => r.id);
    stmts.push(env.CAREERS_DB.prepare("DELETE FROM applications WHERE id IN (" + ids.map(() => "?").join(",") + ")").bind(...ids));
  }
  stmts.push(env.CAREERS_DB.prepare("DELETE FROM audit WHERE at < ?").bind(cutoff.toISOString()));
  await env.CAREERS_DB.batch(stmts);
  if (results.length) await audit(env, "retention", "retention", results.length + " deleted (older than " + months + " months, or tests older than " + testDays + " days)");
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url), path = url.pathname;
    if (path === "/robots.txt") return new Response("User-agent: *\nDisallow: /\n", { headers: baseHeaders({ "Content-Type": "text/plain" }) });
    if (path === "/favicon.ico") return new Response(null, { status: 204, headers: baseHeaders() });
    const who = await signedIn(request, env, ctx);
    if (who.problem === "not_configured") return message(503, "Not switched on yet", "This page opens once Cloudflare Access is set up for it (docs/JOB-APPLICATIONS.md).");
    if (who.problem === "not_allowed") return message(403, "No access", "You are signed in, but this address is not on the list of people who can see job applications.");
    if (who.problem) return message(403, "Please sign in", "Open this page from its usual address to sign in with Cloudflare Access.");
    if (!env.CAREERS_DB || !env.CAREERS_FILES) return message(503, "Not available", "The applications database is not connected to this page.");
    const user = who.email, m = path.match(/^\/a\/([0-9a-f-]{36})(\/cv|\/delete)?\/?$/);
    try {
      if (request.method === "POST") {
        if (m && m[2] === "/delete" && UUID.test(m[1])) return await deleteApplication(env, request, url, m[1], user);
        return message(405, "Not allowed", "This address does not take form posts.");
      }
      if (request.method !== "GET" && request.method !== "HEAD") return message(405, "Not allowed", "Only GET and POST are used here.");
      if (path === "/") return await listPage(env, url, user);
      if (path === "/export.xlsx") return await exportXlsx(env, url, user);
      if (path === "/export.zip") return await exportZip(env, url, user, ctx);
      if (m && UUID.test(m[1]) && !m[2]) return await detailPage(env, m[1], user);
      if (m && UUID.test(m[1]) && m[2] === "/cv") return await cvFile(env, m[1], user);
      return message(404, "Not found", "There is nothing at this address. <a href=\"/\">All applications</a>");
    } catch (e) {
      console.log("admin: error", path, String(e && e.stack || e));
      return message(500, "Something went wrong", "The page could not be loaded. Please try again in a moment.");
    }
  },
  async scheduled(event, env, ctx) {
    ctx.waitUntil(purge(env).catch(e => console.log("retention: failed", String(e))));
  }
};

const CSS = `
:root{--ink:#186BDC;--blue:#5298F8;--text:#111827;--body:#374151;--muted:#6B6B6B;--line:#E5E7EB;--soft:#F5F8FC;--red:#DC2626;--green:#15803D}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;font:15px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;color:var(--body);background:var(--soft)}
a{color:var(--ink)}
:focus-visible{outline:2px solid var(--ink);outline-offset:2px}
.wrap{max-width:1180px;margin:0 auto;padding:0 24px}
.top{background:#fff;border-bottom:1px solid var(--line)}
.top .wrap{display:flex;align-items:center;justify-content:space-between;gap:16px;min-height:60px}
.brand{font-weight:700;font-size:18px;letter-spacing:-.01em;color:var(--text);text-decoration:none;display:flex;align-items:center}
.brand span{font-weight:500;font-size:15px;color:var(--muted);margin-left:12px;padding-left:12px;border-left:1px solid var(--line)}
.who{font-size:13px;color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.head{margin:28px 0 20px}
h1{font-size:30px;line-height:1.15;letter-spacing:-.02em;color:var(--text);margin:0 0 6px;display:flex;align-items:center;flex-wrap:wrap;gap:4px 10px}
.sub{margin:0;color:var(--muted)}
.notice{background:#ECFDF5;border:1px solid #A7F3D0;color:#065F46;border-radius:10px;padding:10px 14px;margin:0 0 16px}
.filters{display:flex;flex-wrap:wrap;align-items:flex-end;gap:12px 14px;background:#fff;border:1px solid var(--line);border-radius:14px;padding:16px}
.filters label{display:flex;flex-direction:column;gap:5px;font-size:13px;font-weight:600;color:var(--body)}
.filters .grow{flex:1 1 240px}
.filters .check{flex-direction:row;align-items:center;gap:8px;font-weight:500;min-height:40px}
.filter-actions{display:flex;align-items:center;gap:14px}
input,select{font:inherit;font-size:14px;color:var(--text);background:#FAFAFA;border:1.5px solid var(--line);border-radius:10px;padding:8px 10px;min-height:40px}
input:not([type=checkbox]),select{height:40px}
input[type=checkbox]{min-height:0;width:16px;height:16px;accent-color:var(--blue)}
input:focus,select:focus{outline:none;border-color:var(--blue);background:#fff;box-shadow:0 0 0 3px rgba(82,152,248,.15)}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;font:inherit;font-size:14px;font-weight:600;color:var(--text);background:#fff;border:1.5px solid var(--line);border-radius:10px;padding:8px 16px;min-height:40px;text-decoration:none;cursor:pointer;white-space:nowrap}
.btn:hover{border-color:#C9D3E0;background:#F9FAFB}
.btn svg{width:16px;height:16px;flex-shrink:0}
.btn.primary{background:var(--ink);border-color:var(--ink);color:#fff}
.btn.primary:hover{background:#1559B8;border-color:#1559B8}
.btn.red{background:var(--red);border-color:var(--red);color:#fff}
.btn.red:hover{background:#B91C1C}
.btn.block{width:100%;margin-top:14px}
.link{font-size:14px;font-weight:600}
.bar{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px;margin:22px 0 12px}
.count{margin:0;color:var(--muted)}
.count strong{color:var(--text)}
.downloads{display:flex;flex-wrap:wrap;gap:10px}
.table{background:#fff;border:1px solid var(--line);border-radius:14px;overflow-x:auto}
table{width:100%;border-collapse:collapse}
th{text-align:left;font-size:13px;font-weight:600;color:var(--muted);background:#FBFCFE;padding:11px 16px;border-bottom:1px solid var(--line);white-space:nowrap}
td{padding:13px 16px;border-bottom:1px solid #F0F2F5;vertical-align:top;font-size:14px}
tbody tr:last-child td{border-bottom:0}
tbody tr:hover{background:#F8FAFF}
.nowrap{white-space:nowrap}
.name a{font-weight:600;color:var(--text);text-decoration:none}
.name a:hover{color:var(--ink);text-decoration:underline}
.small{font-size:13px;color:var(--muted)}
.chip{display:inline-block;font-size:12px;font-weight:600;line-height:1.5;color:#8A6500;background:#FEF3C7;border-radius:999px;padding:1px 9px;margin-left:8px;vertical-align:2px}
h1 .chip{font-size:13px;margin-left:0}
.status{font-size:13px;font-weight:600}
.status.ok{color:var(--green)}
.status.bad{color:var(--red)}
.status.off{color:var(--muted)}
.file-link{display:inline-flex;align-items:center;gap:6px;font-weight:600;text-decoration:none;white-space:nowrap}
.file-link:hover{text-decoration:underline}
.file-link svg{width:16px;height:16px}
.show-sm{display:none}
.empty{padding:56px 24px;text-align:center;color:var(--muted)}
.pager{display:flex;align-items:center;justify-content:flex-end;gap:10px;margin:16px 0 48px}
.back{display:inline-block;margin-top:24px;font-size:14px;font-weight:600;text-decoration:none}
.back:hover{text-decoration:underline}
.grid{display:grid;grid-template-columns:minmax(0,1fr) 340px;gap:20px;align-items:start;margin-bottom:56px}
.col{display:grid;gap:20px}
.card{background:#fff;border:1px solid var(--line);border-radius:14px;padding:20px 24px}
.card h2{font-size:16px;color:var(--text);margin:0 0 14px}
dl{display:grid;grid-template-columns:170px minmax(0,1fr);gap:12px 18px;margin:0}
dt{font-size:14px;color:var(--muted)}
dd{margin:0;color:var(--text);overflow-wrap:anywhere}
dl.stack{grid-template-columns:1fr;gap:2px}
dl.stack dd{margin-bottom:12px}
.note{margin:16px 0 0}
.about{white-space:pre-wrap;margin:0;color:var(--text);line-height:1.65}
.file{display:flex;align-items:center;gap:12px}
.file-icon{width:40px;height:40px;border-radius:10px;background:rgba(82,152,248,.12);color:var(--ink);display:inline-flex;align-items:center;justify-content:center;flex-shrink:0}
.file-icon svg{width:20px;height:20px}
.file-name{font-weight:600;color:var(--text);overflow-wrap:anywhere}
.danger summary{cursor:pointer;font-weight:600;color:var(--red)}
.danger p{margin:12px 0 0}
.danger form{margin-top:14px}
.msg{max-width:560px;margin:72px auto;text-align:center}
.msg h1{justify-content:center}
.msg p{color:var(--muted)}
@media (max-width:900px){.grid{grid-template-columns:1fr}}
@media (max-width:640px){.wrap{padding:0 16px}.hide-sm{display:none}dl{grid-template-columns:1fr;gap:2px}dd{margin-bottom:10px}.brand span{display:none}h1{font-size:26px}.filters .grow,.filters .area{flex-basis:100%}.filters .area select{width:100%}.filters .date{flex:1 1 40%}.filters .date input{width:100%}.show-sm{display:block;margin-top:2px}.downloads{width:100%}.downloads .btn{flex:1}}
`;
