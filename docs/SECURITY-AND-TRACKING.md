# Security and tracking check: adeahub website

Checked 2026-12-02 against the same list the IT team used for entomo.co. The new site runs on a Cloudflare Worker;
adeahub.co itself still serves the WordPress site from AWS (DNS on Route 53). So the checks ran on **staging** and on
the Worker locally, and the protections that only exist on a Cloudflare zone are listed under "At launch".

Legend: **Passed** = verified now · **Fixed** = was missing, fixed on staging today · **At launch** = can only be
switched on when adeahub.co moves to Cloudflare (steps below).

## 1. Security checklist

| # | What was checked | Result | What it means |
|---|---|---|---|
| 1 | Secure connection (encryption) | At launch | Staging runs TLS 1.3 and 1.2, but workers.dev addresses also accept TLS 1.0/1.1 (Cloudflare's fixed setting for workers.dev). On adeahub.co, set Minimum TLS 1.2 and TLS 1.3 on. |
| 2 | Browser protection settings | Passed (one in trial mode) | HSTS, nosniff, frame, referrer, permissions and cross-origin headers on every response. The Content-Security-Policy is in report-only (trial) mode; HubSpot's scripts were added to it today (**Fixed**), so it can be switched on a week after launch without breaking tracking. |
| 3 | Form rejects blank submissions | Passed | Empty and spaces-only submissions refused on all four forms; the browser also stops an empty form before sending. |
| 4 | Form rejects junk data | Passed | Digits as names, bad emails, unknown dropdown values, extra fields, bad phone numbers and links, over-long text and link spam are refused with a clear reason. |
| 5 | Form blocks hidden malicious text | Passed (**Fixed**) | HTML/script, email header injection and links in names are refused; invisible characters are removed. Fixed today: an invisible line-separator character between two words used to join them ("ExampleHospital"); it now becomes a space. |
| 6 | Consent tick-box is required | Passed | Every form is refused without the consent tick. |
| 7 | Form only accepts proper submissions | Passed | Retested on staging: GET (405), unknown form (404), wrong content type (415), body over 16 KB (413), broken JSON (400) are refused. |
| 8 | Other websites can't misuse our form | Passed | Retested on staging: another site's Origin, no Origin, or a cross-site browser request is refused (403). |
| 9 | Protection against spam floods | Passed / At launch | The human check (Turnstile) is active: a fake token is refused (403). The Worker's own rate limit is approximate (Cloudflare counts per machine): it refused repeated posts on the production address after about 10, but not on staging. The hard limit is the zone rate-limit rule at launch. Bots that fill the hidden field get a fake "thank you" and nothing is sent. |
| 10 | No private files exposed | Passed | Retested on staging: .git, .env, wrangler config, source code, build tools, docs, _headers/_redirects and .DS_Store all return 404. Only `public/` is published. |
| 11 | Search engine settings | Passed | robots.txt allows search engines; the sitemap lists only adeahub.co pages (21). |
| 12 | Test (staging) site hidden from Google | Passed | Staging sends `X-Robots-Tag: noindex`; the production workers.dev copy will too (`public/_headers`). |
| 13 | Live site switched to the new website | At launch | adeahub.co still serves WordPress. Email records to keep are listed below. |
| 14 | Web addresses redirect correctly | Passed / At launch | Old WordPress addresses redirect (tested). http→https and www→adeahub.co are zone settings at launch (workers.dev serves plain http without redirecting). |
| 15 | Firewall protection | At launch | Cloudflare Managed Ruleset on the adeahub.co zone. |
| 16 | Form can't be reached around the firewall | **Fixed** / At launch | Fixed today: a human-check token now only works on the address it was solved on, so a token from adeahub.co can't be replayed against the workers.dev copy. At launch: remove the workers.dev host from the Turnstile widget and from `PRODUCTION_HOSTS`, so forms only work through adeahub.co and its firewall. |
| 17 | Visitor location recorded correctly | Passed | The Worker reads the visitor's real address (`CF-Connecting-IP`) and passes it to HubSpot; rate limits apply per visitor. |

Re-run the form checks any time: `python3 tools/test_forms.py` (instructions at the top of the file; nothing reaches
HubSpot). A browser test of all four forms at desktop and phone width (fill, submit, thank-you message, Tag Manager
event) also passed against the local Worker.

## 2. Tracking

| What | Status | Notes |
|---|---|---|
| Google Tag Manager | Passed | Container `GTM-KWRK59TQ` (account "adeahub.co"), the same one WordPress uses. The new site loads it only on adeahub.co (not on staging; add `?tags=on` to a staging URL to test). |
| Google Analytics 4 | Passed, but no conversions | Property "entomo, AdeaHub Website", stream https://adeahub.co, `G-Y6WB8T7M08`, loaded by GTM on every page; receiving traffic. Events `Talk_to_us` and `Request_a_demo` fire on those button clicks. **No key events are defined, so no form submission is counted as a lead** (GA itself recommends a `generate_lead` key event). |
| HubSpot tracking | Passed (**Fixed**) | Loaded by GTM (portal 243938139); the `hubspotutk` cookie is set and the Worker passes it with each form, so HubSpot links submissions to the visitor's page history. Fixed today: HubSpot's "collected forms" script was capturing the site's own forms, which would have duplicated every submission and **sent job applications into HubSpot**. All four forms now carry `data-hs-do-not-collect` (proven in a browser: a control form is captured, ours are not), and the build refuses a form without it. |
| Other pixels | None | No Meta, LinkedIn, Google Ads or other pixels on the live site or in the container. |
| Google Search Console | Not confirmed | The Google account signed in on this computer (entomomarketing@gmail.com) has no access to an adeahub.co property, and there is no Google verification record in DNS or on the site. Either it is verified under another account (via GTM/GA), or not at all. |
| Cookie consent | Decision | GA4 and HubSpot set cookies on the first page view and there is no cookie banner (same as WordPress today). HubSpot's banner script loads but no banner is configured. A banner is needed for visitors from the EU/UK; the privacy policy already describes the cookies. |

### Changes in your Google and HubSpot accounts (not in the website)
1. **GTM: form submissions count as leads. Done 2026-12-02** (owner's go-ahead): container version 6 adds the
   variable `DLV - form_intent`, the trigger `CE - website form submitted (hs_form_success)` and the tag
   `GA4 - generate_lead (website form submitted)` (event `generate_lead`, parameter `form_type` = contact, demo,
   subscribe; careers sends `job_application_submitted` instead since 2026-12-04, so job applications are not leads). Verified in the browser: a form success sends `generate_lead` to `G-Y6WB8T7M08`. It does
   nothing on WordPress, which never sends that event. Three labelled test events (`form_type` = `test`) were sent
   from staging to make the event appear in GA.
   **Still to do:** GA4 > Admin > Events > Recent events: star `generate_lead` to make it a key event, once GA lists it
   (GA's newer screens have no "create by name" button; new events usually appear within 24 hours). Don't use GA's
   "Track as key event" suggestion for `/contact` page views; it would count visits, not leads.
2. **Search Console: Domain property `adeahub.co` added 2026-12-02** to the account that holds entomo.ai, waiting
   for verification. IT adds this TXT record at the root of adeahub.co in Route 53 (it moves with the other records
   at launch), then click Verify in Search Console:
   `google-site-verification=00n5KchH7MXlA_bR3J3KD3eBfZ4sK6uHbLNYl0r5I4w`
   After verification: submit `https://adeahub.co/sitemap.xml`, link the property in GA4 (Admin > Product links >
   Search Console links), and verify in Bing Webmaster Tools (it can import from Search Console).
3. **GA4 settings worth checking:** Admin > Data retention (set 14 months; the default is 2), and an internal-traffic
   filter for office IPs if wanted.
4. **HubSpot:** optional belt-and-braces: Settings > Marketing > Forms > Non-HubSpot forms: turn collection off for
   adeahub.co (the site has no forms HubSpot should collect).
5. **Cookie consent:** not needed for now (owner, 2026-12-02: the site does not target EU/UK visitors).

## 3. Launch-day runbook (Cloudflare)

Do these in order when adeahub.co moves from Route 53 to Cloudflare:

1. **Add the zone** adeahub.co to the Cloudflare account and let it scan DNS. Compare with a full export from Route 53
   (public lookups can't list every record). Records seen today that must survive:
   - MX `0 adeahub-co.mail.protection.outlook.com`
   - TXT: SPF `v=spf1 include:spf.protection.outlook.com include:243938139.spf06.hubspotemail.net -all`,
     `MS=ms20952227`, Anthropic and Atlassian verification, two other verification tokens
   - CNAME (DNS only, grey cloud): `autodiscover`, `selector1._domainkey`, `selector2._domainkey` (Microsoft 365
     DKIM), `hs1-243938139._domainkey`, `hs2-243938139._domainkey` (HubSpot DKIM), `enterpriseregistration`,
     `enterpriseenrollment`
   - `_dmarc` TXT `v=DMARC1; p=none;` (consider `p=quarantine` once reports are clean: email security)
   - The apex and `www` A records point at the WordPress server today; they are replaced by the Worker in step 3.
2. **SSL/TLS:** encryption mode Full (strict); Edge Certificates: Minimum TLS Version 1.2, TLS 1.3 on, Always Use
   HTTPS on, Automatic HTTPS Rewrites on. Leave the zone's HSTS off (`_headers` sends it).
3. **Worker:** Workers & Pages > adeahub > Settings > Domains & Routes: add custom domains `adeahub.co` and
   `www.adeahub.co`. Rules > Redirect Rules: `www.adeahub.co/*` → `https://adeahub.co/$1`, 301.
4. **Security:** WAF > Managed rules: Cloudflare Managed Ruleset on. Rate limiting rule: `(http.request.method eq "POST"
   and starts_with(http.request.uri.path, "/api/forms/"))`, per IP, Block. Free plan: 10-second period only (e.g. 3
   requests per 10 s); paid plans: 10 requests per minute. Bots: **Bot Fight Mode off** (see docs/SEO-AEO.md);
   AI crawler policies Search/Agent/Training = Allow; managed robots.txt off.
5. **Close the side door (item 16):** Turnstile > adeahub-website-forms > Hostnames: remove
   `adeahub.misty-dawn-f588.workers.dev`; in `wrangler.jsonc`, remove it from `PRODUCTION_HOSTS`; release. Keep
   the staging hostname for testing.
6. **Check:** the live checks below against `https://adeahub.co`, a real test submission on each form with the
   owner's go-ahead (then delete the test contacts in HubSpot), GA4 Realtime shows the visit, HubSpot shows the
   page view.
7. **After a clean week:** rename `Content-Security-Policy-Report-Only` to `Content-Security-Policy` in `public/_headers`
   (check Workers Logs for "csp-report" first). Run `python3 tools/indexnow.py --all --send`.

## 4. Live checks (copy and run; none of these reach HubSpot)

```sh
SITE=https://adeahub.co            # or https://staging-adeahub.misty-dawn-f588.workers.dev
A=$SITE/api/forms/subscribe; J='Content-Type: application/json'
curl -s -w ' %{http_code}\n' $A                                                           # 405 method
curl -s -w ' %{http_code}\n' -X POST -H "$J" -H 'Origin: https://evil.example' -d '{}' $A # 403 origin
curl -s -w ' %{http_code}\n' -X POST -H "$J" -d '{}' $A                                   # 403 origin (no Origin)
curl -s -w ' %{http_code}\n' -X POST -H 'Content-Type: text/plain' -H "Origin: $SITE" -d x $A   # 415
curl -s -w ' %{http_code}\n' -X POST -H "$J" -H "Origin: $SITE" -d '{bad' $A              # 400 json
curl -s -w ' %{http_code}\n' -X POST -H "$J" -H "Origin: $SITE" -d '{"fields":{"email":"a@b.co","website_consent_given":"true"},"turnstile":"fake"}' $A   # 403 turnstile
for p in .git/config .env wrangler.jsonc src/worker.js _headers; do curl -s -o /dev/null -w "%{http_code} $p\n" $SITE/$p; done   # all 404
curl -sI $SITE/ | grep -iE 'strict-transport|x-content-type|x-frame|referrer|permissions|cross-origin|content-security'
for v in tls1 tls1_1 tls1_2 tls1_3; do echo | openssl s_client -connect ${SITE#https://}:443 -$v 2>&1 | grep -m1 -E 'Protocol|alert|handshake' ; done   # 1.0/1.1 must fail on adeahub.co
```
