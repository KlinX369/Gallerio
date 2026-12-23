# Gallerio frontend

## Local development

1. Copy `.env.example` to `.env`.
2. Leave `VITE_API_URL` empty so browser requests use the Vite `/api` proxy.
3. Keep `VITE_API_PROXY_TARGET=http://localhost:5000`.
4. Keep `VITE_SITE_URL=http://localhost:5173` for local metadata and start the backend and frontend with `npm run dev` in their respective folders.

The backend's local port is `5000`; Vite uses `5173`. The backend still honors the `PORT` supplied by deployment platforms such as Render.

## Deployment

For Vercel, set `VITE_API_URL` to the public Render API origin, for example `https://your-api.onrender.com` (no trailing slash). Configure the Render service's `BACKEND_URL` to its public API origin and `FRONTEND_ORIGINS` to the exact Vercel site origin. Configure Google OAuth's callback URL as `<BACKEND_URL>/api/auth/google/callback`.

### Voice and video calls

Calls use browser WebRTC with DTLS-SRTP media encryption and authenticated, trusted-contact-only signaling. Production call support requires HTTPS and microphone/camera permission. STUN is configured by `STUN_URLS`; configure a TURN provider for networks that block direct peer connections. Coturn REST credentials can be issued with `TURN_URLS` and `TURN_SHARED_SECRET`, or provider credentials with `TURN_URLS`, `TURN_USERNAME`, and `TURN_CREDENTIAL`. Never put TURN secrets in frontend variables.

The call security code is derived from both peers' DTLS certificate fingerprints. Compare it with the other caller over a separate trusted channel for protection against a signaling intermediary. TURN relays encrypted media; Gallerio does not record calls. Incoming-call alerts require an active app or an enabled browser push subscription; mobile browsers may suspend background calls.

The browser-facing API base variable is `VITE_API_URL`; `VITE_API_PROXY_TARGET` is only for local Vite development. Never place backend secrets in `VITE_*` variables.

Set `VITE_SITE_URL` to the final public HTTPS site origin before building for deployment. Docker Compose passes this value into the frontend build so canonical and social-preview URLs are absolute and point to the deployed site. The default `http://localhost:8080` is only for local Compose runs.

## Checks

Run `npm run lint` and `npm run build` in this folder. Backend API tests use isolated dummy data and mocked email delivery; they do not send mail or modify a deployed database.
