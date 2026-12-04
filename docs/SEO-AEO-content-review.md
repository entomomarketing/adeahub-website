# SEO and answer-engine content suggestions: for review

Prepared 2026-12-01. **Nothing in this list has been changed on the site.** The approved copy stays exactly as it is
until management signs off an item. The technical work that needed no content change is already done on staging
(see [SEO-AEO.md](SEO-AEO.md)).

Why content matters for answer engines (ChatGPT, Perplexity, Gemini, Google AI Overviews, Copilot): they quote short,
self-contained passages that answer a question directly, prefer pages with specific facts (numbers, names, dates),
and trust facts that are consistent across the web. The site already does several of these well: every product page
opens with a one-sentence definition ("AH Connect is a FHIR-native health data … platform …"), and the statistics are
concrete. The suggestions below build on that.

Each item: what, where, why, and effort. Ticks are for your decisions.

## A. Quick decisions (no new copy, or one line)

- [ ] **A1. "17+ locations" vs "18 offices".** The homepage stat says "17+ locations"; the About page says "18 offices
  spanning Asia Pacific, the Middle East, Europe, and the Americas" and lists 18 cities. Answer engines see two
  different numbers for the same fact. Choose one wording and figure for both pages.
- [ ] **A2. Regions served.** The site's metadata (and the "About" hero) say Asia, the Middle East and Africa, but the
  Contact page lists "Americas & Europe" offices (Houston, Vienna) and the About map shows them. Decide whether the
  official description should include the Americas and Europe; I will align the metadata to match.
- [ ] **A3. Social profiles.** Please send the URLs of any official adeahub accounts besides LinkedIn (Facebook,
  Instagram, YouTube, X). They go into the Organization data that tells search engines which profiles are adeahub's
  (no visible change unless you also want footer icons).
- [ ] **A4. AI training.** Today every crawler is allowed. That includes AI *training* crawlers (GPTBot,
  Google-Extended, ClaudeBot, CCBot), not just AI *search* crawlers. Blocking training crawlers does not stop ChatGPT,
  Perplexity, Gemini or Claude from citing the site in answers, but some companies prefer to opt out of training.
  Options: (a) keep allowing everything (recommended for maximum visibility, current setting), (b) allow search and
  answer crawlers, block training. This is a policy decision for management.
- [ ] **A5. Product headings.** Each product page's main heading (h1) is the product name plus a claim in one
  heading, which search engines read as one phrase, e.g. "AH Engage 60,000 appointments booked every day". Option:
  keep the look identical but make only the product name and category the heading ("AH Engage: patient engagement
  platform"), with the claim as the line under it. Visible text can stay as it is; the heading text search engines
  read would change, so it needs your approval.

## B. New content that answer engines would quote (needs copy approval)

- [ ] **B1. A short FAQ on each product page (5–6 questions).** The highest-value addition. People ask answer
  engines questions; a page that states the question and a two-to-three sentence answer is the easiest to quote
  (Bing's guidance asks for exactly this). Google stopped showing FAQ rich results in May 2026, so the benefit is in
  answer engines, not Google's result layout. Bing also advises against hiding answers inside accordions, so these
  would be shown open, not collapsed (the Contact FAQ is collapsed today). Answers would use only facts already on
  each page. Suggested questions:
  - AH Connect: What is AH Connect? Which standards does it support (FHIR R4, HL7 v2, …)? Can it connect legacy
    systems without replacing them? Where is it deployed (Egypt's Universal Health Insurance)? Is it vendor-neutral?
  - AH Care: What is AH Care? Which HIMSS EMRAM stages have AH Care hospitals reached? Is it single-instance
    multi-site? Which departments does it cover? Where is it deployed?
  - AH Engage: What is AH Engage? Can it carry the hospital's own brand? What can patients do in the app? How many
    appointments does it handle (60,000 a day)? Which systems does it integrate with?
  - AH Insights: What is AH Insights? How many KPIs come standard (200+)? What can the AI assistant answer? Where does
    the data come from?
  - AH Outbreak Management: What is it? Where has it been used (Malaysia, UAE)? What does it do from detection to
    containment?
  - WorkWise: What is WorkWise? Who makes it (entomo)? What does it cover (performance, scheduling, careers, wellness)?
  - Platform: What is adeahub? How do the products fit together? Is it cloud or on-premise? Which standards?
- [ ] **B2. One plain company definition near the top of About.** About opens with the mission, not with what adeahub
  is. Suggest one sentence under the heading, e.g. "adeahub is a digital health platform for hospitals, health systems
  and ministries of health, part of the entomo group." It gives answer engines an unambiguous description to repeat.
- [ ] **B3. Case-study pages.** Customers shows short case cards. A page per case study (customer, challenge, what was
  deployed, results with numbers, year) gives answer engines something specific to cite for "who uses …" questions.
  Start with the two strongest (Malaysia MOH / MySejahtera; Egypt UHI).
- [ ] **B4. Named authors on blog posts.** Posts are by "adeahub". A named author with role and a two-line bio (and a
  LinkedIn link) is a trust signal for both Google and answer engines, especially on health topics.
- [ ] **B5. Dates on statistics.** Figures such as "35M+ users" or "8,500+ health facilities" are stronger when
  dated ("as of 2026"). A short "Facts and figures" block on About, with each figure and its year, is a page answer
  engines like to quote.
- [ ] **B6. Explainer articles for common questions.** The blog has four posts. Topics people ask answer engines
  about, where adeahub has expertise: "What is FHIR and why do hospitals need it?", "HIS vs EHR vs EMR", "What is a
  health information exchange?", "How to prepare for HIMSS EMRAM Stage 7" (exists), "What is a digital front door?"
  (exists). One a month is enough.
- [ ] **B7. Office addresses.** The Contact page gives cities only. Full addresses for the main offices (at least
  Kuala Lumpur HQ) would let search engines show adeahub for local and map searches, and go into the structured data.

- [ ] **B8. Sources for industry figures in blog posts.** Research on generative answers found that statistics,
  quotations and cited sources make a page noticeably more likely to be used. The posts make claims about national
  programmes (SATUSEHAT, NPHIES, Malaffi…) without links; adding a link or source for each would help.
- [ ] **B9. A "standards and integrations" table on Platform or AH Connect.** Answer engines pick up tables for
  "does X support Y?" questions (FHIR R4, HL7 v2, DICOM, ICD, SNOMED CT, LOINC …, each with a yes/version). Uses only
  facts the pages already state.

## C. Off-site (not website copy, but decides how answer engines describe adeahub)

- [ ] C1. Keep the LinkedIn company page description identical to the site's one-line definition.
- [ ] C2. Create or update listings that answer engines read: Crunchbase, G2 / Capterra (with a few customer
  reviews), Wikidata entry for adeahub.
- [ ] C3. Press coverage and partner pages that mention adeahub by name and link to adeahub.co.

## D. Internal linking and keywords (added 2026-12-04, needs copy approval)

The technical part is done on staging: about 60 links placed on words already in the copy, entity links in the
structured data, and a keyword map per page (see [SEO-AEO.md](SEO-AEO.md)). What remains needs new or changed words.

- [ ] **D1. Put each page's main search phrase in its visible text.** These pages use their main phrase only in the
  browser title, never in the heading or text a visitor (or answer engine) reads. A short phrase in the first
  paragraph under the h1 would close the gap; this goes with A5.

  | Page | Main search phrase | Today it appears in |
  |---|---|---|
  | AH Engage | patient engagement software | title, description |
  | AH Connect | FHIR interoperability platform | title only |
  | AH Insights | healthcare analytics platform | title only |
  | AH Outbreak Management | outbreak response platform | title only |
  | Customers | healthcare case studies | title only |
  | Blog | digital health blog (the page never says "blog") | title only |
  | Newsroom | press releases (the page never says "press release") | title, description |
  | Homepage | digital health platform | title and text, not the h1 |

- [ ] **D2. Visible breadcrumbs on product and company pages** (Home › AH Care), as on the articles and on entomo PX.
  Search engines already get them as structured data; showing them adds one small line above each hero. Design change.
- [ ] **D3. A "Works with" strip at the foot of each product page** linking the two or three products it connects to,
  using the one-line descriptions already in the Products menu. New section.
- [ ] **D4. One line on About that links Careers.** Today only the footer links Careers. For example, under the team
  section: "Want to work with us? See careers at adeahub." Careers is on staging only, so this waits for that release.
- [ ] **D5. Product pages linking to the related article.** AH Care, AH Engage and AH Connect now link to their
  article. AH Insights could link "Hospitals may not be ready for AI" from its adea AI section, but no existing words
  fit; it needs one short sentence.

Copy errors found during the audit, not changed (approved copy; CLAUDE.md asks for the correct version):
- [ ] **D6.** Customers: "AH Care & Healthplug" and "AH Care and Healthplug Mobility". Healthplug is an old product
  name (now AH Engage?). Please confirm the current name.
- [ ] **D7.** Customers: "AH Care 12.x deployment…": a version number, which the site otherwise avoids.
- [ ] **D8.** Homepage WorkWise card: "Powered by Entomo PX". The brand is written lowercase: "entomo PX".

When an item is approved, tell me which, and I will draft the exact copy for sign-off before anything goes on staging.
