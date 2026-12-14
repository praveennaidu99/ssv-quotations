# SSV Quotation & Invoice Builder

Replaces opening Word and retyping a quotation every time. Fill in a form, watch the finished
A4 page build itself on the right, click **PDF / Print**.

The page is modelled on the existing SSV invoice — same letterhead, boxes, HSN/SAC column,
CGST/IGST rows, amount in words, bank details and signature block — with the difference that it
now fits on **one** A4 sheet instead of two.

Runs offline from this folder. No installation, no internet, no subscription.

---

## How to open it

There are now two ways to run the same application on this PC. **Use the installed program.**

### The Windows program — recommended

**SSV Quotations** in the Start menu, or the shortcut on the Desktop. It opens in its own window
with no address bar, like any other program.

This is the same application — the same forms, the same price list, the same everything — in a
proper Windows shell. The reason to prefer it is storage: opened as a file, the browser refuses the
application its own database and it falls back to the older store, which is slower and capped at a
few megabytes. Inside the program the real database works, and the ceiling goes with it.

Backup and Restore there use the ordinary Windows Save and Open dialogs, so a backup goes exactly
where you put it.

### The file — still works, unchanged

Open the `E:\ssv quotation model` folder and double-click **quotation.html**. It opens in Edge, this
PC's default browser; Edge's Save-as-PDF is good. To use Chrome instead, right-click →
*Open with* → *Google Chrome*.

Nothing needs starting, installing or connecting first, and it works with the internet off. Closing
the tab loses nothing.

**The two keep separate data.** The program and the file each have their own database — they are
different places as far as the browser is concerned. Move data between them with **Settings →
Download backup** on one and **Restore from backup…** on the other. Do not work in both and expect
them to agree.

### Rebuilding the Windows program after a change

The program is **built from these same files** — there is no second copy of the application
anywhere. `desktop/dist` is a generated copy of `quotation.html` and `assets/`, and the build
refreshes it every time.

On the PC, with [Node.js](https://nodejs.org) and the [Rust toolchain](https://rustup.rs) installed
(plus Visual Studio Build Tools with the C++ workload — Windows needs the Microsoft linker):

```
cd desktop
npm install                 once
npm run build               builds the program and the installer
```

The installer appears at:

```
desktop\src-tauri\target\release\bundle\nsis\SSV Quotations_1.0.0_x64-setup.exe
```

It installs for the current user, so it never asks for an administrator password, and it puts an
entry in the Start menu and a shortcut on the Desktop. Uninstall from *Settings → Apps* — **your
quotations are not removed with it**; they stay in the application's data folder, and reinstalling
picks them up again.

`npm run dev` runs it without building an installer, for trying a change out.

> The version number lives in two places that must agree: `desktop/package.json` and
> `desktop/src-tauri/tauri.conf.json`.

#### Current installer status — 18 August 2026

**Blocked by Smart App Control; rebuild required on another compatible Windows environment.**

The installer on this PC is therefore **one build behind the source**. It does not contain the
storage-deadline fix described under *If IndexedDB is not available*; everything it does contain is
otherwise current as of 17 August 2026.

What happened, so nobody has to work it out again. `npm run build` fails like this:

```
error: failed to run custom build command for `serde_core v1.0.229`
Caused by:
  could not execute process …\target\release\build\serde_core-…\build-script-build (never executed)
Caused by:
  An Application Control policy has blocked this file. (os error 4551)
```

Windows **Smart App Control** is on and in enforcement on this machine, and it is refusing to let
Cargo execute that crate's freshly compiled build script. The Windows event log
(`Microsoft-Windows-CodeIntegrity/Operational`, IDs 3077 and 3033) names Smart App Control's own
policy, `{0283ac0f-fff1-49ae-ada1-8a933130cad6}`, as the one doing it.

It is not the drive, the folder or the fact that the file is unsigned: freshly compiled unsigned
binaries with novel hashes run fine from both `C:` and `E:`, and a throwaway Cargo project's own
`build.rs` executes without complaint. Smart App Control is refusing *those particular* build-script
binaries, on a per-file reputation verdict from Microsoft's cloud — a verdict that did not exist on
15 or 17 August, when this same build succeeded twice.

So there is nothing in this project to fix, and no build setting that gets around it:

- **Build it on another Windows machine** and copy the installer back. Smart App Control only turns
  itself on for clean installs of Windows 11 22H2 and later, so most machines do not have it.
- **Or try again later** — the verdict comes from a cloud service and can change on its own.
- **Or turn Smart App Control off** (*Windows Security → App & browser control → Smart App Control
  settings → Off*). Understand first that this is a **one-way door**: it cannot be turned back on
  without resetting or reinstalling Windows. There is no per-file allowlist, and Microsoft Defender
  exclusions do not affect it. Not recommended for this.

None of this affects the PC in use. Its database opens in 10–41 ms — nowhere near any deadline — and
the warning bar has never appeared there. The fix matters on the phone, and the Android build has it.

### If a future version needs to update itself

Nothing updates automatically today, on purpose: the program has no reason to talk to the internet,
and this one is used to raise GST invoices. Today an update means running a new installer over the
old one, which keeps the data.

Tauri has an updater built in that would work here — the program checks a JSON file on a web
address, downloads a signed installer and applies it. It needs a place to publish that file, a
signing key kept somewhere safe, and the application to be allowed to make one network request. All
three are decisions rather than code, which is why this phase stopped short of them.

## On a phone

**`SSV-Quotations-phone.html`** is the phone version — the same app squeezed into one
self-contained file. Everything is inside it: both stylesheets, the script, the logo, the
signature, the home-screen icon. Nothing to install, no internet, no `assets` folder needed.
That matters because a folder does not survive being sent through WhatsApp or Drive, and
without it the desktop file opens unstyled with a broken logo.

**Getting it onto the phone.** Send yourself the file — WhatsApp to your own number, email
it, or drop it in Google Drive / iCloud — then:

| | |
|---|---|
| **Android** | Save it to the phone, open **Files**, tap it, choose **Chrome**. Then Chrome ⋮ → **Add to Home screen** for an icon. |
| **iPhone** | Save to **Files** (On My iPhone), tap it, and if it only previews, tap **Share** → **Open in Safari**. |

**Making the PDF.** Android Chrome: ⋮ → **Share** → **Print** → *Save as PDF*. iPhone Safari:
**Share** → **Print** → pinch out on the preview → **Share** → *Save to Files*. Then send it
from the phone like any other file.

### What is different about the phone layout

Below 700 px wide the app rearranges itself, because at 390 px the desktop layout put the
**Save** and **PDF / Print** buttons 293 px off the right-hand edge — the app could not be
saved or printed at all. Now:

- the top bar wraps to two rows and **sticks** to the top, so Save and PDF are always in reach
- the tab strip scrolls sideways instead of pushing *Settings* off the screen
- **each line item becomes its own card** with a label beside every field, instead of a
  nine-column table that needed 623 px
- every button and box is at least 44 px, and input text is 16 px — under 16 px, iPhone
  Safari zooms the page in on focus and does not zoom back out
- **the A4 preview starts hidden**, because on a phone it can only be drawn at 45% and it
  pushes the form off the screen. The **Preview** button in the top bar shows it. Printing
  always works whether or not the preview is open.

Reordering lines by dragging the ⠿ handle is the one thing that is mouse-only; the handle is
hidden on a phone. Reorder on the PC.

The phone also does not create **GST invoices** — three forms on the New button instead of four. An
invoice already in the data still opens and prints there. See [This device](#this-device) for why,
and for what has to be decided before that changes.

### ⚠ The phone will not remember anything on an iPhone

This is worth understanding before relying on it.

Your data lives inside the browser, per device. **The phone and the PC never sync**, and a
backup file is the only bridge between them.

On **Android** the phone saves normally, exactly like the PC. On an **iPhone**, a file opened
from the Files app gets no storage at all — Safari treats it as a throwaway page — so nothing
you type is kept once you close it. The app detects this and shows an orange bar across the
top: *"This browser is not saving your work."* When you see that bar, the phone is a
one-session notepad: write the quotation, make the PDF, send it, and let the rest go. Use
**Backup now** in that bar if you want to carry the data back to the PC.

To avoid starting from an empty app every time, the phone file can be built with a snapshot of
the PC's data baked inside it (see below), which it falls back on whenever the browser has
nothing stored. That way every visit starts with the right letterhead, price list and customers
even on an iPhone.

### Rebuilding the phone file after a change

The phone file is **generated** — editing it directly means losing the change next time. Edit
`quotation.html` / `assets/` as usual, then on the PC:

```
node make-phone-file.mjs                        plain rebuild
node make-phone-file.mjs ssv-backup-2026-08-08.json    rebuild carrying your PC data
```

The second form bakes a backup (**Settings → Download backup**) into the file, so the phone
opens with your real price list and customers already there. Your in-progress document is
deliberately left out, so the phone always starts on a fresh quotation.

**After running the archive import**, do this once: on the PC, **Settings → Download backup**, then
rebuild the phone file with that backup. The phone then carries the imported customers, price list
and history. The import itself is a PC job — the archive bundle is about a megabyte of source data
and is deliberately not carried into the phone file, only its result. This needs
[Node.js](https://nodejs.org) on the PC; the file it produces needs nothing at all.

A backup stores the logo and signature as the paths `assets/logo.png` and
`assets/signature.png`, because that is all the PC ever needs. The build substitutes the image
data into the snapshot as well — without that the snapshot would override the inlined images
and the phone would show a broken logo. The build fails rather than producing a file with any
`assets/` reference left in it.

The build also stamps one line into the file that makes it the phone: the role. That is what stops
the phone offering a **new GST invoice**, and it is the only difference in behaviour between the two
files — every template, including the invoice, is in both.

> **Numbering, if you save documents on both.** The snapshot carries the counters across, so the
> phone and the PC will both offer the same next quotation number and you can end up with two
> documents numbered `QTN/018/26-27`. Invoices are already safe — the phone does not issue them.
> For the other three, either keep the phone for drafts and save the real document on the PC, or
> give the phone its own prefixes in **Settings → Number series** (say `QTNM`) so the two series can
> never collide. Settings → **This device** says which of these applies.

---

## Getting started

1. Open it as above.
2. Open the **Settings** tab and check **Numbering** → *Next number* is set to **17**, so the next
   one comes out `SER/017/26-27`.
3. Everything else — logo, signature, address, GST no., IEC no., phones, bank details, contact
   person — is already filled in from the existing invoice. Check it and correct anything that has
   changed.

### The logo

**Fixed since 14 November 2026.** The SSV badge is built into the app and printed on every document;
there is no longer a way to choose or remove a logo from Settings. `assets/logo.png` is the print
version — 480 × 480, transparent outside the badge — made from the artwork supplied that day (kept as
`backups/2026-11-14-new-logo/new-logo-as-supplied.jpg`, with the previous logo beside it). The same
image is the mark at the top of the sidebar, and `assets/icon-180.png` is the phone home-screen icon.

The letterhead always uses this built-in logo, even if a backup from an older version carries a
different one: `normaliseDB()` puts it back after every load, restore and merge. To change the logo
in future, replace `assets/logo.png` (keep the name) and rebuild.

Settings → **Logo & page** still sets the height in mm; the width follows automatically so it can never
be squashed. 18 mm gives a logo about 70 px wide.

### How the letterhead is laid out

The logo sits in the **top-left corner**, nudged 1.6 mm right and 1.3 mm down off the 12 mm margin so
it sits against the name rather than in the corner, and is **vertically centred against the two
company-name lines**. The band it centres in
is exactly as tall as the name (`height: calc(70pt * var(--brand-lh))` on `.d-head-logo`), which has
two useful effects: the logo can never reach down into the address lines, and it re-centres itself
automatically if the name size changes.

The name and address lines are centred on the **full page width**, with the logo laid over the left
of them rather than sitting in a column beside them — put it in a column and the text centres in the
leftover space, which reads as visibly off-centre.

The trade-off is that the logo cannot grow indefinitely: `ENGINEERING WORKS` is the widest line on
the page, and past about 20 mm the logo starts to touch it. The height is therefore capped at 20 mm
(`MAX_LOGO_MM` in `assets/app.js`); at the default 18 mm, with the 1.6 mm nudge above, there is a
2.2 mm gap. That gap is also why the logo cannot be shifted much further right: `left: 2.4mm` closes
it to 5 px and `left: 3.2mm` to 2 px, which reads as touching. To go bigger or further right, reduce
`.d-brand-2` in `assets/document.css` first, then raise the cap.

Header spacing is deliberately tight — `--brand-lh`, the `.d-hline` margins and `.d-title`'s margins
are all trimmed — so the billing/shipping grid starts at 58.8 mm down the page rather than 65 mm,
leaving that space for line items instead.

### The signature

Already on the page too, between *For SSV ENGINEERING WORKS* and *Proprietor*, as on the old
invoice. It was recovered from the old invoice PDF, where it was embedded as a small 218 × 97 pixel
scan, so it is a little soft. **For a crisper signature:** sign a white sheet, photograph it straight
on in good light, crop tight to the ink, then Settings → Signature → *Choose signature image…*

Settings → Signature sets its width in mm. Remove the image and a blank space is printed instead,
to sign by hand.

Removing either the logo or the signature is remembered — neither reappears by itself.

> **Keep the folder together.** `quotation.html` needs the `assets` folder beside it — that is
> where the logo, signature and styling live. Move or copy the whole `ssv quotation model`
> folder, never the HTML file on its own. If the folder moves, the Desktop shortcut stops
> working: delete it, then right-click `quotation.html` → **Send to** → **Desktop (create
> shortcut)** to make a new one.

---

## Please check this with your accountant

The old invoice charges **CGST 9% + IGST 9%**. Under GST that pair is not valid:

| Sale | Correct tax |
|---|---|
| Inside Telangana | CGST 9% + SGST 9% |
| To another state | IGST 18% on its own |

The app is set up to reproduce the old invoice exactly, so nothing changes unless you want it to.
On the **Taxes & total** card the *apply a preset* dropdown switches between all three in one click,
per document. If CGST+SGST is the right one, set it in **Settings → Money & tax defaults** so every
new document starts correct.

One other difference: Word was showing each tax as `24,095.53` while adding up `24,095.539`, so the
old rows did not quite add up to the total. Here each row is rounded properly to `24,095.54`, so the
printed rows always sum to the printed total — a paisa different from the old sheet, and consistent.

---

## The four document layouts

The archive analysis found that SSV does not use one form with different headings — it uses
**four genuinely different printed forms**. All four are in the app. **New** asks which one you
want, and the strip at the top of the editor switches an open document between them.

| Layout | What it is | What makes it different |
|---|---|---|
| **A · GST Invoice** | The bordered grid form | Billing/shipping grid, HSN/SAC, CGST/SGST, words, bank details |
| **B · Delivery Challan** | Moving goods, not charging | Same grid, **TRANSFER** box, **no tax at all**, no bank block |
| **C · Letterhead Quotation** | A letter, not a form | `TO:` block, project title, `S.NO / DISCRIPTION OF WORK / UNIT RATE / TOTAL AMOUNT`, section headings, rate expressions |
| **C2 · Proforma Invoice** | A summary, not an item list | `GROSS NET / GST % EXTRA / TOTAL AMOUNT` rows, scope note, signed by the director |

Choosing a layout changes the **structure**, not just the heading — and the editor only shows
the fields that layout actually uses. A challan has no tax fields to fill in because a challan
has no tax: the figures are not hidden at print time, they are never calculated.

### Rate expressions (layout C)

The old quotations price a line as working, not as a number — `01 x 1,800 x 40` meaning
count × rate × length. Type that into the **Rate expression** box and the page prints it
**exactly as typed** while the Amount column shows `72,000`. Leave it blank to use a plain
unit price instead. Both kinds of line can sit in the same quotation.

### Section headings (layout C)

**+ Section heading** adds a band across the item table — `NON-IBR FLANGES`, `IBR BEND`,
`IBR VALVE` — grouping the items under it. Headings carry no figures and are skipped by every
total; item numbering continues across them.

> Documents written before the layouts existed still open, and are treated as layout A — the
> form the app has always printed. Nothing needs converting.

---

## Writing a document

| Step | What to do |
|---|---|
| Type | QUOTATION, PROFORMA INVOICE, INVOICE, ESTIMATE or DELIVERY CHALLAN — it sets the heading and the "… NO" label |
| Billing address | Pick a saved customer, or type a new one and press **Save as customer** |
| Shipping address | Leave **Same as billing** ticked, or untick and edit |
| Work type | The small box under the date, e.g. `BOILER SERVICE` |
| Items | Pick from the price list, or **+ Blank line**; each line takes HSN/SAC, quantity, unit, unit price |
| Taxes | Use a preset, or set the two rows by hand |
| Save | **Save** — it goes into Documents and the number is used up |
| PDF | **PDF / Print** → set **Destination: Save as PDF** |

Shortcuts: `Ctrl+S` save · `Ctrl+P` PDF · `Ctrl+Enter` add a line ·
`Enter` in a description starts the next line · `Shift+Enter` for a second line inside one description.

### Things that only appear when you use them

The page stays clean by hiding empty boxes. These appear only when filled in:
*Valid until*, *Reference*, *Notes*, *Terms & conditions*, the *Disc.* column, the discount row,
the note beside the totals, and the vehicle number.

### How many sheets you will get

Nothing is ever shrunk to squeeze a long document onto one sheet — the text stays the size
you set, and extra rows simply flow onto the next sheet with the column headings repeated.

The preview is one continuous page, so it used to look as though everything was being
crammed onto a single sheet. It now tells you the truth:

- the preview bar reads **1 page**, **2 pages**, and so on
- a red dashed line marks where each new sheet begins, labelled *page 2 starts here*

Roughly 25 item rows fit on the first sheet and about 40 on later ones (the first carries the
letterhead and addresses). **Settings → Logo → Page text size** changes the text size for the
whole document below the letterhead: smaller fits more rows per sheet, larger fits fewer. The
letterhead is deliberately left out of that, because the company name is already close to the
width limit and would wrap.

**Clear blank rows** (next to *+ Blank line*) deletes rows with no description and nothing to
charge. Such rows are never printed anyway — a row holding only an HSN code is not a line item —
but the button tidies the editor.

### The quantity beside NET TOTAL

By default it adds up every line. On the old invoice it read `867.90 Kgs` — the two plate lines only,
because the bending charge is a service, not extra material. When that happens, type the figure you
want into **Quantity beside NET TOTAL** and it is used exactly as typed.

### Getting a clean PDF

In the browser's print dialog:

- **Destination:** Save as PDF
- **Paper:** A4 · **Scale:** 100% · **Margins:** Default
- **Headers and footers:** OFF ← otherwise the browser prints the file path across the top
- **Background graphics:** ON ← otherwise the coloured heading prints white

Leave **Margins** on *Default*. The page sets its own (7 mm top and bottom via `@page`,
12 mm at the sides); choosing *None* overrides that and prints hard against the paper edge.

The browser remembers these, so you choose them once.

The **Windows program** prints through the same engine and the same dialog — *PDF / Print*, or
Ctrl+P — and the settings above apply there too. The printed page is identical either way: the four
templates were printed from both and compared page by page, word for word.

---

## The screens

Five destinations, in the sidebar on Windows and along the bottom on a phone. The editor is not one
of them: it is a screen you *enter* — from Home, from a document in the list, or from the **New
document** button — and it has its own way back.

**Home** — what the app opens on. One row for each of the four forms, each showing the number it
would be given if you saved it today; the last five documents, which open when you press one; a
search that hands what you type to the Customers or Products screen; and the three counts. If a
document is part-written and not yet saved, a **Continue draft** card sits at the top of Home — and
relaunching the app takes you straight back into it rather than to Home.

On the phone the **GST Invoice** row is not a button. It is a plain line reading *Create on the PC*,
because the phone does not issue invoices — see **The phone does not make invoices** below. It is
stated rather than offered, so nothing that cannot be done looks as though it can.

**Documents** — everything saved: a table on Windows, the same rows as cards on a phone. Each one
says its number, the customer, the type in words, the date, the amount and its state — **Imported**
for the old files brought in from the archive, **Needs review** or **Conflict** where its own figures
or its number did not stand up when it was read. A document whose number could not be read says *No
document number* and shows the archive file it came from, which is the only other thing that
identifies it.

The search looks at the number, the customer name, their phone and GSTIN, the work type, the archive
file and the descriptions of the lines. Below it the five types — **All**, **Invoices**,
**Quotations**, **Challans**, **Proforma** — are all on the screen at once, wrapping onto a second
row on a phone rather than scrolling sideways, and **More filters** follows them in the same flow.
It holds **Sort**, **Status** and **Source**, and opening it pushes the list down rather than
covering it. Sorting offers recently updated (the default), newest, oldest and largest amount.

The type chips, **Status**, **Source** and the search all combine; whatever is narrowing the list is
named above it, each can be taken off on its own, and **Clear filters** takes off all of them.

A press on a row opens it. **Copy** and **Delete** are in the row’s own menu — copy reuses an old
document as the starting point for a new one, the fastest way to quote a repeat job. Deleting a
historical document says what it is first: removing it here does not touch the original file, and it
cannot be undone in the app.

Thirty rows are rendered at a time, with the rest on a button that says how many are not shown.

**Customers** — saved names, addresses, GSTINs, and a **New document** button for each.

**Products** — the plates, materials and services quoted most often: a table on Windows, the same
rows as cards on a phone. Each row says the product, its HSN/SAC, the unit it is sold in, the latest
rate, when that rate was last used, how many rates are saved for it, and whether it has one at all.
A product the archive never gave a rate for says **No saved rate** — never ₹0.

The search is the same search the description box in a document uses, running through the same
index: **hr plate** finds HR PLATE, **7208** finds everything with that HSN, **bend** finds a bend
anywhere in the name, and **1 ½** and **1 1/2** are the same question. Sizes stay separate — 1-inch
bend, 1 ½ inch bend and 2-inch bend are three products and no search runs them together. The chips
narrow the list to **Has rate** or **No saved rate**; **More filters** holds the sort order — most
relevant, name, highest rate, or recently priced — and an HSN and a unit list built from the products
themselves, so a filter is never offered for something no product has. (Nothing in the archive has a
unit recorded, so that one is not offered at all yet.)

Pressing a product opens it: its own fields, the latest rate, when it was last used, how often it
has been used, and **every distinct rate it has gone out at** with the date and the document each
came from. The fields save as they are typed. Where a rate has been learned from a document, that is
the rate a new document uses, and the details say so rather than leaving the price list rate looking
as though it were ignored. **+ Add product** creates one and opens it the same way. Thirty products
are rendered at a time, with the rest on a button that says how many are not shown.

**More** — Settings (letterhead, logo, colours, From box, numbering, tax defaults, terms, bank,
signature, backups) and **Data**, which brings in the old SSV files from
`E:ssv billsSSV BILLSSSV BILLS` and afterwards shows what came in, what was skipped and what needs
a human look. See **The archive import** below.

On the phone, the system back button takes off whatever is on top, in this order: the keyboard
(Android closes that itself), a suggestion list, a document row's **⋯** menu, a dialog, and then the
screen — which comes up one level to Home from wherever you are, the editor included. Pressing it on
Home puts the app in the background — it never closes it, because a write may still be in flight.

---

## Numbering

Set the pattern in Settings → **Numbering**:

| | |
|---|---|
| `{prefix}` | the Prefix box, e.g. `SER` |
| `{seq}` | the counter, padded to the number of digits you set (`016`) |
| `{fy}` | Indian financial year, April to March — August 2026 gives `26-27` |
| `{yyyy}` `{yy}` `{mm}` | calendar year and month |

`{prefix}/{seq}/{fy}` → `SER/017/26-27`

The counter moves forward only when a document is actually **saved**, so opening the app to look at
something never burns a number. Changing the date before saving re-checks the financial year.

### One counter per document type

Settings → **Number series** holds four counters, one per form:

| | | |
|---|---|---|
| Invoice | `SER` | continues the historical series |
| Quotation | `QTN` | |
| Delivery challan | `DC` | |
| Proforma invoice | `PI` | |

This matters. The old files ran invoices *and* delivery challans off the single `SER/` counter, so
`SER/002/26-27` is on a ₹4,98,184 invoice **and** on a ₹39,800 delivery challan. Fourteen numbers in
the archive are shared like that. Imported documents keep the numbers they were issued with — they
are what the customer and the GST return hold — but new documents draw from their own counter, and
the app refuses to issue a number that any saved document already has.

Settings → **New documents** decides what the **New** button does: ask every time (as before), or go
straight to one of the four. The chooser at the top of the editor still changes it either way.

### Draft or issued

Under the Number box the editor says which of the two you are looking at:

> Not issued yet — **SER/076/26-27** is taken when you save. Leaving this document unsaved uses up
> nothing.

That has always been how it worked; until now nothing said so, and a number sitting in the box looks
exactly like one that has gone out. Start six drafts, abandon five, and the counter has still only
moved once — for the one you saved. After saving it reads *Issued as SER/076/26-27*.

### A saved document keeps its form

While a document is a draft you can move it between the four forms freely. Once it is **saved**, its
form is fixed: it has a number, it may have been printed and sent, and a delivery challan is not an
invoice with the tax taken off. Picking another form on a saved document offers to make a **copy**
in that form instead, with today's date and its own number. The original is left alone.

---

## This device

Settings → **This device** shows three things:

| | |
|---|---|
| **Name** | `PC` or `PHONE` to begin with. Yours to change — call it *Shop PC* if you like. |
| **id** | a random identifier, made the first time the app is opened here |
| **Makes** | which of the four forms this installation may create |

The id exists for one reason: when the PC and the phone eventually hold the same documents,
something has to be able to say which of them made a given one. It is random — nothing in it comes
from the machine or from you. Not your Windows user name, not the phone number, not the IMEI, not a
serial number. It would look exactly the same on any machine in the world.

It is stored **with the data but outside it**, which matters for the next part.

### The phone does not make invoices — for now

| | Invoice | Quotation | Delivery challan | Proforma |
|---|---|---|---|---|
| **PC** | yes | yes | yes | yes |
| **Phone** | **no** | yes | yes | yes |

The phone's **New** button offers three forms, not four. Everything else about invoices is still
there on the phone: one already in the data opens, prints and turns into a PDF exactly as on the PC.
It is only *issuing a new one* that is held back — permanently, by choice, because `SER/` is the GST
series and one counter with one issuer is the only arrangement that cannot go wrong.

### Two devices, two counters, and the marker that keeps them apart

Each installation keeps its own counter. Two of them, both counting, both offline, would both hand
out `QTN/001/26-27` — and there is no way to tell afterwards which one the customer was given.

Since **2026-08-17** the number says which device issued it. The PC's marker is empty and the
phone's is `-M`, on the three forms both devices may issue:

| | PC | Phone |
|---|---|---|
| Quotation | `QTN/007/26-27` | `QTN-M/007/26-27` |
| Delivery challan | `DC/007/26-27` | `DC-M/007/26-27` |
| Proforma invoice | `PI/007/26-27` | `PI-M/007/26-27` |
| **Invoice** | `SER/022/26-27` | **not issued** |

Nothing the PC has issued or would issue next changes: its marker is empty, so `QTN/007/26-27` is
still `QTN/007/26-27`. No existing document is renumbered — a marker can only appear in a number
asked for after the change.

The marker comes from the **build**, not from a setting. Settings travel inside a backup, so a
marker switched on in the data would arrive on the phone still describing the PC, and could be
switched off from a screen after numbers had been issued under it. `settings.numbering` still
describes the rule for anyone reading a backup file, but nothing reads it back.

What the alternatives would have cost:

| | what it does | what it costs |
|---|---|---|
| **A marker in the number** *(in force)* | `QTN/007` on the PC, `QTN-M/007` on the phone | the customer sees the marker, permanently |
| **One issuer** *(still how invoices work)* | only one device makes that kind of document | no invoicing from site |
| **Blocks** | the phone is handed 501–600 to use offline | blocks run out away from the PC |
| **Ask when issuing** | one place hands out the next number | needs a signal exactly when there is none |
| **Phone drafts, PC issues** | the number is given when the document reaches the PC | nothing final can be handed over at site |

Settings → This device states which is in force and what this device writes.

### Restoring a backup onto a different device

The identity is deliberately **not** in the backup file. Restore a PC backup onto the phone and the
phone gets the PC's documents while keeping its own id — otherwise two physical devices would answer
to one name and no later sync could tell them apart.

What the backup does carry is a note of where it came from, so the receiving installation can say:

> This data was restored from a backup made on **SHOP PC** (`8475c51b`) on 2026-08-15. This device
> kept its own identity (`010c529c`), so the two can still be told apart.

Restoring your own backup back onto the same machine says nothing, because nothing has moved.

---

## Where the data lives

Everything is stored on this computer, in the browser's **IndexedDB**, under a database
called `ssv.quotations`. Nothing leaves the machine and nothing needs the internet.

There are six stores:

| store | holds |
|---|---|
| `documents` | every invoice, quotation, delivery challan and proforma invoice |
| `products` | the price list, with aliases and rate history |
| `customers` | names, addresses, GSTINs, aliases |
| `settings` | one row: letterhead, numbering, tax defaults, bank, signature |
| `meta` | the unfinished draft, the import log, the pre-import snapshot, the migration record |
| `conflicts` | empty. Created now so that adding PC↔phone sync later needs no upgrade |

Only [assets/storage.js](assets/storage.js) knows any of this. The rest of the app works
on one in-memory object exactly as it always did, which is why the four templates, the
totals, the import and the type-ahead needed no changes when the storage moved.

### Why it moved

Until Phase 4 the whole database was a single JSON string in one `localStorage` key,
rewritten from scratch on every save. With the archive imported that string is **1.10 MB**,
and localStorage caps at 5–10 MB depending on the browser — around a thousand more
documents and saving would simply have started to fail. Changing one product's price cost
a **1,149,828-byte** rewrite, because there was no way to say which record had changed.

Now a save writes the records that changed and nothing else:

| | before | after |
|---|---|---|
| One save | 5.07 ms | 0.07–1.10 ms |
| Bytes written when one price changes | 1,149,828 | **394** |
| Ceiling | 5–10 MB | hundreds of MB |

### If IndexedDB is not available

Opening `quotation.html` by double-clicking it gives the page a **file** address, which some
browsers treat as having no storage of its own — iOS Safari opening the file from Files is
the clearest case, and there the request to open a database simply never answers: not
success, not error, just silence. So the app cannot wait for it indefinitely. It waits
**about a second and a half**, gives up, and falls back to exactly the storage it used
before: one `localStorage` key holding the whole database. Everything works; it is just the
old speed and the old 5 MB ceiling. Settings says which is in use.

IndexedDB does get used wherever it is allowed — Firefox from a file, current Chrome from a
file, any page served over `http://`, and the packaged desktop app. Nothing needs to change
for that to happen.

**A page that has a real address waits much longer — ten seconds.** The two situations are
not alike and they no longer share one deadline. For a file page the wait is pure loss: the
answer is already known to be no, and every extra millisecond is a blank screen for nothing.
For a page served over `http` or `https` — the Windows program, the Android app, any web
server — the browser does have storage for it and the request always settles, so the
deadline is only a backstop and can afford to be generous. It costs nothing on a healthy
launch, because the app carries on the moment the database opens.

That distinction was paid for. Before it existed, both cases waited a second and a half, and
on a real Android handset the very first launch after installing — the one that creates six
object stores and eight indexes on a cold storage partition — was measured at 1.2 to 1.5
seconds. It was racing the deadline, and it sometimes lost: the app abandoned a database that
was about to open and told its user it was not saving their work, which was false. Nothing
about a phone ever justified the short figure; only a page with no address does.

**And that is why the Windows program exists.** Inside it the page has a real application address
(`http://tauri.localhost`), so the database opens normally: Settings there reads

> 202 documents · 60 customers · 448 price list items · 1722 KB in **ssv.quotations v1 (IndexedDB)**

rather than the local-storage line the file version shows. The fallback stays in the code, because
`quotation.html` still needs it.

### The move itself

It happens once, on the first launch of this version, and it is careful about it. The old
database is read, checked, fingerprinted, written, **read back and fingerprinted again**,
and only if the two fingerprints match is the move recorded as done. Counts alone would
not prove anything — 199 documents in and 199 out says nothing about whether a total
survived — so the fingerprint covers every id, number, total, rate, alias and source file.

If anything does not match, the move is not recorded, the app carries on using the old
database exactly as before, and Settings says what went wrong and offers to try again.

**The old `localStorage` database is never written to and never deleted.** It stays where
it is as the rollback, and a second copy of it is kept inside the store as well. Settings
shows the result of the move the first time you look after it happens.

---

## Backups — please read this one

Everything is stored inside the browser, on this PC. It is lost if the browser's site data is
cleared, or if the PC dies.

**Settings → Download backup (.json)** saves the whole lot — settings, logo, customers, price list
and every document — into one file. Do it monthly and keep it in Google Drive or on a pen drive.

**Restore from backup…** loads it back, and is also how you move to a new computer or browser — and
how you move between the Windows program and `quotation.html`, which keep separate databases.

In the **Windows program** both use the ordinary Windows dialogs: Save puts the file where you
choose, and Restore asks you to pick one. In the browser they behave as they always did — the file
goes to Downloads, and Restore opens the file picker.

The backup format has not changed and does not mention IndexedDB: it is the same plain
JSON it always was, so an old backup still restores and a backup taken today would still
load into any future version.

Two things are deliberately left out of the file. The app's own housekeeping — the copy it kept of
the pre-import data and of the pre-move database — because that describes this installation's
history rather than the business, and it doubled the size of every backup. And this device's
identity, for the reason under [This device](#restoring-a-backup-onto-a-different-device). What is
added is one small line saying which installation made the file and when.

Also keep the exported PDFs in a normal folder, so a finished document exists outside the app too.

`Export list (.csv)` opens in Excel, for totting up a year or handing figures to the accountant.

---

## Type-ahead — finding a product without typing it out

Start typing in a **Description** box and a short list appears underneath, drawn from the price
list. Typing in the **Customer name** box does the same for customers. Everything is searched on
this machine; nothing is sent anywhere and it works with the Wi-Fi off.

Each suggestion shows what it is and how it is priced:

```
1 ½ inch bend
₹178 · 2 rates · Aug 2026
```

**Arrow keys** move through the list, **Enter** takes the highlighted one, **Escape** closes it.
On a phone, tap. Choosing a product fills in the description, HSN/SAC, unit and the latest known
rate, and puts the cursor in the quantity box.

### What it searches

The description, every older spelling of it, and the HSN/SAC code. So:

| you type | you get |
|---|---|
| `HR` | HR PLATE |
| `plate` | HR PLATE — a word anywhere in the name counts |
| `720852` | whatever carries that HSN code |
| `flan` | the flanges |
| `1 ½` or `1 1/2` | the 1 ½ inch parts |

**Sizes are never merged.** `1-inch bend` and `1 ½ inch bend` are different parts at different
prices and stay different products, however similar the names look. The same goes for thicknesses,
lengths and capacities. Typing over a suggested description to change its size unlinks the line
from the product, so the new size is never filed away as another spelling of the old one.

### Products with no saved rate

250 of the imported products never gave up a price — the old files record the work but not the
figure. They still appear, marked:

```
ASH BLOWER 03 HP.
No saved rate
```

Choosing one fills the description and leaves the **price box empty**. It never writes ₹0, because
a zero looks like a decision and a blank looks like what it is.

### Past rates

Where a product has been charged more than one price, the suggestion says so (`3 rates`) and the
line gets a small **⌄** beside the price box. It lists what was charged and when:

```
₹2,350 — Aug 2026
₹2,200 — Jun 2026
₹2,050 — Mar 2026
```

Pick one to use it. Nothing changes until you do — a price you typed is never replaced behind your
back.

### It learns

Saving a document counts the products used, records the date, and adds the price charged to that
product's history without discarding the older ones. A description typed slightly differently is
kept as another spelling of the same product rather than becoming a second one. Imported historical
documents teach it nothing — re-saving a 2024 invoice must not restate today's price list.

If nothing matches, the list offers **+ Add … as a new product** (or customer). It is never
pre-selected, so Enter cannot create one by accident.

---

## The archive import

**Import → Back up and import** reads `assets/archive-data.js` — everything legible in the 338 old
SSV files — and merges it in.

Three things are true of it throughout:

**Nothing you already have is overwritten.** A customer's address you typed, a price you set: the
import only fills blanks. The archive's spelling of a name is kept as an alias beside yours, and the
archive's rates go into that item's rate history without touching your price.

**Nothing is invented.** A figure that could not be read stays missing and the record says so. Where
an old document's own arithmetic is wrong — there is a row reading `2 x 209 = 4,418` — the **wrong
figure is what gets stored**, because that is what the customer's copy and the GST return say. The
correct one is recorded beside it as a warning. Documents is not rewritten to be tidy.

**It can be undone.** A backup downloads before anything changes, and a second copy is kept inside
the browser. **Undo import** puts everything back. Running the import twice does not duplicate
anything — documents already brought in are skipped.

Imported documents are marked **archive** in Documents and open like any other, showing the file they
came from at the top of the editor. Their totals are the ones they were *issued* with, not a
recalculation of the rows: many of the old PDFs gave up only part of their item table, and
recomputing would restate a ₹5,05,512 invoice as ₹72,000.

Documents filters by type, and by **Imported / Created in app / Needs review**.

### What it will not do

It does not touch the archive folder. It does not renumber history. It does not merge two customers
because their names look alike — where that is a possibility, both are kept and the pair is listed
under **Needs review**.

---

## Bills & receipts

**Added 17 November 2026.** The **Bills** screen keeps a ledger of other people's paperwork —
purchase bills from suppliers, sales bills made outside this app, and cash receipts — and adds it up
the way LedgerSight does: sales, purchases, cash paid and received, GST on sales minus GST on purchases,
a month-by-month chart, and a CSV export for the accountant. Sales include the GST invoices made in SSV.

**Uploading.** Drop PDFs or photos (several at once), or **Take a photo** on a phone, or **Add by hand**.
Reading is free and works offline — no AI service, nothing sent anywhere:

| What you upload | How it is read | How well |
|---|---|---|
| A PDF from a billing program or e-mail | its text, with pdf.js | very well |
| A clear photo or a scan of a printed bill | text recognition, with Tesseract.js | well; check the figures |
| A handwritten cash receipt | text recognition | poorly; type the figures in |

Every reading opens in a form before anything is saved. Fields the reader was unsure of are marked
**check**, figures it worked out are marked **worked out**, and a line says whether taxable + tax
equals the total. Saving the same bill twice — or uploading an invoice SSV itself made, which is already
counted — asks first.

**The images are never kept.** They are read in memory and dropped; only the figures are stored, in the
same database as everything else (the `bills` entry of the `meta` store), so they are in every backup
and the cloud backup, survive a restore, and are combined — not lost — by **Add work from the other device**.

The readers live in `assets/vendor/` (pdf.js 3.11.174 and Tesseract.js 5.1.1 with its English data,
Apache-2.0, about 12 MB) and load only the first time a bill is read. They are in the Windows and website
builds. The single phone file and the Android app cannot load them yet, so on the phone bills are added by
hand for now.

Each purchase bill also has a **category** (material, labour, job work, transport, tools, power, fuel,
rent, office, other), which feeds "Where the money goes" on the Money screen.

## Money — payments, profit, GST and year-end files

**Added 20 November 2026.** The **Money** screen is worked out from what is already saved — the
invoices and the bills — so nothing is typed twice.

| Part | What it does |
|---|---|
| **To collect / Who owes you** | Every invoice that is not fully paid, grouped by customer, with how many days late the oldest one is |
| **Payments** | On a saved invoice (editor button, the Documents ⋯ menu, or the Money list): record part or full payments — bank, UPI, cash, cheque, TDS |
| **Reminders** | Home and Money show a banner while anything is unpaid, in red once something is overdue |
| **Statement** | One customer's invoices and payments with a running balance; print it to PDF or send the summary on WhatsApp |
| **WhatsApp** | Opens WhatsApp with the invoice figures, balance and bank details filled in (the PDF is attached by hand — a link cannot carry a file). The message is also copied |
| **Make GST invoice** | On a saved quotation or proforma: makes the invoice with the same customer and lines, today's date and the next invoice number; the quotation is marked Accepted |
| **Profit by month** | Sales minus costs, before GST |
| **Where the money goes** | Purchase bills by category |
| **GST summary by month** | Taxable sales, output CGST/SGST/IGST, input GST, net — for GSTR-1 / 3B |
| **Year-end files** | One Excel workbook (Sales, Purchases, Payments, GST, Profit, Who owes) or each register as CSV |

**Payment settings.** Invoices dated before **Track payments from** count as settled unless a payment is
recorded against them — it starts on the day the feature was first opened, so the 199 archive invoices
(paid long ago) are not shown as owed. Choosing an earlier date by hand brings older invoices, archive ones
included, into the list. **Payment due after** (30 days by default) decides when an invoice turns overdue.

**Archive tax figures.** The archive reader left the tax blank on some old invoices and misread it on a few
(SER/020/26-27 reads ₹26.7 L of tax on a ₹27 L invoice). For imported invoices the Money and Bills screens
check the tax against the rate printed on the document and, where it is missing or does not match, work it
out from the grand total. The printed documents are not changed.

**Compressed backups.** Cloud backups are stored gzip-compressed — about a tenth of the size (the whole
archive is roughly 100 KB instead of 1 MB). Settings → Backup also offers **Compressed backup (.json.gz)**
in the browser and website versions. Restore and **Add work from the other device** accept both kinds.

## PDF, Word and WhatsApp

**Added 21 November 2026.** Beside the page preview: **Print**, **PDF**, **Word** and **WhatsApp**.

- **PDF** is made in the app from the page shown, A4, breaking between table rows as the printed copy does,
  named after the document (`Quotation QTN-001-26-27 CUSTOMER.pdf`).
- **Word** downloads a `.doc` that Word opens and can edit. The layout is close to the page; the PDF is the
  exact copy.
- **WhatsApp** shares the PDF file itself. On a phone, and on Windows, the share panel opens with the PDF
  attached — pick WhatsApp. Where a browser cannot share files, the PDF is downloaded and WhatsApp opens with
  the message, ready for the file to be attached.

The PDF libraries (html2canvas 1.4.1, jsPDF 2.5.1, MIT) are in `assets/vendor/pdfmake/`.

**The editor** is three steps — 1 Customer, 2 Items, 3 Tax & total — with the number and date above them.
Fields used now and then are under **More…** in each step; nothing was removed.

## Your data on every device, and the assistant extras

**Added 21 November 2026.**

**Cloud (More → Cloud backup).** Sign in with email and password (set in Supabase → Authentication → Users;
no e-mail codes needed). On an empty device the latest cloud copy loads by itself; on a device with work of
its own, Home offers **Add it** when another device has saved newer work (a merge — nothing is removed).
Every save backs up, compressed. An empty device never uploads, so it cannot replace the real copy.

| Feature | Where |
|---|---|
| **Customer clean-up** — finds messy names/addresses and duplicates; **Tidy all addresses**, a proper edit form, **Merge** | Customers |
| **Delivery challan → GST invoice** | Make GST invoice button on a saved challan |
| **E-way bill no., transporter, distance** — printed beside the totals only when filled | Editor → Notes, terms & extra boxes |
| **Rate list PDF / Send rate list** — letterhead price list (what the search shows) | Products |
| **Follow up** — quotations unanswered 3+ days, with WhatsApp follow-up, Got the order, Lost | Home |
| **Cash book** — cash in/out by month with opening and closing balance | Money |
| **Jobs** — quotation → challan → invoice → paid | Money |
| **Backup reminder** — after 7 days without a backup, when the cloud is off | Home |
| **HSN summary table** under GST invoices | Settings switch, off by default |
| **Quick add** — your 8 most used items as one-tap chips | Editor, step 2 |

## Fixes from the QA review (21 November 2026)

| What | How it works now |
|---|---|
| **Invoice numbers never repeat across devices** | Signed in to the cloud, every NEW document takes its number from one shared counter in Supabase (run `supabase/step2-counter.sql` once). The website numbers ONLY that way — signed out, it refuses to save a new document. The PC and phone fall back to their own counter when offline. The counter is always told the highest number already here, so it starts above the archive. |
| **Credit notes** | A saved invoice → **Make credit note** (editor button or the ⋯ menu). Its own form and series (`CN/001/26-27`). It is taken off the invoice's balance, Sales and GST to pay. |
| **Deleting an invoice with payments** | Asks you to type DELETE, and suggests a credit note instead. |
| **Extra received** | More paid than owed shows "₹… extra received — refund or adjust", never "Paid". Money → filter **Extra received**. |
| **Tax default** | CGST 9% + SGST 9%. A customer whose GSTIN starts with another state's code gets IGST 18% automatically (only on unsaved documents, never over rates you chose). The old CGST + IGST default was switched once. |
| **Format checks** | GSTIN (including its check letter), cell, pin and e-way no. turn red when they cannot be right; Save asks once. Nothing is blocked. |
| **Two devices** | Payments recorded on both devices are both kept. Anything deleted or merged away is remembered, so another device's copy does not bring it back; a customer/product deleted on one device goes on the other too (documents are never removed by a merge). |
| **Data check** (Settings) | Lists archive mistakes — dates in the future, tax that does not match the printed rate — with Open and a one-tap fix. The value as first read is kept on the document. |
| **Undo tidy** | Customers → **Undo tidy** puts back every entry "Tidy all" changed. |
| **Follow up** | Quotations past their valid-until date are listed apart, with **Mark as expired**. Days before a follow-up and the number of quick-add items are in Money → ⚙ settings. |
| **Jobs** | Documents made from another (quotation → invoice) keep a link to it, so editing the Reference no longer breaks the chain. |
| **Rate list** | Choose: all products / quoted in the last 12 months / top 50 most used. |
| **PDF** | About a quarter smaller and several times faster; the text inside can now be searched and copied. |
| **Escape** closes any pop-up. **Signature** is no longer a public file on the website — it travels with your data. Clear messages when Supabase is paused or a password is wrong. |

**Tests:** `node tests/run-all.mjs` runs all ten browser suites (about 200 checks) against this folder; `node tests/run-all.mjs gaps` runs just the checks for the fixes above. They need Microsoft Edge, and the archive file for the suites that import it.

## The chat assistant (21 November 2026)

**Assistant** at the bottom of the sidebar (on the phone: the round button). Type what you want:

- `Quotation for ARMTEC: 10 flange @750, 2 bend @1800, project 6-TONE BOILER ERECTION`
- `delhi steel ki 3 bends 2 gaskets tho bill cheyyi` (Telugu in English letters works too)
- `add 5 gasket` — adds to the document that is open

It fills the editor — customer, items, last rates, IGST/CGST from the GSTIN — and **never saves**: you check and
press Save. If a name fits two customers or two products, it asks which one.

- **AI:** Cloudflare Workers AI (Llama 3.3 70B) through `worker/index.js` at `/api/assist`. No API key exists anywhere.
  Free plan: 10,000 neurons a day, about 200 messages; past that it says so until 5:30 am India time — **no charge
  is possible on the free plan**. Only people allowed in Supabase can use it (sign in first).
- **Typed commands** (`number item @rate`) work offline and signed out, with no AI.
- What is sent to the AI: the conversation, the open document, and only the customers and products whose names match
  the words typed — never the whole database.

### Questions, actions, memory, look and voice (13 December 2026)

These are answered **on the device, from your own data** — no AI, no internet, no daily limit:

| Say | What happens |
|---|---|
| `who owes us?` · `how much does ARMTEC owe` | Balances, oldest first, with **Open** and **WhatsApp** on each invoice |
| `sales this month` · `sales last month` · `sales this year` | Invoices, total with and without GST, less credit notes |
| `last rate for 2 inch flange` · `last rate for gasket to DELHI STEEL` | The newest rates given, with the document |
| `which quotations got no reply` | The follow-up list |
| `received 50,000 from ARMTEC by cheque` | A card shows which invoices it goes against (oldest first); **Record payment** saves it |
| `make invoice from quotation 45` | A card; **Make invoice** opens it unsaved for you to check |
| `open INV/012/26-27` · `open last challan for KUMAR` | Opens it |
| `remind overdue customers` | One **WhatsApp** button per overdue invoice, message filled in |
| `same as last time for ARMTEC` | A new document with their last items and rates — unsaved |
| `usual items for ARMTEC` | What they take most, with last rates; one press starts a quotation |
| `make the header a little bigger` · `text smaller` · `logo bigger` · `company name colour blue` | Changes the look at once, for every document, with **Undo** |
| `today` | The daily summary (it also appears once a day when the chat opens) |

Nothing that changes data happens until its button is pressed, and a card's button works once. The **mic** speaks
instead of typing (English, or తె for Telugu — tap the small EN/తె under the mic); it needs Chrome or Edge, and the
microphone allowed for the site. Telugu speech is understood for questions like బాకీ / అమ్మకాలు; customer names are
matched best when they are spoken or typed in English letters.

## Google Drive copy, PO number, round off and the rest (13 December 2026)

- **Google Drive copy** — More → Cloud backup → **Connect Google Drive** (once, on the website). Every signed-in
  device then puts the day's backup in the **SSV Backups** folder in your Drive; newest 30 kept, then one a month.
  Setup: `supabase/SETUP.md`, step 10. Google's permission is kept on the server, encrypted — never on a device.
- **Newer work from another device** comes in by itself at start-up when that is plainly safe (nothing in conflict,
  nothing removed, no number used twice). Otherwise the "Add it" banner shows the full preview, as before.
- **Customer PO no. and PO date** — under More on the document; printed as `PO NO … dt …` on invoices, challans and
  credit notes.
- **Round off** — when the grand total is rounded to the rupee, the printed page shows the `Round off` line (−0.40).
- **Letterhead size** — Settings → Logo & page → *Letterhead size (%)*, 80–130. Screen, print, PDF and Word follow it.
- **Delete box** — ordinary deletes also unlock with the word `DELETE`; the dangerous ones (payments recorded, erase
  everything, replace all data) still need exactly what is shown.
- **New version** — the website says *A new version of the app is ready — Reload* after a release.
- **Before a deploy** — `node check-before-deploy.mjs` runs every test, builds `web/dist` and checks nothing private
  went in. It never deploys; it prints the command when everything is green.

## Changing the printed page

The printed document lives in exactly two places, separate from the rest of the app:

- **`assets/document.css`** — all the layout: page margins, fonts, sizes, borders, column widths.
  The three colours are the variables `--brand`, `--accent` and `--title` at the top, and they are
  also editable without touching the file under Settings → Page colours.
  The company name is `.d-brand-1` (the `S S V` line) and `.d-brand-2`
  (`ENGINEERING WORKS`), both 35pt. At that size `ENGINEERING WORKS` is 535px wide out of
  the 703px page width, leaving a 2.2mm gap to the logo on its left — so 35pt is close to
  the practical maximum. Going larger means shrinking the logo further, or moving it above
  the name, which costs enough height to push a short quotation onto a second sheet.
- **`renderDocument()` in `assets/app.js`** — the order of the blocks on the page and their wording.

The **app interface** is separate again, in `assets/ui.css`. Its phone layout is the
`@media (max-width:700px)` block near the bottom, which is commented with the reasoning for
each change. One trap worth knowing: `.btn-phone-only{display:none}` must stay **above** that
block. Both rules have the same specificity, so whichever comes last in the file wins — media
query or not — and putting it below silently hides the Preview button on phones as well.

## If something looks wrong

| Problem | Fix |
|---|---|
| Page looks plain and unstyled, or the logo is a broken icon | The `assets` folder is not beside `quotation.html` |
| PDF has a file path across the top | Turn **Headers and footers** off in the print dialog |
| Red name and coloured heading print black | Turn **Background graphics** on in the print dialog |
| It runs onto a second page | Normal once there are many lines — the table header repeats. To squeeze more on, lower `font-size` in `.sheet` in `assets/document.css` |
| The bottom is cut off, with blank space under it | Fixed. If it ever returns, it is the `@media print` block in `assets/ui.css`: the preview's zoom writes an inline `transform` and a negative `margin-bottom` on `#paperShadow`, and both must be cleared with `!important`, with `overflow:visible !important` on every ancestor |
| Everything is small inside a wide white border | Set **Margins: None** in the print dialog |
| Everything has disappeared | Restore the last backup (Settings → Restore from backup…) |
| Orange bar: *this browser is not saving your work* | Expected on an iPhone opening the file from Files, and in any private/incognito window. Nothing is being stored — take a backup before closing. It is **not** expected in the Windows program or the Android app; if it appears there, a write has failed, and the bar disappears again by itself as soon as one succeeds |
| The phone file looks unstyled or the logo is broken | You copied `quotation.html` instead of `SSV-Quotations-phone.html`. The desktop one needs its `assets` folder beside it |
| A change on the PC has not appeared on the phone | The phone file is a separate generated copy — run `node make-phone-file.mjs` and send it again |
