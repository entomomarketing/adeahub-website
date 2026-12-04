# Launch preparation, December 2026 (staging only)

Work done on 2026-12-01 so the site can replace the WordPress site on adeahub.co without broken links. **All of it is
on the `staging` branch and the staging preview only.** Production (`main`) is unchanged and stays at live parity
until the owner decides to release. Find the commit with `git log --grep "launch prep"`.

## 1. Pages that only existed on WordPress, now built here

WordPress (checked through its REST API on 2026-12-01) has 14 pages, all already in this repo, and 5 posts, none of
which were. Each post now has its own page at **the same URL as on WordPress**, so links and search results keep
working after the switch.

| Page | URL | Type |
|---|---|---|
| How Interoperability Is Shaping the Future of National Health Systems | `/how-interoperability-is-shaping-the-future-of-national-health-systems/` | Blog, 25 May 2026 |
| The Rise of the Digital Front Door in Patient Engagement | `/the-rise-of-the-digital-front-door-in-patient-engagement/` | Blog, 22 May 2026 |
| HIMSS Stage 7: A Practical Guide to Digital Hospital Maturity | `/himss-stage-7-a-practical-guide-to-digital-hospital-maturity/` | Blog, 22 May 2026 |
| Hospitals may not be ready for AI… Here's how they can be. | `/hospitals-may-not-be-ready-for-ai-heres-how-they-can-be/` | Blog, 22 May 2026 |
| entomo labs signs agreement to acquire … Dedalus … | `/entomo-labs-signs-agreement-to-acquire-the-asia-middle-east-and-africa-amea-operations-of-dedalus-strengthening-its-digital-health-offering/` | Press release, 23 July 2025 |
| Privacy policy (new, not on WordPress) | `/privacy-policy/` | Legal |

Article pages: breadcrumb, title, byline/date/read time, the WordPress featured image, the text in a reading column
(`.prose-article` in `base.css`), share links (LinkedIn, email), "Keep reading" cards (blog) or a media-contact box
(press release), and the closing "Talk to us" band. Each has Article structured data (BlogPosting / NewsArticle),
`og:type=article`, a three-level breadcrumb (Home > Blog/Newsroom > article), a social card and a sitemap entry.

Images: the WordPress originals were copied in under descriptive names
(`blog/*-lg.webp`, `newsroom/entomo-labs-dedalus-amea-agreement.webp`).

### Text corrections made while bringing the posts over (live has the uncorrected text)

- Brand names: "Adeahub" / "AdeaHub" → "adeahub" (all posts); "Workwise" → "WorkWise"; "Entomo Labs" in the press
  release title → "entomo labs" (as in its own body text). The newsroom card now also says "entomo labs" (was "entomo Labs").
- Press release: "DPI- H" → "DPI-H"; "…with Dedalus AMEA.” said Naveen…" → "…AMEA,” said Naveen…"; the three website
  mentions (dedalus.com, entomolabs.co, adeahub.co) are now links.
- "Hospitals may not be ready for AI":
  - "…look to enable interoperability, which involves ability to exchange data … supports continuity of care…" →
    "…look to enable interoperability. The ability to exchange data … supports continuity of care…"
  - "…simplify processes; reducing duplication, and clarifying ownership improve efficiency…" →
    "…simplify processes: reducing duplication and clarifying ownership improve efficiency…"
  - Last paragraph: "…digital health by strengthening interoperability… In doing so we help create … durable impact
    for others." → "…digital health: strengthening interoperability… In doing so, we help create … durable impact."
  - WordPress had split the numbered list into four separate lists and used line breaks instead of paragraphs; both
    were fixed. "Conclusion" is now a heading.
- Empty paragraphs and stray non-breaking spaces removed.

## 2. Blog and Newsroom pages

- Every card now links to the page in this repo (they linked to adeahub.co WordPress URLs, which will disappear).
- The featured blog card ("How Interoperability…") was not linked at all; its image and title now link to the article.
- That card showed placeholder details copied from live: author "Chief Medical Informatics Officer" and date
  "Oct 12, 2025". It now shows "adeahub" and **May 25, 2026**, the post's real publication date. Its category
  "Interoperability • 5 min read" and summary text are unchanged.
- Newsroom "Read Full Story" opens the press release here (no longer in a new tab).

## 3. Privacy policy

New page `/privacy-policy/`, modelled on entomo's policy (entomo.co/privacy-policy, which now redirects to
entomo.ai/privacy-policy): the same sections A–G (general information, use based on law, use based on consent,
U.S., Russia, website forms and retention, India) with adeahub as the website operator, plus a contents list.

Adaptations from entomo's text:
- "entomo" → "adeahub, part of the entomo group" where it means the website operator; "entomo group" where it means
  the group of companies.
- Unsubscribing: entomo's "entomo.ai/unsubscribe" is replaced by "the unsubscribe link in any marketing email from
  adeahub, or write to dataprotection.officer@entomo.co" (adeahub has no unsubscribe page of its own).
- Section F names the website's service providers: Cloudflare (hosting, security, spam check) and HubSpot (enquiries,
  demo requests, newsletter).
- Light grammar fixes; entomo's closing line "reproduced as approved by entomo's legal team" is not used.

**To be confirmed by legal before production** (the text currently says):
1. Contact for all privacy requests: `dataprotection.officer@entomo.co` (entomo's DPO). Is that right for adeahub, or
   should there be an adeahub address (for example privacy@adeahub.co, which would need to be created)?
2. India section: Data Fiduciary "Entomo GTDIC Private Limited, Bangalore, India" (entomo's entity). Correct for adeahub?
3. Retention: 36 months for form data (as entomo). Job applications may need a shorter period, and the HubSpot
   deletion workflow should match whatever is chosen.
4. "following the guidelines set by the privacy rules of the EU and ISO 27701": does this hold for adeahub?
5. Whether to keep the U.S. and Russia sections.
6. "Last updated 1 December 2026": update it when legal approves.

Related changes:
- Footer: "Privacy policy" link in the bottom bar on every page (`tools/chrome.py`, `src/css/site.css`).
- Every form's consent checkbox now ends "…as described in the privacy policy" with a link (contact, talk to us,
  newsletter, careers). `CONSENT_TEXT` in `wrangler.jsonc` updated to match; `CONSENT_TEXT_VERSION` 2026-11-07-v1 → 2026-12-01-v2.

## 4. Redirects for WordPress-only addresses

`public/_redirects` (Cloudflare static redirects, checked by the build): `/home/`, `/category/*`, `/author/*`,
`/elementskit-content/*`, feeds, the Yoast sitemaps → the nearest page or `/sitemap.xml`; the company profile PDF and
the five post images under `/wp-content/uploads/…` → their copies here; `/wp-admin/*` and `/wp-login.php` → home.
Other old `/wp-content/uploads/…` files (images used only inside WordPress) will return the 404 page.

## 5. Newsletter

- HubSpot setup instructions for the admin: [NEWSLETTER-FORM.md](NEWSLETTER-FORM.md).
- Worker: new optional setting `HS_SUBSCRIPTION_NEWSLETTER`. When it holds the newsletter's HubSpot subscription
  type ID, sign-ups are sent with that subscription opted in (so HubSpot may email them). Empty = unchanged behaviour.
- Still needed: the form GUID (`HS_FORM_SUBSCRIBE`) and, if used, the subscription type ID, then a release.

## 6. Build and tooling

- `tools/build.py`: article structured data and `article:*` meta tags, breadcrumbs with a parent, an "Articles and
  press releases" section in `llms.txt`, and a check that every `_redirects` target exists.
- `tools/social_cards.py`: articles are labelled by section (Blog / Newsroom); smaller type for very long titles.
- `public/assets/css/base.css`: `.prose-article` long-form text styles; link style inside consent labels.

## 7. Also included in this staging commit

- Careers page "Meet some of the team": back to the small photos and names (owner request of 2026-11-18).

## Not included / still open

- **AH Connect update** (awaiting the product head): kept out of this commit. It is parked as a git stash and in
  `~/Documents/adeahub/_parked/ah-connect-update-2026-11-18/`, and restored to the working tree uncommitted afterwards.
- **Careers form delivery:** built 2026-12-04 (section 11). It sends from marketing@adeahub.co to careers@adeahub.co,
  with no HubSpot; this replaces the earlier Gmail-to-hr@ plan. It is waiting for IT to create the Microsoft 365 app.
- **Applications page** (section 12): waiting for the owner to switch on Cloudflare Access for the Worker
  `adeahub-careers-admin` and name who may see applications.
- Launch items outside the repo: DNS move to Cloudflare (keep the Microsoft 365 mail records), domains on the Worker,
  zone security settings, HubSpot notifications, legal review of the privacy policy, Search Console.

## 8. SEO and answer-engine round (2026-12-01, second commit)

Technical only; no approved copy changed. Full description, launch settings and sources: [SEO-AEO.md](SEO-AEO.md).
Content ideas waiting for management: [SEO-AEO-content-review.md](SEO-AEO-content-review.md).

- Sitemap `<lastmod>` and new WebPage `dateModified` now track real content changes, not rebuilds.
- Structured data: Organization gains headquarters (Kuala Lumpur), parent company URL, regional and phone contacts
  (all as shown on Contact); WebSite gains `alternateName`; Blog and Newsroom list their articles (ItemList);
  articles name their own photo as the page image.
- RSS feed `/feed.xml` (linked in every page head, listed in robots.txt; WordPress `/feed/` redirects to it).
- IndexNow key file and `tools/indexnow.py` (run after production releases once adeahub.co is live).
- `data-nosnippet` on the product mock-ups (13 containers on 5 pages) so their sample data isn't quoted.
- Production workers.dev address: `X-Robots-Tag: noindex` (`public/_headers`).
- Images: About world map 214 KB → 77 KB (same look); careers team photos get 320 px versions.
- robots.txt documents which crawlers are welcome; docs/FORMS-AND-SECURITY.md no longer recommends Bot Fight Mode.

## 9. Security and tracking round (2026-12-02)

Report and launch runbook: [SECURITY-AND-TRACKING.md](SECURITY-AND-TRACKING.md).
- Forms: `data-hs-do-not-collect` on all four (HubSpot's collected-forms script would have captured them, including
  careers); the build requires it.
- Worker: Turnstile tokens bound to the hostname they were solved on; Unicode line separators become spaces instead of
  joining words.
- CSP (report-only): HubSpot tracking, banner and collected-forms hosts allowed.
- `tools/test_forms.py`: re-runnable form validation tests with a built-in HubSpot stand-in (31 checks).

## 10. Internal linking, keyword map and entity links (2026-12-04)

Same on-page treatment as the entomo PX site. Technical only; no approved copy changed. Details:
[SEO-AEO.md](SEO-AEO.md) (Internal linking, Keyword map, Images); copy items for management:
[SEO-AEO-content-review.md](SEO-AEO-content-review.md) section D.

- About 60 links placed on words already in the copy, on 16 pages: Platform's product cards link to each product
  (whole card clickable); products link to the products and articles they mention; the homepage and About link the
  products, AH Outbreak Management and the press release; the four blog posts link the products they discuss and
  each other; the Newsroom boilerplate, press release and Careers link the products. New styles `.text-link` and
  `.card-link` in `base.css`. Every page except Careers is now linked from another page's content.
- Structured data: the organisation lists its six products; product pages are about their product and name the
  related products; Platform lists its four products; articles name their topics and the products they mention;
  every page carries its keywords. `twitter:image:alt` added.
- `src/site.json`: a keyword map (primary + two secondaries per page), article topics, Platform's product list.
- `tools/build.py`: warns when a page's primary keyword is in neither title nor description, and when no other page
  links to a page from its content; `--keywords` prints where each keyword appears.
- Checked, nothing to change: titles (all ≤ 60 characters) and descriptions (120–160), alt text, image sizes and
  dimensions, file names, article dates in `<time>`.

## 11. Careers form: email instead of HubSpot (2026-12-04)

Owner's request: job applications are sent as an email **from marketing@adeahub.co to careers@adeahub.co**, without
HubSpot. Details: [JOB-APPLICATIONS.md](JOB-APPLICATIONS.md); Microsoft 365 steps for IT:
[CAREERS-EMAIL-SETUP.md](CAREERS-EMAIL-SETUP.md).

- `src/worker.js`: intents with `"delivery": "email"` are sent through Microsoft Graph (`sendMail`, app-only sign-in)
  and never reach the HubSpot code. The message is plain text, the applicant is the Reply-To, and no copy is kept in
  Sent Items. Staging subjects start `[TEST: staging]`. A failure is reported to the applicant, with careers@ as the
  fallback address. The careers block that relayed applications through HubSpot's Contact form is removed.
- `src/forms.json`: `careers` has `"delivery": "email"` and an `email` block (recipient setting, subject, labels).
- `wrangler.jsonc`: `MS_TENANT_ID`, `MS_CLIENT_ID` (empty until IT sends them), `MAIL_FROM`, `CAREERS_MAIL_TO`. The secret
  `MS_CLIENT_SECRET` is entered in Cloudflare. Until all are set the careers form answers "not taking submissions yet".
- `forms.js` and the careers form:
  - `data-fallback-email="careers@adeahub.co"`;
  - `data-track-event="job_application_submitted"`, so applications are no longer counted as `generate_lead`.
- Build check: an emailed form needs an `email` block and its own tracking event.
- `tools/test_forms.py`: Microsoft sign-in and Graph stand-in; 44/44 checks pass (13 new for careers).
- Privacy policy (draft, with legal): Microsoft added to the service providers, for job applications by email.

## 12. Job applications saved, CV upload, applications page with Excel export (2026-12-04)

Owner's request: look at past applications and download them as an Excel sheet with every detail and the
attachments. Details: [JOB-APPLICATIONS.md](JOB-APPLICATIONS.md).

- **CV upload** on the careers form (optional; the CV link field stays): PDF or Word .docx, up to 3 MB, recognised by
  content (`src/files.js`); disguised files, old .doc, and Word files with macros or embedded objects are refused.
  `forms.js` sends a form with a file as multipart and checks type and size first; the picked file shows in a drop
  box (`.form-file` on the careers page). New field label "Your CV" and help line "PDF or Word (.docx), up to 3 MB."
- **Saved:** the Worker saves each application in the D1 database `adeahub-careers` (CV in the KV namespace
  `adeahub-careers-files`) before emailing it, CV attached. A Microsoft failure no longer loses an application: it is
  saved and marked "Not sent". Until IT finishes the email setup, applications are saved only.
- **Applications page:** new Worker `adeahub-careers-admin`, https://adeahub-careers-admin.misty-dawn-f588.workers.dev,
  behind Cloudflare Access (the owner switches it on: JOB-APPLICATIONS.md). List with search and filters, one page per
  application, CV download, Excel export, Excel + all CVs as a ZIP (links in the workbook open the CVs), delete,
  daily deletion after 36 months (tests after 30 days), audit of exports, downloads and deletions.
- `src/forms.json`: `careers` gets `"store": true` and a `files` rule; build check: a file input must match it.
- `tools/test_forms.py`: 83/83 checks pass (39 new: CV files, attachment, sign-in, exports, deleting).
- Privacy policy (draft, with legal): Cloudflare's line now covers storing job applications and CVs; Microsoft's
  mentions the CV attachment. The consent line still reads "the details I have entered": legal may want "and the
  files I have attached".
- R2 (Cloudflare's file storage) is not enabled on the account, so CVs are kept in KV (25 MiB per value, 1 GB on the
  Free plan); no dashboard step was needed.
