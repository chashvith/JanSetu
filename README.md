# JanSetu — Your city. Your voice.

Civic issue reporting for **Bengaluru**. Snap a pothole, a garbage pile, a dead street light, a dry tap or a choked drain; neighbours upvote it; it's routed to the right agency (GBA, BSWML, BESCOM, BWSSB, Storm Water Drains).

Stack: React 18 · TypeScript · Vite · Tailwind CSS v4 · Leaflet / OpenStreetMap · motion

## Run
```bash
npm install
npm run dev      # http://localhost:3000
npm run build
```

## What's where
- `src/brand.ts` — app name, tagline, authority. Rename the app here (plus `index.html`, `public/logo.svg`).
- `src/utils/geo.ts` — Bengaluru areas, distance maths, "is this GPS fix in Bengaluru?"
- `src/data/seedReports.ts` — demo reports (real Bengaluru locations and coordinates)
- `public/images/*.svg` — local illustrations used as demo report photos (no hotlinked images)
- `src/components/translations.ts` — English, ಕನ್ನಡ, हिन्दी, தமிழ், తెలుగు

## Notes
- Onboarding uses real browser geolocation. Outside Bengaluru (or if denied) it falls back to picking an area.
- Reports, comments and AI tagging are still demo/simulated — there is no backend yet.
