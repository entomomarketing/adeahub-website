#!/usr/bin/env python3
"""Security and validation tests for the website forms, run against the Worker locally. Nothing reaches HubSpot or
Microsoft: this script runs its own stand-in for HubSpot's form API and for Microsoft's sign-in and Graph sendMail
endpoints, and the Worker is pointed at it.

  1. In one terminal, start the Worker with Cloudflare's public always-pass Turnstile secret and the stand-in:
       npx wrangler dev --port 8787 --ip 127.0.0.1 \\
         --var TURNSTILE_SECRET:1x0000000000000000000000000000000AA \\
         --var HS_SUBMIT_URL:http://127.0.0.1:8799/ \\
         --var HS_FORM_SUBSCRIBE:00000000-0000-4000-8000-000000000000 \\
         --var MS_LOGIN_URL:http://127.0.0.1:8799/ --var MS_GRAPH_URL:http://127.0.0.1:8799/v1.0 \\
         --var MS_TENANT_ID:test-tenant --var MS_CLIENT_ID:test-client --var MS_CLIENT_SECRET:test-secret
     Add --persist-to <dir> after applying the schema to that local database first:
       npx wrangler d1 migrations apply adeahub-careers --local --persist-to <dir>
  2. Start the applications page on the same local data, with this script standing in for Cloudflare Access:
       npx wrangler dev -c wrangler.careers-admin.jsonc --port 8788 --ip 127.0.0.1 --inspector-port 9232 \\
         --persist-to <dir> --var ACCESS_TEAM_DOMAIN:http://127.0.0.1:8799 \\
         --var ACCESS_AUD:5f3c0a9b8e7d6c5b4a39281706f5e4d3c2b1a09f8e7d6c5b4a39281706f5e4d3
  3. In another:  python3 tools/test_forms.py          (exit code 0 = every check passed; needs openssl and openpyxl)

Covers: blank and whitespace-only submissions, junk values (digits as names, bad email, unknown dropdown values,
extra fields, bad phone numbers and links, over-long text, link spam), hidden or malicious text (HTML/script,
header injection, invisible characters, which must be cleaned, not kept), the consent checkbox on every form, and one
valid submission per form, checking what HubSpot would receive (contact, demo, newsletter) and the email that would
be sent for a job application (careers: from marketing@ to careers@, applicant as Reply-To, never HubSpot), plus a
Graph failure, which must not lose the application.
CV files: a PDF and a Word file are saved and attached to the email; a program renamed .pdf, a Word file with macros,
an over-size file and an extra file field are refused. The applications page: no entry without a valid Access token
(missing, wrong audience, bad signature, expired), the list, one application, the CV download, the Excel export
(every answer, real links) and the ZIP export (CVs beside the workbook, linked from it), and deleting.
The live checks (method, origin, content type, size, Turnstile, rate limit) are in docs/SECURITY-AND-TRACKING.md.
"""
import base64, hashlib, http.server, io, itertools, json, os, re, subprocess, sys, tempfile, threading, time, uuid, zipfile
import urllib.parse, urllib.request

BASE, STANDIN_PORT, ADMIN = "http://127.0.0.1:8787", 8799, "http://127.0.0.1:8788"
TEAM, AUD = f"http://127.0.0.1:{STANDIN_PORT}", "5f3c0a9b8e7d6c5b4a39281706f5e4d3c2b1a09f8e7d6c5b4a39281706f5e4d3"
received, mails, tokens = [], [], []   # HubSpot submissions, Graph sendMail calls, token requests
KEYDIR = tempfile.mkdtemp(prefix="adeahub-test-")
KEY = os.path.join(KEYDIR, "access.pem")
subprocess.run(["openssl", "genrsa", "-out", KEY, "2048"], check=True, capture_output=True)
_mod = subprocess.run(["openssl", "rsa", "-in", KEY, "-noout", "-modulus"], check=True, capture_output=True, text=True).stdout.strip().split("=", 1)[1]
def b64u(b): return base64.urlsafe_b64encode(b).rstrip(b"=").decode()
KID = hashlib.sha256(_mod.encode()).hexdigest()
JWKS = {"keys": [{"kid": KID, "kty": "RSA", "alg": "RS256", "use": "sig", "e": "AQAB", "n": b64u(bytes.fromhex(_mod))}]}
def access_token(email="recruiter@adeahub.co", aud=AUD, exp=3600, tamper=False):
    """A Cloudflare Access token as Access would sign it, with this run's stand-in key."""
    head = b64u(json.dumps({"alg": "RS256", "kid": KID, "typ": "JWT"}).encode())
    now = int(time.time())
    body = b64u(json.dumps({"aud": [aud], "email": email, "iss": TEAM, "iat": now, "nbf": now, "exp": now + exp, "type": "app"}).encode())
    sig = subprocess.run(["openssl", "dgst", "-sha256", "-sign", KEY], input=f"{head}.{body}".encode(), check=True, capture_output=True).stdout
    if tamper: sig = bytes([sig[0] ^ 1]) + sig[1:]
    return f"{head}.{body}.{b64u(sig)}"

class StandIn(http.server.BaseHTTPRequestHandler):
    def reply(self, status, payload=b""):
        self.send_response(status); self.send_header("Content-Type", "application/json"); self.end_headers()
        if payload: self.wfile.write(payload)
    def do_POST(self):
        body = self.rfile.read(int(self.headers.get("Content-Length", 0))).decode()
        if self.path.endswith("/oauth2/v2.0/token"):      # Microsoft sign-in (client credentials)
            tokens.append({"path": self.path, "form": dict(urllib.parse.parse_qsl(body))})
            return self.reply(200, b'{"token_type":"Bearer","expires_in":3599,"access_token":"standin-token"}')
        if self.path.endswith("/sendMail"):                 # Microsoft Graph sendMail
            b = json.loads(body); mails.append({"path": self.path, "auth": self.headers.get("Authorization"), "body": b})
            if "MAILFAIL" in b["message"]["subject"]: return self.reply(500, b'{"error":{"code":"ErrorInternalServerError"}}')
            return self.reply(202)
        received.append({"path": self.path, "body": json.loads(body)})
        self.reply(200, b"{}")
    def do_GET(self):
        if self.path == "/cdn-cgi/access/certs":            # Cloudflare Access signing keys
            return self.reply(200, json.dumps(JWKS).encode())
        self.reply(404)
    def log_message(self, *a): pass

n = itertools.count(1); results = []
def post(intent, fields, consent=True, token="XXXX.DUMMY.TOKEN.XXXX"):
    f = dict(fields)
    if consent: f["website_consent_given"] = "true"
    req = urllib.request.Request(f"{BASE}/api/forms/{intent}", data=json.dumps({"fields": f, "turnstile": token, "page": {"uri": BASE + "/contact-us/", "title": "Contact"}}).encode(),
        headers={"Content-Type": "application/json", "Origin": BASE, "CF-Connecting-IP": f"10.0.0.{next(n) % 250 + 1}"}, method="POST")
    try:
        with urllib.request.urlopen(req) as r: return r.status, json.loads(r.read())
    except urllib.error.HTTPError as e: return e.code, json.loads(e.read())
def case(item, label, want, intent, fields, **kw):
    st, body = post(intent, fields, **kw)
    ok = (st == 200) if want == "accept" else (st != 200)
    why = "; ".join(f"{e['field']}: {e['reason']}" for e in body.get("errors", [])) or body.get("code", "")
    results.append(ok); print(f"{'PASS' if ok else 'FAIL'}  {label:52} -> {st} {why[:100]}")
def post_files(intent, fields, files, consent=True):
    """The form as forms.js sends it when a file is picked: multipart, the JSON in a "payload" part."""
    f = dict(fields)
    if consent: f["website_consent_given"] = "true"
    payload = json.dumps({"fields": f, "turnstile": "XXXX.DUMMY.TOKEN.XXXX", "page": {"uri": BASE + "/careers/", "title": "Careers"}}).encode()
    bnd = "----adeahubtest" + uuid.uuid4().hex
    out = [f'--{bnd}\r\nContent-Disposition: form-data; name="payload"\r\n\r\n'.encode() + payload + b"\r\n"]
    for field, (fname, data, ctype) in files.items():
        out.append(f'--{bnd}\r\nContent-Disposition: form-data; name="{field}"; filename="{fname}"\r\nContent-Type: {ctype}\r\n\r\n'.encode() + data + b"\r\n")
    data = b"".join(out) + f"--{bnd}--\r\n".encode()
    req = urllib.request.Request(f"{BASE}/api/forms/{intent}", data=data, method="POST",
        headers={"Content-Type": f"multipart/form-data; boundary={bnd}", "Origin": BASE, "CF-Connecting-IP": f"10.0.1.{next(n) % 250 + 1}"})
    try:
        with urllib.request.urlopen(req) as r: return r.status, json.loads(r.read())
    except urllib.error.HTTPError as e:
        try: return e.code, json.loads(e.read())
        except Exception: return e.code, {}
def check(label, ok, extra=""):
    results.append(bool(ok)); print(f"{'PASS' if ok else 'FAIL'}  {label}{('  -> ' + extra) if extra and not ok else ''}")
class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a, **k): return None
def admin(path, token=None, method="GET", headers=None):
    """GET/POST on the applications page; token=None sends a valid Access token, "" sends none."""
    h = dict(headers or {})
    tok = access_token() if token is None else token
    if tok: h["Cf-Access-Jwt-Assertion"] = tok
    req = urllib.request.Request(ADMIN + path, method=method, headers=h, data=b"" if method == "POST" else None)
    try:
        with urllib.request.build_opener(NoRedirect).open(req) as r: return r.status, dict(r.headers), r.read()
    except urllib.error.HTTPError as e: return e.code, dict(e.headers), e.read()

# sample files: what applicants send, and what must be refused
PDF = (b"%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj "
       b"3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n") + os.urandom(2000)
def docx(extra=None):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("[Content_Types].xml", '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>')
        z.writestr("_rels/.rels", '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>')
        z.writestr("word/document.xml", '<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>CV</w:t></w:r></w:p></w:body></w:document>')
        for name in extra or []: z.writestr(name, os.urandom(64))
    return buf.getvalue()
DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"

def main():
    srv = http.server.HTTPServer(("127.0.0.1", STANDIN_PORT), StandIn)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    try: urllib.request.urlopen(BASE + "/", timeout=5)
    except Exception as e: sys.exit(f"the Worker is not running on {BASE} ({e}); see the instructions at the top of this file")
    good = {"firstname": "Aisha", "lastname": "Rahman", "email": "aisha.rahman@example.com", "company": "Example Hospital", "message": "We would like to learn more about AH Connect."}
    print("== 3. blank submissions")
    for intent in ["contact", "demo", "careers", "subscribe"]: case(3, f"{intent}: empty form", "reject", intent, {}, consent=False)
    case(3, "contact: only spaces", "reject", "contact", {k: "   " for k in good})
    print("== 4. junk data")
    case(4, "name made of digits", "reject", "contact", dict(good, firstname="12345"))
    case(4, "invalid email", "reject", "contact", dict(good, email="not-an-email"))
    case(4, "email with spaces", "reject", "contact", dict(good, email="a b@example.com"))
    case(4, "dropdown value not offered", "reject", "contact", dict(good, enquiry_type="Free money"))
    case(4, "field that is not on the form", "reject", "contact", dict(good, is_admin="true"))
    case(4, "phone with letters", "reject", "careers", dict({k: v for k, v in good.items() if k != "message"}, about="Hi", phone="call me maybe"))
    case(4, "link that is javascript:", "reject", "careers", dict({k: v for k, v in good.items() if k != "message"}, about="Hi", linkedin_url="javascript:alert(1)"))
    case(4, "link with login details", "reject", "careers", dict({k: v for k, v in good.items() if k != "message"}, about="Hi", cv_url="https://user:pw@evil.example/cv"))
    case(4, "name over 100 characters", "reject", "contact", dict(good, lastname="A" * 101))
    case(4, "message over 2,000 characters", "reject", "contact", dict(good, message="word " * 450))
    case(4, "message with 4+ links (spam)", "reject", "contact", dict(good, message="see http://a.co http://b.co http://c.co http://d.co"))
    case(4, "a list where one value is expected", "reject", "contact", dict(good, firstname=["A", "B"]))
    print("== 5. hidden / malicious text")
    case(5, "HTML/script in name", "reject", "contact", dict(good, firstname="<script>alert(1)</script>"))
    case(5, "HTML in message", "reject", "contact", dict(good, message="<img src=x onerror=alert(1)>"))
    case(5, "email header injection (newline + Bcc)", "reject", "contact", dict(good, email="a@example.com\r\nBcc: victim@example.com"))
    case(5, "link in company name", "reject", "contact", dict(good, company="Buy now https://spam.example"))
    received.clear()
    case(5, "zero-width and direction-override characters", "accept", "contact", dict(good, firstname="Ai​sha‮", company="Example Hospital"))
    rec = list(received)
    fn = {f["name"]: f["value"] for f in rec[-1]["body"]["fields"]} if rec else {}
    cleaned = fn.get("firstname") == "Aisha" and fn.get("company") == "Example Hospital"
    results.append(cleaned); print(f"{'PASS' if cleaned else 'FAIL'}  #5 hidden characters removed before HubSpot             -> firstname={fn.get('firstname')!r} company={fn.get('company')!r}")
    print("== 6. consent")
    for intent, f in [("contact", good), ("demo", good), ("careers", dict({k: v for k, v in good.items() if k != "message"}, about="Hi")), ("subscribe", {"email": "a@example.com"})]:
        case(6, f"{intent}: consent box not ticked", "reject", intent, f, consent=False)
    print("== valid submissions reach the stand-in, marked as test")
    received.clear()
    case("ok", "contact", "accept", "contact", dict(good, enquiry_type="Sales / Commercial", region="Middle East, Asia & Africa"))
    case("ok", "demo (with two areas of interest)", "accept", "demo", dict(good, jobtitle="CIO", area_of_interest=["adeahub Care", "adeahub Connect"]))
    case("ok", "newsletter", "accept", "subscribe", {"email": "aisha.rahman@example.com"})
    rec = list(received)
    for r in rec:
        b = r["body"]; print("   stand-in got:", r["path"].split("/")[-1][:8], "| pageName:", b["context"]["pageName"], "| fields:", ", ".join(f"{f['name']}={f['value'][:40]!r}" for f in b["fields"])[:300])

    print("== job applications are emailed (Microsoft Graph), never sent to HubSpot")
    applicant = dict({k: v for k, v in good.items() if k != "message"}, about="Ten years in HIS\u200b delivery.\nHappy to talk.",
                     phone="+60 12 345 6789", region="Southeast & East Asia Pacific", job_area="Engineering",
                     linkedin_url="linkedin.com/in/aisha", cv_url="https://drive.example.com/cv.pdf")
    received.clear(); mails.clear(); tokens.clear()
    case("ok", "careers", "accept", "careers", applicant)
    m = mails[-1] if mails else {"path": "", "auth": "", "body": {"message": {"subject": "", "body": {"content": ""}, "toRecipients": [], "replyTo": []}}}
    msg = m["body"]["message"]; text = msg["body"]["content"]
    checks = [
        ("nothing reached HubSpot", not received),
        ("signed in with client credentials for Graph (or reused the token from an earlier run)", (bool(tokens) and tokens[-1]["form"].get("grant_type") == "client_credentials"
            and tokens[-1]["form"].get("scope") == "https://graph.microsoft.com/.default" and "/test-tenant/" in tokens[-1]["path"]) or (not tokens and m["auth"] == "Bearer standin-token")),
        ("sent as marketing@adeahub.co", m["path"] == "/v1.0/users/marketing%40adeahub.co/sendMail" and m["auth"] == "Bearer standin-token"),
        ("to careers@adeahub.co only", [r["emailAddress"]["address"] for r in msg["toRecipients"]] == ["careers@adeahub.co"] and "ccRecipients" not in msg and "bccRecipients" not in msg),
        ("Reply-To is the applicant", [r["emailAddress"]["address"] for r in msg["replyTo"]] == ["aisha.rahman@example.com"]),
        ("subject marked as a staging test", msg["subject"] == "[TEST: staging] Job application: Aisha Rahman (Engineering)"),
        ("plain text, not HTML", msg["body"]["contentType"] == "Text"),
        ("every answer in the body", all(x in text for x in ["First name: Aisha", "Email: aisha.rahman@example.com", "Phone: +60 12 345 6789",
            "Works or studies at: Example Hospital", "Area of interest: Engineering", "Based in: Southeast & East Asia Pacific",
            "LinkedIn: https://linkedin.com/in/aisha", "CV or portfolio: https://drive.example.com/cv.pdf", "About them:\nTen years in HIS delivery.\nHappy to talk."])),
        ("consent recorded in the body", "The applicant ticked the consent box" in text and "version" in text),
        ("no copy kept in Sent Items", m["body"].get("saveToSentItems") is False),
        ("links to the saved application", "Saved with the other applications: https://adeahub-careers-admin.misty-dawn-f588.workers.dev/a/" in text),
        ("no attachment when no file was sent", "attachments" not in msg),
    ]
    for label, ok in checks:
        results.append(ok); print(f"{'PASS' if ok else 'FAIL'}  careers email: {label}")
    mails.clear()
    case("ok", "careers: line break in a name stays out of the subject", "accept", "careers", dict(applicant, lastname="Rahman\r\nBcc: victim@example.com"))
    subj = mails[-1]["body"]["message"]["subject"] if mails else ""
    ok = bool(subj) and "\n" not in subj and "\r" not in subj and "bccRecipients" not in mails[-1]["body"]["message"]
    results.append(ok); print(f"{'PASS' if ok else 'FAIL'}  careers email: subject is one line, no Bcc              -> {subj!r}")
    st, body = post("careers", dict(applicant, lastname="MAILFAIL"))
    check("careers: a Graph failure does not lose the application (saved, applicant sees success)", st == 200, f"{st} {body}")

    print("== CV files")
    mails.clear()
    st, body = post_files("careers", dict(applicant, lastname="Pdf"), {"cv_file": ("My CV (final).pdf", PDF, "application/pdf")})
    check("PDF CV accepted", st == 200, f"{st} {body}")
    att = ((mails[-1]["body"]["message"].get("attachments") or [{}])[0]) if mails else {}
    check("email: the PDF is attached, unchanged", att.get("name") == "My CV (final).pdf" and att.get("contentType") == "application/pdf"
          and base64.b64decode(att.get("contentBytes", "")) == PDF, json.dumps({k: v for k, v in att.items() if k != "contentBytes"}))
    text = mails[-1]["body"]["message"]["body"]["content"] if mails else ""
    check("email: says a CV is attached", re.search(r"CV file: My CV \(final\)\.pdf \(\d+ KB\), attached", text), text[:300])
    found = re.search(r"/a/([0-9a-f-]{36})", text); pdf_id = found.group(1) if found else "none"
    DOCX = docx()
    st, body = post_files("careers", dict(applicant, firstname="Word", lastname="Applicant"), {"cv_file": ("cv.docx", DOCX, DOCX_MIME)})
    check("Word (.docx) CV accepted", st == 200, f"{st} {body}")
    st, body = post_files("careers", dict(applicant, lastname="Renamed"), {"cv_file": ("resume.docx", PDF, DOCX_MIME)})
    named = ((mails[-1]["body"]["message"].get("attachments") or [{}])[0].get("name")) if mails else ""
    check("a PDF named .docx is saved and sent as .pdf", st == 200 and named == "resume.pdf", f"{st} {named}")
    for label, files in [
        ("a program renamed .pdf", {"cv_file": ("cv.pdf", b"MZ\x90\x00" + os.urandom(4000), "application/pdf")}),
        ("a Word file with macros", {"cv_file": ("cv.docx", docx(["word/vbaProject.bin"]), DOCX_MIME)}),
        ("a Word file with an embedded object", {"cv_file": ("cv.docx", docx(["word/embeddings/oleObject1.bin"]), DOCX_MIME)}),
        ("an old .doc file", {"cv_file": ("cv.doc", b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1" + os.urandom(4000), "application/msword")}),
        ("a file over 3 MB", {"cv_file": ("big.pdf", b"%PDF-1.4\n" + os.urandom(3000000), "application/pdf")}),
        ("an empty file", {"cv_file": ("cv.pdf", b"", "application/pdf")}),
        ("a second, undeclared file field", {"cv_file": ("cv.pdf", PDF, "application/pdf"), "photo": ("me.pdf", PDF, "application/pdf")}),
    ]:
        mails.clear()
        st, body = post_files("careers", dict(applicant, lastname="Refused"), files)
        why = "; ".join(f"{e['field']}: {e['reason']}" for e in body.get("errors", [])) or body.get("code", "")
        check(f"refused: {label:38} -> {why[:70]}", st == 400 and not mails, f"{st} {why}")
    st, body = post_files("contact", good, {"cv_file": ("cv.pdf", PDF, "application/pdf")})
    check("refused: a file sent to a form without file fields", st == 415, f"{st} {body}")

    print("== the applications page: no entry without a valid Access token")
    for label, tok in [("no token", ""), ("a token for another Access application", access_token(aud="0" * 64)),
                       ("a token with a forged signature", access_token(tamper=True)), ("an expired token", access_token(exp=-120))]:
        st, h, b = admin("/", token=tok)
        check(f"refused: {label}", st == 403 and b"Aisha" not in b, str(st))
    for path in ["/a/" + pdf_id, "/a/" + pdf_id + "/cv", "/export.xlsx", "/export.zip"]:
        st, h, b = admin(path, token="")
        check(f"refused without a token: {path[:12]}", st == 403, str(st))

    print("== the applications page: list, one application, CV")
    st, h, b = admin("/")
    page = b.decode()
    check("list shows the applications, marked as tests", st == 200 and "Aisha Pdf" in page and "Word Applicant" in page and 'class="chip"' in page, str(st))
    check("list cannot be framed, cached or indexed", "frame-ancestors 'none'" in h.get("Content-Security-Policy", "") and h.get("Cache-Control") == "no-store" and "noindex" in h.get("X-Robots-Tag", ""))
    st, h, b = admin("/?q=Refused")
    check("refused applications were not saved", st == 200 and "No applications match" in b.decode())
    st, h, b = admin("/?q=MAILFAIL")
    check("the application whose email failed is saved and marked Not sent", st == 200 and "Aisha MAILFAIL" in b.decode() and "Not sent" in b.decode())
    st, h, b = admin("/a/" + pdf_id)
    d = b.decode()
    check("one application shows every answer and the CV", st == 200 and all(x in d for x in ["aisha.rahman@example.com", "+60 12 345 6789", "Example Hospital",
          "Engineering", "Southeast &amp; East Asia Pacific", "https://linkedin.com/in/aisha", "Ten years in HIS delivery.", "My CV (final).pdf"]))
    check("applicant links open without passing on the page address", 'rel="noopener noreferrer nofollow"' in d and h.get("Referrer-Policy") == "no-referrer")
    st, h, b = admin("/a/" + pdf_id + "/cv")
    check("CV download: the same bytes, as a sandboxed attachment", st == 200 and b == PDF and h.get("Content-Type") == "application/pdf"
          and h.get("Content-Disposition", "").startswith("attachment") and "sandbox" in h.get("Content-Security-Policy", ""), f"{st} {h.get('Content-Type')}")

    print("== Excel and ZIP downloads")
    import openpyxl, datetime
    def row_for(ws, app_id):
        heads = [c.value for c in ws[1]]
        for r in ws.iter_rows(min_row=2):
            if r[heads.index("Application ID")].value == app_id: return heads, r
        return heads, None
    st, h, b = admin("/export.xlsx")
    ok = st == 200 and h.get("Content-Type", "").startswith("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
    ws = openpyxl.load_workbook(io.BytesIO(b)).active if ok else None
    heads, row = row_for(ws, pdf_id) if ws else ([], None)
    check("Excel opens: a row per application, a column per answer", ok and heads[:3] == ["Received (UTC)", "First name", "Last name"]
          and all(x in heads for x in ["Phone", "Works or studies at", "LinkedIn", "CV or portfolio", "CV file", "About them", "Consent"]) and row is not None, str(heads))
    if row is not None:
        get = lambda col: row[heads.index(col)]
        check("Excel: real dates, every answer, working links", isinstance(get("Received (UTC)").value, datetime.datetime) and get("Phone").value == "+60 12 345 6789"
              and get("Email").hyperlink.target == "mailto:aisha.rahman@example.com" and get("LinkedIn").hyperlink.target == "https://linkedin.com/in/aisha"
              and get("CV file").value == "My CV (final).pdf" and get("CV file").hyperlink.target.endswith("/a/" + pdf_id + "/cv")
              and get("About them").value == "Ten years in HIS delivery.\nHappy to talk." and get("Test submission").value == "Yes")
        check("Excel: no cell is a formula", all(c.data_type != "f" for r in ws.iter_rows() for c in r))
    st, h, b = admin("/export.zip")
    z = zipfile.ZipFile(io.BytesIO(b)) if st == 200 else None
    names = z.namelist() if z else []
    check("ZIP opens and every entry checks out (CRC, sizes)", z is not None and z.testzip() is None, str(st))
    pdfs = [x for x in names if x.startswith("CVs/") and "Aisha Pdf" in x]
    check("ZIP: the CVs folder holds each CV, unchanged", bool(pdfs) and z.read(pdfs[0]) == PDF and any(x.startswith("CVs/") and x.endswith(".docx") for x in names), str(names[:6]))
    books = [x for x in names if x.endswith(".xlsx")]
    if books and pdfs:
        heads2, row2 = row_for(openpyxl.load_workbook(io.BytesIO(z.read(books[0]))).active, pdf_id)
        target = row2[heads2.index("CV file")].hyperlink.target if row2 is not None else ""
        check("ZIP: the workbook's CV links point at the files beside it", target == "CVs/" + urllib.parse.quote(pdfs[0][4:]), target)

    print("== deleting")
    st, h, b = admin("/a/" + pdf_id + "/delete", method="POST", headers={"Origin": "https://evil.example"})
    check("delete from another site refused", st == 403, str(st))
    st, h, b = admin("/a/" + pdf_id + "/delete", method="POST", headers={"Origin": ADMIN})
    check("delete: done, back to the list", st == 303 and h.get("Location") == "/?deleted=1", f"{st} {h.get('Location')}")
    st1 = admin("/a/" + pdf_id)[0]; st2 = admin("/a/" + pdf_id + "/cv")[0]
    check("deleted: the application and its CV file are gone", st1 == 404 and st2 == 404, f"{st1} {st2}")

    print(f"\n{sum(results)}/{len(results)} checks passed")
    sys.exit(0 if all(results) else 1)

if __name__ == "__main__":
    main()
