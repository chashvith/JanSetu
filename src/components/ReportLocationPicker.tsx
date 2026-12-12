import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

interface Coordinates {
  lat: number;
  lng: number;
}

interface ReportLocationPickerProps {
  coordinates: Coordinates;
  onChange: (coordinates: Coordinates) => void;
}

export function ReportLocationPicker({
  coordinates,
  onChange,
}: ReportLocationPickerProps) {
  const mapElement = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markerRef = useRef<L.Marker | null>(null);
  const onChangeRef = useRef(onChange);
  const initialCoordinatesRef = useRef(coordinates);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    if (!mapElement.current) return;

    const map = L.map(mapElement.current, {
      scrollWheelZoom: false,
    }).setView([
      initialCoordinatesRef.current.lat,
      initialCoordinatesRef.current.lng,
    ], 16);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '© OpenStreetMap contributors',
      maxZoom: 19,
    }).addTo(map);

    const marker = L.marker(
      [initialCoordinatesRef.current.lat, initialCoordinatesRef.current.lng],
      {
        draggable: true,
        icon: L.divIcon({
          className: '',
          html: '<div style="width:24px;height:24px;border:3px solid white;border-radius:50%;background:#5b3fd9;box-shadow:0 1px 5px #0008"></div>',
          iconSize: [24, 24],
          iconAnchor: [12, 12],
        }),
      },
    ).addTo(map);

    const notifyChange = (position: L.LatLng) => {
      onChangeRef.current({ lat: position.lat, lng: position.lng });
    };
    marker.on('dragend', () => notifyChange(marker.getLatLng()));
    map.on('click', event => {
      marker.setLatLng(event.latlng);
      notifyChange(event.latlng);
    });

    mapRef.current = map;
    markerRef.current = marker;

    return () => {
      map.remove();
      mapRef.current = null;
      markerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const position: L.LatLngExpression = [coordinates.lat, coordinates.lng];
    markerRef.current?.setLatLng(position);
    mapRef.current?.panTo(position);
  }, [coordinates.lat, coordinates.lng]);

  return (
    <div
      ref={mapElement}
      className="h-64 w-full rounded-xl border border-[#e9e6f0]"
      aria-label="Select report location by dragging the pin or tapping the map"
    />
  );
}
