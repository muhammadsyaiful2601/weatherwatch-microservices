export const OCEAN_LABEL = 'Area Lautan';

interface NominatimAddress {
  city?: string;
  town?: string;
  county?: string;
  state?: string;
  country?: string;
}

interface NominatimResponse {
  error?: string;
  address?: NominatimAddress;
}

const NAME_FIELDS = ['city', 'town', 'county', 'state', 'country'] as const;
const REQUEST_INTERVAL_MS = 1000; // Batas sopan Nominatim: maksimal 1 request per detik
const REQUEST_TIMEOUT_MS = 8000;

const placeCache = new Map<string, string>();
let lastRequestAt = 0;

export function formatShortCoords(lat: number, lon: number): string {
  return `Lat ${lat.toFixed(2)}, Lon ${lon.toFixed(2)}`;
}

export function pickPlaceName(address?: NominatimAddress | null): string | null {
  if (!address) return null;
  for (const field of NAME_FIELDS) {
    const value = address[field];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return null;
}

function wait(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    const timer = window.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export async function reverseGeocode(
  lat: number,
  lon: number,
  signal?: AbortSignal,
): Promise<string> {
  const cacheKey = `${lat.toFixed(3)},${lon.toFixed(3)}`;
  const cached = placeCache.get(cacheKey);
  if (cached) return cached;

  try {
    const waitMs = Math.max(0, lastRequestAt + REQUEST_INTERVAL_MS - Date.now());
    await wait(waitMs, signal);
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    lastRequestAt = Date.now();

    const controller = new AbortController();
    const abortRequest = () => controller.abort();
    signal?.addEventListener('abort', abortRequest, { once: true });
    const timeoutId = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
      const params = new URLSearchParams({
        format: 'json',
        lat: String(lat),
        lon: String(lon),
        'accept-language': 'id',
      });
      const response = await fetch(
        `https://nominatim.openstreetmap.org/reverse?${params}`,
        {
          signal: controller.signal,
          headers: { Accept: 'application/json' },
        },
      );
      if (!response.ok) return OCEAN_LABEL;

      const data = (await response.json()) as NominatimResponse;
      const label = pickPlaceName(data.address) ?? OCEAN_LABEL;
      placeCache.set(cacheKey, label);
      return label;
    } finally {
      window.clearTimeout(timeoutId);
      signal?.removeEventListener('abort', abortRequest);
    }
  } catch (error) {
    if (signal?.aborted) throw error;
    // Timeout, jaringan gagal, atau respons tidak valid: tetap tampilkan area tanpa nama.
    return OCEAN_LABEL;
  }
}
