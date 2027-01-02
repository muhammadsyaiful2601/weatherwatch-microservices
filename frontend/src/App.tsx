import { useEffect, useState } from 'react';
import { apiFetch, ApiRequestError, clearAuth, getToken, getUser, setAuth } from './api';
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

  const [showAuth, setShowAuth] = useState(false);
  const [isRegister, setIsRegister] = useState(false);
  const [authForm, setAuthForm] = useState({ name: '', email: '', password: '' });
  const [authError, setAuthError] = useState('');
  const [authBusy, setAuthBusy] = useState(false);

  const [favorites, setFavorites] = useState<Favorite[]>([]);
  const [favoriteSaving, setFavoriteSaving] = useState(false);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);

  async function loadWeather(city = 'Padang', lat?: number, lon?: number) {
    setLoading(true);
    setLoadingLabel(city);
    setError('');
    try {
      const params = new URLSearchParams({ city });
      if (lat !== undefined && lon !== undefined) {
        params.set('lat', String(lat));
        params.set('lon', String(lon));
      }
      const data = await apiFetch(`/api/weather/current?${params}`);
      setWeather(data);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
      setLoadingLabel('');
    }
  }

  async function handleRefresh() {
    if (!weather) return;
    setLoading(true);
    setLoadingLabel(weather.location);
    setError('');
    try {
      const params = new URLSearchParams({
        city: weather.location,
        lat: String(weather.latitude),
        lon: String(weather.longitude),
      });
      const data = await apiFetch(`/api/weather/refresh?${params}`, { method: 'POST' });
      setWeather(data);
      if (user) {
        setTimeout(() => loadUserData(), 800);
      }
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
      setLoadingLabel('');
    }
  }

  async function handleSearch(e: React.FormEvent) {
    e.preventDefault();
    const q = query.trim();
    if (q.length < 2) {
      setResults([]);
      setSearchMessage('Ketik minimal 2 karakter untuk mencari lokasi.');
      return;
    }
    setSearching(true);
    setSearchMessage('');
    try {
      const data = await apiFetch(`/api/weather/search?q=${encodeURIComponent(q)}`);
      const nextResults = data.results || [];
      setResults(nextResults);
      if (nextResults.length === 0) {
        setSearchMessage('Lokasi tidak ditemukan. Coba nama kota lain.');
      }
    } catch (e: any) {
      setResults([]);
      setSearchMessage('');
      setError(e.message);
    } finally {
      setSearching(false);
    }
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
        <WeatherGlobe weather={weather} favorites={favorites} onSelectLocation={loadWeather} />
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

      <div className="search-wrapper">
        <form onSubmit={handleSearch} className="search-bar" role="search">
          <span className="search-icon" aria-hidden="true">⌕</span>
          <input
            type="text"
            placeholder="Cari kota atau lokasi..."
            aria-label="Cari kota atau lokasi"
            autoComplete="off"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              if (searchMessage) setSearchMessage('');
            }}
          />
          <button type="submit" className="btn btn-primary" disabled={searching}>
            {searching ? (
              <>
                <span className="spinner spinner-dark" aria-hidden="true" />
                Mencari...
              </>
            ) : 'Cari'}
          </button>
        </form>
        {results.length > 0 && (
          <div className="search-results">
            {results.map((item, idx) => (
              <button
                key={idx}
                type="button"
                className="result-item"
                onClick={() => {
                  const label = [item.name, item.country].filter(Boolean).join(', ');
                  setResults([]);
                  setSearchMessage('');
                  setQuery('');
                  loadWeather(label, item.latitude, item.longitude);
                }}
              >
                <strong>{item.name}</strong>
                <span>{[item.admin1, item.country].filter(Boolean).join(', ')}</span>
              </button>
            ))}
          </div>
        )}
        {results.length === 0 && searchMessage && (
          <div className="search-results search-message" role="status">
            {searchMessage}
          </div>
        )}
      </div>
      {error && <div className="alert-error global-error">{error}</div>}

      <main className="page-content">
        <section className="hero-section">
          {weather ? (
            <section className="weather-copy" aria-label="Cuaca saat ini" aria-busy={loading}>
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
