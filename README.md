# Gallerio

## Docker deployment

1. Copy `backend/.env.example` to `backend/.env` and provide a unique `JWT_SECRET` of at least 32 bytes. Keep all secrets out of source control.
2. Browser push uses `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, and `VAPID_SUBJECT` from `backend/.env` when provided. If they are unset, the backend creates a VAPID key pair in the persistent upload volume, so subscriptions remain valid across container restarts without editing `.env`.
3. Run `docker compose -f docker-compose.yaml up --build -d`.
4. Open <http://localhost:8080>. The API and MongoDB are internal services; the frontend reverse-proxies `/api`.

The Compose stack keeps MongoDB records and uploaded media in the named `mongo-data` and `upload-data` volumes. Restarting or updating the containers preserves them. **Do not run `docker compose down -v` unless you intend to irreversibly remove all accounts, albums, notifications, and uploaded files.** No production database or account data is cleared by this project setup.

For a public deployment, configure `BACKEND_URL`, `FRONTEND_URL`, and `FRONTEND_ORIGINS` for the public site/API origins and terminate HTTPS at the deployment's reverse proxy. Browser push and microphone recording require a secure context (HTTPS, or localhost).

For transactional email on Render, configure `BREVO_API_KEY` and `BREVO_SENDER_EMAIL` on the backend service. Production session and CSRF cookies are secure and use `SameSite=None` so the frontend can authenticate against a separately hosted API.

Uploaded originals, thumbnails, and processed media are stored on the backend filesystem. The Docker Compose setup persists these files in `upload-data`; for Render, attach a persistent disk mounted at `/data` so the Dockerfile's `UPLOAD_DIR=/data` remains available across deploys and restarts. Do not use an ephemeral filesystem for user media.

Set `VITE_SITE_URL` to the public frontend origin when building the frontend (for Docker Compose, provide it in the shell or a root `.env` file). It is used in canonical and social-sharing metadata; the default `http://localhost:8080` is only suitable for local Compose testing.

## Render backend Docker service

The backend image uses the repository root as its Docker build context and copies `backend/package.json` and `backend/package-lock.json` explicitly. In Render, leave **Root Directory** at the repository root, set **Dockerfile Path** to `backend/Dockerfile`, and **Docker Context Directory** to `.`. Do not set the root directory to `backend`; the Dockerfile paths are relative to the repository root.

If Docker reports `/package.json` missing, the Docker context and Dockerfile paths do not match. If `npm ci` reports a missing lockfile, confirm the deploy is using a commit that includes `backend/package-lock.json`. The frontend `VITE_API_PROXY_TARGET` setting does not affect backend image installation.

## Tests

Run `npm test` from `backend`, then `npm run lint` and `npm run build` from `frontend`.
