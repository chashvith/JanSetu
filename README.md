# JanSetu — Your city. Your voice.

Civic issue reporting for **Bengaluru**. Snap a pothole, a garbage pile, a dead street light, a dry tap or a choked drain; neighbours upvote it; it's routed to the right agency (GBA, BSWML, BESCOM, BWSSB, Storm Water Drains).

Stack: React 18 · TypeScript · Vite · Tailwind CSS v4 · Leaflet / OpenStreetMap · motion

## Run
```bash
npm install
npm run dev      # http://localhost:3000
npm run build
```

## Backend
The FastAPI service stores reports, comments, accounts, sessions, per-account upvotes, and each account's selected area, coordinates, language, and online/offline preference in PostgreSQL. Report submission requires a signed-in account, and the API assigns each report to that account; the profile's My Reports view shows only that user's reports. Uploaded JPEG, PNG, and WebP images (maximum 10 MiB each) are stored in a public Supabase Storage bucket, and report payloads store their public URLs. Create a public bucket named `report-media` in Supabase Storage before uploading images. On first run the API creates its database tables and seeds the demo reports. Signing in is also required to upvote or comment; comments use the account's display name, and vote state is returned for the signed-in account. Passwords are hashed and bearer sessions expire after 30 days.

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r backend/requirements.txt
uvicorn backend.app.main:app --reload --port 8000 --env-file .env
```

For Supabase, add `JANSETU_DATABASE_URL` (the connection URL with the `postgresql+psycopg://` scheme), `SUPABASE_URL`, and `SUPABASE_SECRET_KEY` to `.env`. The backend creates its PostgreSQL tables and seeds demo reports on startup. The existing SQLite database is not imported. For local PostgreSQL, the default database URL is `postgresql+psycopg://localhost/jansetu`.

Create a **public** Supabase Storage bucket named `report-media` (or set `JANSETU_SUPABASE_STORAGE_BUCKET` to your bucket name). Use a server-side Secret API key (`sb_secret_...`) for `SUPABASE_SECRET_KEY`, or the legacy `service_role` JWT for `SUPABASE_SERVICE_ROLE_KEY`. Keep either key in the backend environment only; never expose it in frontend code or commit it.

Run the frontend in a second terminal with `npm run dev`. Vite proxies `/api` requests to FastAPI. The API docs are available at http://localhost:8000/docs.

For deployment, host FastAPI and the frontend, then set `VITE_API_BASE_URL` to the backend API URL ending in `/api` when building the frontend. Set `JANSETU_ALLOWED_ORIGINS` on the backend to the frontend's origin. The Vite proxy is for local development only.

Email verification is disabled by default, so accounts can register without SMTP. To enable it later, set `JANSETU_EMAIL_VERIFICATION_ENABLED=true` and configure `JANSETU_SMTP_HOST`, `JANSETU_SMTP_FROM`, and optionally `JANSETU_SMTP_PORT` (defaults to `587`), `JANSETU_SMTP_USERNAME`, `JANSETU_SMTP_PASSWORD`, and `JANSETU_SMTP_STARTTLS` (defaults to `true`). Verification links expire after 24 hours. Set `JANSETU_FRONTEND_URL` if the frontend is not at `http://localhost:3000`. Keep SMTP credentials outside source control.

Run backend tests with:
```bash
pytest backend/tests
```

## What's where
- `src/brand.ts` — app name, tagline, authority. Rename the app here (plus `index.html`, `public/logo.svg`).
- `src/utils/geo.ts` — Bengaluru areas, distance maths, "is this GPS fix in Bengaluru?"
- `src/data/seedReports.ts` and `backend/app/seed_reports.json` — demo reports used by the frontend fallback and backend initial seed
- `public/images/*.svg` — local illustrations used as demo report photos (no hotlinked images)
- `src/components/translations.ts` — English, ಕನ್ನಡ, हिन्दी, தமிழ், తెలుగు

## Notes
- Onboarding uses real browser geolocation. Outside Bengaluru (or if denied) it falls back to picking an area.
- AI tagging is still demo/simulated. Offline submission queueing is not implemented yet.
