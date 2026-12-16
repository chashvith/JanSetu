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
The FastAPI service uses Supabase Auth for accounts and bearer tokens, and PostgreSQL for reports, profiles, comments, upvotes, report events, and user preferences. The server verifies each Supabase access token and loads the user's role and department from `profiles`. Staff/admin endpoints enforce these permissions on the server; row-level security also protects direct Supabase data access. Uploaded JPEG, PNG, and WebP images (maximum 10 MiB each) are stored in a public Supabase Storage bucket named `report-media`.

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r backend/requirements.txt
```

Apply [`backend/migrations/001_staff_dashboard.sql`](./backend/migrations/001_staff_dashboard.sql) and [`backend/migrations/002_report_image_similarity.sql`](./backend/migrations/002_report_image_similarity.sql) to the Supabase project's SQL Editor before starting the backend. They add roles, departments, moderation fields, normalized comments/upvotes, the audit log, private image-similarity storage, and RLS policies; legacy report JSON fields are backfilled where possible. The old locally-managed accounts and their individual vote records are not migrated to Supabase Auth, so users must register again; preferences without a matching Supabase profile are discarded.

Copy `.env.example` to `.env` if you do not already have a root `.env`, then fill in its placeholders. The backend loads that root-level file on startup; `JANSETU_DATABASE_URL` is required and must use the `postgresql+psycopg://` scheme with `?sslmode=require`. For most IPv4-hosted backends, use the Supabase **Session pooler** connection string (port `5432`); use the direct connection only when the host supports IPv6. The backend no longer falls back to localhost. `SUPABASE_URL`, `SUPABASE_ANON_KEY` (or `SUPABASE_PUBLISHABLE_KEY`), and `SUPABASE_SECRET_KEY` are needed for the app's Auth and Storage features. Keep the Supabase secret/service-role key server-side only. Set `JANSETU_FRONTEND_URL` to the frontend origin (for example, your Vercel production URL) in the backend environment; signup and resend emails use it as their Supabase redirect destination. Set Supabase Auth's Site URL to that same deployed origin and add it to the allowed Redirect URLs. Email confirmation redirects to the frontend with the Supabase access token in the URL fragment. The backend creates its application tables and seeds demo reports on startup. The existing SQLite database is not imported into Supabase.

Start the backend from the repository root:

```bash
uvicorn backend.app.main:app --reload --port 8000
```

Create a **public** Supabase Storage bucket named `report-media` (or set `JANSETU_SUPABASE_STORAGE_BUCKET` to your bucket name). Use a server-side Secret API key (`sb_secret_...`) for `SUPABASE_SECRET_KEY`, or the legacy `service_role` JWT for `SUPABASE_SERVICE_ROLE_KEY`. Keep either key in the backend environment only; never expose it in frontend code or commit it.

To promote an account to administrator, first register it through the app and then run this in the Supabase SQL Editor:

```sql
UPDATE public.profiles
SET role = 'admin'
WHERE email = 'you@example.com';
```

To add a staff profile, set its department as well:

```sql
UPDATE public.profiles
SET role = 'staff', department = 'GBA'
WHERE email = 'staff@example.com';
```

Run the frontend in a second terminal with `npm run dev`. Vite proxies `/api` requests to FastAPI. The API docs are available at http://localhost:8000/docs.

For deployment, host FastAPI and the frontend, then set `VITE_API_BASE_URL` to the backend API URL ending in `/api` when building the frontend. Set `JANSETU_ALLOWED_ORIGINS` on the backend to the frontend's origin, and set `JANSETU_FRONTEND_URL` there as well. The Vite proxy is for local development only.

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
- Report triage is a deterministic keyword-based suggestion from the description and does not assign priority. Residents choose the report category and severity, and staff confirm agency assignment.
- Duplicate checks only flag possible matches using category, nearby coordinates, and overlapping description words. They are advisory and do not block submissions.
- Photo similarity uses a local CLIP image-embedding model plus perceptual-hash fallback. Photos are processed on the backend, not sent to an inference API. Scores are advisory similarities, not probabilities, and the initial threshold has not been calibrated on local reports. Old reports without stored image vectors/hashes are not included. The model weights (about 340 MB) download on first use and are cached locally.
- Photo checks use local CLIP embeddings to flag a potentially blurry photo or one that may not match the selected issue type. These are retake suggestions only: reports are never automatically rejected, and residents can submit after reviewing the warning. The paired text model weights are downloaded and cached locally on first use.
- Analytics counts reflect currently loaded reports and may include sample data in demo mode. Resolution times are calculated only when a resolved report has a recorded resolution timestamp; classification accuracy and resident satisfaction are not measured. Hotspot analysis is deferred until report locations and records are reliable enough for area comparisons.
- Offline submission queueing is not implemented yet.
