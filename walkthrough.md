# Security Summary

PRUNELLE (`reverberant-climate-kc70r`) enforces cryptographic authentication, strict server-side outbound URL validation, bounded rate/quota limiting, and client-side zero-knowledge encryption across its Express/WebSocket backend, React SPA, and Firebase rules:

1. **Cryptographic Firebase Auth Enforcement (HTTP + WebSockets)**:
   - Express middleware `requireFirebaseAuth` (`server.ts`) verifies Firebase ID tokens (`RS256` against Google's JWK set in `verifyFirebaseIdToken`, `server/scaleInfra.ts`) and injects `req.authUid` on all protected AI, Bluw Up, Vision, Audio, Music, Signaling, and Realtime Notification routes (`/api/lia/*`, `/api/ai/*`, `/api/vision/analyze`, `/api/bluwup/*`, `/api/music/search`, `/api/realtime/notify`, `/api/calls/signal`).
   - WebSocket `/ws` rejects `auth` frames lacking a valid Firebase ID token or mismatched `uid` (`4001 INVALID_TOKEN` / `4001 TOKEN_REQUIRED`) and rejects unauthenticated `join`, `join_group_call`, `typing`, `chat_ping`, `group_signal`, `call_signal`, and `notify` frames (`AUTH_REQUIRED`).
   - WebSocket `/ws/lia-live` requires a cryptographically verified Firebase ID token in `start` (`msg.idToken` or `msg.config.idToken`) before opening a Gemini Live upstream session (`4001`).

2. **Server-Side Fetch & Upload Guardrails**:
   - Outbound URL fetching (`assertSafePublicHttpUrl` & `safeFetchWithRedirects` in `server/bluwUpService.ts`) restricts protocols to `http:`/`https:`, resolves hostnames with `dns.lookup({ all: true })`, blocks loopback, link-local (`169.254.0.0/16`), RFC1918 private ranges, carrier-grade NAT (`100.64.0.0/10`), and IPv6 ULA/loopback/link-local addresses, and re-validates every HTTP redirect hop (`redirect: 'manual'`).
   - `/api/bluwup/upload` streams multipart/raw video uploads safely to a temporary file capped at 100 MB, validates MIME headers, uploads to Gemini Files API, registers a user-scoped `uploadToken`, and unlinks temporary disk files in a `finally` block.
   - `DailyUserQuotaGuard` (`server/scaleInfra.ts`) caps Bluw Up analyses at 10 runs/day per authenticated UID, alongside IP sliding-window rate limiters (`45 req/min` on AI routes, `429 RATE_LIMIT_EXCEEDED`) and `AsyncCircuitBreaker`.

3. **Zero-Knowledge Client Encryption & Data Boundaries**:
   - `src/lib/vaultCrypto.ts` encrypts `PersonalVault` item metadata (`title`, `text`, `mediaName`, `mediaMimeType`) and inline `data:` URLs with AES-GCM 256 (PBKDF2 SHA-256 120k iterations when PIN is configured, or device-bound 256-bit key) prior to Firestore writes.
   - `src/lib/cryptoE2ee.ts` + `src/components/settings/SecurityPrivacyStudio.tsx` provide PBKDF2-150k + AES-GCM 256 encrypted export/import backup of E2EE ECDH/ECDSA private keys.
   - `firestore.rules` (validated with `npx eslint firestore.rules` = 0 errors) and `storage.rules` enforce default-deny, participant membership, and payload bounds.

4. **Infrastructure & Dependency Hygiene**:
   - `X-Powered-By` disabled; `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, and `Cross-Origin-Opener-Policy: same-origin-allow-popups` applied globally while preserving AI Studio iframe embedding.
   - `Resp2StreamParser` (`server/scaleInfra.ts`) parses fragmented TCP RESP2 bulk strings byte-accurately (`\r\n`-safe inside JSON envelopes) for optional Redis Pub/Sub horizontal scaling.

---

## PoC Verification

All security and load behaviors below were verified live against `server.ts` (`http://127.0.0.1:3000`) and `server/scaleInfra.ts` via `npm run test:scale` (`tsx tests/scale-and-security-suite.mjs`) on 2026-11-23:

### 1. Unauthenticated / Forged REST API Access Rejection (14 Endpoints)
- **PoC Request**:
  - `POST /api/lia/chat`, `/api/lia/tts`, `/api/lia/board`, `/api/lia/video`, `/api/vision/analyze`, `/api/bluwup/upload`, `/api/bluwup/analyze`, `/api/bluwup/ask`, `/api/ai/transcribe`, `/api/ai/translate`, `/api/ai/chat-assist`, `/api/realtime/notify`, `/api/calls/signal`, `GET /api/music/search?q=lofi` with header `Authorization: Bearer forged.jwt.token`.
- **Observed Result**: All 14 endpoints returned HTTP `401` (`exit 0`).

### 2. WebSocket Identity & Room Isolation Enforcement (`/ws` and `/ws/lia-live`)
- **PoC A (`/ws` forged & missing tokens)**:
  - Sent `{"type":"auth","uid":"forged_user","idToken":"eyJhbGciOiJSUzI1NiIsImtpZCI6ImZha2UifQ.eyJzdWIiOiJmb3JnZWRfdXNlciJ9.invalidsig"}` and `{"type":"auth","uid":"spoofed_uid_without_token"}`.
  - **Observed Result**: Server emitted `auth_error` (`INVALID_TOKEN` / `TOKEN_REQUIRED`) and immediately closed sockets with WebSocket close code `4001`.
- **PoC B (`/ws` unauthenticated room/signaling frames)**:
  - Sent `join`, `typing`, and `group_signal` without prior verified `auth_ok`.
  - **Observed Result**: Server returned 3 `{"type":"error","code":"AUTH_REQUIRED"}` frames; live `/api/health` confirmed `conversationRooms === 0` and `groupCallRooms === 0`.
- **PoC C (`/ws/lia-live` unauthenticated session start)**:
  - Sent `{"type":"start","config":{"voice":"Kore"}}` without `idToken`.
  - **Observed Result**: Server emitted error frame and closed socket with code `4001`.

### 3. WebSocket Frame Size, Flood Guard & Rate Limiter Verification
- **PoC A (Oversized WS frame > 64 KB)**: Sent 90 KB string on `/ws`. **Observed Result**: Closed with `1009`/`1006`.
- **PoC B (WS frame flood > 60 frames / 5s)**: Sent 65 rapid `ping` frames. **Observed Result**: Closed with policy violation `1008`.
- **PoC C (HTTP AI endpoint burst > 45 req/min)**: Sent 55 rapid `POST /api/lia/chat` requests from simulated attacker IP. **Observed Result**: Triggered HTTP `429` (`code: "RATE_LIMIT_EXCEEDED"`, `X-RateLimit-Limit: 45`, `Retry-After: 60`), while `/api/health` bypassed the limiter with HTTP `200`.

### 4. Sharded O(1) Scaling, RESP2 Framing & Unit Guards
- **PoC A (`WsRoomHub` 250 clients / 50 rooms)**: Connected 250 concurrent sockets across 50 conversation rooms and 50 group call rooms; broadcasted simultaneous `typing` + `group_signal` payloads. **Observed Result**: `200/200` (100%) delivery, `0` cross-room leaks, `typing` p95 `46.72 ms`, `group-signal` p95 `46.69 ms`, RSS delta `10 MB`, `0` lingering rooms/connections after close.
- **PoC B (`Resp2StreamParser` & `DailyUserQuotaGuard`)**: Fed 7-byte fragmented TCP RESP2 chunks containing `\r\n$3\r\nfake` inside a JSON bulk string; tested 3-per-day quota cap on `u_alpha` vs `u_beta`. **Observed Result**: Exact lossless JSON decode and strict 4th-call rejection.
- **PoC C (`npx eslint firestore.rules` & `npm run lint` & `npm run build`)**: All exited `0` with `0` errors (`dist/assets/index-*.js` reduced to `460.84 kB` / `115.32 kB` gzip).
