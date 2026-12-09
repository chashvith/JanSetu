export interface Area {
  name: string;
  zone: string;
  coordinates: { lat: number; lng: number };
}

export const CITY = 'Bengaluru';
export const CITY_CENTER = { lat: 12.9716, lng: 77.5946 };

export const BENGALURU_AREAS: Area[] = [
  { name: 'Koramangala', zone: 'South-East', coordinates: { lat: 12.9352, lng: 77.6245 } },
  { name: 'Indiranagar', zone: 'East', coordinates: { lat: 12.9784, lng: 77.6408 } },
  { name: 'HSR Layout', zone: 'South-East', coordinates: { lat: 12.9116, lng: 77.6474 } },
  { name: 'Whitefield', zone: 'East', coordinates: { lat: 12.9698, lng: 77.75 } },
  { name: 'Jayanagar', zone: 'South', coordinates: { lat: 12.925, lng: 77.5938 } },
  { name: 'Malleshwaram', zone: 'North-West', coordinates: { lat: 13.0035, lng: 77.5647 } },
  { name: 'Hebbal', zone: 'North', coordinates: { lat: 13.0358, lng: 77.597 } },
  { name: 'Rajajinagar', zone: 'West', coordinates: { lat: 12.9916, lng: 77.552 } },
  { name: 'Electronic City', zone: 'South', coordinates: { lat: 12.8456, lng: 77.6603 } },
  { name: 'Majestic / KR Market', zone: 'Central', coordinates: { lat: 12.9634, lng: 77.5755 } },
];

const toRad = (d: number) => (d * Math.PI) / 180;

export function distanceKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const R = 6371;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function nearestArea(p: { lat: number; lng: number }) {
  return BENGALURU_AREAS.reduce((best, a) =>
    distanceKm(p, a.coordinates) < distanceKm(p, best.coordinates) ? a : best
  );
}

// Roughly the Bengaluru metro region
export function isInBengaluru(p: { lat: number; lng: number }) {
  return distanceKm(p, CITY_CENTER) <= 32;
}

export function formatKm(km: number) {
  return km < 1 ? `${Math.max(50, Math.round(km * 10) * 100)} m` : `${km.toFixed(1)} km`;
}
