# Reaper Chat — private real-time chat for `kryreaper.github.io/chat`

A complete static web app for a two-person, iMessage-style private conversation:
**Keury** (desktop) and **Róssely** (iPhone). The interface is plain HTML, CSS and
JavaScript; real-time sync, accounts and persistent history are handled by
**Firebase Authentication + Cloud Firestore**. The Firebase web runtime is bundled
locally, so the page loads no external CDN, font, tracker or analytics script.

**Restricted-network design (updated):** this app uses **Firestore only** — there is
no Firebase Realtime Database, no `firebaseio.com` request and no `wss://`
allowance. Firestore is explicitly forced onto **HTTPS long polling**
(`experimentalForceLongPolling: true`), and a **3-second incremental HTTPS safety
poll** covers messages, presence and read receipts in case the work proxy stalls
the long-lived stream. See [Network compatibility](#network-compatibility-and-restricted-networks).

> **Current deployment status:** this copy is already connected to the live Firebase
> project **`kryreaper-chat`** (Spark plan). Firestore, the security rules, the
> Email/Password provider, both chat users and the `kryreaper.github.io` authorized
> domain have been created. The site is published from `main` in
> `kryreaper/kryreaper.github.io` at <https://kryreaper.github.io/chat/>.
> The current release adds Firestore-stored photos and voice notes, the
> install/notification panel, swipe/arrow quoted replies, and the matching
> deployed Firestore rules. It also includes build-version handshaking so an
> installed app recovers automatically from a stale cached shell after an update.
> **You do not need to repeat Section 2 to use it** — that section remains as the
> exact recreation/replacement guide.

![Desktop conversation in light mode](docs/desktop-light.png)

| iPhone — light | iPhone — dark |
| --- | --- |
| ![Mobile conversation](docs/mobile-chat.png) | ![Mobile dark conversation](docs/mobile-dark.png) |

> Screenshots were captured during verification. The desktop view above was taken
> against the live `kryreaper-chat` Firebase project (no Preview badge); the phone
> views show the same interface in the local preview.

![Desktop conversation in dark mode](docs/desktop-dark.png)

### Photos, voice notes, notifications and install

| Desktop media conversation | iPhone media conversation |
| --- | --- |
| ![Desktop conversation with a photo, voice note and text messages](docs/media-desktop.png) | ![iPhone conversation with a photo and voice note](docs/media-mobile.png) |

The media screenshots were captured during automated verification against the live
`kryreaper-chat` project using a generated test image and an isolated test
conversation. The current desktop and phone views also have a bell button that opens
the **Keep it with you** install and notification panel:

![Install and notifications panel on iPhone](docs/app-panel.png)

### Reply screenshots

| Desktop quoted reply | iPhone swipe-to-reply |
| --- | --- |
| ![Desktop conversation with quoted replies](docs/reply-desktop.png) | ![iPhone conversation with a swipe-to-reply quote](docs/reply-mobile.png) |

These reply screenshots were also captured during automated verification in an
isolated test conversation.

## What you get

- Name + password login for **Keury** and **Róssely** only.
  - Name matching ignores case, accents and surrounding whitespace:
    `rossely`, `Róssely`, `RÓSSELY`, `keury`, `KEURY` all work.
  - The shared password is configured in Firebase Authentication, **not** in
    frontend source code.
- Real-time messages, typing indicator, online / last-seen status, read receipts
  (“Sent”, “Delivered”, “Read”) and persistent full history.
- **Swipe or tap the reply arrow.** On a phone, swipe a message to the right; a
  curved reply arrow appears and turns blue when you can let go to start a reply.
  On desktop, hover a message and use the reply arrow beside the smiley, or drag
  the message to the right with the mouse. The composer shows a “Replying to…”
  bar with a cancel button; sent replies show a quoted snippet, and tapping the
  quote jumps to and highlights the original message. See
  [Replying to a message](#replying-to-a-message) for details.
- **Photo uploads.** Attach a JPEG, PNG or WebP image (camera, gallery or file
  picker); the app scales it to at most 1600 px on the long side, flattens it onto
  white and compresses it to JPEG before sending. Add an optional caption. Tap a
  received photo for a full-screen viewer with a **Save** button.
- **Voice notes.** Record up to 2:00 (auto-stop), cancel or remove before sending,
  and play/pause voice notes with a waveform-style progress display and duration.
- **Install and notifications.** The header bell opens a panel with an Install app
  button when the browser offers one (otherwise step-by-step guidance), plus
  notification enable/disable and **Send test** controls. New messages alert you
  while Reaper Chat is open or active in the background. See
  [Media, notifications and limits](#media-notifications-and-limits) for the exact
  behavior and the closed-app push limitation.
- Works through the verified workplace network: `firestore.googleapis.com` and
  `identitytoolkit.googleapis.com` over HTTPS only; no WebSocket or
  `firebaseio.com` dependency. Messages still arrive within about 3 seconds even if
  Firestore’s long-polling stream is dropped by a proxy.
- iMessage-style bubbles with tails, sender grouping, time separators, optimistic
  sending, spring/slide-in animations and automatic safe scrolling. If you scroll
  up, a “New message” button appears instead of yanking you away from history.
- Six lightweight emoji reactions per message: double-click/double-tap a bubble or
  use the small smiley button. Reactions are stored per person and update live.
- Light / Dark / System theme toggle, saved per device.
- Desktop keyboard support: `Enter` sends, `Shift + Enter` adds a newline,
  `Cmd/Ctrl + Enter` also sends, `Esc` closes the reaction picker, and
  `Esc` cancels a reply while the composer is focused; `Cmd/Ctrl + Shift + L`
  locks the chat. The reply arrow is a real, tabbable button.
- iPhone-first details: `100dvh` with a `visualViewport` height fallback,
  `viewport-fit=cover`, safe-area insets, 16px+ inputs (no focus auto-zoom),
  standalone web-app meta tags, installable PWA manifest, Apple touch icon and an
  offline app-shell service worker.
- Lock/sign-out button. “Keep me signed in on this device” chooses localStorage vs
  sessionStorage persistence for the Firebase session; the password itself is never
  saved by the app.

## Media, notifications and limits

### Photos and voice notes

- Use the photo button to attach an image. The app decodes it, scales the long side
  to at most 1600 px and re-encodes it as JPEG (white background for transparent
  images), lowering quality and then dimensions until it is near 950 KB. Add an
  optional caption and press Send. The processed file must be ≤ 6 MB.
- Use the microphone button to record a voice note. **Cancel** discards the take;
  **Stop** turns it into a preview with a Remove button. Recordings are automatically
  stopped at 2:00 and must be at least about 0.4 s and ≤ 6 MB. The browser’s
  supported format is used (WebM/Opus, MP4/AAC, Ogg/Opus; normalized to one of the
  MIME types accepted by the rules).
- Attachment bytes live **only in Cloud Firestore**, in 512 KiB raw chunks encoded
  as base64 at `conversations/keury-rossely/media/{mediaId}/chunks/{index}`. No
  Firebase Storage bucket, new hostname or third-party upload service is used.
  Loading a photo/voice note reads the chunks, checks the count and total size, then
  creates a local `blob:` URL for display/playback. Chunks are cached in memory for
  the current session only.
- Limits: 12 chunks (6 MB raw) per photo or voice note; photo dimensions up to
  1600 × 1600 (or 1600 on the long side); voice notes up to 2:00. The processed
  photo target is about 950 KB. Each chunk is one Firestore write; a media upload
  performs one write per chunk plus one message write. Media bytes count toward the
  Spark plan’s Firestore storage quota. Attachments are private to the two members
  at the app/rules level but are **not** end-to-end encrypted.
- While uploading, the pending receipt reads “Uploading photo… NN%” or “Uploading
  voice note… NN%”, then “Sending…”. **Retry** on a failed media message uploads it
  under a fresh media id. Chunks are write-once and cannot be deleted by chat
  clients, so chunks from a partial failed attempt remain unreferenced (invisible in
  the conversation) until removed with the Firebase console or Admin SDK.

### Replying to a message

- **Swipe right on any message.** While you drag, the bubble follows your finger
  and a curved reply arrow appears in the gap. When the arrow turns blue (about
  56 px of travel), release to start the reply; letting go earlier snaps the bubble
  back. The same drag works with a mouse on desktop. Vertical drags still scroll
  the conversation normally.
- **Or click the reply arrow.** On desktop, hover a message (or Tab to it) and click
  the curved-arrow button beside the smiley. The persistent arrow is hidden on
  touch layouts, where swiping is the gesture.
- The composer shows a **Replying to Keury/Róssely** bar (or “yourself” for your own
  message) with a preview and an X. Cancel with the X, or press `Esc` while the
  composer is focused. You can add text, a photo or a voice note to a reply.
- A sent reply shows a quote inside its bubble with the original sender, a short
  preview (up to 200 characters) and an image or microphone icon when the original
  was a photo/voice note. Tap or click the quote to scroll to and highlight the
  original message. If the original was later removed in the Firebase console, the
  stored preview still displays and the jump shows a short “not available” notice.
- The stored `replyTo` snapshot has `id`, `senderKey`, `senderName`, `preview` and
  `kind` (`text`, `image` or `voice`). Rules validate the fields and limit the
  preview to 240 characters; like the rest of a message, a reply snapshot cannot be
  edited after creation.

### Notifications and installing the app

Tap the **bell** in the chat header to open **Keep it with you**:

- **Install the app** shows an **Install app** button when the browser fires
  `beforeinstallprompt` (Chrome/Edge). Otherwise it shows menu guidance; on
  iPhone/iPad it explains Safari’s **Share → Add to Home Screen**. The installed app
  opens standalone from its icon. On Android/desktop Chrome, look for the browser’s
  Install app / Add to Home screen action if no button appears in the panel.
- **Notifications** uses the browser Notification API together with the Reaper Chat
  service worker. Enable once per device and use **Send test** to confirm; the same
  panel can turn notifications off or back on. The service worker’s
  `notificationclick` handler focuses an open Reaper Chat window (or opens one).
- While the app is open or active in the background, an incoming message shows a
  system notification: message text, “Photo”, “Voice note”, or “Photo/Voice note:
  caption”. The sender’s own tab does not notify. Permission and the on/off
  preference are per browser/device and are not synced to the other person.
- **Important limitation — this is local notification, not true push.** Alerts are
  generated by page code while Reaper Chat is still running; when a new message
  arrives, the page asks the service worker to display it. If the browser or phone
  fully closes or suspends the app, nothing wakes it up. Alerts while the app is
  completely closed require a Web Push/FCM sender and server (for example a Cloud
  Function with VAPID keys), which is **not implemented**. Background tabs and
  installed apps can also have timers throttled by the OS, so background delivery is
  best-effort.
- **iPhone/iPad:** add the app to the Home Screen first and open it from the icon.
  Web notifications on iOS/iPadOS require **16.4 or later**; they don’t work from a
  regular Safari tab. After installing, open the bell panel → Notifications → Enable
  notifications and allow the prompt.

## Files

```text
chat/
├── index.html                  app shell, login screen, chat screen, templates
├── styles.css                  complete responsive light/dark design system
├── app.js                      UI controller, realtime state, rendering, events
├── firebase-config.js          ← PASTE YOUR FIREBASE WEB KEYS HERE
├── manifest.webmanifest        PWA metadata, relative to /chat/
├── sw.js                       offline shell cache + notification click handling
├── js/
│   ├── profiles.js             allow-list (Keury / Róssely) + name normalization
│   ├── format.js               dates, timestamps, last-seen labels, voice durations
│   ├── icons.js                inline SVG icon set
│   ├── theme-init.js           applies saved theme before first paint
│   ├── backend-firebase.js     Firebase Auth + Firestore (forced long-poll + 3s safety poll, Firestore media chunks)
│   └── backend-preview.js      localhost-only demo adapter (NOT production auth; media blobs in IndexedDB)
├── vendor/
│   ├── firebase.js             locally bundled Firebase 12.7.0 modules
│   └── FIREBASE-LICENSE.txt    Apache License 2.0
├── firebase/
│   ├── firestore.rules         ← publish these rules in the Firebase console
│   └── firebase.json           config for optional Firebase CLI rules deploy
├── assets/                     PWA icons, Apple touch icon, favicon
├── tools/serve.mjs             zero-dependency local static server
└── tests/                      Node unit tests (no dependencies needed)
```

No build command is required to deploy. Everything under `chat/` is already
deployable static output and every URL is relative, so it works at
`https://kryreaper.github.io/chat/` (or any subdirectory).

---

## 1. Try the interface immediately (local preview)

You need Node.js 20+ (or any static file server; Python’s `http.server` works too).
From this `chat` folder:

```powershell
npm run serve
```

Open **<http://127.0.0.1:8080/?preview=1>**.

The local preview is a complete UI and realtime demo without a Firebase account:
sign in with `Keury` or `Róssely` and the shared password, and open a second tab at
the same URL to play the other person. Messages, typing, reactions, presence and
receipts sync between tabs through browser storage events.

About preview mode:

- It is **only enabled on `localhost` / `127.0.0.1` when the URL has `?preview=1`**.
  On the deployed GitHub Pages site the parameter is ignored.
- Messages stay in this browser’s localStorage; attached photo/voice blobs stay in
  this browser’s IndexedDB. Nothing is sent anywhere.
- The preview checks a salted SHA-256 digest of the shared password, so the literal
  password is not in the frontend source. **A client-side password check is not a
  security boundary** — someone with browser access can bypass it. Production uses
  Firebase Authentication and Firestore rules instead.
- To see both sides in two tabs, leave **Keep me signed in on this device**
  unchecked when signing in to each tab (otherwise the remembered session is shared
  by tabs, just like Firefox/Chrome would for a real account). In production, use
  separate browser profiles or devices for the two people, since real Firebase Auth
  sessions are also shared by tabs in one browser profile.

Without a preview parameter and before Firebase is configured, the local site shows
a “Connect your private room” setup card and a button to open the preview.

Run the unit tests with:

```powershell
npm test
```

---

## 2. Connect the free Firebase backend

The free **Spark** plan is enough for a two-person chat. You do not need Cloud
Functions, Storage, Hosting, a credit card or the Blaze plan.

### Current Reaper Chat backend (already provisioned)

| Item | Current value |
| --- | --- |
| Firebase / GCP project | `kryreaper-chat` (display name “Reaper Chat”), Spark plan |
| Web app | `Reaper Chat Web` (`1:1028827545326:web:19428dee552d35c0c7fdff`) |
| Firestore | `(default)` database, `southamerica-east1` (São Paulo) |
| Authentication | Email/Password enabled; email enumeration protection on |
| Users | `keury@reaperchat.invalid` and `rossely@reaperchat.invalid` (shared password as configured) |
| Authorized domains | `localhost`, `kryreaper-chat.firebaseapp.com`, `kryreaper-chat.web.app`, `kryreaper.github.io` |
| Rules | [`firebase/firestore.rules`](firebase/firestore.rules) compiled and released |
| Client config | Already populated in [`firebase-config.js`](firebase-config.js) |

These values are already wired up. The steps below are the exact procedure to
recreate the same backend in a new Firebase project or recover from a reset.

### Step 2.1 — Create the Firebase project

1. Go to <https://console.firebase.google.com/> and sign in with the Google account
   that should own the chat.
2. Click **Add project** (or **Create a project**).
3. Enter a project name such as `reaper-chat`. Google Analytics is optional for this
   app and is not used by the code; turning it off keeps the setup lean.
4. Create the project and wait for it to finish provisioning.

### Step 2.2 — Register the web app and paste the keys

1. On the project overview page, click the **Web** icon `</>`.
2. Give the app a nickname, e.g. `Reaper Chat`. Do **not** enable Firebase Hosting
   (GitHub Pages is hosting this site).
3. Firebase shows an “SDK setup and configuration” snippet with a `firebaseConfig`
   object. It looks like this:

   ```js
   const firebaseConfig = {
     apiKey: "AIza...",
     authDomain: "reaper-chat-xxxxx.firebaseapp.com",
     projectId: "reaper-chat-xxxxx",
     storageBucket: "reaper-chat-xxxxx.firebasestorage.app",
     messagingSenderId: "123456789012",
     appId: "1:123456789012:web:abcdef1234567890"
   };
   ```

4. Open [`firebase-config.js`](firebase-config.js) and replace the values in the
   exported `firebaseConfig` with your new project's values (the file already
   contains the live `kryreaper-chat` values) — keep the export and quotes exactly
   as shown:

   ```js
   export const firebaseConfig = {
     apiKey: "AIza...your real value...",
     authDomain: "reaper-chat-xxxxx.firebaseapp.com",
     projectId: "reaper-chat-xxxxx",
     storageBucket: "reaper-chat-xxxxx.firebasestorage.app",
     messagingSenderId: "123456789012",
     appId: "1:123456789012:web:abcdef1234567890",
   };
   ```

   Only `apiKey`, `authDomain`, `projectId` and `appId` are required by the app;
   keep the others as Firebase shows them. Do **not** paste a service-account JSON,
   a private key, a database secret or any password into this file. Firebase web
   config values are public project identifiers; access is controlled by
   Authentication + the security rules below.

5. Leave `CHAT_SETTINGS` in that file unchanged unless you also follow
   [Changing account identifiers](#changing-the-account-identifiers).

### Step 2.3 — Enable Email/Password sign-in

1. In the Firebase console, open **Build → Authentication**.
2. Click **Get started**.
3. Open the **Sign-in method** tab, select **Email/Password**, and enable the first
   toggle (**Email/Password**). Leave “Email link (passwordless sign-in)” off.
4. Save.
5. Still in Authentication, open **Settings → User actions** (wording varies
   slightly by console version) and turn on **Email enumeration protection** if it
   is available. This makes failed-login responses less revealing.
6. In **Settings → Authorized domains**, confirm/add `kryreaper.github.io` (Firebase
   normally lists `localhost` already). This matters for browser sign-in flows and
   keeps the GitHub Pages domain explicitly authorized:
   - `kryreaper.github.io`
   - `localhost` (pre-authorized by default)

### Step 2.4 — Create the two chat users

The app maps the display names `Keury` and `Róssely` to two synthetic Firebase Auth
email/password accounts. These addresses are **non-routable placeholders** used only
as login IDs; Firebase never sends mail to them and no mailbox needs to exist.

In **Authentication → Users → Add user**, create both users:

| Display name the person types | Firebase email | Password |
| --- | --- | --- |
| Keury | `keury@reaperchat.invalid` | `Reaper` |
| Róssely | `rossely@reaperchat.invalid` | `Reaper` |

- Type the emails in lowercase exactly as above (the `.invalid` domain is
  intentional and must match `js/profiles.js` + `firestore.rules`).
- The password is **case-sensitive**: `Reaper` (capital R, six characters), as
  requested. Firebase requires at least six characters.
- Enter the password directly in the Firebase console. Do not add it to any file.
- If you want to use a different shared password, change it on both users in
  **Authentication → Users** (there is no frontend password to edit). A longer,
  unique password is strongly recommended; see [Security notes](#security-notes).

> Email/password accounts created in the console work even without public sign-up;
> the client app only calls sign-in and never registration. The Firestore rules
> whitelist these two exact email addresses.

### Step 2.5 — Create Cloud Firestore and publish the rules

1. Open **Build → Firestore Database** and click **Create database**.
2. Choose **Production mode** (do not start in test mode).
3. Pick a location close to you and Róssely, then click **Enable/Create**.
4. Open the **Rules** tab, replace its contents with the full contents of
   [`firebase/firestore.rules`](firebase/firestore.rules), and click **Publish**.
   The rules file is commented and is the authoritative security policy:
   - only `keury@reaperchat.invalid` and `rossely@reaperchat.invalid` may read/write;
   - messages are immutable except each member's own reaction;
   - message text is limited to 1–4000 characters;
   - presence and read receipts can only be written by their owner;
   - server timestamps are required for created/presence/read times.
5. No composite indexes are required for this data model. Message ordering uses
   `createdAt`, while the safety poll uses `updatedAt >= …` plus `updatedAt`
   ordering on the same single field — both are covered by Firestore’s automatic
   single-field indexes. `updatedAt` is set on send and bumped by the server
   whenever a reaction changes, so the poll catches both new messages and edits to
   older bubbles.

> **Do not create a Realtime Database.** This project does not use it. The code
> imports only `firebase/app`, `firebase/auth` and `firebase/firestore`; the CSP
> does not allow `firebaseio.com` or any `wss://` origin. All transport settings
> (`experimentalForceLongPolling: true` + the 3-second safety poll) are already
> wired into [`js/backend-firebase.js`](js/backend-firebase.js); there is nothing
> extra to enable in the Firebase console.

If you prefer the Firebase CLI for rules, install it once, log in, and deploy from
the `chat/firebase` folder:

```powershell
npm install -g firebase-tools
firebase login
cd chat/firebase
firebase deploy --only firestore:rules --project YOUR_FIREBASE_PROJECT_ID
```

Then reload the console’s Rules tab to confirm the deployed rules. If you edit
`firestore.rules` later, publish/deploy again.

### Step 2.6 — Optional: lock down the browser API key

The web API key is not a secret, but you can reduce abuse in Google Cloud Console:

1. Open <https://console.cloud.google.com/> and select the same Firebase project.
2. Go to **APIs & Services → Credentials**, open the **Browser key** used by the web
   app (its name usually starts with “Browser key”).
3. Under **Application restrictions**, choose **HTTP referrers (websites)** and add:
   - `https://kryreaper.github.io/chat/*`
   - `http://localhost:8080/*` (only if you test with Firebase locally)
4. Leave **API restrictions** at “Don’t restrict key” for the simplest setup, or
   restrict it to the Identity Toolkit API and Cloud Firestore API if you are
   comfortable updating restrictions when Firebase changes its endpoints.

If sign-in starts failing with `auth/api-key-not-valid` or
`auth/network-request-failed` after restricting the key, check that the production
URL and allowed APIs are correct.

### Step 2.7 — Test with real Firebase before publishing

From the `chat` folder run `npm run serve` and open
**<http://localhost:8080/>** (no `?preview=1`). The Preview badge should be gone.
Sign in as Keury in one browser profile/window and as Róssely in a private window
or another browser/device. Confirm:

- wrong name / wrong password shows a clear error and does not enter the chat;
- a message appears instantly on the other side, including after reload;
- typing dots, presence, reactions and Read receipts update live;
- `Lock` returns to the login screen and offline/last-seen updates on the other
  device.
- In DevTools → Network, check that requests go to `firestore.googleapis.com` and
  `identitytoolkit.googleapis.com` (plus `securetoken.googleapis.com` when the
  session token refreshes) — never `firebaseio.com`, and there should be no
  WebSocket connection. If long-lived requests are cut off by the proxy, the
  safety poll still delivers new messages within about 3 seconds.

If you see “Firebase denied access”, the rules were not published or the Auth user
emails don’t exactly match the rules. See [Troubleshooting](#troubleshooting).

---

## 3. Push `chat/` to `kryreaper.github.io` and publish on GitHub Pages

The target is the **user site repository** `kryreaper/kryreaper.github.io`; files
inside `chat/` become `https://kryreaper.github.io/chat/`.

This deployment now lives in that repository on the `main` branch. Its root
`index.html` redirects visitors to `/chat/`, and `chat/` is the complete app. Use
the commands below for future updates (the fresh-clone option is included for a
new machine).

### Option A — you already have the repository checked out

If `chat/` is already inside your clone (as it is in this workspace), stage
**only that folder** so unrelated work is not committed:

```powershell
# from the root of the kryreaper.github.io working copy
git status --short
git add chat
git diff --cached --stat
git commit -m "Add private real-time chat at /chat"
git push origin HEAD
```

`git push origin HEAD` pushes the current branch, so it works whether your branch is
named `main` or `master`. Never use `git add .` here if you have unrelated edits in
other folders.

### Option B — fresh clone / copying from another folder

```powershell
git clone https://github.com/kryreaper/kryreaper.github.io.git
cd kryreaper.github.io

# Replace the source path with the folder that contains this chat/ directory.
Copy-Item -Recurse -LiteralPath "C:\path\to\reaperhub\chat" -Destination ".\chat"

git status --short
git add chat
git diff --cached --stat
git commit -m "Add private real-time chat at /chat"
git push origin HEAD
```

macOS/Linux equivalent of the copy line is
`cp -R /path/to/reaperhub/chat ./chat`; the Git commands are the same.

### Confirm GitHub Pages settings

1. Open the repository on GitHub: **Settings → Pages**.
2. Under **Build and deployment**, choose **Deploy from a branch**.
3. Select the branch that received the commit (`main` or `master` — whichever
   exists/was used above) and folder **`/ (root)`**. Save.
4. Open the **Actions** tab and wait for the `pages build and deployment` run to
   finish (usually under two minutes).
5. Visit **<https://kryreaper.github.io/chat/>**.

Because this is the user site repository, the site is served from the repository
root: do **not** put the chat in a `docs/` folder or configure a `/chat` base path in
a bundler. The `chat/` folder name itself is the URL path.

### Publish updates later

```powershell
git status --short
git add chat
git commit -m "Update private chat"
git push origin HEAD
```

GitHub Pages can take a minute to propagate. The service worker is network-first
and uses `cache: "no-store"` for navigations and app files, so it bypasses the
browser HTTP cache and picks up a new deployment on the next load.

**Release checklist — bump these four together for every update:**

1. `<meta name="reaper-chat-build" content="vX.Y.Z" />` in [`index.html`](index.html);
2. `const APP_BUILD = "vX.Y.Z"` at the top of [`app.js`](app.js);
3. the `?v=vX.Y.Z` query on `styles.css` and `app.js` in [`index.html`](index.html);
4. `CACHE_VERSION` in [`sw.js`](sw.js).

Why the handshake exists: an installed app can briefly pair an older cached HTML
shell with a newer `app.js` (or the reverse). At boot, `app.js` compares the shell’s
`reaper-chat-build` meta with `APP_BUILD`. On a mismatch it refreshes once using a
`?v=vX.Y.Z` URL so the fresh HTML shell and versioned CSS/script load together
instead of leaving the app stuck. If the refresh cannot fix the mismatch (for
example, offline with an old shell), boot continues safely and reply features whose
DOM is missing stay disabled; the warning
`[ReaperChat] Shell and script versions still differ…` appears in the console. The
next online launch installs the matching shell and service worker.

### Install on Róssely’s iPhone

1. Open **<https://kryreaper.github.io/chat/>** in Safari.
2. Tap **Share → Add to Home Screen**, then **Add**.
3. Launch it from the Home Screen icon. It opens standalone with the app title
   “Reaper Chat”, safe-area padding and Apple touch icon. Sign in once; enable
   **Keep me signed in on this device** if you want to stay signed in on that phone.
4. Tap the **bell** in the chat header → **Notifications → Enable notifications**
   (iOS/iPadOS 16.4 or later) and allow the prompt. Use **Send test** to confirm.
   If the panel says to add it to the Home Screen first, you are still in a Safari
   tab: switch to the installed app icon and try again.

The same bell panel explains installation on other phones and browsers. On
Chrome/Edge it shows an **Install app** button when the browser offers one.

---

## Security notes

### What actually protects the conversation

1. **Firebase Authentication** verifies the two synthetic email/password accounts.
   The password is stored hashed by Firebase; no plaintext password appears in this
   frontend, its config, or the repository. The app never calls `createUser` or any
   self-registration API.
2. **Firestore Security Rules** restrict every chat path to those two exact account
   emails. Without a valid Firebase ID token for one of them, direct Firestore REST
   or SDK reads/writes are denied. Rules validate ownership, character limits and
   server timestamps; message text and sender fields cannot be changed after
   creation. Message documents may carry validated optional `media` metadata
   (kind, MIME type, size, chunk count, dimensions/duration). Media chunks are
   write-once base64 documents that only the signed-in member can create under
   their own sender key, with a fixed size cap and index range; updates and deletes
   are denied. Media can only be attached when its metadata satisfies the
   image/voice constraints in `firestore.rules`.
3. **CSP** restricts scripts/styles/fonts to this origin and `connect-src` to this
   origin plus four explicit HTTPS hosts (`firestore.googleapis.com`,
   `identitytoolkit.googleapis.com`, `securetoken.googleapis.com`,
   `www.googleapis.com`). It contains no `firebaseio.com`, no wildcard Google host
   and no `ws://`/`wss://` allowance. `img-src` and `media-src` additionally allow
   local `blob:` URLs created from attachment bytes already fetched from Firestore.
   The vendored Auth module uses `initializeAuth` without a popup/redirect resolver,
   so it does not load Firebase’s optional OAuth/gapi loader from
   `apis.google.com`. The app ships no third-party analytics, ad code, remote fonts
   or CDN scripts.
4. The `firebaseConfig` object is public by design (like all Firebase web apps).
   It contains no password and does not grant access by itself.

### Accessibility notes

The UI uses real `<label>` elements, visible focus rings, native buttons, an
Escape/arrow-key operable reaction picker, reduced-motion support, and polite live
announcements for new incoming messages and typing state. Decorative icons and
avatar initials are hidden from assistive technology; the 16px+ inputs also prevent
iOS focus zoom. The photo viewer and the install/notification sheet are labeled
modal dialogs with Escape-to-close and Tab focus containment, and closing them
returns focus to the button that opened them (the photo button is found again even
if the timeline re-rendered while the viewer was open). Photo and voice controls
have explicit labels; the custom voice player is a labeled play/pause button that
updates its accessible name and exposes progress visually.
On desktop, every message also has a tabbable reply-arrow button, quoted replies
are buttons labeled “Reply to …”, and `Esc` cancels an active reply while the
composer is focused; swipe-to-reply is an additional pointer gesture.

One deliberate trade-off: the requested iMessage sent colours (`#007AFF` light,
`#0A84FF` dark) with white 16px text measure about 4.0:1 and 3.6:1 respectively —
slightly below WCAG AA’s 4.5:1 for normal-size text. Everything else checked with
axe-core passes WCAG A/AA checks. If strict AA is required, darken `--sent-bg` to
`#0068D6` in both themes (or make bubble text large and bold) and optionally add a
`prefers-contrast: more` override.

### Important limits and recommendations

- **No end-to-end encryption.** Firebase transport is TLS, and Firestore is a
  managed backend; the project owner (and anyone with Firebase console/Google Cloud
  access) can read the stored messages. Access is private to the two accounts at
  the app level, not E2EE. Do not describe it as end-to-end encrypted.
- **The requested password `Reaper` is short and common.** It meets Firebase’s
  six-character minimum, works as specified, and is never embedded in the frontend;
  however, an attacker who finds the deployed URL could guess/brute-force it within
  Firebase’s rate limits. For real privacy, change both users to a longer unique
  shared passphrase in **Authentication → Users**. No code change is needed when
  you change the password.
- **Shared password, separate identities.** Keury and Róssely have separate Auth
  users (so read receipts, presence and reactions are attributable), but both use
  the same password you set in the console. If you change one, change both to keep
  the “shared password” behavior.
- **Synthetic emails do not receive mail.** Password-reset emails will not work;
  reset a password in the Firebase console instead. Do not enable email-link
  sign-in.
- **Preview mode is not security.** The localhost preview uses localStorage and a
  local hash check only for UI testing. It is disabled on the deployed hostname and
  must never be treated as private messaging.
- **Notifications are local only.** They are displayed by the page/service worker
  while Reaper Chat is open or still active in the background. There is no Web
  Push/FCM sender or server component, so a fully closed or suspended app will not
  wake up or receive an alert. Background delivery is also subject to OS/browser
  throttling. On iPhone/iPad, web notifications require installing to the Home
  Screen and iOS/iPadOS 16.4+.
- **Photos and voice notes are Firestore data, not E2EE.** Up to 6 MB of processed
  photo/voice bytes are stored as base64 chunks in Firestore and are readable by the
  two chat members and the Firebase project owner/Admin SDK, just like text
  messages. Attachments are limited to 12 chunks, images to 1600 px on the long side
  and voice notes to 2:00. Media reads and writes count against Spark daily quotas;
  Firestore storage (1 GiB on Spark) holds messages, presence, receipts and media.
  Write-once partial chunks from a failed media retry cannot be deleted by clients
  and may need occasional cleanup with the Admin SDK/console.
- **Lock button** signs the browser session out and clears persisted Firebase auth.
  Anyone with an already-issued ID token could use it until it expires; locking on
  a shared device is not remote device management. To force sign-out everywhere,
  disable/change the Firebase user or revoke refresh tokens in the console/Admin
  SDK.
- Keep the Firebase project owner Google account protected with 2FA. Do not commit
  service-account keys or environment secrets.

---

## Data model

Everything is under one fixed conversation document path
`conversations/keury-rossely/`. That parent document does not need to exist;
Firestore allows subcollections beneath a non-existent document and the rules still
apply.

| Path | Purpose | Fields |
| --- | --- | --- |
| `conversations/keury-rossely/messages/{messageId}` | Chat history; content is immutable | `senderKey` (`keury`/`rossely`), `senderName` (`Keury`/`Róssely`), `text` (0–4000 chars; empty only when `media` is present), `createdAt` (server timestamp), `updatedAt` (server timestamp; bumped on reaction change), `reactions` map (`keury`/`rossely` → one of ❤️ 😂 👍 👎 😮 😢), optional `media` map (`id`, `kind` `image`/`voice`, `mime`, `size`, `chunkCount`, `width`, `height`, `durationMs`), optional `replyTo` map (`id`, `senderKey`, `senderName`, `preview` 1–240 chars, `kind` `text`/`image`/`voice`) |
| `conversations/keury-rossely/media/{mediaId}/chunks/{index}` | Write-once attachment bytes | `senderKey`, `index` (0–11), `data` (base64 of ≤ 512 KiB raw bytes, ≤ 700,000 chars). The sender uploads all chunks before creating the message that references `mediaId`. |
| `conversations/keury-rossely/presence/{keury\|rossely}` | Live status / typing heartbeat | `profileKey`, `name`, `active`, `isTyping`, `lastSeenAt`, `typingUpdatedAt` (server timestamps) |
| `conversations/keury-rossely/receipts/{keury\|rossely}` | Read watermark | `profileKey`, `lastReadAt` (server timestamp) |

Media loading reads the message’s `chunkCount` chunks in `index` order, requires
every one, base64-decodes them and checks that the total equals `size` before
creating the local `blob:` URL. Chunk updates and deletes are denied. Retrying a
failed media message uses a fresh media id, so chunks from the failed attempt can
remain unreferenced; they are not visible in the chat and can only be removed with
the Admin SDK or Firebase console.

Replying stores a small `replyTo` snapshot of the original message (id, sender,
preview and kind) on the new message. The client renders the quote from that
snapshot, so it still shows if the original is later removed, while its id lets the
client scroll to and highlight the original when it is still in history. Reply
snapshots are validated by `firestore.rules` and, like all message content, cannot
be edited after creation.

How receipts work:

- A message shows **Sent** until the recipient's presence `lastSeenAt` is at or
  after the message’s `createdAt` → **Delivered**.
- When the recipient is viewing the conversation and has the newest message at the
  bottom, the app updates their receipt watermark `lastReadAt`. The sender’s client
  compares it to `createdAt` → **Read**. Message documents are never rewritten just
  to mark them read.
- Presence heartbeats run every 20 seconds while a chat is open (even in a hidden
  tab, as inactive) and mark active only while the page is visible. A stale/hard-
  closed tab becomes offline/last-seen after about 70 seconds.

The display listener orders by `createdAt`; the incremental safety-poll range uses
`updatedAt`. Each query uses one field, which Firestore indexes automatically. No
composite index or rules deployment step beyond pasting/deploying
`firestore.rules` is needed.

---

## Changing the account identifiers

You normally should not. If you deliberately want a different synthetic email
domain, conversation ID, display name or allowed user, change **all** of these
together:

1. `js/profiles.js` — `ACCOUNT_EMAIL_DOMAIN`, `PROFILES`, and the login mapping.
2. `firebase-config.js` — `CHAT_SETTINGS.accountEmailDomain` / `conversationId`.
3. `firebase/firestore.rules` — the account email functions, `nameFor(key)`,
   `myKey()` and `isChat(conversationId)`.
4. Firebase Authentication users — recreate users with the new emails.
5. Publish the updated rules and redeploy `chat/`.

The UI is intentionally designed for exactly two people; adding a third member
would require a new design and rules beyond this allow-list.

---

## Network compatibility and restricted networks

The app makes **no requests to external CDNs, font hosts, analytics or ad services**.
Its backend was specifically adjusted for the workplace TCP/443 results:

| Host | Workplace result | How Reaper Chat uses it |
| --- | --- | --- |
| `kryreaper.github.io` | Reachable | Static site + `/chat/` folder |
| `firestore.googleapis.com` | Reachable | Firestore HTTPS long-polling listener, incremental safety poll and message/status writes |
| `identitytoolkit.googleapis.com` | Reachable | Email/password sign-in |
| `www.googleapis.com` | Reachable | Allowed in CSP for Google API compatibility; no required call in the basic chat flow |
| `securetoken.googleapis.com` | **Not in the supplied test list** | Firebase Auth’s automatic ID-token refresh endpoint; allow it if the proxy blocks Google token refresh (see note below) |
| `firebaseio.com` | **Blocked** | **Not used at all.** No Realtime Database import, no RTDB write, no `wss://` allowance |
| `supabase.co`, `drive.google.com` | Reachable | Not used by this Firebase-based build |

### Why there is no WebSocket dependency

[`js/backend-firebase.js`](js/backend-firebase.js) calls:

```js
initializeFirestore(app, { experimentalForceLongPolling: true })
```

That forces the Firestore SDK to use HTTPS long-polling requests to
`firestore.googleapis.com` instead of auto-detecting WebChannel/streaming support.
The vendored bundle imports only `firebase/app`, `firebase/auth` and
`firebase/firestore`; it does not import `firebase/database`.

The browser policy in [`index.html`](index.html) now has an explicit allow-list:

```text
https://firestore.googleapis.com
https://identitytoolkit.googleapis.com
https://securetoken.googleapis.com
https://www.googleapis.com
```

There is no `https://*.firebaseio.com`, no `wss://*.firebaseio.com`, no wildcard
Google host and no WebSocket scheme in `connect-src`. Even a stray library call
outside that list would be blocked by the browser rather than sent to the blocked
host.

The Auth module is initialized with `initializeAuth(app, { persistence: [...] })`
and no popup/redirect resolver, so it does not load Firebase’s optional OAuth/gapi
helper from `apis.google.com` (which Firebase would otherwise request proactively
on some mobile browsers). Displaying photos and voice notes uses local `blob:` URLs
in `img-src`/`media-src`; no additional network origin is involved.

### Automatic HTTPS safety poll (2–3 second fallback)

Long-polling is the primary transport, but the adapter does **not** rely on a
long-lived request staying alive. Every 3 seconds (`SAFETY_POLL_INTERVAL_MS = 3000`)
it runs an independent set of short Firestore HTTPS reads:

- **Messages and reactions** — after the first hydration, the poll queries only
  documents with `updatedAt >=` the newest cached update timestamp, ordered by
  `updatedAt`. `updatedAt` equals `createdAt` on a new message and is bumped (using
  a server timestamp) whenever a member adds, changes or removes a reaction. This
  uses the automatic single-field index, not a composite index, and avoids
  re-reading the full history every tick. Once hydrated, a conversation with no
  new messages/reactions costs one message read per tick.
- **Presence** — one `getDoc` of the other person’s presence document.
- **Read receipts** — one `getDoc` of the other person’s receipt document.

Both the realtime listener and the poll merge into one in-memory cache keyed by
document id, so duplicate delivery is harmless and whichever source responds first
updates the UI. A poll that hangs is bounded by a 5-second timeout and ignored if a
newer session has started. It also polls immediately when the browser fires
`online`, returns to a visible tab, or regains focus.

> **Spark quota note:** while a chat is open, an idle safety-poll tick reads one
> incremental message query result, one presence document and one receipt document
> (about 3 document reads per client per tick, or roughly 3,600 reads per hour per
> open client). That is the cost of keeping delivery reliable when long-lived
> streams are cut. Normal two-person use fits the free Spark allowance, but leaving
> both devices open all day every day can approach Firestore’s daily free read
> quota; check the current Firebase pricing if you expect that pattern. The
> interval is the single constant `SAFETY_POLL_INTERVAL_MS` in
> [`js/backend-firebase.js`](js/backend-firebase.js) if you need to tune it.

> **Media quota note:** uploading a photo/voice note writes one Firestore document
> per 512 KiB chunk plus the message document. Opening that message (or reloading
> the chat) reads one document per chunk, cached in memory for the session. On the
> Spark plan the free daily write quota and 1 GiB Firestore storage limit therefore
> apply to media too; retries may leave unreferenced write-once chunks.

**What this means in practice:**

- If the proxy keeps the Firestore long-polling stream open, messages arrive
  immediately.
- If the proxy silently drops or buffers that stream, the next 3-second HTTPS poll
  fetches the missed message and the UI updates without a reload.
- Sending messages, reactions, typing status and read receipts remain ordinary
  Firestore HTTPS writes; they do not depend on an open socket.
- Background tabs may have timers throttled by the browser; when the tab is brought
  back, the immediate visibility/focus poll catches up. Messages are already
  persisted server-side, so nothing is lost while the tab sleeps.

### Token refresh note

The supplied reachability test verified `identitytoolkit.googleapis.com` (sign-in)
and `firestore.googleapis.com` (data), but did not list
`securetoken.googleapis.com`. Firebase Authentication uses that HTTPS host to
refresh the ID token automatically, normally once per hour. The app includes it in
the CSP because without it sessions would eventually lose access. If this
workplace proxy blocks it, ask IT to allow `https://securetoken.googleapis.com`
alongside the two verified hosts; otherwise you can still sign in again after the
current token expires. The app never saves your password to work around a blocked
token refresh.

The local preview works without any external requests; after the first load the
service worker can reopen the shell offline. Real cloud sync naturally needs a
connection.

---

## Verification / tests

`npm test` runs 16 dependency-free Node tests for name normalization, account
mapping, formatting (including voice-note durations), Firebase configuration
validation, forced long-polling, the 3-second safety poll, and the CSP (no
`firebaseio`/WebSocket, explicit Google hosts, and local `blob:` allowed for photo
and voice elements).

This deliverable was checked in real Chrome (desktop 1440×900 and iPhone-sized
390×844 touch viewport) against the localhost preview:

- unconfigured setup screen, preview entry, validation errors, case/accent
  normalization, password toggle, lock/unlock and password not persisted;
- two-tab realtime messages, optimistic send, auto-scroll, grouping, timestamps,
  typing on/off, online/last-seen, Delivered → Read transitions;
- reactions via double-click/double-tap, keyboard navigation, counts and removal;
- System/Light/Dark themes, mobile keyboard-height shrink (`--app-height` stays
  within the visual viewport), 16px+ inputs, no horizontal overflow;
- PWA manifest/meta tags, service-worker cache population, and an offline reload
  of the cached shell.

The media/notifications release was additionally verified in real Chrome (headless,
1440×900 desktop and a 390×844 iPhone-emulated viewport) against the live
`kryreaper-chat` project using a temporary, isolated `reaperchat-test` conversation,
so the real `keury-rossely` conversation was never modified. A reversible test-only
rules exception allowed that conversation while the checks ran; it was removed and
the final rules redeployed afterward, and all test messages, presence, receipts and
media chunks were deleted. Verified:

- photo picker, preview/remove, caption, and sending with no caption; a generated
  1200×900 noise PNG was compressed to a 774,863-byte JPEG and uploaded as 2 chunks
  with “Uploading photo… NN%” progress; the receiver loaded it, matched dimensions
  and caption, reacted, opened the full-screen viewer with a blob Save link, and
  restored it from Firestore after a reload;
- fake-microphone recording: cancel path, then a ~2.3 s WebM/Opus note; preview,
  upload, receiver play/pause/resume-to-end with progress bars, and reload;
- service-worker test notification, toggle off/on, backgrounded receiver
  notifications for a voice note (“Voice note”) and a text message (with unread
  count in the title), and no incoming notification in the sender tab;
- PWA manifest + active service worker, synthetic `beforeinstallprompt` install
  flow, iPhone “Add to Home Screen” guidance, installed-mode iPhone panel copy, and
  no horizontal overflow at 390 px;
- network/console audit: only localhost, `firestore.googleapis.com` and
  `identitytoolkit.googleapis.com` origins; zero WebSockets, zero `firebaseio.com`,
  zero `apis.google.com` requests and zero console errors.

The swipe/arrow reply release was verified in another isolated production run:

- real touch swipes through Chrome’s touch input on a 390×844 phone viewport: a
  below-threshold swipe did nothing, a full swipe showed the reply arrow at its
  ready state and opened the reply bar, and swiping a photo message did not open
  the lightbox;
- desktop mouse drag with the same threshold, cancel via X, and the hover
  reply-arrow button; Escape cancelled an active reply without writing a message;
- quoted replies in both directions, quote tap jumping to and highlighting the
  original message, text and photo quote previews (with media icon), correct
  `replyTo` snapshots in Firestore, reload persistence on both sides, and no
  horizontal overflow at 390 px;
- clean console and network audit (only the local origin, Firestore and Identity
  Toolkit; no WebSockets).

All five test messages, their presence/receipts and the test photo’s media chunk
were deleted after that run; the temporary test-conversation rule was removed and
the final rules redeployed. No test message or attachment was written to the real
`keury-rossely` conversation.

The production adapter was also exercised end-to-end against local **Firebase Auth
and Firestore emulators** (using test-only emulator connection calls in a temporary
copy, not shipped in this folder):

- both users signed in with the real Firebase SDK; a wrong password was rejected;
- messages, typing, reactions and Read receipts synced between two separate browser
  profiles, and sign-out/reload restored or cleared state as expected;
- the Firestore client ran with forced long polling and no WebSocket connection;
- with its realtime listeners deliberately paused in a test-only copy, the 3-second
  safety poll still delivered a new message (about 2.3 seconds) and read receipt
  (about 4.8 seconds), including reactions on older messages, from one browser
  profile to the other without a reload;
- a non-member Auth account received HTTP 403 when reading messages or presence;
- a member could not rewrite message text, write another member’s reaction or write
  the other member’s presence (`403` in each case).

The emulator proved the rules compile and behave as described. This copy is already
connected to the live **`kryreaper-chat`** project, and its final rules were compiled
and deployed with the Firebase CLI. Whenever `firebase/firestore.rules` changes,
redeploy it (Section 2.5) and repeat the short
[Step 2.7](#step-27--test-with-real-firebase-before-publishing) checklist.

---

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| “Firebase isn’t connected yet” / “Connect your private room” | A fresh copy’s `firebase-config.js` still has placeholders or a required key is empty. This production copy is already connected; when rebuilding, paste `apiKey`, `authDomain`, `projectId`, `appId` from Firebase and reload. |
| “Email/Password sign-in isn’t enabled…” / `auth/operation-not-allowed` | Enable Email/Password in **Authentication → Sign-in method**, then retry. |
| “That name and password don’t match.” | Check the name is only Keury or Róssely (accents/case are fine), password is exactly `Reaper` (case-sensitive unless you changed it), and both Auth users exist with the exact `.invalid` emails. |
| Banner: “Firebase denied access…” | Publish `firebase/firestore.rules` in **Firestore → Rules**. Confirm Auth user emails are exactly `keury@reaperchat.invalid` and `rossely@reaperchat.invalid`. |
| `auth/api-key-not-valid` | Copy the full `apiKey` from Firebase web config; if you restricted the key, allow `https://kryreaper.github.io/chat/*` and localhost for testing. |
| Login works but nothing syncs | Confirm the Network panel can reach `firestore.googleapis.com`; the 3-second safety poll should still deliver even if the long-lived stream is cut. If both fail, the proxy is blocking Firestore HTTPS — use mobile data or ask IT to allow the hosts in [Network compatibility](#network-compatibility-and-restricted-networks). |
| Messages consistently arrive in ~3-second steps | The proxy is cutting Firestore’s long-polling stream, so the safety poll is carrying the conversation. Delivery is still automatic; no `firebaseio.com`/WebSocket access is needed. Ask IT to allow long-lived HTTPS to `firestore.googleapis.com` for instant streaming. |
| You are asked to sign in again after roughly an hour | The proxy may be blocking `https://securetoken.googleapis.com` (Firebase Auth token refresh). Ask IT to allow it; `identitytoolkit.googleapis.com` alone is enough only for the initial sign-in. |
| Network panel shows a `firebaseio.com` or `wss://` attempt | This build should never do that. Hard-refresh/clear site data so the updated service worker and app shell load, verify the deployment contains the updated `index.html`, and check DevTools → Sources. |
| Preview badge is visible on the deployed site | You opened a URL with `?preview=1` on localhost only — preview is disabled on the deployed host. Remove the parameter; if a Preview badge ever appears in production, hard-refresh/clear site data and verify you deployed this `chat/` folder. |
| Site shows an old version after a deploy | GitHub Pages propagation delay; wait for the Actions run. The service worker is network-first for app files, so reload once online. As a last resort clear site data or bump `CACHE_VERSION` in `sw.js`. |
| Stuck on “Opening your private chat…” after an update | This is the old cached-HTML/new-script mismatch fixed by the build-version handshake. Current builds refresh once automatically with `?v=`; if an ancient shell is still cached, reload once online/clear site data. Make sure all four release-checklist versions match. |
| `Pages` gives 404 at `/chat` | Ensure the file is at `chat/index.html` in the root of the `kryreaper.github.io` repo, the Pages source is the repo root of the branch you pushed, and the folder name is lowercase `chat`. |
| Images/icons missing | Deploy the whole `chat/` folder including `assets/`, `js/`, `vendor/` and `manifest.webmanifest`; don’t copy only `index.html`. |
| “Microphone permission is blocked…” / voice recording won’t start | Allow microphone access for the site in the browser’s site settings (and close other apps using the mic), then try again. Recording needs HTTPS or localhost. |
| Photo won’t attach / “Couldn’t prepare that photo” | Choose a normal JPEG, PNG or WebP image under 45 MB. SVG is rejected and HEIC may not decode in all browsers; the processed JPEG must be ≤ 6 MB. |
| Notifications say “blocked” | Open the browser’s site settings (lock/tune icon in the address bar), allow notifications for the site, then return to the bell panel and enable them again. |
| Notifications only arrive while the app is open/active | Expected for this release: alerts are generated locally while the app is running. Alerts while completely closed require a Web Push/FCM sender, which is not configured. On iPhone/iPad, install to the Home Screen and use iOS/iPadOS 16.4+. |
| No “Install app” button in the bell panel | The browser did not offer an install prompt. Use the browser menu’s Install app / Add to Home screen action; on iPhone use Safari’s Share → Add to Home Screen. The panel shows the same guidance. |
| Voice note won’t play | The browser may not support the recorded container. Try Chrome/Edge on Android/desktop or Safari on iOS; re-record on the device if needed. |
| Forgot password | Firebase console → Authentication → Users → reset password for both users. Synthetic emails don’t receive reset links. |

For deeper debugging, open browser DevTools → Console/Network. The app logs Firebase
error codes with the prefix `[ReaperChat]`; it never logs the password.

---

## Local server options

- `npm run serve` — built-in zero-dependency Node server on `127.0.0.1:8080`
  (`PORT=8081 npm run serve` / `$env:PORT=8081; npm run serve` to change port;
  `HOST=0.0.0.0` to test from a phone on the same LAN).
- `python -m http.server 8080` from this folder — also works (then use
  `http://localhost:8080/`). `file://` is not supported because browsers restrict
  ES modules and service workers there.

## Third-party notices

The vendored [`vendor/firebase.js`](vendor/firebase.js) is a tree-shaken/minified
bundle of Firebase JS SDK 12.7.0 (`firebase/app`, `firebase/auth`,
`firebase/firestore`), licensed under the Apache License 2.0. The license text is in
[`vendor/FIREBASE-LICENSE.txt`](vendor/FIREBASE-LICENSE.txt). Source project:
<https://github.com/firebase/firebase-js-sdk>.

Everything else (application code, CSS, SVG icons and generated PWA icons) is
included specifically for this project.
