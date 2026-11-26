<div align="center">

# ReyLa («ریلا»)

**A private watch-party & shared space built for two.**

[![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers%20%2B%20Durable%20Objects-F38020?style=flat-square&logo=cloudflare&logoColor=white)](https://workers.cloudflare.com/)
[![React](https://img.shields.io/badge/React-19-20232A?style=flat-square&logo=react&logoColor=61DAFB)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-Strict-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![WebRTC](https://img.shields.io/badge/WebRTC-Cloudflare%20TURN-333333?style=flat-square&logo=webrtc&logoColor=white)](https://webrtc.org/)

</div>

---

## Overview

Most watch-party tools are built like public lobbies — temporary rooms, invite links, random usernames, and dropped sync whenever someone pauses or switches networks. **ReyLa** is a permanent, private space built exclusively for **two people**: deploy once, set your room password on the very first visit, customize both profiles, and share a synchronized living room regardless of distance or network NATs.

ReyLa runs as a single Cloudflare Worker backed by one SQLite Durable Object (`Room`), static SPA assets, WebSocket hibernation, and peer-to-peer WebRTC media routed through TURN when direct connections aren't possible.

---

## Core Features

### First-Visit Setup & Privacy
- **Zero-Config First-Visit Password**: Out of the box, no hardcoded password is needed. The very first visitor is prompted in the browser to choose a shared room password, which is salted and hashed with PBKDF2-SHA256 (`100,000` iterations) and stored alongside a generated HMAC session secret inside Durable Object SQLite. Once initialized, `/api/setup` locks permanently (`409 Conflict` on subsequent calls).
- **Optional Secret Override**: If you prefer managing credentials via environment secrets, setting `SITE_PASSWORD` overrides the in-app setup flow.
- **Two Exclusive Seats**: Profile 1 and Profile 2 start completely blank/generic (`پروفایل ۱` / `پروفایل ۲`) and can be customized with any name, emoji, color, bio, mood, and avatar.
- **Brute-Force Protection & Privacy Lock**: Constant-time verification, per-IP and global login throttling, optional client-side PIN privacy lock, and instant hide mode.

### Playback & Synchronization
- **Server-Authoritative Sync**: Client clock offset calibration (`clock.ts`), scheduled play/seek commits, a 1Hz drift controller (`syncClient.ts`), automatic stall holding when either side buffers, and drop-pause protection if a partner disconnects mid-movie.
- **5 Playback Modes**:
  - Direct MP4 / WebM URLs
  - Adaptive HLS streams (`.m3u8` via `hls.js`)
  - YouTube embeds (IFrame API)
  - Same Local File (both devices load the local file and sync timestamps without uploading gigabytes)
  - WebRTC Screen & File Streaming (stream your browser tab, window, or local media directly to the other seat)

### Voice, Camera & Screen Share
- **Dedicated WebRTC Transceivers**: Separate senders for microphone, camera, screen video, and system/tab audio so toggling camera or screen share doesn't tear down active voice.
- **TURN Relay Support**: Supports Cloudflare Realtime TURN (`turns:turn.cloudflare.com:443?transport=tcp`, port `5349`, UDP/TCP `3478`, and port `80`), Metered TURN, or static coturn URLs with automatic ICE restart and `relay` / `all` recovery.
- **Auto-Ducking & Presence**: Automatically lowers movie volume while your partner is speaking (on supported browsers) and reflects live mic, camera, and screen status across both seats.

### Shared Space for Two
- **Persistent Lounge Chat**: Real-time messaging, replies, reactions, floating cinema-overlay bubbles, and couple nudges.
- **Movie Pitches & Match**: Propose films or series, vote independently, and surface mutual picks.
- **Blind Reviews**: Rate and review what you watched separately — scores stay hidden until both people submit.
- **Watch Moments**: Bookmark exact timestamps with personal notes while watching.
- **Shared Calendar (Jalali & Gregorian)**: Schedule upcoming movie nights, anniversaries, and countdowns.
- **Library, Playlists & Wrapped**: Shared watchlist, continue-watching history, custom playlists, optional TMDB metadata lookup, JSON backup/restore, and watch stats recap.
- **PWA & Web Push**: Installable mobile/desktop web app with offline shell caching and optional VAPID P-256 encrypted push notifications + scheduled cron reminders (`*/5 * * * *`) with DND quiet hours.

---

## Architecture

```text
reyla/
├── src/
│   ├── features/         # Gate (first-visit setup & login), Profiles, Room, Lounge, Library, Calendar, Pitches, Moments, Reviews, Wrapped, Settings
│   ├── net/              # WebSocket client, NTP clock sync, WebRTC manager (rtc.ts), API clients
│   ├── player/           # HTML5 / HLS / YouTube / Local / Stream adapters & drift sync controller
│   ├── pwa/              # Service worker registration & push helpers
│   ├── i18n/             # Bilingual FA (RTL) / EN copy
│   └── store.ts          # Zustand client state
├── worker/
│   ├── index.ts          # Worker entrypoint, edge auth guard, scheduled cron dispatcher
│   ├── room.ts           # SQLite-backed Durable Object (hibernated WebSockets + state)
│   ├── playback.ts       # Authoritative playback state & timer handling
│   ├── ice.ts            # Cloudflare Realtime TURN & static ICE credential resolver
│   ├── auth.ts           # PBKDF2 password hashing, HMAC-SHA-256 cookies & rate limiting
│   ├── db.ts             # SQLite schema migrations (v1 -> v5)
│   └── ...               # Lounge, library, calendar, moments, pitches, reviews, push, backup, metadata
├── shared/               # Shared protocol types, sync math, calendar math, limits, validators
├── public/               # Static assets, manifest.webmanifest, sw.js, _headers
└── tests/                # Vitest unit & integration test suites
```

---

## Tech Stack

- **Frontend**: React 19, TypeScript, Vite, Tailwind CSS v4, Zustand, Wouter, `hls.js`, Motion, `@dnd-kit`
- **Backend**: Cloudflare Workers, Durable Objects (SQLite storage + WebSocket Hibernation), Cron Triggers, optional Cloudflare R2 (`AVATARS`)
- **Realtime**: Native WebSockets + WebRTC (`RTCPeerConnection`) + TURN
- **Testing**: Vitest (Node environment + SQLite mocks)

---

## Local Development

### Prerequisites
- Node.js `>= 22.12.0`
- npm `10+`
- Cloudflare account (only needed for remote deployment or live TURN testing)

### Setup

1. Clone your repository and install dependencies:
   ```bash
   git clone <your-repo-url>
   cd <your-repo-dir>
   npm ci
   ```

2. Create local dev variables:
   ```bash
   cp .dev.vars.example .dev.vars
   ```
   Leave `SITE_PASSWORD` unset if you want to test the first-visit in-browser password setup, or set `SITE_PASSWORD="..."` in `.dev.vars` to pre-configure it.

3. Run the test suite:
   ```bash
   npm test
   ```

4. Start the dev server (port `3000`):
   ```bash
   npm run dev
   ```
   On the first visit, choose a room password, then pick and customize Profile 1 or Profile 2.

5. Type-check and build for production:
   ```bash
   npx tsc -b
   npm run build
   ```

---

## Cloudflare Deployment (Workers Builds)

### Build Configuration
- **Build command**: `npm ci --no-audit --no-fund && npm run build`
- **Deploy command**: `npx wrangler deploy`
- **Worker config**: `wrangler.jsonc` (`name: "together"`, Durable Object `Room` with SQLite migration `v1`)

### Environment Secrets

No secrets are strictly required to deploy — on first visit, the initial user can set the room password directly in the UI. For full production functionality (including WebRTC TURN relay across strict carrier NATs):

| Secret Name | Required | Purpose |
| :--- | :---: | :--- |
| `SITE_PASSWORD` | Optional | Overrides in-app first-visit password setup with a Worker secret |
| `TURN_KEY_ID` | Recommended | Cloudflare Realtime TURN Key ID for `/api/ice` |
| `TURN_KEY_API_TOKEN` | Recommended | Cloudflare Realtime TURN API token for short-lived credentials |

#### Optional Integrations (Graceful Fallback When Omitted)
- `TMDB_API_KEY` — Enables poster/metadata search in the library and pitch modals.
- `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` — Enables Web Push background notifications.
- `AVATARS` R2 binding (uncomment `r2_buckets` in `wrangler.jsonc`) — Stores uploaded avatars in R2 instead of DO SQLite.
- `DO_LOCATION_HINT` — Optional Durable Object region hint (`me`, `weur`, `eeur`, `wnam`, `enam`, `apac`, etc.).

---

## Security Notes

- Static SPA files are served at the edge; only `/api/*` and `/ws` hit the Worker.
- First-visit room passwords are stored as salted PBKDF2-SHA256 hashes alongside a generated 256-bit HMAC signing secret (and both are excluded from JSON backup exports).
- Sessions use `HttpOnly`, HMAC-SHA-256 signed cookies.
- Login is protected against brute-force attempts with both per-IP and global lockout windows.
- Media (voice, camera, screen share) is end-to-end DTLS-SRTP encrypted via WebRTC and never stored on the server.
