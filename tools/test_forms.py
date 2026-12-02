#!/usr/bin/env python3
"""Security and validation tests for the website forms, run against the Worker locally. Nothing reaches HubSpot:
this script runs its own HubSpot stand-in and the Worker is pointed at it.

  1. In one terminal, start the Worker with Cloudflare's public always-pass Turnstile secret and the stand-in:
       npx wrangler dev --port 8787 --ip 127.0.0.1 \\
         --var TURNSTILE_SECRET:1x0000000000000000000000000000000AA \\
         --var HS_SUBMIT_URL:http://127.0.0.1:8799/ \\
         --var HS_FORM_SUBSCRIBE:00000000-0000-4000-8000-000000000000
  2. In another:  python3 tools/test_forms.py          (exit code 0 = every check passed)

Covers: blank and whitespace-only submissions, junk values (digits as names, bad email, unknown dropdown values,
extra fields, bad phone numbers and links, over-long text, link spam), hidden or malicious text (HTML/script,
header injection, invisible characters, which must be cleaned, not kept), the consent checkbox on every form, and one
valid submission per form (contact, demo, careers, newsletter), checking what HubSpot would receive.
The live checks (method, origin, content type, size, Turnstile, rate limit) are in docs/SECURITY-AND-TRACKING.md.
"""
import http.server, itertools, json, sys, threading, urllib.request

BASE, STANDIN_PORT = "http://127.0.0.1:8787", 8799
received = []

class StandIn(http.server.BaseHTTPRequestHandler):
    def do_POST(self):
        body = self.rfile.read(int(self.headers.get("Content-Length", 0))).decode()
        received.append({"path": self.path, "body": json.loads(body)})
        self.send_response(200); self.send_header("Content-Type", "application/json"); self.end_headers(); self.wfile.write(b"{}")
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
    case("ok", "careers", "accept", "careers", dict({k: v for k, v in good.items() if k != "message"}, about="Ten years in HIS delivery.", phone="+60 12 345 6789", region="Southeast & East Asia Pacific", job_area="Engineering", linkedin_url="linkedin.com/in/aisha", cv_url="https://drive.example.com/cv.pdf"))
    case("ok", "newsletter", "accept", "subscribe", {"email": "aisha.rahman@example.com"})
    rec = list(received)
    for r in rec:
        b = r["body"]; print("   stand-in got:", r["path"].split("/")[-1][:8], "| pageName:", b["context"]["pageName"], "| fields:", ", ".join(f"{f['name']}={f['value'][:40]!r}" for f in b["fields"])[:300])

    print(f"\n{sum(results)}/{len(results)} checks passed")
    sys.exit(0 if all(results) else 1)

if __name__ == "__main__":
    main()
