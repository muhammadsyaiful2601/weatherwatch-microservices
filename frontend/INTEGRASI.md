# Integrasi globe 3D WeatherWatch

## 1. Instalasi

```bash
cd frontend
npm install react-globe.gl three
npm install -D @types/three

# Salin tekstur bumi dari paket ke folder lokal (sekali saja, lalu commit)
mkdir -p public/textures
cp node_modules/three-globe/example/img/earth-blue-marble.jpg public/textures/earth.jpg
```

`react-globe.gl` menerima React versi berapa pun sebagai peer dependency, jadi `--legacy-peer-deps` seharusnya tidak diperlukan. Jika muncul `ERESOLVE`, baca paket mana yang bentrok (biasanya plugin Vite lama). Jika terpaksa, simpan opsinya di `frontend/.npmrc` agar lokal dan Docker konsisten:

```
legacy-peer-deps=true
```

## 2. `src/App.tsx`

Simpan komponen di `src/components/WeatherGlobe.tsx`, lalu tambahkan import:

```tsx
import WeatherGlobe from './components/WeatherGlobe';
```

Bungkus kartu cuaca yang sudah ada dengan grid. Prakiraan, favorit, dan notifikasi tetap di bawah grid.

```tsx
<div className="hero-grid">
  <section className="globe-card" aria-label="Peta lokasi cuaca">
    <WeatherGlobe
      weather={weather}
      favorites={favorites}
      onSelectLocation={loadWeather}
    />
  </section>

  <section className="weather-column">
    {/* pindahkan kartu cuaca utama (suhu, kelembapan, angin) ke sini */}
  </section>
</div>
{/* prakiraan 5 hari, favorit, notifikasi */}
```

Globe otomatis berputar saat `weather.latitude/longitude` berubah. Jadi hasil pencarian dan daftar Favorit cukup memanggil `loadWeather`:

```tsx
// hasil pencarian (sesuaikan nama variabelnya)
onClick={() => loadWeather(city.name, city.latitude, city.longitude)}

// daftar favorit
onClick={() => {
  if (fav.latitude != null && fav.longitude != null) {
    loadWeather(fav.location, fav.latitude, fav.longitude);
  }
}}
```

Untuk lokasi awal, pastikan sudah ada:

```tsx
useEffect(() => {
  loadWeather('Padang', -0.9471, 100.4172);
}, []);
```

## 3. `src/App.css` (tambahkan di bagian bawah)

```css
body {
  background: #f4f6f9;
}

.hero-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 16px;
  margin-bottom: 16px;
}

.globe-card {
  min-width: 0;
  overflow: hidden;
  background: #0f172a;
  border-radius: 12px;
}

.weather-column {
  min-width: 0;
}

.globe-box {
  width: 100%;
  height: 100%;
  min-height: 420px;
  position: relative;
  overflow: hidden;
  cursor: grab;
}

/* canvas diposisikan absolut agar tidak ikut menentukan ukuran container */
.globe-box > div {
  position: absolute;
  inset: 0;
}

.globe-tip {
  padding: 6px 10px;
  background: #ffffff;
  color: #0f172a;
  border-left: 3px solid #1d4ed8;
  border-radius: 6px;
  font-size: 13px;
  line-height: 1.4;
}

@media (max-width: 860px) {
  .hero-grid {
    grid-template-columns: minmax(0, 1fr);
  }

  .globe-box {
    min-height: 320px;
    height: 320px;
  }
}
```

Jika container utama Anda sempit (misalnya `max-width: 600px`), lebarkan ke sekitar `1100px` agar dua kolom muat.

## 4. `Dockerfile`

Vite 8 membutuhkan Node `^20.19` atau `>=22.12`. Sesuaikan port dan `ARG` dengan konfigurasi Anda yang sekarang.

```dockerfile
FROM node:22-alpine AS build
WORKDIR /app
# .npmrc* hanya ikut disalin jika ada
COPY package.json package-lock.json .npmrc* ./
RUN npm ci
COPY . .
RUN npm run build

FROM nginx:alpine
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
```

Isi `frontend/.dockerignore`:

```
node_modules
dist
```

Commit `package-lock.json` yang baru, karena `npm ci` gagal jika tidak sinkron dengan `package.json`.
