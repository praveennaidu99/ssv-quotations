# Putting the app on the web — free, on Cloudflare

Result: the app at a free address like `https://ssv-quotes.pages.dev` (and, if you want, your own
`quotes.yourcompany.com`), which **only your allowed email addresses can open**.

Cost: nothing. Cloudflare Pages (hosting) and Cloudflare Access (the login in front, up to 50 people)
are both free.

## 1. Build the website folder
On the PC, in the project folder:
```
node make-web-dist.mjs
```
This makes `web/dist/` — only what the site needs. Your 199-document archive (`archive-data.js`) is
**left out on purpose**: anything on a website can be downloaded by whoever reaches the address.
Run this again after every change, then upload again (step 2).

## 2. Upload it (Cloudflare Pages)
1. **dash.cloudflare.com** → **Workers & Pages** → **Create** → **Pages** tab → **Upload assets**
   (direct upload — no GitHub needed).
2. Project name: `ssv-quotes` → **Create project**.
3. Drag the **`web/dist` folder** (the folder itself, or all of its contents) onto the page → **Deploy site**.
4. You get the free address: **`https://ssv-quotes.pages.dev`**.

To update later: open the project → **Create deployment** → drag `web/dist` again.

## 3. Lock it to your emails (Cloudflare Access) — recommended
Since 21 November 2026 the signature image is NOT a file on the website: it reaches the website inside
your data, after sign-in. The app's code and the bank details printed on invoices are still readable by
anyone who has the address, so putting Access in front is still the tidy thing to do (free, 50 people).
The site is now a Worker (`ssv-quotations`), so in step 2 below choose that Worker's address.
1. In the Pages project → **Settings** → **General** → **Access policy** → **Enable** (this protects the
   preview addresses).
2. **Zero Trust** (left menu; choose the **Free** plan if asked) → **Access** → **Applications** →
   **Add an application** → **Self-hosted**.
   - Application name: `SSV Quotations`
   - Domain: `ssv-quotes.pages.dev` (add a second one later for your own subdomain)
   - Policy: name `Allowed people`, Action **Allow**, Include → **Emails** →
     `gandhampraveen004@gmail.com`, `gandhamsatheesh111@gmail.com`
   - Login method: **One-time PIN** (Cloudflare emails a code)
   - **Save**.
3. Open the address in a private window: it should ask for an email and a code before showing anything.

## 4. Your own clean URL (recommended)
By default Cloudflare Workers uses `<worker>.<your-subdomain>.workers.dev` and serves the app directly at `/`. To replace `gandhampraveen004.workers.dev` with a clean business address:
- **Best (Custom domain):** Add your domain (e.g. `ssvengineering.in`) to Cloudflare, then open **Workers & Pages → `ssv-quotations` → Settings → Domains & Routes → + Add → Custom domain** and enter `quotes.yourdomain.com` (or uncomment `"routes"` in `wrangler.jsonc` and run `npx wrangler deploy`).
- **Or rename the `workers.dev` subdomain:** In **Workers & Pages → Overview** (right panel: *Your subdomain*), change `gandhampraveen004` to your company handle (e.g. `ssv-engineering`), so the URL becomes `https://ssv-quotations.<company>.workers.dev/`.

## Good to know
- Each browser keeps its own copy of the data, exactly like the PC and phone today. Turn on
  **More → Cloud backup** on the website so its work is backed up too, and use backups to move data
  between devices until Step 2 (one shared database) is built.
- The website cannot run the archive import (the archive is not uploaded). Do imports on the PC.
