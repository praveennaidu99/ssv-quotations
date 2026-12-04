# Cloud backup — setting up Supabase (about 15 minutes)

Step 1 of the online version: your 3 email addresses can sign in, and the app keeps a copy of all the
data online a few seconds after every save. The app otherwise works exactly as before, and the printed
invoice, quotation, challan and proforma formats do not change.

## 1. Create the project
1. Go to **supabase.com** → sign up / sign in → **New project**.
2. Name: `ssv-quotations`. Region: **South Asia (Mumbai)**. Choose a strong database password and keep it
   somewhere safe (you will not need it day to day).
3. Wait until the project says it is ready.

## 2. Create the backups table and the 3-email rule
1. Open **SQL Editor** → **New query**.
2. Open `supabase/schema.sql` from this folder, copy all of it, and paste it in.
3. Verify the 3 allowed Gmail addresses near the top (all **lowercase**):
   ```sql
   insert into public.allowed_users (email) values
     ('gandhampraveen004@gmail.com'),
     ('gandhamsatheesh111@gmail.com'),
     ('navyasrianumula999@gmail.com')
   on conflict do nothing;
   ```
4. Press **Run**. It should finish with "Success". (Running it again later is safe.)

## 3. Enable email login & protect sign-ups (₹0 Free tier)
1. **Authentication → Sign In / Providers → Email**: keep **Email** enabled.
   - To let authorized company emails register themselves on the website's **Create account** tab: keep **Allow new users to sign up** enabled (`check_allowed_signup` trigger in `schema.sql` blocks any email not listed in `public.allowed_users`).
   - Optionally disable **Confirm email** under the Email provider if you want listed company emails to register and enter immediately without waiting for a confirmation link.

## 4. Set Site URL & Redirect URLs (fixes broken `localhost:3000` email links!)
1. Go to **Authentication → URL Configuration**.
2. Set **Site URL** to your live Cloudflare website address:
   `https://ssvquotations.pages.dev` *(or a custom domain on Cloudflare)*.
3. Under **Redirect URLs**, add:
   - `https://ssvquotations.pages.dev/**`
   - `http://localhost:5173/**` *(for local testing)*
4. Press **Save**.

## 5. Make emails show BOTH the 6-digit code AND a working link
**Authentication → Emails → Templates** → open **Magic Link** (and **Confirm signup** / **Reset Password**):
make sure the Magic Link message includes **both** `{{ .Token }}` and `{{ .ConfirmationURL }}`:

```html
<p>Your 6-digit SSV sign-in code is: <b>{{ .Token }}</b></p>
<p>Or click to sign in directly: <a href="{{ .ConfirmationURL }}">Sign in to SSV Engineering Works</a></p>
```

(Supabase's built-in email sender is free for small teams. Wait ~60 seconds between resend requests.)

## 6. Give the app the project details
**Project Settings → API** (or **Data API**) shows two things:
- **Project URL** — looks like `https://abcd1234.supabase.co`
- **anon / public** key — a long text starting `eyJ…` (or `sb_publishable_…`)

Send these two to whoever maintains the app so they can be built in, **or** paste them into
**More → Cloud backup** on each device and press **Save project**.

**Never share or paste the `service_role` / secret key.** It bypasses every rule above.

## 7. Sign in on each device
**More → Cloud backup** → type your email → **Email me a sign-in code** → type the code → **Sign in**
*(or on the website login page, use Sign in / Create account / Reset password).*
The first backup is taken immediately, and after that a few seconds after every save.

## 8. One number counter for every device (run once)
**SQL Editor → New query** → paste all of `step2-counter.sql` → **Run**.

After this, every device that is signed in takes new document numbers from one counter, so the website,
the Windows app and the phone can never hand out the same invoice number. The website will not save a new
document until this has been run and someone is signed in.

## 9. Keep the free project awake
Supabase pauses a free project after 7 days with no use. Any signed-in device opening the app counts as
use. If it does pause, the app says so: **supabase.com → your project → Restore project** (free, about two
minutes), then sign in again.

## Restoring
**More → Cloud backup → Show backups** lists the copies, newest first, with the device and the person.
- **Download** saves that copy as a normal backup file.
- **Restore…** replaces everything on this device with that copy, after the same
  "REPLACE ALL DATA?" question as restoring from a file.

## What is kept
Every backup from the last 7 days, then the newest one per day for 6 months, then the newest one per
month for good. Backups can never be changed or deleted from the app.
