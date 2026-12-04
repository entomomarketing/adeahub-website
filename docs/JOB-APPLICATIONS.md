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
| LinkedIn profile | `linkedin_url` | no | web address; `https://` is added if it was left out |
| Link to your CV or portfolio | `cv_url` | no | web address, as above |
| About you | `about` | yes | up to 1,500 characters, at most three links |

**Where it arrives: an email to careers@adeahub.co, never HubSpot** (since 2026-12-04). The Worker sends each
application through Microsoft Graph **from marketing@adeahub.co to careers@adeahub.co**, with the applicant as
Reply-To, so replying answers the applicant. Plain text, no copy in marketing@'s Sent Items:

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

About them:
Ten years implementing hospital systems across Malaysia and Brunei.

--
Sent from https://adeahub.co/careers/ on 2026-12-04 04:33 UTC.
The applicant ticked the consent box: "I agree to adeahub processing …" (version 2026-12-01-v2).
Reply to this email to answer the applicant. The links above were typed by the applicant: check them before opening.
```

Applications sent from staging or a version preview have subjects starting `[TEST: staging]`.

- **Configuration:** the `careers` intent in `src/forms.json` (`"delivery": "email"`, the `email` block: recipient
  setting, subject, labels); `deliverEmail` in `src/worker.js`; settings `MS_TENANT_ID`, `MS_CLIENT_ID`, `MAIL_FROM`,
  `CAREERS_MAIL_TO` in `wrangler.jsonc` and the secret `MS_CLIENT_SECRET` in Cloudflare.
- **Microsoft 365 side:** an Entra app that Exchange allows to send as marketing@adeahub.co only. Steps for IT:
  [CAREERS-EMAIL-SETUP.md](CAREERS-EMAIL-SETUP.md). Until it is set up, the form says it is not taking submissions
  yet and offers careers@adeahub.co.
- **If sending fails** (Microsoft unreachable, secret expired), the applicant sees an error that offers
  careers@adeahub.co (`data-fallback-email` on the form); nothing is shown as sent that was not. Workers Logs: filter
  on `mail`.
- **Not a lead.** The form's success event is `job_application_submitted` (`data-track-event`), not the
  `hs_form_success` event that Tag Manager counts as a lead in Google Analytics, so applications do not inflate lead
  numbers. The HubSpot tracking code that Tag Manager loads on every page does not see the form
  (`data-hs-do-not-collect`).
- **Tests:** `tools/test_forms.py` checks the email (sender, recipient, Reply-To, subject, body, nothing sent to
  HubSpot, a failure reported as a failure) against a local stand-in; nothing reaches Microsoft.

**No file upload.** The form asks for links (LinkedIn, CV or portfolio), not files.

## If CV uploads are wanted later

Graph can attach files to the email (up to about 3 MB each in a single request). It would need: a file field on the
form, the Worker accepting multipart uploads with a size limit and a file-type check (PDF and Word only), and a
decision on scanning attachments before they reach a mailbox. Exchange Online Protection scans incoming attachments,
but these are sent from inside the organisation. Links avoid all of that, which is why the form uses them.

(Before 2026-12-04 the form went to HubSpot through the Contact form with Enquiry Type Careers; an earlier version
embedded a HubSpot job-application form, commit `28b9f4a`. Both are retired: the owner wants applications kept out of
HubSpot.)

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
