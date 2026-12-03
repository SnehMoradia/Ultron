# ULTRON — Personal Voice AI Assistant

Futuristic personal voice AI assistant built with **Next.js 16 (App Router, TypeScript)**, **Tailwind CSS v4**, **Google Gemini**, **ElevenLabs streaming TTS**, **Google Calendar & YouTube Studio**, persistent **Memory Vault**, **Meeting Mode**, **Morning Brief**, **PWA**, and an **Android TWA APK** builder.

---

## Core Capabilities

- **Futuristic Voice Core UI**: Pitch-black `#030306` HUD with `#ff3046` crimson and `#00e5ff` cyan telemetry, audio-reactive animated Core ([UltronCore.tsx](src/components/UltronCore.tsx)), big Mic button, and Neural Transcript history.
- **Voice Input & Wake Phrase**: Web Speech API supporting **English**, **Hinglish (`en-IN`)**, and **Hindi (`hi-IN`)**, plus hands-free **"Hey Ultron"** wake-word listening when open.
- **Voice Output**: Low-latency streaming audio via **ElevenLabs** (`/api/tts` using `ELEVENLABS_VOICE_ID` + `eleven_flash_v2_5`) with Web Audio frequency visualization and automatic browser-voice fallback if ElevenLabs returns an error.
- **Gemini AI Brain + Live Fallback**: Confident, sharp, concise personality addressing you as **Boss** and mirroring Hinglish automatically. Automatically uses **Google Search grounding** when available, and falls back to **Yahoo Finance quotes + Google News RSS + Open-Meteo weather + Wikipedia + DuckDuckGo** (plus optional **Tavily**) when search grounding quota is `0`.
- **Memory Vault (`/memory`)**: Automatically extracts durable personal facts (identity, goals, preferences, people, tasks, meetings, stock watchlist tickers) from chats & meetings, lets you add/edit/pin/delete/search them on `/memory`, and injects the most relevant memories into every request.
- **Google OAuth (Read-Only First)**:
  - Initial login requests read-only Calendar + YouTube scopes.
  - **Google Calendar**: Read today's / tomorrow's / multi-day events; parse natural Hinglish & English commands (`"meeting kal 4 baje set karo"`) and upgrade to write scope only when creating events.
  - **YouTube Data API v3**: Channel stats, latest videos, top comments, AI video ideas/titles, and AI comment reply drafts — **nothing is posted until you edit/approve**.
- **Meeting Mode**: Silent call/speaker capture with live editable transcript, pause/resume, timer, structured summary + action items, and automatic saving to Memory.
- **Morning Brief**: One-tap pre-market briefing combining Today's Calendar, YouTube stats, and Watchlist stock news/quotes — always labeled **`General info, not investment advice`**.

---

## Security Architecture

- **Server-only secrets**: `GEMINI_API_KEY`, `ELEVENLABS_API_KEY`, `GOOGLE_CLIENT_SECRET`, `AUTH_SECRET`, `UPSTASH_REDIS_REST_TOKEN`, and `TAVILY_API_KEY` are only read in server modules/route handlers and never bundled into client code or committed to git.
- **Encrypted OAuth Cookies**: Google OAuth tokens and PKCE/CSRF state are encrypted with AES-256-GCM (`AUTH_SECRET`) inside `HttpOnly`, `SameSite=Lax`, `Secure` (in production) cookies and refreshed automatically.

---

## Local Development Setup

### 1. Install Dependencies

```bash
npm install
```

### 2. Configure `.env.local`

Copy [`.env.example`](.env.example) to `.env.local` and fill in your values:

```powershell
Copy-Item .env.example .env.local
```

Minimum required variables for local run:

| Variable | Purpose | Where to get it |
| --- | --- | --- |
| `GEMINI_API_KEY` | ULTRON AI brain & tool calling | [Google AI Studio](https://aistudio.google.com/apikey) |
| `GEMINI_MODEL` | Optional model ID (default `gemini-3.5-flash-lite`) | Google AI Studio |
| `ELEVENLABS_API_KEY` | Voice synthesis (enable **Text-to-Speech** permission) | [ElevenLabs API Keys](https://elevenlabs.io/) |
| `ELEVENLABS_VOICE_ID` | Voice ID (on Free tier, use a premade/cloned voice, not Community Library) | ElevenLabs Voices |
| `ELEVENLABS_MODEL_ID` | Optional TTS model (default `eleven_flash_v2_5`) | ElevenLabs |
| `GOOGLE_CLIENT_ID` | Google OAuth Web Client ID | [Google Cloud Console](https://console.cloud.google.com/) |
| `GOOGLE_CLIENT_SECRET` | Google OAuth Web Client Secret | Google Cloud Console |
| `AUTH_SECRET` | 64-char hex secret for AES-256-GCM cookies | `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` |

Optional variables:

| Variable | Purpose |
| --- | --- |
| `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` | Durable cloud storage on Vercel (also supports Vercel KV `KV_REST_API_URL` / `KV_REST_API_TOKEN`) |
| `TAVILY_API_KEY` | Optional full web search fallback if Gemini Search grounding quota is `0` |
| `NEXT_PUBLIC_APP_URL` | Leave blank locally; optional production base URL override |
| `ANDROID_PACKAGE_NAME` / `ANDROID_SHA256_FINGERPRINT` | Fullscreen TWA verification via `/.well-known/assetlinks.json` |

### 3. Run Locally

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

Verify types, lint, and production build before pushing:

```bash
npx tsc --noEmit
npm run lint
npm run build
```

---

## Google Cloud Console Setup (Calendar + YouTube OAuth)

1. Open [Google Cloud Console](https://console.cloud.google.com/) and select or create a project.
2. Enable both APIs under **APIs & Services → Library**:
   - **Google Calendar API**
   - **YouTube Data API v3**
3. Configure **OAuth consent screen** (External → add your Gmail under **Test users** while in Testing mode).
4. Go to **Credentials → Create Credentials → OAuth client ID → Web application**.
5. Under **Authorized JavaScript origins**, add:
   - `http://localhost:3000`
   - `https://YOUR-VERCEL-DOMAIN.vercel.app`
6. Under **Authorized redirect URIs**, add **both**:
   - `http://localhost:3000/api/auth/google/callback`
   - `https://YOUR-VERCEL-DOMAIN.vercel.app/api/auth/google/callback`
7. Paste the Client ID and Client Secret into `.env.local` and Vercel Environment Variables.

---

## Deploy on Vercel

1. Push your code to GitHub (`.env.local` and `.data/` are ignored by `.gitignore`).
2. Open [vercel.com/new](https://vercel.com/new) and import your repository.
3. In **Project Settings → Environment Variables**, add all keys from `.env.local` (store secrets like `GEMINI_API_KEY`, `ELEVENLABS_API_KEY`, `GOOGLE_CLIENT_SECRET`, and `AUTH_SECRET` as encrypted secrets).
4. Optional (recommended for cross-device memory persistence): connect an **Upstash Redis** database and add `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`.
5. Deploy (or **Redeploy** after adding/updating environment variables).
6. Copy your live `https://<your-app>.vercel.app` URL and verify `https://<your-app>.vercel.app/api/auth/google/callback` is registered in Google Cloud Console → **Authorized redirect URIs**.

---

## Install on Phone (PWA & Android APK)

### Option A — Install as PWA
- **Android (Chrome)**: Open your Vercel URL → tap **Install** (or menu **⋮ → Add to home screen**).
- **iPhone (Safari)**: Open your Vercel URL → tap **Share → Add to Home Screen**.

### Option B — Build Android APK (TWA)
This repository includes a Trusted Web Activity wrapper in [`android/`](android/) and a GitHub Actions workflow in [`.github/workflows/build-apk.yml`](.github/workflows/build-apk.yml):
1. On GitHub, open **Actions → Build ULTRON Android APK → Run workflow**.
2. Enter your deployed HTTPS Vercel URL (default `https://ultron-my-ai.vercel.app`).
3. When the workflow finishes:
   - Download **`ultron-android-apk`** (`ultron-release.apk` / `ultron-debug.apk`) from **Artifacts**.
   - Copy the **Release SHA-256 Fingerprint** printed in the workflow summary and set it in Vercel as `ANDROID_SHA256_FINGERPRINT` (then redeploy) so Android opens ULTRON fullscreen without a browser address bar via `/.well-known/assetlinks.json`.
