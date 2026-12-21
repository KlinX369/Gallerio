# Gallerio

## Docker deployment

1. Copy `backend/.env.example` to `backend/.env` and provide a unique `JWT_SECRET` of at least 32 bytes. Keep all secrets out of source control.
2. Browser push uses `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, and `VAPID_SUBJECT` from `backend/.env` when provided. If they are unset, the backend creates a VAPID key pair in the persistent upload volume, so subscriptions remain valid across container restarts without editing `.env`.
3. Run `docker compose -f docker-compose.yaml up --build -d`.
4. Open <http://localhost:8080>. The API and MongoDB are internal services; the frontend reverse-proxies `/api`.

The Compose stack keeps MongoDB records and uploaded media in the named `mongo-data` and `upload-data` volumes. Restarting or updating the containers preserves them. **Do not run `docker compose down -v` unless you intend to irreversibly remove all accounts, albums, notifications, and uploaded files.** No production database or account data is cleared by this project setup.

For a public deployment, configure `BACKEND_URL`, `FRONTEND_URL`, and `FRONTEND_ORIGINS` for the public site/API origins and terminate HTTPS at the deployment's reverse proxy. Browser push and microphone recording require a secure context (HTTPS, or localhost).

Set `VITE_SITE_URL` to the public frontend origin when building the frontend (for Docker Compose, provide it in the shell or a root `.env` file). It is used in canonical and social-sharing metadata; the default `http://localhost:8080` is only suitable for local Compose testing.

## Render backend Docker service

The backend image uses `npm ci`, which requires both `backend/package.json` and the committed `backend/package-lock.json` in its Docker build context. In Render, set the backend service's **Root Directory** to `backend`, **Dockerfile Path** to `Dockerfile`, and **Docker Context Directory** to `.`. If the context omits the lockfile, the image build must fail rather than install an unlocked dependency tree.

The error `npm ci can only install with an existing package-lock.json` means the Docker build context used by Render did not contain the lockfile. Confirm the deploy is using a commit that includes `backend/package-lock.json`; the frontend `VITE_API_PROXY_TARGET` setting does not affect backend image installation.

## Tests

Run `npm test` from `backend`, then `npm run lint` and `npm run build` from `frontend`.
