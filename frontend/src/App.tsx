import { useEffect, useRef, useState } from 'react';
import { apiFetch, ApiRequestError, clearAuth, getToken, getUser, setAuth } from './api';
import { formatShortCoords, reverseGeocode } from './reverseGeocode';
import WeatherGlobe from './components/WeatherGlobe';
import './App.css';

interface ForecastItem {
  date: string;
  temp_max: number;
  temp_min: number;
  condition: string;
  rain_probability: number;
}

interface WeatherData {
  location: string;
  latitude: number;
  longitude: number;
  temperature: number;
  humidity: number;
  wind_speed: number;
  condition: string;
  forecast: ForecastItem[];
  updated_at: string;
  is_stale?: boolean;
}

interface SearchResult {
  name: string;
  admin1?: string;
  country?: string;
  latitude: number;
  longitude: number;
}

interface Favorite {
  id: number;
  location: string;
  latitude?: number;
  longitude?: number;
  is_subscribed: boolean;
}

interface NotificationItem {
  id: number;
  location: string;
  title: string;
  message: string;
  is_read: boolean;
  created_at: string;
}

function getWeatherIcon(condition: string) {
  const c = condition.toLowerCase();
  if (c.includes('badai') || c.includes('petir')) return '⛈️';
  if (c.includes('hujan') || c.includes('gerimis')) return '🌧️';
  if (c.includes('mendung') || c.includes('berawan')) return '☁️';
  if (c.includes('cerah')) return '☀️';
  return '🌤️';
}

function highlightMatch(text: string, query: string) {
  const tokens = query.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return text;
  const pattern = tokens
    .map((token) => token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('|');
  const parts = text.split(new RegExp(`(${pattern})`, 'gi'));
  return parts.map((part, index) =>
    index % 2 === 1 ? (
      <mark key={index} className="suggestion-match">{part}</mark>
    ) : part
  );
}

function suggestionSubtitle(item: SearchResult) {
  const region = [item.admin1, item.country].filter(Boolean).join(', ');
  return region || formatShortCoords(item.latitude, item.longitude);
}

export default function App() {
  const [user, setUser] = useState(getUser());
  const [weather, setWeather] = useState<WeatherData | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingLabel, setLoadingLabel] = useState('');
  const [error, setError] = useState('');
  const [scrolled, setScrolled] = useState(() => window.scrollY > 24);

  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchMessage, setSearchMessage] = useState('');
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);

  const [showAuth, setShowAuth] = useState(false);
  const [isRegister, setIsRegister] = useState(false);
  const [authForm, setAuthForm] = useState({ name: '', email: '', password: '' });
  const [authError, setAuthError] = useState('');
  const [authBusy, setAuthBusy] = useState(false);

  const [favorites, setFavorites] = useState<Favorite[]>([]);
  const [favoriteSaving, setFavoriteSaving] = useState(false);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);

  const weatherRequestRef = useRef(0);
  const weatherAbortRef = useRef<AbortController | null>(null);
  const searchWrapperRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const suggestAbortRef = useRef<AbortController | null>(null);
  const suggestTimerRef = useRef<number | null>(null);

  function beginWeatherRequest() {
    const requestId = weatherRequestRef.current + 1;
    weatherRequestRef.current = requestId;
    weatherAbortRef.current?.abort();
    const controller = new AbortController();
    weatherAbortRef.current = controller;
    return { requestId, controller };
  }

  async function loadWeather(city = 'Padang', lat?: number, lon?: number) {
    const { requestId, controller } = beginWeatherRequest();
    setLoading(true);
    setLoadingLabel(city);
    setError('');
    try {
      const params = new URLSearchParams({ city });
      if (lat !== undefined && lon !== undefined) {
        params.set('lat', String(lat));
        params.set('lon', String(lon));
      }
      const data = await apiFetch<WeatherData>(`/api/weather/current?${params}`, {
        signal: controller.signal,
      });
      if (weatherRequestRef.current !== requestId) return;
      setWeather(data);
    } catch (e: any) {
      if (weatherRequestRef.current !== requestId || e?.name === 'AbortError') return;
      setError(e.message);
    } finally {
      if (weatherRequestRef.current === requestId) {
        setLoading(false);
        setLoadingLabel('');
      }
    }
  }

  async function loadWeatherAtPoint(clickLat: number, clickLng: number) {
    if (!Number.isFinite(clickLat) || !Number.isFinite(clickLng)) return;
    const { requestId, controller } = beginWeatherRequest();
    const lat = Number(clickLat.toFixed(4));
    const lon = Number(clickLng.toFixed(4));
    setLoading(true);
    setLoadingLabel('lokasi terpilih');
    setError('');
    try {
      const label = await reverseGeocode(lat, lon, controller.signal);
      if (weatherRequestRef.current !== requestId) return;
      setLoadingLabel(label);

      const params = new URLSearchParams({
        city: label,
        lat: String(lat),
        lon: String(lon),
      });
      const data = await apiFetch<WeatherData>(`/api/weather/current?${params}`, {
        signal: controller.signal,
      });
      if (weatherRequestRef.current !== requestId) return;
      setWeather(data);
    } catch (e: any) {
      if (weatherRequestRef.current !== requestId || e?.name === 'AbortError') return;
      setError(e?.message || 'Gagal memuat cuaca titik ini');
    } finally {
      if (weatherRequestRef.current === requestId) {
        setLoading(false);
        setLoadingLabel('');
      }
    }
  }

  async function handleRefresh() {
    if (!weather || loading) return;
    const { requestId, controller } = beginWeatherRequest();
    setLoading(true);
    setLoadingLabel(weather.location);
    setError('');
    try {
      const params = new URLSearchParams({
        city: weather.location,
        lat: String(weather.latitude),
        lon: String(weather.longitude),
      });
      const data = await apiFetch(`/api/weather/refresh?${params}`, {
        method: 'POST',
        signal: controller.signal,
      });
      if (weatherRequestRef.current !== requestId) return;
      setWeather(data);
      if (user) {
        setTimeout(() => loadUserData(), 800);
      }
    } catch (e: any) {
      if (weatherRequestRef.current !== requestId || e?.name === 'AbortError') return;
      setError(e.message);
    } finally {
      if (weatherRequestRef.current === requestId) {
        setLoading(false);
        setLoadingLabel('');
      }
    }
  }

  function cancelSuggestions() {
    if (suggestTimerRef.current !== null) {
      window.clearTimeout(suggestTimerRef.current);
      suggestTimerRef.current = null;
    }
    suggestAbortRef.current?.abort();
    suggestAbortRef.current = null;
  }

  function closeSuggestions() {
    cancelSuggestions();
    setSearching(false);
    setSuggestOpen(false);
    setActiveIndex(-1);
  }

  function runSuggestSearch(term: string) {
    cancelSuggestions();
    const controller = new AbortController();
    suggestAbortRef.current = controller;
    setSearching(true);
    setActiveIndex(-1);
    apiFetch<{ results?: SearchResult[] }>(
      `/api/weather/search?q=${encodeURIComponent(term)}`,
      { signal: controller.signal },
    )
      .then((data) => {
        if (controller.signal.aborted) return;
        const nextResults = (data.results || []).slice(0, 6);
        setResults(nextResults);
        setSearchMessage(nextResults.length === 0 ? 'Lokasi tidak ditemukan' : '');
        setSuggestOpen(true);
      })
      .catch((e: any) => {
        if (controller.signal.aborted || e?.name === 'AbortError') return;
        setResults([]);
        setSearchMessage('Gagal memuat prediksi lokasi. Coba lagi.');
        setSuggestOpen(true);
      })
      .finally(() => {
        if (suggestAbortRef.current === controller) {
          suggestAbortRef.current = null;
          setSearching(false);
        }
      });
  }

  function handleQueryChange(value: string) {
    setQuery(value);
    cancelSuggestions();
    setActiveIndex(-1);
    const term = value.trim();
    if (term.length < 2) {
      setSearching(false);
      setResults([]);
      setSearchMessage('');
      setSuggestOpen(false);
      return;
    }
    setSearching(true);
    setSearchMessage('');
    setResults([]);
    setSuggestOpen(true);
    suggestTimerRef.current = window.setTimeout(() => {
      suggestTimerRef.current = null;
      runSuggestSearch(term);
    }, 300);
  }

  function handleClearSearch() {
    closeSuggestions();
    setQuery('');
    setResults([]);
    setSearchMessage('');
    searchInputRef.current?.focus();
  }

  function selectSuggestion(item: SearchResult) {
    closeSuggestions();
    setResults([]);
    setSearchMessage('');
    setQuery(item.name);
    const label = [item.name, item.country].filter(Boolean).join(', ');
    loadWeather(label, item.latitude, item.longitude);
  }

  function handleSearchKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown') {
      if (query.trim().length < 2) return;
      e.preventDefault();
      if (!suggestOpen) {
        if (results.length > 0) {
          setSuggestOpen(true);
          return;
        }
        setResults([]);
        setSearchMessage('');
        setSuggestOpen(true);
        runSuggestSearch(query.trim());
        return;
      }
      if (results.length === 0) return;
      setActiveIndex((index) => (index + 1) % results.length);
    } else if (e.key === 'ArrowUp') {
      if (!suggestOpen || results.length === 0) return;
      e.preventDefault();
      setActiveIndex((index) => (index <= 0 ? results.length - 1 : index - 1));
    } else if (e.key === 'Enter') {
      if (suggestOpen && results.length > 0) {
        e.preventDefault();
        const index = activeIndex >= 0 && activeIndex < results.length ? activeIndex : 0;
        selectSuggestion(results[index]);
      }
    } else if (e.key === 'Escape') {
      if (!suggestOpen && !searching) return;
      e.preventDefault();
      closeSuggestions();
      setResults([]);
      setSearchMessage('');
    }
  }

  function handleSearchSubmit(e: React.FormEvent) {
    e.preventDefault();
    const q = query.trim();
    if (q.length < 2) {
      closeSuggestions();
      setResults([]);
      setSearchMessage('Ketik minimal 2 karakter untuk mencari lokasi.');
      setSuggestOpen(true);
      return;
    }
    if (suggestOpen && results.length > 0) {
      const index = activeIndex >= 0 && activeIndex < results.length ? activeIndex : 0;
      selectSuggestion(results[index]);
      return;
    }
    setResults([]);
    setSearchMessage('');
    setSuggestOpen(true);
    runSuggestSearch(q);
  }

  function handleSearchBlur(e: React.FocusEvent<HTMLDivElement>) {
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    closeSuggestions();
  }

  async function loadUserData() {
    try {
      const [favs, notifs] = await Promise.all([
        apiFetch('/api/favorites'),
        apiFetch('/api/notifications'),
      ]);
      setFavorites(favs);
      setNotifications(notifs);
    } catch {
      // ignore if token expired
    }
  }

  async function handleAuthSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (authBusy) return;
    setAuthError('');
    setAuthBusy(true);
    try {
      const endpoint = isRegister ? '/api/auth/register' : '/api/auth/login';
      const data = await apiFetch(endpoint, {
        method: 'POST',
        body: JSON.stringify(authForm),
      });
      setAuth(data.token, data.user);
      setUser(data.user);
      setShowAuth(false);
      setAuthForm({ name: '', email: '', password: '' });
      loadUserData();
    } catch (e: any) {
      setAuthError(e.message);
    } finally {
      setAuthBusy(false);
    }
  }

  function handleLogout() {
    clearAuth();
    setUser(null);
    setFavorites([]);
    setNotifications([]);
  }

  function handleExpiredSession() {
    const message = 'Sesi berakhir, silakan masuk kembali';
    clearAuth();
    setUser(null);
    setFavorites([]);
    setNotifications([]);
    setError(message);
    setAuthError(message);
    setShowAuth(true);
  }

  function ensureFavoriteSession(): boolean {
    if (user && getToken()) return true;
    handleExpiredSession();
    return false;
  }

  function logFavoriteRequestError(operation: string, requestError: unknown): string {
    if (requestError instanceof ApiRequestError) {
      console.error(`Gagal ${operation} favorit melalui api-gateway/subscription-service`, {
        httpStatus: requestError.status,
        responseBody: requestError.body,
        rawResponseBody: requestError.rawBody,
      });
      return requestError.message;
    }

    console.error(`Gagal ${operation} favorit karena kesalahan jaringan`, {
      httpStatus: null,
      responseBody: requestError,
    });
    return requestError instanceof Error ? requestError.message : 'Kesalahan jaringan atau server';
  }

  async function handleSaveFavorite() {
    if (!weather || favoriteSaving || !ensureFavoriteSession()) return;

    const previousFavorites = [...favorites];
    if (previousFavorites.some((favorite) => favorite.location === weather.location)) return;

    const optimisticId = previousFavorites.reduce(
      (lowestId, favorite) => Math.min(lowestId, favorite.id),
      0,
    ) - 1;
    const optimisticFavorite: Favorite = {
      id: optimisticId,
      location: weather.location,
      latitude: weather.latitude,
      longitude: weather.longitude,
      is_subscribed: true,
    };

    setFavoriteSaving(true);
    setError('');
    setFavorites([...previousFavorites, optimisticFavorite]);
    try {
      const savedFavorite = await apiFetch<Favorite>('/api/favorites', {
        method: 'POST',
        body: JSON.stringify({
          location: weather.location,
          latitude: weather.latitude,
          longitude: weather.longitude,
          is_subscribed: true,
        }),
      });
      setFavorites((current) =>
        current.map((favorite) => favorite.id === optimisticId ? savedFavorite : favorite),
      );
    } catch (requestError) {
      setFavorites(previousFavorites);
      const message = logFavoriteRequestError('menyimpan', requestError);
      if (requestError instanceof ApiRequestError && requestError.status === 401) {
        handleExpiredSession();
      } else {
        setError(`Gagal menyimpan favorit: ${message}`);
      }
    } finally {
      setFavoriteSaving(false);
    }
  }

  async function handleToggleFavorite(id: number) {
    if (!ensureFavoriteSession()) return;
    setError('');
    try {
      await apiFetch(`/api/favorites/${id}/toggle`, { method: 'PATCH' });
      loadUserData();
    } catch (requestError) {
      const message = logFavoriteRequestError('mengubah langganan', requestError);
      if (requestError instanceof ApiRequestError && requestError.status === 401) {
        handleExpiredSession();
      } else {
        setError(`Gagal mengubah langganan: ${message}`);
      }
    }
  }

  async function handleDeleteFavorite(id: number) {
    if (!ensureFavoriteSession()) return;

    const previousFavorites = [...favorites];
    setError('');
    setFavorites(previousFavorites.filter((favorite) => favorite.id !== id));
    try {
      await apiFetch(`/api/favorites/${id}`, { method: 'DELETE' });
    } catch (requestError) {
      setFavorites(previousFavorites);
      const message = logFavoriteRequestError('menghapus', requestError);
      if (requestError instanceof ApiRequestError && requestError.status === 401) {
        handleExpiredSession();
      } else {
        setError(`Gagal menghapus favorit: ${message}`);
      }
    }
  }

  async function handleReadNotification(id: number) {
    setError('');
    try {
      await apiFetch(`/api/notifications/${id}/read`, { method: 'PATCH' });
      loadUserData();
    } catch (requestError) {
      const message = requestError instanceof ApiRequestError
        ? requestError.message
        : requestError instanceof Error ? requestError.message : 'Kesalahan jaringan atau server';
      if (requestError instanceof ApiRequestError && requestError.status === 401) {
        handleExpiredSession();
      } else {
        setError(`Gagal menandai notifikasi: ${message}`);
      }
    }
  }

  useEffect(() => {
    loadWeather('Padang', -0.9471, 100.4172);
    if (user) loadUserData();
  }, []);

  useEffect(() => () => {
    weatherAbortRef.current?.abort();
    if (suggestTimerRef.current !== null) window.clearTimeout(suggestTimerRef.current);
    suggestAbortRef.current?.abort();
  }, []);

  useEffect(() => {
    if (!suggestOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (searchWrapperRef.current?.contains(event.target as Node)) return;
      if (suggestTimerRef.current !== null) {
        window.clearTimeout(suggestTimerRef.current);
        suggestTimerRef.current = null;
      }
      suggestAbortRef.current?.abort();
      suggestAbortRef.current = null;
      setSearching(false);
      setSuggestOpen(false);
      setActiveIndex(-1);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [suggestOpen]);

  useEffect(() => {
    if (!suggestOpen || activeIndex < 0) return;
    document.getElementById(`suggestion-${activeIndex}`)?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, suggestOpen]);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const unreadCount = notifications.filter((n) => !n.is_read).length;
  const currentWeatherIsFavorite = Boolean(
    weather && favorites.some((favorite) => favorite.location === weather.location),
  );

  return (
    <div className="app-shell">
      <div className="star-field" aria-hidden="true" />
      <div className="globe-layer" aria-label="Globe cuaca interaktif">
        <WeatherGlobe
          weather={weather}
          favorites={favorites}
          onSelectLocation={loadWeather}
          onGlobeClick={loadWeatherAtPoint}
        />
      </div>

      <nav className={`navbar${scrolled ? ' is-scrolled' : ''}`}>
        <div className="navbar-inner">
          <div className="brand">
            <div className="brand-dot" aria-hidden="true">W</div>
            <span>WeatherWatch</span>
          </div>
          <div className="header-actions">
            {user ? (
              <>
                <span className="user-pill">{user.name}</span>
                <button className="btn btn-outline btn-sm" onClick={handleLogout}>
                  Keluar
                </button>
              </>
            ) : (
              <button className="btn btn-primary" onClick={() => setShowAuth(true)}>
                Masuk
              </button>
            )}
          </div>
        </div>
      </nav>

      <div
        className="search-wrapper"
        ref={searchWrapperRef}
        onBlur={handleSearchBlur}
      >
        <form onSubmit={handleSearchSubmit} className="search-bar" role="search">
          <span className="search-icon" aria-hidden="true">⌕</span>
          <div className="search-field">
            <input
              ref={searchInputRef}
              type="text"
              placeholder="Cari kota atau lokasi..."
              aria-label="Cari kota atau lokasi"
              role="combobox"
              aria-autocomplete="list"
              aria-expanded={suggestOpen}
              aria-controls="search-suggestions"
              aria-activedescendant={
                suggestOpen && activeIndex >= 0 ? `suggestion-${activeIndex}` : undefined
              }
              autoComplete="off"
              value={query}
              onChange={(e) => handleQueryChange(e.target.value)}
              onKeyDown={handleSearchKeyDown}
            />
            {searching && (
              <span
                className="search-inline-spinner spinner"
                role="status"
                aria-label="Memuat prediksi lokasi"
              />
            )}
            {query && (
              <button
                type="button"
                className="search-clear"
                aria-label="Hapus pencarian"
                onClick={handleClearSearch}
              >
                ×
              </button>
            )}
          </div>
          <button type="submit" className="btn btn-primary">
            Cari
          </button>
        </form>
        {suggestOpen && (
          <div
            className="search-results"
            id="search-suggestions"
            role="listbox"
            aria-label="Prediksi lokasi"
          >
            {searching && results.length === 0 ? (
              <div className="search-message search-dropdown-status" role="status">
                Mencari lokasi...
              </div>
            ) : results.length > 0 ? (
              results.map((item, idx) => (
                <button
                  key={`${item.name}-${item.latitude}-${item.longitude}-${idx}`}
                  id={`suggestion-${idx}`}
                  type="button"
                  role="option"
                  aria-selected={idx === activeIndex}
                  className={`result-item${idx === activeIndex ? ' is-active' : ''}`}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => selectSuggestion(item)}
                >
                  <svg
                    className="suggestion-pin"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    aria-hidden="true"
                  >
                    <path
                      d="M12 21s7-5.6 7-11a7 7 0 1 0-14 0c0 5.4 7 11 7 11Z"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                    <circle cx="12" cy="10" r="2.5" />
                  </svg>
                  <span className="suggestion-content">
                    <strong>{highlightMatch(item.name, query)}</strong>
                    <span className="suggestion-sub">{suggestionSubtitle(item)}</span>
                  </span>
                </button>
              ))
            ) : searchMessage ? (
              <div
                className="search-message search-dropdown-status"
                role="status"
                aria-live="polite"
              >
                {searchMessage}
              </div>
            ) : null}
          </div>
        )}
      </div>
      {error && <div className="alert-error global-error">{error}</div>}

      <main className="page-content">
        <section className="hero-section">
          {weather ? (
            <section
              key={`${weather.location}-${weather.updated_at}`}
              className="weather-copy"
              aria-label="Cuaca saat ini"
              aria-busy={loading}
            >
              <div className="eyebrow"><span className="live-dot" /> CUACA SAAT INI</div>
              <div className="location-row">
                <h1 className="location">{weather.location}</h1>
                {weather.is_stale && <span className="badge-stale">Data tersimpan</span>}
              </div>
              <div className="temp">{Math.round(weather.temperature)}<span>°C</span></div>
              <div className="condition">{getWeatherIcon(weather.condition)} {weather.condition}</div>
              <div className="weather-stats">
                <div className="stat-chip"><span>Kelembapan</span><strong>{weather.humidity}%</strong></div>
                <div className="stat-chip"><span>Angin</span><strong>{weather.wind_speed} km/j</strong></div>
              </div>
              <div className="updated-at" role="status" aria-live="polite">
                {loading ? (
                  <>
                    <span className="spinner" aria-hidden="true" />
                    Memuat cuaca {loadingLabel || weather.location}...
                  </>
                ) : (
                  <>Diperbarui {new Date(weather.updated_at).toLocaleString('id-ID')}</>
                )}
              </div>
              <div className="weather-actions">
                <button className="btn btn-light" onClick={handleRefresh} disabled={loading}>
                  {loading ? (
                    <>
                      <span className="spinner spinner-dark" aria-hidden="true" />
                      Memuat...
                    </>
                  ) : 'Segarkan data'}
                </button>
                {user && (
                  <button
                    className="btn btn-ghost-dark"
                    onClick={handleSaveFavorite}
                    disabled={favoriteSaving || currentWeatherIsFavorite}
                  >
                    {favoriteSaving ? (
                      <>
                        <span className="spinner" aria-hidden="true" />
                        Menyimpan...
                      </>
                    ) : currentWeatherIsFavorite ? 'Tersimpan' : '+ Simpan Favorit'}
                  </button>
                )}
              </div>
            </section>
          ) : (
            <div className="weather-copy loading-copy" role="status" aria-live="polite">
              <span className="spinner" aria-hidden="true" />
              <span>{loading ? `Mengambil cuaca ${loadingLabel || 'Padang'}...` : 'Cuaca belum tersedia.'}</span>
            </div>
          )}
          <div className="scroll-cue"><span /> GULIR UNTUK MENJELAJAHI</div>
        </section>

        <section className="details-section" aria-label="Prakiraan dan lokasi tersimpan">
          <section className="forecast-section">
            <div className="section-heading">
              <div className="eyebrow">PREDIKSI LOKAL</div>
              <h2 className="section-title">Prakiraan 5 Hari Ke Depan</h2>
            </div>
            {weather?.forecast?.length ? (
              <>
                <div className="swipe-hint" aria-hidden="true">
                  Geser kartu untuk melihat hari lain <span>→</span>
                </div>
                <div className="forecast-grid" tabIndex={0} aria-label="Prakiraan 5 hari, geser ke samping untuk melihat hari lain">
                  {weather.forecast.map((day) => (
                    <div key={day.date} className="forecast-card">
                      <div className="day">{new Date(day.date).toLocaleDateString('id-ID', {
                        weekday: 'short', day: 'numeric', month: 'short',
                      })}</div>
                      <div className="f-icon">{getWeatherIcon(day.condition)}</div>
                      <div className="f-temp">{Math.round(day.temp_max)}°</div>
                      <div className="f-range">Rendah {Math.round(day.temp_min)}°</div>
                      <div className="f-cond">{day.condition}</div>
                      <div className="f-rain">Peluang hujan {day.rain_probability}%</div>
                    </div>
                  ))}
                </div>
              </>
            ) : (
              <p className="muted">Prakiraan cuaca akan tampil setelah data lokasi tersedia.</p>
            )}
          </section>

          <div className="user-grid">
            <section className="panel">
              <div className="section-heading">
                <div className="eyebrow">DAFTAR ANDA</div>
                <h2>Lokasi Favorit & Langganan</h2>
              </div>
              {!user ? (
                <div className="empty-account-state">
                  <p className="muted">Masuk untuk menyimpan lokasi favorit dan menerima notifikasi cuaca.</p>
                  <button type="button" className="btn btn-sm btn-primary" onClick={() => setShowAuth(true)}>
                    Masuk
                  </button>
                </div>
              ) : favorites.length === 0 ? (
                <p className="muted">Belum ada lokasi favorit. Klik &apos;+ Simpan Favorit&apos; di bagian atas untuk memantau kota ini.</p>
              ) : favorites.map((fav) => (
                <div key={fav.id} className="list-row">
                  <div className="favorite-info">
                    <button type="button" className="link-btn" onClick={() => loadWeather(fav.location, fav.latitude, fav.longitude)}>
                      {fav.location}
                    </button>
                    <span className={`subscription-pill ${fav.is_subscribed ? 'is-active' : 'is-paused'}`}>
                      {fav.is_subscribed ? 'Langganan aktif' : 'Langganan dijeda'}
                    </span>
                  </div>
                  <div className="row-actions">
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => handleToggleFavorite(fav.id)}
                      aria-label={`${fav.is_subscribed ? 'Jeda' : 'Aktifkan'} langganan ${fav.location}`}
                    >
                      {fav.is_subscribed ? 'Jeda' : 'Aktifkan'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-danger"
                      onClick={() => handleDeleteFavorite(fav.id)}
                      aria-label={`Hapus favorit ${fav.location}`}
                    >
                      Hapus
                    </button>
                  </div>
                </div>
              ))}
            </section>

            <section className="panel">
              <div className="section-heading">
                <div className="eyebrow">PEMBARUAN</div>
                <h2>Notifikasi Cuaca <span className="count-label">{unreadCount} baru</span></h2>
              </div>
              {!user ? (
                <div className="empty-account-state">
                  <p className="muted">Masuk untuk menyimpan lokasi favorit dan menerima notifikasi cuaca.</p>
                  <button type="button" className="btn btn-sm btn-primary" onClick={() => setShowAuth(true)}>
                    Masuk
                  </button>
                </div>
              ) : notifications.length === 0 ? (
                <p className="muted">Notifikasi akan muncul saat data kota langganan diperbarui.</p>
              ) : notifications.map((n) => (
                <div key={n.id} className={`notif-item ${n.is_read ? '' : 'unread'}`}>
                  <div>
                    <strong>{n.title}</strong>
                    <p>{n.message}</p>
                    <small>{new Date(n.created_at).toLocaleString('id-ID')}</small>
                  </div>
                  {!n.is_read && (
                    <button type="button" className="btn btn-sm" onClick={() => handleReadNotification(n.id)}>
                      Tandai dibaca
                    </button>
                  )}
                </div>
              ))}
            </section>
          </div>
        </section>
      </main>

      {showAuth && (
        <div className="modal-backdrop">
          <div className="modal" role="dialog" aria-modal="true" aria-labelledby="auth-title">
            <h3 id="auth-title">{isRegister ? 'Daftar Akun' : 'Masuk ke WeatherWatch'}</h3>
            <p className="muted">Masuk untuk menyimpan lokasi favorit dan notifikasi cuaca.</p>
            {authError && <div className="alert-error" style={{ marginTop: 12 }}>{authError}</div>}
            <form onSubmit={handleAuthSubmit} className="auth-form">
              {isRegister && (
                <input
                  required
                  placeholder="Nama lengkap"
                  autoComplete="name"
                  value={authForm.name}
                  onChange={(e) => setAuthForm({ ...authForm, name: e.target.value })}
                />
              )}
              <input
                required
                type="email"
                placeholder="Email"
                autoComplete="email"
                value={authForm.email}
                onChange={(e) => setAuthForm({ ...authForm, email: e.target.value })}
              />
              <input
                required
                type="password"
                placeholder="Password"
                autoComplete={isRegister ? 'new-password' : 'current-password'}
                value={authForm.password}
                onChange={(e) => setAuthForm({ ...authForm, password: e.target.value })}
              />
              <button type="submit" className="btn btn-primary" disabled={authBusy}>
                {authBusy ? (
                  <>
                    <span className="spinner spinner-dark" aria-hidden="true" />
                    Memproses...
                  </>
                ) : (isRegister ? 'Daftar' : 'Masuk')}
              </button>
            </form>
            <div className="modal-footer">
              <button type="button" className="link-btn" onClick={() => setIsRegister(!isRegister)}>
                {isRegister ? 'Sudah punya akun? Masuk' : 'Belum punya akun? Daftar'}
              </button>
              <button type="button" className="link-btn" onClick={() => setShowAuth(false)}>
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
