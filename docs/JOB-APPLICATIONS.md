# The careers page and its form

`/careers/` (added 2026-11-17) invites people to introduce themselves. There are no role pages and the page
makes no promise that roles will open. It exists only in this repository: adeahub.co has no careers page.

## The form ("Introduce yourself")

The page has its own form, `<form data-form="careers">`, sent the same way as the other forms:
`public/assets/js/forms.js` posts it to the site's Worker (`POST /api/forms/careers`), which applies every check
described in `docs/FORMS-AND-SECURITY.md` (origin, rate limit, honeypot, Turnstile, consent, field validation). On
success the page shows its thank-you panel.

| field | name | required | checked as |
|---|---|---|---|
| First name, Last name | `firstname`, `lastname` | yes | names |
| Email | `email` | yes | email address |
| Phone | `phone` | no | digits, spaces, `+ ( ) - .`, at least six digits |
| Where you work or study now | `company` | yes | text |
| Area of interest | `job_area` | no | one of the seven areas in `src/forms.json` |
| Where you are based | `region` | no | one of the Contact form's three regions |
| Your CV | `cv_file` | no | a file: PDF or Word (.docx), up to 3 MB, checked by its content (see "CV files") |
| LinkedIn profile | `linkedin_url` | no | web address; `https://` is added if it was left out |
| Link to your CV or portfolio | `cv_url` | no | web address, as above |
| About you | `about` | yes | up to 1,500 characters, at most three links |

**Where it goes: saved on the applications page, and emailed to careers@adeahub.co; never HubSpot.** The Worker
first saves each application (every answer and the CV file) in the database behind the applications page (see
"The applications page"), then emails it through Microsoft Graph **from marketing@adeahub.co to careers@adeahub.co**,
CV attached, with the applicant as Reply-To, so replying answers the applicant. Plain text, no copy in marketing@'s
Sent Items:

```
From: marketing@adeahub.co        To: careers@adeahub.co        Reply-To: Aisha Rahman <aisha.rahman@example.com>
Subject: Job application: Aisha Rahman (Delivery and implementation)

Job application from the careers page of the adeahub website

First name: Aisha
Last name: Rahman
Email: aisha.rahman@example.com
Phone: +60 12 345 6789
Works or studies at: Example Hospital
Area of interest: Delivery and implementation
Based in: Southeast & East Asia Pacific
LinkedIn: https://linkedin.com/in/aisha
CV or portfolio: https://drive.example.com/cv.pdf
CV file: Aisha Rahman CV.pdf (245 KB), attached

About them:
Ten years implementing hospital systems across Malaysia and Brunei.

--
Sent from https://adeahub.co/careers/ on 2026-12-04 04:33 UTC.
The applicant ticked the consent box: "I agree to adeahub processing …" (version 2026-12-01-v2).
Saved with the other applications: https://adeahub-careers-admin.misty-dawn-f588.workers.dev/a/<id>
Reply to this email to answer the applicant. The links above were typed by the applicant: check them before opening.
```

Applications sent from staging or a version preview have subjects starting `[TEST: staging]` and are marked
"Test" on the applications page.

- **Configuration:** the `careers` intent in `src/forms.json` (`"delivery": "email"`, `"store": true`, the `files`
  rule, the `email` block: recipient setting, subject, labels); `deliverApplication` in `src/worker.js`, file checks
  in `src/files.js`; settings `MS_TENANT_ID`, `MS_CLIENT_ID`, `MAIL_FROM`, `CAREERS_MAIL_TO`, `CAREERS_ADMIN_URL` and
  the bindings `CAREERS_DB` (D1 database `adeahub-careers`) and `CAREERS_FILES` (KV namespace `adeahub-careers-files`)
  in `wrangler.jsonc`; the secret `MS_CLIENT_SECRET` in Cloudflare. Schema: `migrations/careers/`.
- **Microsoft 365 side:** an Entra app that Exchange allows to send as marketing@adeahub.co only. Steps for IT:
  [CAREERS-EMAIL-SETUP.md](CAREERS-EMAIL-SETUP.md). Until it is set up, applications are saved but not emailed
  (the applications page shows "Email not set up").
- **If sending fails** (Microsoft unreachable, secret expired), the application is still saved and the applicant
  sees it as sent; the applications page marks it "Not sent", so check there. Only when it can be neither saved nor
  emailed does the applicant see an error, which offers careers@adeahub.co (`data-fallback-email` on the form).
  Workers Logs: filter on `mail` or `careers`.
- **Not a lead.** The form's success event is `job_application_submitted` (`data-track-event`), not the
  `hs_form_success` event that Tag Manager counts as a lead in Google Analytics, so applications do not inflate lead
  numbers. The HubSpot tracking code that Tag Manager loads on every page does not see the form
  (`data-hs-do-not-collect`).
- **Tests:** `tools/test_forms.py` checks the email (sender, recipient, Reply-To, subject, body, attachment, nothing
  sent to HubSpot), the CV checks, and the applications page (sign-in, list, CV download, Excel and ZIP, deleting)
  against local stand-ins; nothing reaches Microsoft or Cloudflare.

## CV files

Applicants may attach one CV (optional; the link field stays for portfolios and larger files).

- **Types:** PDF and Word **.docx** only, recognised by their content, not their name: a PDF starts with `%PDF-`; a
  .docx is a ZIP archive containing `word/document.xml`. A file in disguise (a program renamed `cv.pdf`) is refused;
  a PDF named `.docx` is saved as `.pdf`. Old `.doc` files and Word files with macros, ActiveX controls or embedded
  objects (`vbaProject.bin` and other `.bin` parts) are refused, because they can carry code; the applicant is asked
  for a PDF. The file name is cleaned (no folders or odd characters).
- **Size:** up to 3,000,000 bytes. Microsoft Graph's `sendMail` takes at most 4 MB per request, and a file grows by a
  third when attached, so 3 MB is the largest that can travel in the email. The browser checks type and size before
  sending (`forms.js`); the Worker checks again (`src/files.js`).
- **Where it goes:** attached to the email to careers@, and saved with the application (KV, key `cv/<id>`).
  Exchange Online Protection scans attachments on mail inside the organisation too. Files downloaded from the
  applications page are served as downloads (never opened in the page) with a sandbox policy.

## The applications page

**https://adeahub-careers-admin.misty-dawn-f588.workers.dev**: every application, newest first, for the people
allowed in. It is its own Worker, `adeahub-careers-admin` (`src/careers-admin.js`, `wrangler.careers-admin.jsonc`),
separate from the website, so that the whole of its address sits behind a sign-in.

- **List:** search (name, email, any answer), filter by area of interest and dates (UTC), hide test submissions.
  Each row shows when it arrived, the applicant, area, region, the CV (download) and whether the email went out.
- **One application:** every answer, the "About you" text, the CV download, an "Email <name>" button, the consent
  line the applicant ticked (and its version), the page it was sent from, and its ID.
- **Excel:** downloads the list as shown (same search and filters) as an .xlsx workbook: one row per application;
  columns Received (UTC, a real date), every answer in the email's order, CV file, About them, Consent, Email to
  careers mailbox, Test submission, Sent from, Application ID. Header row frozen and filterable; email addresses and
  links are clickable; every value is text, never a formula, so nothing an applicant typed can run in Excel. The CV
  file column links to the CV on this page (sign-in needed).
- **Excel and CVs (.zip):** the same workbook plus a `CVs` folder with every CV, named `<date> <name>.pdf`. Unpack
  the ZIP and the workbook's CV links open the files beside it. Up to 400 CVs per download (narrow the dates for
  more).
- **Deleting:** "Delete this application" on its page removes the answers and the CV file for good (for example when
  an applicant asks). It does not delete the email in careers@: delete that there too.
- **Retention:** once a day (03:17 UTC) applications older than 36 months, the limit in the privacy policy, are
  deleted with their files (`RETENTION_MONTHS`), and test submissions after 30 days (`TEST_RETENTION_DAYS`).
- **Audit:** every Excel or ZIP export, CV download and deletion is recorded with the signed-in address and time
  (D1 table `audit`, and Workers Logs under `audit`).
- **Backups:** D1 keeps point-in-time recovery for 7 days on the Free plan (30 on Paid), so a deleted application
  can be restored within that window: say so if an applicant asks for erasure.

### Switching on the sign-in (once, by the Cloudflare account owner)

Until this is done the page shows "Not switched on yet" and nothing else.

1. Cloudflare dashboard → **Workers & Pages** → **adeahub-careers-admin** → **Access** tab → **Protect this Worker
   behind Access**. (If Cloudflare asks to set up Zero Trust first, do that: choose a team name and the Free plan,
   which covers up to 50 people.)
2. Choose **All traffic**.
3. Authentication policy: **Email domain** `adeahub.co` lets in anyone with an adeahub.co address, which is too
   wide for job applications. Prefer a list of named people: apply Access, then in **Zero Trust → Access →
   Applications**, edit the new application's policy to **Include → Emails** and list the people who review
   applications. (They sign in with a one-time code sent to that address.)
4. **Apply Access**, then open the page address: Cloudflare asks for an email address, sends a code, and lets in only
   the people on the list.

Nothing needs copying back into the code: the Worker reads who signed in from Cloudflare Access itself and refuses
any request Access did not sign in. Optional extra checks in `wrangler.careers-admin.jsonc`: `ACCESS_AUD` (the
application's AUD tag, so a sign-in for another Access application is refused) and `ADMIN_EMAILS` (a second list
of allowed addresses).

**Deploying the page:** `npx wrangler deploy -c wrangler.careers-admin.jsonc` (Workers Builds deploys only the
website). Schema changes: add a file to `migrations/careers/`, then
`npx wrangler d1 migrations apply adeahub-careers --remote`.

(Before 2026-12-04 the form went to HubSpot through the Contact form with Enquiry Type Careers; an earlier version
embedded a HubSpot job-application form, commit `28b9f4a`. Both are retired: the owner wants applications kept out of
HubSpot. The applications page, the CV upload and the Excel/ZIP exports were added on 2026-12-04 at the owner's
request, to see past applications and download them with their attachments.)

## Copy and people on the page

- The copy states only what the site already says: the verified figures (35M+ users, 8,500+ health facilities,
  200M+ patient records, 17+ locations, 25+ years), the five core values from the About page, and the team areas
  visible in the About page's team titles. The "What happens next" steps and the line "We use these details only to
  consider you for roles at adeahub" were written for this page and should be confirmed by whoever owns hiring.
- "Meet some of the team" shows eight real colleagues, chosen as a mix of regions and crafts (owner's request,
  2026-11-17: no founder, people from different regions): two from the MEA team, one each from India, Malaysia &
  Brunei, Singapore and Thailand, and two from Global Functions. Portraits, names and roles come from the About page;
  the region line is the About page team group (a title's ", Singapore" moves to that line). When someone's title
  changes or they leave, update both pages.
- The other five photos are stock photographs, not adeahub staff, and the page does not present them as staff.

## Photo credits

All five are from Unsplash under the [Unsplash License](https://unsplash.com/license) (free for commercial use, no
attribution required), downloaded 2026-11-17, cropped and converted to WebP in `public/assets/images/careers/`.

| file | photographer | source |
|---|---|---|
| `team-around-laptop.webp` (hero) | Vitaly Gariev | https://unsplash.com/photos/diverse-team-collaborating-around-a-laptop-in-office-yd_RKGH_RH4 |
| `clinicians-reviewing-tablet.webp` (hero, small) | Vitaly Gariev | https://unsplash.com/photos/2kopEHjST-g |
| `team-at-conference-table.webp` | Ngital | https://unsplash.com/photos/six-colleagues-collaborating-around-a-conference-table-with-laptops-RdEFWm0N84o |
| `clinical-team-in-hospital-corridor.webp` | Luis Melendez | https://unsplash.com/photos/Pd4lRfKo16U |
| `colleagues-at-laptop.webp` | Vitaly Gariev | https://unsplash.com/photos/two-colleagues-collaborating-on-a-laptop-in-office-YDWdxElP3XI |

The Unsplash License covers the photographs; it does not include a release from the people shown. That is normal
for stock used as general illustration, and a reason not to caption these people as employees or quote them.

## Later: posting roles

The entomo website generates one page per role from a JSON file per role (`tools/jobs/` in its repository), plus
job-posting structured data for Google. The same model fits here: role pages listed on the careers page above the
"Introduce yourself" form, each sending its applications by email the same way (the role in the subject).
