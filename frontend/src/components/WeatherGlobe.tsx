import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import Globe, { type GlobeMethods } from 'react-globe.gl';
import * as THREE from 'three';

export interface GlobeWeather {
  location: string;
  latitude: number;
  longitude: number;
  temperature: number;
  condition: string;
  is_stale?: boolean;
}

export interface GlobeFavorite {
  id: number;
  location: string;
  latitude?: number;
  longitude?: number;
}

interface Props {
  weather: GlobeWeather | null;
  favorites: GlobeFavorite[];
  onSelectLocation: (location: string, lat: number, lon: number) => void;
  onGlobeClick: (lat: number, lon: number) => void;
}

interface Marker {
  location: string;
  lat: number;
  lng: number;
  color: string;
  active: boolean;
  label: string;
}

// File lokal di public/textures, jadi tidak butuh internet
const TEXTURE_URL = `${import.meta.env.BASE_URL}textures/earth.jpg`;
const PADANG = { lat: -0.9471, lng: 100.4172 };
const FAVORITE_COLOR = '#ffffff';
// Radius bola three-globe; dipakai untuk raycast klik permukaan globe
const GLOBE_RADIUS = 100;

function conditionColor(condition: string, isStale: boolean): string {
  if (isStale) return '#f97316';
  const c = condition.toLowerCase();
  if (/rain|drizzle|storm|thunder|shower|hujan|gerimis|badai|petir/.test(c)) return '#38bdf8';
  // Cek berawan sebelum cerah, agar "cerah berawan" dihitung berawan
  if (/cloud|overcast|fog|mist|awan|mendung|kabut/.test(c)) return '#94a3b8';
  if (/clear|sun|cerah/.test(c)) return '#fbbf24';
  return '#94a3b8';
}

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

function createMarkerElement(marker: Marker): HTMLElement {
  const element = document.createElement('span');
  element.className = 'globe-marker-glow';
  element.style.setProperty('--marker-color', marker.color);
  element.setAttribute('aria-label', `${marker.location}: ${marker.label}`);
  return element;
}

export default function WeatherGlobe({
  weather,
  favorites,
  onSelectLocation,
  onGlobeClick,
}: Props) {
  const globeRef = useRef<GlobeMethods | undefined>(undefined);
  const boxRef = useRef<HTMLDivElement>(null);
  const pointerDownRef = useRef<{
    x: number;
    y: number;
    time: number;
    pointerId: number;
  } | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [ready, setReady] = useState(false);

  const reducedMotion = useMemo(
    () => window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    [],
  );

  // Material slate sebagai fallback: bola tidak pernah hitam
  const material = useMemo(() => new THREE.MeshPhongMaterial({ color: '#1e3a5f' }), []);

  useEffect(() => {
    let cancelled = false;
    new THREE.TextureLoader().load(
      TEXTURE_URL,
      (texture) => {
        if (cancelled) return texture.dispose();
        texture.colorSpace = THREE.SRGBColorSpace;
        material.map = texture;
        material.color.set('#ffffff');
        material.needsUpdate = true;
      },
      undefined,
      () => console.warn('Tekstur bumi gagal dimuat, memakai warna fallback.'),
    );
    return () => {
      cancelled = true;
    };
  }, [material]);

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setSize({ width: Math.floor(width), height: Math.floor(height) });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;

    let frame = 0;
    let progress = 0;
    let target = 0;
    let disposed = false;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const updateTarget = () => {
      const scrollable = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
      target = Math.min(1, Math.max(0, window.scrollY / scrollable));
      if (reduced) {
        progress = target;
        el.style.setProperty('--globe-progress', String(progress));
      }
    };
    const animate = () => {
      if (disposed || reduced) return;
      progress += (target - progress) * 0.1;
      if (Math.abs(target - progress) < 0.001) progress = target;
      el.style.setProperty('--globe-progress', String(progress));
      if (progress !== target) frame = requestAnimationFrame(animate);
    };
    const onScroll = () => {
      updateTarget();
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(animate);
    };

    updateTarget();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', updateTarget);
    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', updateTarget);
    };
  }, []);

  // Fly-to setiap koordinat lokasi aktif berubah
  const focusLat = weather?.latitude;
  const focusLng = weather?.longitude;
  useEffect(() => {
    if (!ready || focusLat === undefined || focusLng === undefined) return;
    globeRef.current?.pointOfView(
      { lat: focusLat, lng: focusLng, altitude: 1.7 },
      reducedMotion ? 0 : 1400,
    );
  }, [ready, focusLat, focusLng, reducedMotion]);

  const markers = useMemo<Marker[]>(() => {
    const list: Marker[] = [];
    for (const f of favorites) {
      if (f.latitude == null || f.longitude == null) continue;
      // Kota aktif sudah punya marker sendiri
      if (weather && f.location === weather.location) continue;
      list.push({
        location: f.location,
        lat: Number(f.latitude),
        lng: Number(f.longitude),
        color: FAVORITE_COLOR,
        active: false,
        label: 'Favorit, klik untuk melihat cuaca',
      });
    }
    if (weather) {
      list.push({
        location: weather.location,
        lat: weather.latitude,
        lng: weather.longitude,
        color: conditionColor(weather.condition, Boolean(weather.is_stale)),
        active: true,
        label: `${Math.round(weather.temperature)}°C, ${weather.condition}${
          weather.is_stale ? ' (data cache)' : ''
        }`,
      });
    }
    return list;
  }, [weather, favorites]);

  const favoriteMarkers = useMemo(() => markers.filter((marker) => !marker.active), [markers]);
  const activeMarkers = useMemo(() => markers.filter((marker) => marker.active), [markers]);

  const handleReady = () => {
    const globe = globeRef.current;
    if (!globe) return;
    globe.controls().enableZoom = false; // agar scroll halaman tidak tersangkut
    globe.pointOfView({ ...PADANG, altitude: 1.7 });
    setReady(true);
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    pointerDownRef.current = {
      x: event.clientX,
      y: event.clientY,
      time: performance.now(),
      pointerId: event.pointerId,
    };
  };

  const handlePointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const down = pointerDownRef.current;
    pointerDownRef.current = null;
    if (!down || event.button !== 0 || down.pointerId !== event.pointerId) return;
    // Abaikan drag rotasi globe dan tekanan lama
    if (performance.now() - down.time > 700) return;
    if (Math.hypot(event.clientX - down.x, event.clientY - down.y) > 6) return;

    const canvas = boxRef.current?.querySelector('canvas');
    const camera = globeRef.current?.camera();
    if (!canvas || !camera) return;
    const rect = canvas.getBoundingClientRect();
    if (
      event.clientX < rect.left ||
      event.clientX > rect.right ||
      event.clientY < rect.top ||
      event.clientY > rect.bottom
    ) {
      return;
    }

    // Hitung koordinat globe dari posisi visual canvas (yang diskalakan CSS).
    const ndc = new THREE.Vector2(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -(((event.clientY - rect.top) / rect.height) * 2 - 1),
    );
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(ndc, camera);
    const hit = new THREE.Vector3();
    const sphere = new THREE.Sphere(new THREE.Vector3(), GLOBE_RADIUS);
    if (!raycaster.ray.intersectSphere(sphere, hit)) return;

    const lat = 90 - (Math.acos(hit.y / GLOBE_RADIUS) * 180) / Math.PI;
    const theta = Math.atan2(hit.z, hit.x);
    const lng = 90 - (theta * 180) / Math.PI - (theta < -Math.PI / 2 ? 360 : 0);
    onGlobeClick(lat, lng);
  };

  return (
    <div
      className="globe-box"
      ref={boxRef}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerUp}
      onPointerCancel={() => {
        pointerDownRef.current = null;
      }}
    >
      {size.width > 0 && (
        <Globe
          ref={globeRef}
          width={size.width}
          height={size.height}
          onGlobeReady={handleReady}
          backgroundColor="rgba(0,0,0,0)"
          globeMaterial={material}
          showGraticules
          showAtmosphere
          atmosphereColor="#7dd3fc"
          atmosphereAltitude={0.14}
          pointsData={favoriteMarkers}
          pointColor="color"
          pointAltitude={0.05}
          pointRadius={0.16}
          pointLabel={(d) => {
            const m = d as Marker;
            return `<div class="globe-tip"><strong>${escapeHtml(m.location)}</strong><br>${escapeHtml(m.label)}</div>`;
          }}
          onPointClick={(d) => {
            const m = d as Marker;
            if (!m.active) onSelectLocation(m.location, m.lat, m.lng);
          }}
          htmlElementsData={activeMarkers}
          htmlLat="lat"
          htmlLng="lng"
          htmlAltitude={0.025}
          htmlElement={(d) => createMarkerElement(d as Marker)}
        />
      )}
    </div>
  );
}
