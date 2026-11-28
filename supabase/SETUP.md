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
3. Near the top, replace the three example addresses with **your 3 real email addresses** (lower case):
   ```sql
   insert into public.allowed_users (email) values
     ('first.person@example.com'),
     ...
   ```
4. Press **Run**. It should finish with "Success". (Running it again later is safe.)

## 3. Turn off sign-up and add the 3 people
1. **Authentication → Sign In / Providers**: turn **off** "Allow new users to sign up". Keep **Email** enabled.
2. **Authentication → Users → Add user → Create new user**, once for each of the 3 addresses.
   Tick "Auto confirm user". A password is not needed for signing in to the app.

Both locks matter: only people who are users can receive a code, and only users on the list in step 2
can add or read backups.

## 4. Make the email contain a code
**Authentication → Emails → Templates → Magic Link**: make sure the message includes the code, for example:

```
Your SSV sign-in code is {{ .Token }}
```

(Supabase's built-in email sender is limited to a few emails per hour. That is enough for 3 people
signing in occasionally. If codes stop arriving, set up your own SMTP under Authentication → Emails.)

## 5. Give the app the project details
**Project Settings → API** (or **Data API**) shows two things:
- **Project URL** — looks like `https://abcd1234.supabase.co`
- **anon / public** key — a long text starting `eyJ…` (or `sb_publishable_…`)

Send these two to whoever maintains the app so they can be built in, **or** paste them into
**More → Cloud backup** on each device and press **Save project**.

**Never share or paste the `service_role` / secret key.** It bypasses every rule above.

## 6. Sign in on each device
**More → Cloud backup** → type your email → **Email me a sign-in code** → type the code → **Sign in**.
The first backup is taken immediately, and after that a few seconds after every save.

## 7. One number counter for every device (run once)
**SQL Editor → New query** → paste all of `step2-counter.sql` → **Run**.

After this, every device that is signed in takes new document numbers from one counter, so the website,
the Windows app and the phone can never hand out the same invoice number. The website will not save a new
document until this has been run and someone is signed in.

## 8. Keep the free project awake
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
