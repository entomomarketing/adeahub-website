# Careers form email: Microsoft 365 setup (for IT)

**What it does.** When someone submits the job-application form on the adeahub website (`/careers/`), the website's
Cloudflare Worker sends the application as an email **from marketing@adeahub.co to careers@adeahub.co**, with the
applicant as Reply-To and, if they attached one, their CV (PDF or Word .docx, at most 3 MB, checked by the website
first). It uses the Microsoft Graph API (`sendMail`). HubSpot is not involved. The website also keeps a copy of each
application on its own sign-in page for the hiring team (docs/JOB-APPLICATIONS.md); that needs nothing from IT.

**What the website needs from Microsoft 365.** An app registration that is allowed to send mail **as
marketing@adeahub.co and no other mailbox**. The limit is enforced by Exchange Online (RBAC for Applications), not by
the website. The app cannot read mail, cannot send as anyone else and has no tenant-wide permission.

No DNS changes are needed: the mail is sent inside Exchange Online, so the existing SPF, DKIM and DMARC records apply.

Time: about 20 minutes, plus up to 2 hours for Exchange to apply the permission.

## Who can do it
- **Entra ID:** Application Administrator (or Cloud Application Administrator), to register the app.
- **Exchange Online:** a member of the Organization Management role group, to grant the scoped permission.
  Microsoft's doc also lists the Exchange Administrator role in Entra ID.
- PowerShell with the `ExchangeOnlineManagement` module.

## Step 1. Register the app (Entra admin center)
1. Entra admin center (entra.microsoft.com) → **App registrations → New registration**.
2. Name: `adeahub website mailer`. Supported account types: **Accounts in this organizational directory only**.
   Redirect URI: none. **Register**.
3. On the app's **Overview** page, note the **Application (client) ID** and the **Directory (tenant) ID**.
4. **Do not add any API permission** under "API permissions" and do not grant admin consent. In particular, do not add
   Microsoft Graph `Mail.Send` there: a permission granted in Entra ID applies to **every** mailbox in the tenant, and
   Exchange's per-mailbox limit cannot narrow it ("permissions are additive"). The permission is granted in Step 3,
   limited to one mailbox.

## Step 2. Create a client secret
1. In the app: **Certificates & secrets → Client secrets → New client secret**.
2. Description: `Cloudflare Worker adeahub`. Expiry: **12 months** (put a reminder in the calendar two weeks before).
3. Copy the **Value** right away; it is shown only once. Do not send it by email or chat: enter it in Cloudflare
   yourself (Step 5) or hand it over through the password manager.

## Step 3. Allow the app to send as marketing@adeahub.co only (Exchange Online PowerShell)
You need the **Object ID of the enterprise application** (service principal): Entra admin center → **Enterprise
applications** → `adeahub website mailer` → **Object ID**. Do not use the Object ID from the App registrations page;
it is a different value.

```powershell
Connect-ExchangeOnline

# 1. Make the app known to Exchange
New-ServicePrincipal -AppId <Application (client) ID> -ObjectId <Enterprise application Object ID> -DisplayName "adeahub website mailer"

# 2. A scope that contains the marketing mailbox and nothing else
New-ManagementScope -Name "adeahub website mailer - marketing mailbox" -RecipientRestrictionFilter "PrimarySmtpAddress -eq 'marketing@adeahub.co'"

# 3. Grant Mail.Send within that scope only
New-ManagementRoleAssignment -App <Application (client) ID> -Role "Application Mail.Send" -CustomResourceScope "adeahub website mailer - marketing mailbox"

# 4. Check: InScope must be True for marketing@ and False for any other mailbox
Test-ServicePrincipalAuthorization -Identity <Application (client) ID> -Resource marketing@adeahub.co
Test-ServicePrincipalAuthorization -Identity <Application (client) ID> -Resource careers@adeahub.co
```

If step 2 rejects the filter, scope by alias instead: `-RecipientRestrictionFilter "Alias -eq 'marketing'"` (use the
mailbox's real alias), then repeat step 4.

Exchange caches app permissions: the grant takes effect **between 30 minutes and 2 hours** later. The test command in
step 4 is not cached, so it shows the result straight away.

## Step 4. Check the two mailboxes
- **marketing@adeahub.co** sends the mail. A user mailbox and a shared mailbox both work. The website does not keep
  a copy in its Sent Items (applications live only in careers@).
- **careers@adeahub.co** receives them: a shared mailbox, a group or a user mailbox. Make sure it also accepts mail
  from outside the organisation. If the website cannot send, the form tells the applicant to write to careers@
  directly.
- Decide who reads careers@ and how long applications are kept there. The website's privacy policy (draft, with
  legal) says form data is kept for at most 36 months; a retention policy on the mailbox would enforce it.

## Step 5. Give the website the values
- **Tenant ID and Application (client) ID:** send them to the web team. They are not secret, and they go into the
  website's settings (`wrangler.jsonc`).
- **Client secret:** enter it in Cloudflare yourself, or have the Cloudflare account owner enter it:
  dash.cloudflare.com → **Workers & Pages → adeahub → Settings → Variables and Secrets → Add**.
  Type: **Secret**. Name: `MS_CLIENT_SECRET`. Value: the secret from Step 2. **Deploy**.
  The secret never goes into the code, a file or an email.

The web team then updates the staging site and sends **one test application** (subject starting `[TEST: staging]`)
once the business owner agrees. Check that:
- it arrives in careers@ from marketing@;
- **Reply** goes to the applicant's address.

## Later: renewing or removing it
- **Secret expiry.** Before it expires, create a new client secret (Step 2), replace `MS_CLIENT_SECRET` in Cloudflare,
  then delete the old secret in Entra. If it expires first, the careers form shows an error and asks applicants to
  email careers@; the website's logs show `mail: token rejected 401 invalid_client`.
- **If the secret leaks:** delete it in Entra (Certificates & secrets) at once and create a new one. A leaked secret
  can only send mail as marketing@adeahub.co, and only until it is deleted.
- **To switch it off:** delete the app registration, or remove the grant with
  `Get-ManagementRoleAssignment -RoleAssignee <Application (client) ID> | Remove-ManagementRoleAssignment`.
- To send from or to different addresses, change `MAIL_FROM` / `CAREERS_MAIL_TO` in `wrangler.jsonc`. A different
  sender also needs a new scope in Step 3.

Sources: [Microsoft: Role Based Access Control for Applications in Exchange Online](https://learn.microsoft.com/en-us/exchange/permissions-exo/application-rbac) ·
[Microsoft Graph: user sendMail](https://learn.microsoft.com/en-us/graph/api/user-sendmail) ·
[Microsoft: client credentials flow](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-client-creds-grant-flow)
