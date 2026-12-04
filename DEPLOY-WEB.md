# Putting the app on the web — free, on Cloudflare

Result: the app at the clean free address **`https://ssvquotations.pages.dev/`** (and, if you want, a subdomain on `ssvengineeringworks.com`), which **only your allowed email addresses can open**.

Cost: nothing. Cloudflare Pages (hosting + `_worker.js` + daily Workers AI allowance) and Cloudflare Access (optional extra login in front, up to 50 people) are free.

## 1. Build the website folder
On the PC, in the project folder:
```
node make-web-dist.mjs
```
This builds `web/dist/` — only what the site needs (including `_worker.js` copied from `worker/index.js` for `/api/assist` and `/` routing). Your 199-document archive (`archive-data.js`) and signature (`signature.png`) are **left out on purpose**: anything static on a website can be downloaded by whoever reaches the address.
Run this again before every deploy.

## 2. Deploy it (Cloudflare Pages)
From the project folder:
```
npx wrangler pages deploy
```
Because `wrangler.jsonc` sets `"name": "ssvquotations"`, `"pages_build_output_dir": "./web/dist"`, and `"ai": { "binding": "AI" }`, this publishes cleanly to:
- **`https://ssvquotations.pages.dev/`**

## 3. Lock it to your emails (Cloudflare Access) — optional extra layer
Since 21 November 2026 the signature image is NOT a static file on the website: it reaches the website inside your data after Supabase sign-in, and `#webAuthGate` hides the app until an allowed Supabase account signs in. Putting Cloudflare Access in front is an optional second lock (free up to 50 people):
1. Open **Zero Trust → Access → Applications → Add an application → Self-hosted**.
   - Application name: `SSV Quotations`
   - Domain: `ssvquotations.pages.dev` (add a second one later for your own custom domain if attached)
   - Policy: name `Allowed people`, Action **Allow**, Include → **Emails** →
     `gandhampraveen004@gmail.com`, `gandhamsatheesh111@gmail.com`, `navyasrianumula999@gmail.com`
   - Login method: **One-time PIN** (Cloudflare emails a code)
   - **Save**.
2. Open the address in a private window: it should ask for an email and a code before showing anything.

## 4. Custom domain (optional, later)
If you want an even shorter address on your existing domain (`ssvengineeringworks.com`), open **Workers & Pages → `ssvquotations` → Custom domains → Set up a custom domain** in the Cloudflare dashboard and enter e.g. `quotes.ssvengineeringworks.com`.
