# AI Reply Support — Setup & Run Guide (`AIR01`)

This guide walks you through setting up and running **AI Task Manager + FCM/Firestore Android PWA + MCP Server** on the **100% free Firebase Spark plan**.

---

## 1. Prerequisites
- **Node.js** 20+ and **npm**
- **Antigravity IDE**, VS Code, or Cursor
- **Google Account** (for Firebase Console and signing into the Android PWA)
- **Android phone** with Chrome
- **Firebase CLI** (for deploying the PWA and Firestore rules):
  ```bash
  npm install -g firebase-tools
  firebase login
  ```

---

## 2. Create & Configure Your Firebase Project (Free Spark Tier)

1. Go to the [Firebase Console](https://console.firebase.google.com/) and create a new project (keep the **Spark / Free** plan — no credit card required).
2. **Enable Firestore Database**:
   - Build → Firestore Database → **Create database** → choose a region near you → start in **production mode**.
3. **Enable Google Authentication**:
   - Build → Authentication → **Get started** → Sign-in method → enable **Google** → select your support email → Save.
4. **Enable Firebase Hosting**:
   - Build → Hosting → **Get started** (we will deploy via CLI in Step 6).
5. **Register a Web App & grab public config**:
   - Project Settings (gear icon) → General → Your apps → click **`</>` (Web)** → register app (e.g. `ai-task-manager-pwa`).
   - Copy the `firebaseConfig` values: `apiKey`, `authDomain`, `projectId`, `messagingSenderId`, `appId`.
6. **Generate Web Push VAPID Public Key (for FCM)**:
   - Project Settings → **Cloud Messaging** → Web configuration → **Web Push certificates** → **Generate key pair**.
   - Copy the public key string.
7. **Generate Admin Service Account JSON (for your Mac extension & MCP server)**:
   - Project Settings → **Service accounts** → **Generate new private key**.
   - **Never commit this file to git.** Move it to `~/.ai-task-manager/` and lock down permissions:
     ```bash
     mkdir -p ~/.ai-task-manager
     mv ~/Downloads/*firebase-adminsdk*.json ~/.ai-task-manager/firebase-service-account.json
     chmod 600 ~/.ai-task-manager/firebase-service-account.json
     ```

---

## 3. Build & Install the AI Task Manager Extension

```bash
cd /Users/rahulbg/ai-task-workspaces/AIR01_ai-reply-support/AIR01_ai-task-manager
npm install
npm run typecheck
npm run build
npm test
```

This compiles:
- `dist/extension.js` — the IDE extension + `FirebaseSyncService`
- `dist/mcp-server.js` — the stdio MCP server for AI agents
- `dist/cli-ask.js` — CLI fallback for non-MCP agents
- `dist/webview/` — the IDE dashboard UI

### Install in Antigravity IDE / VS Code / Cursor
```bash
npm run package
"/Applications/Antigravity IDE.app/Contents/Resources/app/bin/antigravity-ide" --install-extension ai-task-manager-0.1.0.vsix
```
*(Or open Extensions → **⋯** → **Install from VSIX…** and pick the generated `.vsix` file. You can also press **F5** inside this repo to run in an Extension Development Host.)*

### Configure Extension Settings
Open IDE Settings and configure:
```json
{
  "aiTaskManager.firebase.enabled": true,
  "aiTaskManager.firebase.serviceAccountPath": "~/.ai-task-manager/firebase-service-account.json",
  "aiTaskManager.firebase.pwaUrl": "https://<YOUR_PROJECT_ID>.web.app",
  "aiTaskManager.firebase.ownerEmail": "you@gmail.com",
  "aiTaskManager.firebase.waitIndefinitely": true
}
```
> By default, **all active (non-archived) tasks** mirror automatically to Firestore, and stage pushes fire on `blocked`, `under_completion`, `completed`, `pr_created`, and `in_production`.

---

## 4. Configure & Deploy the Android PWA (`mobile-web/`)

1. Create `mobile-web/.env.local` from the template:
   ```bash
   cd mobile-web
   cp .env.example .env.local
   ```
   Fill in your public Firebase Web App config and VAPID key:
   ```env
   VITE_FIREBASE_API_KEY=...
   VITE_FIREBASE_AUTH_DOMAIN=<YOUR_PROJECT_ID>.firebaseapp.com
   VITE_FIREBASE_PROJECT_ID=<YOUR_PROJECT_ID>
   VITE_FIREBASE_MESSAGING_SENDER_ID=...
   VITE_FIREBASE_APP_ID=...
   VITE_FIREBASE_VAPID_KEY=...
   ```
2. Update the placeholder config inside `mobile-web/public/firebase-messaging-sw.js` with the same 5 public Firebase Web App values (`apiKey`, `authDomain`, `projectId`, `messagingSenderId`, `appId`).
3. Install dependencies and build the PWA:
   ```bash
   npm install
   npm run build
   cd ..
   ```
4. Link and deploy to Firebase Hosting + Firestore Rules:
   ```bash
   firebase use --add   # pick your Firebase project ID
   firebase deploy --only hosting,firestore:rules
   ```
   Your app is now live at `https://<YOUR_PROJECT_ID>.web.app`.

### Run the PWA Locally (Optional Dev Mode)
```bash
cd mobile-web
npm run dev
```

---

## 5. Lock Firestore to Your Google Account (One-Time)

1. Open `https://<YOUR_PROJECT_ID>.web.app` on your Android phone (or desktop browser) and click **Sign in with Google**.
2. In Firebase Console → **Authentication → Users**, copy your **User UID**.
3. In Firebase Console → **Firestore Database → Data**, create:
   - Collection: `config`
   - Document ID: `owner`
   - Fields:
     - `ownerUid` (string): `<YOUR_COPIED_UID>`
     - `ownerEmail` (string): `you@gmail.com`

All other accounts and unauthenticated requests are now blocked by `firestore.rules`.

---

## 6. Enable Push Notifications on Your Android Phone

1. Open `https://<YOUR_PROJECT_ID>.web.app` in **Chrome on Android**.
2. Tap the **⋮ menu → Add to Home screen / Install app**.
3. Open the installed app, sign in with Google, and tap the **bell icon (🔔)** in the top right.
4. Tap **Allow** when Android prompts for notification permission. Your device's FCM token is now saved under `devices/` in Firestore.
5. *(Optional)* In the extension, run the test push command/button to confirm your phone buzzes immediately.

---

## 7. Connect AI Agents via MCP (or CLI Fallback)

### Option A — MCP Server (Antigravity / Claude Code / Cursor)
Add this server entry to your agent's MCP config file (replacing `<EXT_DIST>` with the absolute path to `AIR01_ai-task-manager/dist`):

```json
{
  "mcpServers": {
    "ai-task-manager": {
      "command": "node",
      "args": ["<EXT_DIST>/mcp-server.js"],
      "env": {
        "AI_TASK_MANAGER_DATA_DIR": "~/.ai-task-manager",
        "AI_TASK_MANAGER_FIREBASE_KEY": "~/.ai-task-manager/firebase-service-account.json",
        "AI_TASK_MANAGER_PWA_URL": "https://<YOUR_PROJECT_ID>.web.app"
      }
    }
  }
}
```

Available MCP tools:
- `ask_user` — Sends an **immediate** FCM push to your Android phone and **waits indefinitely** until you reply on the phone **or** answer/cancel locally via `workdoc/inbox/<questionId>.reply.json` (or the IDE).
- `notify_user` — Non-blocking push notification + timeline event.
- `get_pending_replies` — Reads replies saved in `workdoc/inbox/`.
- `list_task_notes` — Reads ad-hoc notes sent from your phone (`workdoc/inbox/notes.md`).
- `sync_task_status` — Atomically updates `workdoc/status.json` and mirrors to Firestore.

### Option B — CLI Fallback (Agents Without MCP)
```bash
node <EXT_DIST>/cli-ask.js \
  --task AIR01 \
  --prompt "Should we reuse the existing auth middleware?" \
  --type single_choice \
  --options "Reuse existing,Create new"
```

---

## 8. Everyday Usage

- **Active Tasks**: Automatically appear on your phone sorted with **Needs Reply** and **Blocked** tasks at the top.
- **Follow-up Questions**: Push notification deep-links directly to the task (`/?task=AIR01&q=<id>`). Reply with text, option pills, or Approve/Reject.
- **Manual Local Override**: If you're back at your laptop while an agent is waiting, answering locally immediately resolves the agent **and** clears the pending badge on your phone.
- **Remote `PLAN.md` Preview & Edit**: Open any task → tap the **`PLAN.md`** tab to read a formatted preview. Tap **Edit → Save** to update it from your phone; it writes back atomically to `workdoc/PLAN.md` on your Mac and logs a notice in `workdoc/inbox/notes.md`.
- **Ad-hoc Notes**: Use the bottom composer on any task to send quick instructions (`"Also add unit tests for edge case X"`).

---

## 9. Troubleshooting

| Issue | Fix |
| :--- | :--- |
| **No tasks showing on phone** | Check `aiTaskManager.firebase.enabled` is `true`, verify `~/.ai-task-manager/firebase-service-account.json` exists, and confirm `config/owner.ownerUid` matches your Firebase Auth UID. |
| **No push notifications on Android** | Confirm you tapped the **bell icon (🔔)** and allowed notifications, check `devices/` has an entry with `enabled: true`, and make sure `firebase-messaging-sw.js` has the real Firebase config (not `REPLACE_WITH_*`). |
| **`firebase` permission denied** | Run `firebase deploy --only firestore:rules` and confirm `config/owner` has your exact `ownerUid`. |
| **MCP server fails to start** | Verify Node 20+ is in `PATH`, `dist/mcp-server.js` exists (`npm run build:ext`), and `AI_TASK_MANAGER_FIREBASE_KEY` points to the JSON key. |
| **Changes to `PLAN.md` not syncing** | Ensure the extension is running and `workdoc/PLAN.md` exists. Edits sync within ~1s (Mac → Phone) and ~8s (Phone → Mac). |
