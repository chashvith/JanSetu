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
The FastAPI service stores reports, comments, accounts, sessions, and per-account upvotes in PostgreSQL. Uploaded JPEG, PNG, and WebP images are stored separately under `backend/data/media` (maximum 10 MiB each), and report payloads store only their media URLs. On first run it creates the tables and seeds the demo reports. Creating an account or signing in is required to upvote or comment; comments use the account's display name, and vote state is returned for the signed-in account. New accounts must verify their email before signing in. Passwords are hashed, verification links expire after 24 hours, and bearer sessions expire after 30 days.

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r backend/requirements.txt
export JANSETU_DATABASE_URL='postgresql+psycopg://postgres:YOUR_PASSWORD@localhost:5432/jansetu'
uvicorn backend.app.main:app --reload --port 8000
```

Create the `jansetu` database in PostgreSQL before starting the API. Set `JANSETU_DATABASE_URL` to your PostgreSQL connection URL in deployment; the default is `postgresql+psycopg://localhost/jansetu`. The existing SQLite database is not imported: PostgreSQL starts with fresh tables and the demo reports.

Run the frontend in a second terminal with `npm run dev`. Vite proxies `/api` requests to FastAPI. The API docs are available at http://localhost:8000/docs.

Set `JANSETU_MEDIA_DIR` to change the upload directory and `JANSETU_ALLOWED_ORIGINS` to configure comma-separated browser origins.

Email verification requires SMTP configuration: set `JANSETU_SMTP_HOST`, `JANSETU_SMTP_FROM`, and optionally `JANSETU_SMTP_PORT` (defaults to `587`), `JANSETU_SMTP_USERNAME`, `JANSETU_SMTP_PASSWORD`, and `JANSETU_SMTP_STARTTLS` (defaults to `true`). Set `JANSETU_FRONTEND_URL` if the frontend is not at `http://localhost:3000`. Keep SMTP credentials outside source control. Accounts created before email verification was enabled remain verified.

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
