# Newsletter form in HubSpot: setup for the HubSpot admin

The adeahub website has a "Stay ahead in digital health" newsletter sign-up on the Blog page. The website collects the
sign-up itself and sends it to HubSpot through HubSpot's Forms API, so HubSpot needs a form to receive it. Nobody will
see this form's HubSpot design; only its fields and settings matter.

Portal: adeahub (243938139).

## 1. Create the form

Marketing > Forms > Create form > **Embedded form** > Blank template.

- **Name:** `adeahub website: Newsletter`
- **Fields:** one field only.

  | Field | HubSpot property | Required | Notes |
  |---|---|---|---|
  | Email | `email` (Contact) | Yes | the only thing the website sends |

  Don't add any other required field: the website doesn't send one, so HubSpot would reject every sign-up. (If we
  later want first name or organisation as well, the website form changes too; tell the web team first.)

## 2. Form options

- **Lifecycle stage for new contacts:** Subscriber.
- **Submission notifications:** off, or to the marketing inbox only (these are not sales leads).
- **Follow-up email:** optional; a short "thanks for subscribing" email is fine.
- **CAPTCHA:** off. The website already runs its own spam check (Cloudflare Turnstile) before anything reaches HubSpot.
- **Pre-populate fields / cookie tracking:** leave the defaults.

## 3. Data privacy and consent

Pick the option that matches how the portal is set up (Settings > Privacy & Consent):

- **If "data privacy" settings / subscription types are on:**
  1. Settings > Marketing > Email > Subscriptions (Subscription types): create a subscription type called
     `adeahub newsletter`, with a description such as "Monthly insights, case studies and product news from adeahub".
  2. In the form's GDPR / "Notice and consent" options, choose **Consent checkbox for communications** and tick the
     `adeahub newsletter` subscription.
  3. Note the subscription type's **ID** (shown in the subscription type's details or its URL).
- **If they are off:** no extra step. Contacts from the form can be emailed by default until they unsubscribe.

On the website, visitors tick: *"I agree to adeahub processing the details I have entered for the purpose of this
request, as described in the privacy policy."* The website sends this wording to HubSpot as the consent text.

## 4. A list for sending

Create an active list **"Newsletter subscribers (website)"**: contacts who have *submitted the form "adeahub website:
Newsletter"*, minus contacts who unsubscribed. Use it as the recipient list for newsletter emails.

## 5. Send these back to the web team

1. The form's **GUID** (Forms > the form > Share/Embed code: the `formId` value, e.g. `d616357e-71b4-…`).
2. The **subscription type ID** from step 3, if the portal uses subscription types.

The web team puts them into the website's settings (`HS_FORM_SUBSCRIBE` and `HS_SUBSCRIPTION_NEWSLETTER` in
`wrangler.jsonc`) and releases. Until then the website's newsletter box says it is not taking sign-ups yet.

## Not needed

- No fields for name, phone, company or country: one field keeps sign-ups easy.
- No HubSpot embed code on the website: the site keeps its own design and sends the data itself.
