# SSV Quotes — the Android app

This folder wraps the existing application as an Android app. It contains **no business
logic**: no totals, no GST, no numbering, no templates. All of that is the same
`assets/app.js` the PC runs, delivered as the single self-contained page
`SSV-Quotations-phone.html` that has always worked on a phone from the Files app.

```
APK  →  Capacitor WebView (https://localhost)  →  SSV-Quotations-phone.html  →  IndexedDB
```

## Building it

```
cd phone
npm install          once
npm run apk          stages, syncs and builds the APK
```

The APK lands at:

```
phone\android\app\build\outputs\apk\debug\app-debug.apk
```

`npm run apk` does three things in order, and each one guards the next:

1. `node ../make-phone-file.mjs` — rebuilds the single-file phone page from
   `quotation.html` + `assets/`. Fails if the markup, the scripts or the stylesheets have
   gone missing.
2. `node ../make-android-dist.mjs` — stages `phone/www`. Fails if the page is not the
   phone build, if the archive bundle or a data seed has crept in, or if anything still
   points at the `assets` folder (there is no such folder inside an APK).
3. `cap sync android` then `node build-apk.mjs` — the build refuses to run if the native
   project holds a different copy of the app than `phone/www`, because Gradle would
   happily package the previous version and nothing would say so.

### Installing it on a phone

```
adb install -r "phone\android\app\build\outputs\apk\debug\app-debug.apk"
```

Or copy the APK to the phone and open it (Android will ask permission to install from
this source once).

### JDK note

Capacitor 7's Android library is compiled at Java source level 21. This machine's
user-level `~/.gradle/gradle.properties` pins Gradle to JDK 17, and a user-level property
beats the project's own — so `build-apk.mjs` passes `-Dorg.gradle.java.home` on the command
line, which is the only thing that overrides it. The user's global Gradle config is left
alone. Set `SSV_JDK21` if the JDK 21 install moves.

## What the app is allowed to do

One permission: `INTERNET`, which Capacitor requires. The app never uses it — everything
is local, and the test suite checks that no request leaves the device. There is no
Firebase, no cloud, no account, no analytics and no server.

Android's automatic cloud backup and device-to-device transfer are both **switched off**
(`allowBackup="false"` plus `data_extraction_rules.xml`), because SSV's customer list and
price list should not be copied to a Google account. The backup you rely on is the JSON
file you save yourself.

## What it will and will not do

- It creates **quotations, delivery challans and proforma invoices**.
- It does **not** create GST invoices. Those stay on the PC. Historical invoices still
  open and print here — the template is in the build for exactly that.
- It starts **empty**. Data arrives one way: Settings → Restore, with a JSON backup from
  the PC. Nothing is bundled and nothing is copied automatically.
- Backup writes the JSON into the app's own cache and then opens Android's share sheet, so
  you can file it in Drive, send it on WhatsApp or save it to the phone. Restore uses the
  ordinary file chooser.
- The back button closes what is open — suggestions, then a dialog, then back to the
  document — and finally puts the app in the background. It never force-quits, because a
  save may still be in flight.

## The other two builds are unaffected

`quotation.html` (the PC, in a browser or in the Windows app) and
`SSV-Quotations-phone.html` (opened straight from Files, no install) both work exactly as
before. The Android-only script is added to the staged copy in `phone/www`, never to the
generated file itself.
