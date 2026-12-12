import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { Report } from '../../App';

export function AdminMap({ report }: { report: Report }) {
  const mapElement = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!mapElement.current) return;
    const map = L.map(mapElement.current).setView(
      [report.coordinates.lat, report.coordinates.lng],
      15,
    );
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '© OpenStreetMap contributors',
    }).addTo(map);
    L.circleMarker([report.coordinates.lat, report.coordinates.lng], {
      radius: 9,
      color: '#ffffff',
      weight: 3,
      fillColor: '#5b3fd9',
      fillOpacity: 1,
    }).addTo(map);
    return () => {
      map.remove();
    };
  }, [report.coordinates.lat, report.coordinates.lng]);

  return <div ref={mapElement} className="h-48 w-full rounded-xl" aria-label="Report location map" />;
}
