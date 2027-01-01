# WeatherWatch — Weather Monitoring & Subscription System

Sistem monitoring cuaca dan langganan notifikasi berbasis **microservices architecture** untuk UAS mata kuliah **Microservices Architecture (RPL-MSA01)** — **Group C: Weather Monitoring & Subscription System**.

Pengunjung dapat melihat cuaca dan mencari lokasi tanpa login. Pengguna terautentikasi dapat menyimpan lokasi favorit, mengelola langganan, dan menerima notifikasi cuaca di dalam aplikasi ketika data lokasi yang di-subscribe diperbarui (`weather.updated`).

---

## Daftar Isi

- [Fitur Utama](#fitur-utama)
- [Technology Stack](#technology-stack)
- [Arsitektur Sistem](#arsitektur-sistem)
- [Struktur Repository](#struktur-repository)
- [Konfigurasi Environment](#konfigurasi-environment)
- [Menjalankan Aplikasi dengan Docker Compose](#menjalankan-aplikasi-dengan-docker-compose)
- [Dokumentasi API](#dokumentasi-api)
- [Pengujian](#pengujian)
- [Resilience Pattern dan Structured Logging](#resilience-pattern-dan-structured-logging)
- [Troubleshooting](#troubleshooting)

---

## Fitur Utama

| Functional Requirement (Group C) | Implementasi |
|---|---|
| Landing page menampilkan cuaca tanpa autentikasi | Frontend React menampilkan cuaca Padang (default) melalui `GET /api/weather/current` |
| Pencarian lokasi + suhu, kelembapan, kondisi, prakiraan | `GET /api/weather/search` (Open-Meteo Geocoding) dan `GET /api/weather/current` (cuaca terkini + prakiraan 5 hari) |
| User terautentikasi menyimpan favorit & mengelola langganan | Register/login JWT, CRUD favorite, toggle `is_subscribed` |
| Notifikasi cuaca dalam aplikasi untuk lokasi subscribed | Manual refresh memicu event `weather.updated` ke RabbitMQ; consumer membuat notifikasi; frontend menampilkan daftar notifikasi dan status baca |
| Data terakhir ditampilkan jika API eksternal gagal | Weather Service menyimpan cache cuaca di MongoDB dan mengembalikan data terakhir dengan `is_stale: true` + `updated_at` |
| Pembaruan data cuaca dapat dipicu manual | `POST /api/weather/refresh` |

Fitur tambahan: tampilan globe 3D interaktif, penanda lokasi favorit, indikator data tersimpan (*stale*), serta observability endpoint (`/health` dan `/health/stats`).

---

## Technology Stack

| Komponen | Bahasa / Framework | Database / Broker | Port (host) |
|---|---|---|---|
| Frontend | React 19, TypeScript, Vite, Three.js / react-globe.gl, Nginx | — | 5173 |
| API Gateway | JavaScript (Node.js 22, Express, axios, jsonwebtoken) | — | 8000 |
| Weather Service | Python 3.12, FastAPI, httpx, Motor (MongoDB), pika | MongoDB 7 (`weather_db`) | 5000 |
| Subscription Service | PHP 8.4, Laravel 13, firebase/php-jwt | MySQL 8 (`subscription_db`) | 8080 |
| Subscription Consumer | PHP CLI (Laravel command `weather:consume`), php-amqplib | RabbitMQ 3.13 | — |
| Message Broker | RabbitMQ 3.13 Management | — | 5672, 15672 |
| Orkestrasi | Docker Compose (`weatherwatch-net`) | — | — |

Memenuhi ketentuan minimal: **≥2 independent microservices** (Weather Service + Subscription Service, ditambah API Gateway dan consumer), **≥2 bahasa pemrograman** (Python, PHP, JavaScript), dan **≥2 DBMS berbeda** (MongoDB dan MySQL) dengan database terpisah per service.

---

## Arsitektur Sistem

![System Architecture Diagram](docs/architecture.png)

Diagram sumber: [`docs/architecture.png`](docs/architecture.png)

### Komponen dan Tanggung Jawab

- **Frontend SPA (React + Vite, Nginx:5173)** — seluruh permintaan API dikirim ke API Gateway (tidak langsung ke service internal).
- **API Gateway (Express:8000)** — single entry point: routing, verifikasi JWT untuk route terproteksi, timeout, retry, circuit breaker, request ID, structured logging, serta endpoint health/observability.
- **Weather Service (FastAPI:5000)** — mengonsumsi Open-Meteo (geocoding + forecast), menyimpan data cuaca terakhir ke MongoDB, mengembalikan cache dengan `is_stale: true` saat API eksternal gagal, dan mem-publish event `weather.updated` ke RabbitMQ saat manual refresh.
- **Subscription Service (Laravel:8080)** — mengelola user, favorit, langganan, dan notifikasi di database MySQL miliknya sendiri; memvalidasi JWT pada route terproteksi.
- **Subscription Consumer (PHP CLI)** — command `php artisan weather:consume` yang mendengarkan queue `subscription.weather_updated`, mencocokkan favorite berlangganan, lalu membuat notifikasi.
- **MongoDB** — database khusus Weather Service (`weather_cache`).
- **MySQL** — database khusus Subscription Service (`users`, `favorites`, `notifications`).
- **RabbitMQ** — exchange topic `weather.events` dengan routing key `weather.updated`.

### Alur Komunikasi

**Sinkron (REST/JSON melalui API Gateway):**

```text
Browser -> Frontend -> API Gateway -> Weather Service -> Open-Meteo / MongoDB
                                   -> Subscription Service -> MySQL
```

**Asynchronous (event melalui RabbitMQ):**

```text
POST /api/weather/refresh
  -> API Gateway -> Weather Service
      -> fetch Open-Meteo -> simpan MongoDB
      -> publish weather.updated ke exchange weather.events
          -> queue subscription.weather_updated
              -> subscription-consumer
                  -> cari favorite is_subscribed = true yang cocok
                  -> INSERT notifications ke MySQL
```

Event payload `weather.updated` berisi `event`, `location`, `temperature`, `humidity`, `condition`, `updated_at`.

---

## Struktur Repository

```text
weatherwatch-microservices/
├── .env.example                 # contoh konfigurasi root (placeholder, tanpa secret asli)
├── docker-compose.yml           # orkestrasi seluruh service
├── README.md
├── api-gateway/                 # Node.js/Express API Gateway
│   ├── src/index.js
│   ├── Dockerfile
│   └── package.json
├── weather-service/             # Python/FastAPI Weather Service
│   ├── app/main.py
│   ├── requirements.txt
│   └── Dockerfile
├── subscription-service/        # Laravel Subscription Service + consumer RabbitMQ
│   ├── app/Http/Controllers/{AuthController,SubscriptionController}.php
│   ├── app/Http/Middleware/JwtAuthMiddleware.php
│   ├── app/Console/Commands/ConsumeWeatherEvents.php
│   ├── database/migrations/
│   ├── routes/api.php
│   ├── Dockerfile
│   └── .env.example
├── frontend/                    # React SPA + globe 3D
│   ├── src/
│   ├── Dockerfile
│   └── package.json
└── docs/
    ├── architecture.png         # System Architecture Diagram
    ├── api-collection.json      # Dokumentasi API (Postman Collection v2.1)
    └── testing-report.md        # Laporan E2E testing & simulasi kegagalan
```

---

## Konfigurasi Environment

Semua kredensial hanya disimpan di file `.env` lokal yang **tidak di-commit** (`.gitignore`). File `.env.example` hanya berisi placeholder dan wajib disalin lalu diisi ulang.

### 1. Root `.env`

Salin `.env.example` menjadi `.env`, lalu ganti semua nilai `CHANGE_ME`:

```bash
cp .env.example .env
```

| Variabel | Keterangan |
|---|---|
| `MYSQL_ROOT_PASSWORD`, `MYSQL_PASSWORD` | Kredensial MySQL (root & user aplikasi) |
| `MYSQL_DATABASE`, `MYSQL_USER`, `MYSQL_PORT` | Nama database, user, dan port host MySQL |
| `MONGO_INITDB_ROOT_USERNAME`, `MONGO_INITDB_ROOT_PASSWORD`, `MONGO_DB`, `MONGO_PORT` | Kredensial dan nama database MongoDB |
| `RABBITMQ_DEFAULT_USER`, `RABBITMQ_DEFAULT_PASS`, `RABBITMQ_PORT`, `RABBITMQ_MANAGEMENT_PORT` | Kredensial dan port RabbitMQ |
| `JWT_SECRET` | Secret JWT HS256, **wajib sama** untuk API Gateway dan Subscription Service; gunakan string acak minimal 32 karakter (mis. `openssl rand -hex 32`) |
| `API_GATEWAY_PORT`, `WEATHER_SERVICE_PORT`, `SUBSCRIPTION_SERVICE_PORT`, `FRONTEND_PORT` | Port publik di host |
| `OPEN_METEO_GEO_URL`, `OPEN_METEO_FORECAST_URL` | Endpoint Open-Meteo (default sudah benar) |

> **Penting:** jangan pernah menggunakan kembali nilai placeholder `CHANGE_ME_*` atau secret yang pernah dipublikasikan. Generate secret baru.

### 2. `subscription-service/.env`

```bash
cp subscription-service/.env.example subscription-service/.env
```

Isi `APP_KEY` (format `base64:...`) dan pastikan `JWT_SECRET` sama dengan root `.env`.

Contoh membuat `APP_KEY`:

```bash
# Linux/macOS/Git Bash
openssl rand -base64 32
# lalu tulis di subscription-service/.env:
# APP_KEY=base64:<hasil>
```

```powershell
# PowerShell
$bytes = New-Object byte[] 32
[Security.Cryptography.RandomNumberGenerator]::Fill($bytes)
"base64:" + [Convert]::ToBase64String($bytes)
```

> Catatan: Docker Compose meng-override koneksi database, RabbitMQ, dan `JWT_SECRET` Subscription Service melalui environment container. `APP_KEY` diambil dari `subscription-service/.env` yang ikut disalin saat image dibangun, jadi siapkan file ini **sebelum** `docker compose up --build`.

---

## Menjalankan Aplikasi dengan Docker Compose

### Prasyarat

- Docker Desktop / Docker Engine dengan Docker Compose v2.
- Port host yang tersedia: `8000` (API Gateway), `5173` (frontend), `8080`, `5000`, `3306`, `27017`, `5672`, `15672`. Jika port bentrok, ubah nilainya di `.env`.
- Koneksi internet untuk mengakses Open-Meteo dari Weather Service.

### Langkah Menjalankan

```bash
# 1. Siapkan file environment (lihat bagian Konfigurasi Environment)
cp .env.example .env
cp subscription-service/.env.example subscription-service/.env
# edit kedua file tersebut dan isi semua placeholder CHANGE_ME / APP_KEY

# 2. Build dan jalankan seluruh service
docker compose up --build -d

# 3. Pastikan seluruh container berjalan
docker compose ps

# 4. Jalankan migrasi database pada volume MySQL yang baru
docker compose exec subscription-service php artisan migrate --force

# 5. Cek kesehatan API Gateway
curl http://localhost:8000/health
```

> Jika MySQL sudah memiliki volume lama, langkah migrasi aman dijalankan ulang (hanya migrasi yang belum jalan yang dieksekusi).

### URL Akses

| Layanan | URL |
|---|---|
| Frontend WeatherWatch | http://localhost:5173 |
| API Gateway | http://localhost:8000 |
| Gateway health | http://localhost:8000/health |
| Gateway observability stats | http://localhost:8000/health/stats |
| RabbitMQ Management UI | http://localhost:15672 |

> Jika port `5173` di host sudah dipakai aplikasi lain, ubah `FRONTEND_PORT` di `.env` (misal `15173`) lalu jalankan ulang `docker compose up -d frontend`. API Gateway dibuild ke frontend memakai `VITE_API_URL=http://localhost:${API_GATEWAY_PORT}`.

### Melihat Log

```bash
docker compose logs -f api-gateway
docker compose logs -f weather-service
docker compose logs -f subscription-service
docker compose logs -f subscription-consumer
```

Semua service menulis **structured logging JSON** (API Gateway, Weather Service, dan Subscription Consumer) dengan `request_id`/`X-Request-ID` untuk menelusuri request antar-service.

### Menghentikan Aplikasi

```bash
docker compose down          # hentikan container, volume tetap
docker compose down -v       # hentikan + hapus volume database
```

---

## Dokumentasi API

Dokumentasi API lengkap tersedia sebagai **Postman Collection v2.1** di [`docs/api-collection.json`](docs/api-collection.json) — import ke Postman, atur variable `base_url`, lalu jalankan request. Script test pada Login/Register otomatis menyimpan JWT ke variable `token`.

### Ringkasan Endpoint (melalui API Gateway `http://localhost:8000`)

| Method | Endpoint | Auth | Deskripsi |
|---|---|---|---|
| GET | `/health` | — | Status gateway + state circuit breaker |
| GET | `/health/stats` | — | Statistik request, retry, circuit breaker reject |
| GET | `/api/weather/search?q=Padang` | — | Cari lokasi (geocoding) |
| GET | `/api/weather/current?city=Padang&lat=-0.9471&lon=100.4172` | — | Cuaca terkini + prakiraan 5 hari (`lat`/`lon` opsional) |
| POST | `/api/weather/refresh?city=Padang&lat=-0.9471&lon=100.4172` | — | Refresh data dari Open-Meteo + publish event `weather.updated` |
| POST | `/api/auth/register` | — | Registrasi user, body `{ name, email, password }` |
| POST | `/api/auth/login` | — | Login user, body `{ email, password }` → JWT berlaku 24 jam |
| GET | `/api/favorites` | Bearer JWT | Daftar lokasi favorit user |
| POST | `/api/favorites` | Bearer JWT | Simpan/update favorite, body `{ location, latitude, longitude, is_subscribed }` |
| PATCH | `/api/favorites/{id}/toggle` | Bearer JWT | Toggle status langganan |
| DELETE | `/api/favorites/{id}` | Bearer JWT | Hapus favorite |
| GET | `/api/notifications` | Bearer JWT | Daftar notifikasi (maks. 50 terbaru) |
| PATCH | `/api/notifications/{id}/read` | Bearer JWT | Tandai notifikasi sudah dibaca |

Format error:

- API Gateway: `{ "error": "...", "request_id": "..." }`
- Weather Service (FastAPI): `{ "detail": "..." }`
- Subscription Service (Laravel): `{ "error": "..." }` atau `{ "message": "...", "errors": {...} }`

---

## Pengujian

Laporan lengkap **end-to-end testing** dan **simulasi kegagalan** ada di [`docs/testing-report.md`](docs/testing-report.md).

Ringkasan hasil pengujian terakhir:

- **E2E:** 14/14 langkah PASS (cuaca publik, pencarian, register/login, proteksi JWT, CRUD favorite, manual refresh → event RabbitMQ → notifikasi, tandai dibaca).
- **Simulasi kegagalan API eksternal:** Weather Service mengembalikan data cache terakhir dengan `is_stale: true` dan `updated_at` saat endpoint forecast tidak dapat dihubungi.
- **Simulasi kegagalan Weather Service:** API Gateway mengembalikan `502` saat upstream mati, lalu `503` cepat dalam ~3 ms setelah circuit breaker `OPEN`; setelah service pulih dan cooldown 15 detik, request kembali `200` dan breaker `CLOSED`.
- **Event asynchronous:** notifikasi untuk user berlangganan muncul ±13 ms setelah manual refresh selesai.

### Uji Manual Cepat

```bash
BASE=http://localhost:8000

# 1. Cuaca publik tanpa login
curl "$BASE/api/weather/current?city=Padang&lat=-0.9471&lon=100.4172"

# 2. Register (atau login) untuk mendapatkan token
TOKEN=$(curl -s -X POST "$BASE/api/auth/login" \
  -H "Content-Type: application/json" \
  -d '{"email":"demo@example.com","password":"Password123"}' | python -c "import sys,json; print(json.load(sys.stdin)['token'])")

# 3. Simpan lokasi favorit berlangganan
curl -X POST "$BASE/api/favorites" \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"location":"Padang, Indonesia","latitude":-0.9471,"longitude":100.4172,"is_subscribed":true}'

# 4. Manual refresh -> publish weather.updated
curl -X POST "$BASE/api/weather/refresh?city=Padang&lat=-0.9471&lon=100.4172"

# 5. Cek notifikasi (tunggu ±1 detik setelah refresh)
curl "$BASE/api/notifications" -H "Authorization: Bearer $TOKEN"
```

---

## Resilience Pattern dan Structured Logging

| Pattern | Implementasi |
|---|---|
| **Timeout** | API Gateway axios timeout 6 detik; Weather Service httpx timeout 5 detik per percobaan |
| **Retry** | API Gateway retry maksimal 1× dengan backoff 300 ms untuk request yang sesuai; Weather Service retry hingga 2× dengan backoff |
| **Circuit Breaker** | API Gateway: breaker per service (`weather`, `subscription`), threshold 3 kegagalan, cooldown 15 detik, state `CLOSED → OPEN → HALF_OPEN`; reject cepat `503` saat `OPEN` |
| **Cache fallback** | Weather Service menyimpan `weather_cache` di MongoDB dan mengembalikan data terakhir (`is_stale: true`) ketika Open-Meteo gagal |
| **Structured Logging** | JSON log di API Gateway, Weather Service, dan consumer; `X-Request-ID` diteruskan gateway ke upstream (`X-Request-ID` juga dikembalikan di response). Endpoint `/health/stats` menyediakan statistik request/retry/circuit breaker |

---

## Troubleshooting

| Gejala | Penyebab & Solusi |
|---|---|
| `GET /api/favorites` selalu `401` | Pastikan header `Authorization: Bearer <token>` dikirim dan `JWT_SECRET` root `.env` sama untuk API Gateway dan Subscription Service. Restart container setelah mengubah `.env`: `docker compose up -d --force-recreate`. |
| Tabel MySQL belum ada / error koneksi database | Jalankan `docker compose exec subscription-service php artisan migrate --force`. Pastikan MySQL healthy: `docker compose ps`. |
| Notifikasi tidak muncul setelah refresh | Pastikan favorite memiliki `is_subscribed: true` untuk lokasi yang sama dan container `subscription-consumer` berjalan serta terhubung ke RabbitMQ (`docker compose logs subscription-consumer`). |
| Frontend menampilkan aplikasi lain / port bentrok | Port host `5173` sedang dipakai proses lain. Hentikan proses tersebut atau ubah `FRONTEND_PORT` di `.env`, lalu `docker compose up -d frontend`. |
| Weather Service mengembalikan `503` | API eksternal gagal dan belum ada cache untuk lokasi tersebut. Pastikan container dapat mengakses internet; coba lokasi yang sudah pernah di-refresh atau periksa log `docker compose logs weather-service`. |
| `JWT_SECRET: Set JWT_SECRET in the root .env file` | Root `.env` belum dibuat atau `JWT_SECRET` kosong. Salin `.env.example` → `.env` dan isi semua placeholder. |

### Catatan Pengembangan Selanjutnya

Hasil pengujian menemukan beberapa peluang optimasi yang tidak mengubah fungsionalitas (detail di [`docs/testing-report.md`](docs/testing-report.md)): cache-first dengan TTL untuk data cuaca, mengganti `time.sleep`/pika sinkron di FastAPI dengan versi async, menyelaraskan timeout gateway dengan budget retry upstream, menjalankan Laravel dengan php-fpm/Octane, serta batch insert + index untuk consumer notifikasi.
