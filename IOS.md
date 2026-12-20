# Aqlyon ERP — iPhone app

The iPhone app is the same ERP, packaged with [Capacitor](https://capacitorjs.com) so it installs and opens like a normal app.
It talks to the same Supabase database as the website, so everything you see and do is shared.

What the app adds on top of the website:

- **Aqlyon icon and launch screen**, iPhone only, portrait.
- **Stays signed in** (kept in the app's own storage; there is no "Remember me" box in the app).
- **Fits the iPhone screen**: nothing hides under the notch, the status bar or the home bar.
- **Push notifications** on the lock screen for everything the bell shows: approvals, @mentions, to-dos, SLA alerts, task and query updates. Tapping one opens the right page. *(Needs a paid Apple Developer account, see section 4.)*
- **Print** opens the iPhone print sheet (AirPrint, or Save as PDF). **Download PDF / CSV** opens the share sheet (Save to Files, WhatsApp, Mail…).
- Links to Drive, Canva, WhatsApp and proof files open in Safari or the right app.

---

## 1. What you need on the Mac

| | |
|---|---|
| **Xcode** | from the Mac App Store, a recent version. Open it once so it installs its extra parts. |
| **Node.js 24 or newer** | Capacitor 9 needs it. Check with `node -v`. Install from <https://nodejs.org> (LTS) or `brew install node`. |
| **An Apple ID** | a free one is enough to put the app on your own iPhone. |
| **iPhone** | iOS 16 or newer, and a USB cable for the first install. |

## 2. Build and run it on your iPhone (free Apple ID)

```bash
git clone https://github.com/nabeelnarangoli/aqlyon-erp.git   # or: cd aqlyon-erp && git fetch
cd aqlyon-erp
git checkout iphone-app
npm install
```

Create a file named **`.env.local`** in the project folder (the same values you have in Netlify):

```
VITE_SUPABASE_URL=https://lnpklzseculmhikspsje.supabase.co
VITE_SUPABASE_ANON_KEY=<the anon public key>
# the website the app uses for team logins, file previews and the links it shares
VITE_APP_URL=https://aqlyon-erp.netlify.app
```

Then:

```bash
npm run ios
```

This builds the ERP, copies it into the Xcode project and opens Xcode. In Xcode:

1. **Xcode → Settings → Accounts → +** and sign in with your Apple ID (once).
2. In the left panel click **App** (blue icon) → target **App** → **Signing & Capabilities**.
   Tick *Automatically manage signing* and pick **Team: your name (Personal Team)**.
   If Xcode says the bundle identifier is not available, change `com.aqlyon.erp` to something unique like `com.aqlyon.erp.nabeel`.
3. Connect the iPhone with the cable, unlock it and tap **Trust**.
   On the iPhone turn on **Settings → Privacy & Security → Developer Mode** (it restarts).
4. At the top of Xcode choose your iPhone as the run destination and press **▶ Run**.
5. The first time, the iPhone says *Untrusted Developer*: open **Settings → General → VPN & Device Management**, tap your Apple ID and **Trust**. Open the app again.

Sign in with your normal ERP login.

**After you change code or pull updates:** `npm run ios:sync`, then **▶ Run** in Xcode again.

### What a free Apple ID can and cannot do

- ✅ The app on **your own** iPhone (and up to a few devices you plug into this Mac).
- ⚠️ The app **stops opening after 7 days**. Plug in and press ▶ Run again to renew it.
- ❌ **No push notifications** (Apple only allows them on paid accounts). The app still works; the bell inside the app and its pop-ups work as on the website.
- ❌ No way to send it to the team's phones without plugging each phone into your Mac.

## 3. What a paid Apple Developer account adds (USD 99 / year)

Join at <https://developer.apple.com/programs/>.

- **Push notifications** on the lock screen (section 4).
- Installed apps keep working for a year instead of 7 days.
- **TestFlight**: send the app to Rinshad, Fathima and the rest of the team by email/link, no cable. In Xcode: **Product → Archive → Distribute App → TestFlight & App Store**, then add testers in App Store Connect.
- Optionally the App Store, or Apple's private/unlisted distribution for internal apps.

## 4. Turning on push notifications (paid account)

Do these once, in this order.

1. **Database** — review and run `supabase/migrations/20261220_iphone_push_devices.sql` in **Supabase → SQL Editor**.
   It adds a `push_devices` table (which phone belongs to which signed-in person) and two functions the app calls. Nothing else changes.
2. **Xcode** — target **App → Signing & Capabilities → + Capability → Push Notifications**. Choose your paid team under Signing.
3. **Apple key** — <https://developer.apple.com/account/resources/authkeys/list> → **+** → name it "Aqlyon push", tick **Apple Push Notifications service (APNs)** → Continue → Register → **Download** the `.p8` file (you can download it only once; keep it safe).
   Note the **Key ID** on that page and your **Team ID** (top right of the developer site, or Membership details).
4. **Netlify** — **Site configuration → Environment variables**, add:

   | Key | Value |
   |---|---|
   | `PUSH_WEBHOOK_SECRET` | a long random text you make up (e.g. from a password generator) |
   | `APNS_KEY_ID` | the Key ID |
   | `APNS_TEAM_ID` | the Team ID |
   | `APNS_KEY` | the whole contents of the `.p8` file, including the BEGIN / END lines |
   | `APNS_BUNDLE_ID` | `com.aqlyon.erp` (or what you changed it to in Xcode) |
   | `PUSH_KINDS` | optional. Leave it out to send everything the bell shows, or e.g. `approval,mention,todo,sla` |

   Redeploy so the function picks them up.
5. **Supabase webhook** — **Database → Webhooks → Create a new hook**:
   - Name `push-send`, table **notifications**, events **Insert** only.
   - Type **HTTP Request**, method **POST**, URL `https://aqlyon-erp.netlify.app/api/push-send`
     (while testing on staging: `https://staging--aqlyon-erp.netlify.app/api/push-send`).
   - HTTP header: `x-webhook-secret` = the same `PUSH_WEBHOOK_SECRET`.
6. **Phone** — build and run the app again, sign out and in, and tap **Allow** when it asks about notifications.
   Test: ask a colleague to @mention you in a task comment, then lock the phone.

How it works: every row added to `notifications` (the bell) calls `netlify/functions/push-send.mjs`, which looks up that person's phones in `push_devices` and sends the title and text through Apple. When a phone is signed out or the app is deleted, its row is removed.

## 5. Notes

- **The website is not affected.** Changes to the web code only switch on inside the app, apart from a little extra top/bottom spacing that only notched iPhones see.
- **Server functions and the app.** The app calls the website's `/api/*` functions (adding team logins, portal file previews, push). They now accept calls from the app, but only after this branch's code is deployed to the site in `VITE_APP_URL`. Until then, everything else in the app works because it talks to Supabase directly.
- **Approval links** the app copies or shares use the website address (`VITE_APP_URL`), so clients open them in their browser as before.
- Files: `capacitor.config.json` (app id, name, splash), `ios/` (Xcode project; `ios/App/App/Assets.xcassets` has the icon and launch screen), `src/lib/native.js` and `src/lib/push.js` (app-only code), `netlify/functions/push-send.mjs`.

## 6. Troubleshooting

| Problem | Fix |
|---|---|
| `The Capacitor CLI requires NodeJS >=24.0.0` | Install Node 24 or newer, then `npm install` again. |
| Xcode: *Missing package product* / package errors | `npm install` then `npx cap sync ios`, then in Xcode **File → Packages → Reset Package Caches**. |
| *Signing for "App" requires a development team* | Section 2, step 2. |
| *Personal development teams do not support the Push Notifications capability* | Remove the Push Notifications capability while on a free Apple ID. |
| App shows "Setup needed" | `.env.local` is missing or wrong; fix it and run `npm run ios:sync`. |
| App opens but stops after a week | Free Apple ID limit: run it from Xcode again. |
