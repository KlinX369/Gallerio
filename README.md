# Gallerio

## Docker deployment

1. Copy `backend/.env.example` to `backend/.env` and provide a unique `JWT_SECRET` of at least 32 bytes. Keep all secrets out of source control.
2. Browser push uses `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, and `VAPID_SUBJECT` from `backend/.env` when provided. If they are unset, the backend creates a VAPID key pair in the persistent upload volume, so subscriptions remain valid across container restarts without editing `.env`.
3. Run `docker compose -f docker-compose.yaml up --build -d`.
4. Open <http://localhost:8080>. The API and MongoDB are internal services; the frontend reverse-proxies `/api`.

The Compose stack keeps MongoDB records and uploaded media in the named `mongo-data` and `upload-data` volumes. Restarting or updating the containers preserves them. **Do not run `docker compose down -v` unless you intend to irreversibly remove all accounts, albums, notifications, and uploaded files.** No production database or account data is cleared by this project setup.

For a public deployment, configure `BACKEND_URL`, `FRONTEND_URL`, and `FRONTEND_ORIGINS` for the public site/API origins and terminate HTTPS at the deployment's reverse proxy. Browser push and microphone recording require a secure context (HTTPS, or localhost).

### Persistent media recommendation

MongoDB is appropriate for media metadata and URLs/keys, not for reliable storage of large raw image binaries. Gallerio's backend should remain the authorization boundary and stream media from:

- **Best low-cost option:** an S3-compatible object store (Cloudflare R2 free tier/other free tier) plus MongoDB records containing the object key or URL. Configure lifecycle/backups and private signed access.
- **Simplest single-instance option:** a persistent disk mounted at `/data`, with MongoDB storing `/data`-relative keys. This can be free on a self-hosted server or limited on hosted free tiers; it does not scale across multiple backend hosts.
- **Avoid:** MongoDB GridFS for this application's primary media store unless intentionally chosen, and avoid `data:` URLs or public third-party anonymous hosts for private media.

MongoDB also must be managed separately (Atlas free-tier or local persistent Docker volume). Storing only a URL in MongoDB does not guarantee persistence: the URL's target must exist and remain available, CORS/private cookies must work across devices, and disk/object deletion is independent of MongoDB. Production media should be backed up and restored together with MongoDB references.

For transactional email on Render, configure `BREVO_API_KEY` and `BREVO_SENDER_EMAIL` on the backend service. Production session and CSRF cookies are secure and use `SameSite=None` so the frontend can authenticate against a separately hosted API.

Uploaded originals, thumbnails, and processed media are stored on the backend filesystem. The Docker Compose setup persists these files in `upload-data`; for Render, attach a persistent disk mounted at `/data` so the Dockerfile's `UPLOAD_DIR=/data` remains available across deploys and restarts. Do not use an ephemeral filesystem for user media.

For deployments that may scale to multiple backend instances or move between hosts, use S3-compatible object storage rather than relying on a local named volume or disk. MongoDB metadata and uploaded object keys must use the same deployment and backup policy. Until object storage is configured, a persistent disk is acceptable for a single backend instance, but is not a substitute for backups or cross-instance shared storage.

Set `VITE_SITE_URL` to the public frontend origin when building the frontend (for Docker Compose, provide it in the shell or a root `.env` file). It is used in canonical and social-sharing metadata; the default `http://localhost:8080` is only suitable for local Compose testing.

## Render backend Docker service

The backend image uses the repository root as its Docker build context and copies `backend/package.json` and `backend/package-lock.json` explicitly. In Render, leave **Root Directory** at the repository root, set **Dockerfile Path** to `backend/Dockerfile`, and **Docker Context Directory** to `.`. Do not set the root directory to `backend`; the Dockerfile paths are relative to the repository root.

If Docker reports `/package.json` missing, the Docker context and Dockerfile paths do not match. If `npm ci` reports a missing lockfile, confirm the deploy is using a commit that includes `backend/package-lock.json`. The frontend `VITE_API_PROXY_TARGET` setting does not affect backend image installation.

## Tests

Run `npm test` from `backend`, then `npm run lint` and `npm run build` from `frontend`.

## Local mock workflow data

The backend includes a repeatable, development-only dataset with 10 accounts, profile photographs, a shared album, contributor/viewer permissions, a contextual-image conversation, accepted contacts, a pending account invitation, and an unregistered-address invitation to cancel. The seed command refuses to run unless you explicitly confirm it and the Mongo database name contains `test`. It does not load `backend/.env` or delete existing data.

With a local MongoDB available, run these commands from `backend` in PowerShell:

```powershell
$env:TEST_MONGODB_URI = "mongodb://127.0.0.1:27017/gallerio_test"
$env:TEST_UPLOAD_DIR = Join-Path $env:TEMP "gallerio-mock-uploads"
$env:MOCKDATA_CONFIRM = "YES"
npm run seed:mockdata

$env:MONGODB_URI = $env:TEST_MONGODB_URI
$env:UPLOAD_DIR = $env:TEST_UPLOAD_DIR
$env:JWT_SECRET = "local-only-gallerio-mock-secret-2026"
npm start
```

In another terminal, run the frontend with its local API proxy enabled. Sign in with any `gallerio-mock-01@example.test` through `gallerio-mock-10@example.test` account; the password for all ten is `GallerioMock!2026`.

Suggested workflow: sign in as account 08 and accept its pending invite; sign in as account 01 and share **Mock Shared Memories** with account 08; switch back to account 08 and verify the shared photos and profile pictures load; test account 02’s contributor upload/comment access and contextual-photo conversation; finally, sign in as account 01 and cancel the pending invite to `not-yet-registered@example.test`. The `.example.test` addresses are reserved and the seed data does not send email.
