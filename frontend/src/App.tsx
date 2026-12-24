import { useEffect, useState } from 'react';
import { apiFetch, clearAuth, getUser, setAuth } from './api';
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
  const [error, setError] = useState('');

  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResult[]>([]);

  const [showAuth, setShowAuth] = useState(false);
  const [isRegister, setIsRegister] = useState(false);
  const [authForm, setAuthForm] = useState({ name: '', email: '', password: '' });
  const [authError, setAuthError] = useState('');

  const [favorites, setFavorites] = useState<Favorite[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);

  async function loadWeather(city = 'Padang', lat?: number, lon?: number) {
    setLoading(true);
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
    }
  }

  async function handleRefresh() {
    if (!weather) return;
    setLoading(true);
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
    }
  }

  async function handleSearch(e: React.FormEvent) {
    e.preventDefault();
    if (query.trim().length < 2) return;
    try {
      const data = await apiFetch(`/api/weather/search?q=${encodeURIComponent(query)}`);
      setResults(data.results || []);
    } catch (e: any) {
      setError(e.message);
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
    setAuthError('');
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
    }
  }

  function handleLogout() {
    clearAuth();
    setUser(null);
    setFavorites([]);
    setNotifications([]);
  }

  async function handleSaveFavorite() {
    if (!weather || !user) return;
    await apiFetch('/api/favorites', {
      method: 'POST',
      body: JSON.stringify({
        location: weather.location,
        latitude: weather.latitude,
        longitude: weather.longitude,
        is_subscribed: true,
      }),
    });
    loadUserData();
  }

  async function handleToggleFavorite(id: number) {
    await apiFetch(`/api/favorites/${id}/toggle`, { method: 'PATCH' });
    loadUserData();
  }

  async function handleDeleteFavorite(id: number) {
    await apiFetch(`/api/favorites/${id}`, { method: 'DELETE' });
    loadUserData();
  }

  async function handleReadNotification(id: number) {
    await apiFetch(`/api/notifications/${id}/read`, { method: 'PATCH' });
    loadUserData();
  }

  useEffect(() => {
    loadWeather('Padang', -0.9471, 100.4172);
    if (user) loadUserData();
  }, []);

  const unreadCount = notifications.filter((n) => !n.is_read).length;

  return (
    <div className="app-shell">
      <nav className="navbar">
        <div className="navbar-inner">
          <div className="brand">
            <div className="brand-dot">W</div>
            <span>WeatherWatch</span>
          </div>
          <div className="header-actions">
            {user ? (
              <>
                <span className="user-pill">{user.name}</span>
                <button className="btn btn-outline btn-sm" onClick={handleLogout}>
                  Sign out
                </button>
              </>
            ) : (
              <button className="btn btn-primary" onClick={() => setShowAuth(true)}>
                Sign in
              </button>
            )}
          </div>
        </div>
      </nav>

      <main className="container">
        <div className="search-wrapper">
          <form onSubmit={handleSearch} className="search-bar">
            <input
              type="text"
              placeholder="Cari kota atau lokasi... (contoh: Jakarta, Bandung, Bukittinggi)"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <button type="submit" className="btn btn-primary">
              Cari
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
                    loadWeather(label, item.latitude, item.longitude);
                    setResults([]);
                    setQuery('');
                  }}
                >
                  <strong>{item.name}</strong>
                  <span>{[item.admin1, item.country].filter(Boolean).join(', ')}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        {error && <div className="alert-error">{error}</div>}

        {weather && (
          <div className="hero-grid">
            <section className="globe-card" aria-label="Peta lokasi cuaca">
              <WeatherGlobe weather={weather} favorites={favorites} onSelectLocation={loadWeather} />
            </section>
            <section className="weather-column">
              <section className="weather-card">
                <div className="weather-grid">
                  <div className="weather-main">
                    <div className="location-row">
                      <span className="location">{weather.location}</span>
                      {weather.is_stale && (
                        <span className="badge-stale">Data Terakhir (Cache Fallback)</span>
                      )}
                    </div>

                    <div className="temp-row">
                      <div className="temp">{Math.round(weather.temperature)}°C</div>
                      <div className="condition-block">
                        <div className="condition">
                          {getWeatherIcon(weather.condition)} {weather.condition}
                        </div>
                        <div className="updated-at">
                          Diperbarui: {new Date(weather.updated_at).toLocaleString('id-ID')}
                        </div>
                      </div>
                    </div>

                    <div className="weather-stats">
                      <div className="stat-chip">
                        Kelembapan <strong>{weather.humidity}%</strong>
                      </div>
                      <div className="stat-chip">
                        Angin <strong>{weather.wind_speed} km/j</strong>
                      </div>
                    </div>
                  </div>

                  <div className="weather-actions">
                    <button className="btn btn-light" onClick={handleRefresh} disabled={loading}>
                      {loading ? 'Memuat...' : 'Refresh Data'}
                    </button>
                    {user && (
                      <button className="btn btn-ghost-dark" onClick={handleSaveFavorite}>
                        + Simpan Favorit
                      </button>
                    )}
                  </div>
                </div>
              </section>
            </section>
          </div>
        )}

        {weather?.forecast?.length ? (
          <section className="section">
            <h2 className="section-title">Prakiraan 5 Hari Ke Depan</h2>
            <div className="forecast-grid">
              {weather.forecast.map((day) => (
                <div key={day.date} className="forecast-card">
                  <div className="day">
                    {new Date(day.date).toLocaleDateString('id-ID', {
                      weekday: 'short',
                      day: 'numeric',
                      month: 'short',
                    })}
                  </div>
                  <div className="f-icon">{getWeatherIcon(day.condition)}</div>
                  <div className="f-temp">{Math.round(day.temp_max)}°C</div>
                  <div className="f-cond">{day.condition}</div>
                  <div className="f-rain">Hujan {day.rain_probability}%</div>
                </div>
              ))}
            </div>
          </section>
        ) : null}

        {user && (
          <div className="user-grid">
            <section className="panel">
              <h2>Lokasi Favorit & Langganan</h2>
              {favorites.length === 0 ? (
                <p className="muted">Belum ada lokasi favorit. Simpan lokasi dari kartu cuaca di atas.</p>
              ) : (
                favorites.map((fav) => (
                  <div key={fav.id} className="list-row">
                    <button
                      type="button"
                      className="link-btn"
                      onClick={() => loadWeather(fav.location, fav.latitude, fav.longitude)}
                    >
                      {fav.location}
                    </button>
                    <div className="row-actions">
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => handleToggleFavorite(fav.id)}
                      >
                        {fav.is_subscribed ? 'Subscribed' : 'Muted'}
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        onClick={() => handleDeleteFavorite(fav.id)}
                      >
                        Hapus
                      </button>
                    </div>
                  </div>
                ))
              )}
            </section>

            <section className="panel">
              <h2>Notifikasi Cuaca ({unreadCount} baru)</h2>
              {notifications.length === 0 ? (
                <p className="muted">Belum ada notifikasi. Klik "Refresh Data" pada kota yang disubscribe.</p>
              ) : (
                notifications.map((n) => (
                  <div key={n.id} className={`notif-item ${n.is_read ? '' : 'unread'}`}>
                    <div>
                      <strong>{n.title}</strong>
                      <p>{n.message}</p>
                      <small>{new Date(n.created_at).toLocaleString('id-ID')}</small>
                    </div>
                    {!n.is_read && (
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => handleReadNotification(n.id)}
                      >
                        Dibaca
                      </button>
                    )}
                  </div>
                ))
              )}
            </section>
          </div>
        )}
      </main>

      {showAuth && (
        <div className="modal-backdrop">
          <div className="modal">
            <h3>{isRegister ? 'Daftar Akun' : 'Sign in WeatherWatch'}</h3>
            <p className="muted">Masuk untuk menyimpan lokasi favorit dan notifikasi cuaca.</p>
            {authError && <div className="alert-error" style={{ marginTop: 12 }}>{authError}</div>}
            <form onSubmit={handleAuthSubmit} className="auth-form">
              {isRegister && (
                <input
                  required
                  placeholder="Nama lengkap"
                  value={authForm.name}
                  onChange={(e) => setAuthForm({ ...authForm, name: e.target.value })}
                />
              )}
              <input
                required
                type="email"
                placeholder="Email"
                value={authForm.email}
                onChange={(e) => setAuthForm({ ...authForm, email: e.target.value })}
              />
              <input
                required
                type="password"
                placeholder="Password"
                value={authForm.password}
                onChange={(e) => setAuthForm({ ...authForm, password: e.target.value })}
              />
              <button type="submit" className="btn btn-primary">
                {isRegister ? 'Daftar' : 'Masuk'}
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
