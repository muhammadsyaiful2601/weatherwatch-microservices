# Laporan Pengujian — WeatherWatch

**Mata kuliah:** Microservices Architecture (RPL-MSA01)  
**Studi kasus:** Group C — Weather Monitoring & Subscription System  
**Tanggal pengujian:** 1 Januari 2027  
**Lingkungan:** Docker Compose (`weatherwatch-net`), seluruh service berjalan di Docker Desktop (Windows)

Laporan ini memenuhi Technical Requirement 8: **end-to-end testing** serta **simulasi kegagalan minimal satu service** dan mendokumentasikan hasilnya.

---

## 1. Lingkungan dan Komponen yang Diuji

| Komponen | Teknologi | Port host | Peran |
|---|---|---|---|
| Frontend | React 19 + Vite + Three.js, disajikan Nginx | 5173 | Antarmuka pengguna |
| API Gateway | Node.js 22 + Express | 8000 | Single entry point, JWT, timeout, retry, circuit breaker, logging |
| Weather Service | Python 3.12 + FastAPI | 5000 | Integrasi Open-Meteo, cache MongoDB, publish event |
| Subscription Service | PHP 8.4 + Laravel | 8080 | Auth, favorit, langganan, notifikasi, MySQL |
| Subscription Consumer | PHP CLI (`php artisan weather:consume`) | — | Konsumen event `weather.updated` dari RabbitMQ |
| MySQL | MySQL 8.0 | 3306 | Database `subscription_db` |
| MongoDB | MongoDB 7.0 | 27017 | Database `weather_db` (koleksi `weather_cache`) |
| RabbitMQ | RabbitMQ 3.13 | 5672 / 15672 | Exchange `weather.events`, queue `subscription.weather_updated` |

Semua container berstatus **Up/healthy** sebelum pengujian dimulai. Pengujian dilakukan melalui API Gateway (`http://localhost:8000`) agar sesuai arsitektur single entry point.

---

## 2. End-to-End Testing

Pengujian alur lengkap menggunakan skrip klien HTTP (Python `urllib`) dan koleksi Postman di [`docs/api-collection.json`](api-collection.json). Akun uji `e2e_<timestamp>@example.com` dibuat sementara, lalu dihapus setelah pengujian selesai.

### 2.1 Skenario yang diuji

1. Landing page menampilkan cuaca tanpa login.
2. Pencarian lokasi (geocoding).
3. Registrasi dan login user (JWT).
4. Akses route terproteksi tanpa token / dengan token tidak valid.
5. Menyimpan lokasi favorit dengan status berlangganan (`is_subscribed: true`).
6. Melihat daftar favorit.
7. Manual refresh cuaca → publish event `weather.updated` ke RabbitMQ.
8. Consumer membuat notifikasi untuk favorite yang berlangganan.
9. Menandai notifikasi sudah dibaca.
10. Toggle status langganan (berlangganan ↔ dijeda).
11. Menghapus favorite.

### 2.2 Hasil pengujian

| # | Langkah | Method & Path | Status diharapkan | Status aktual | Waktu |
|---|---|---|---|---|---|
| 1 | Cuaca publik Padang (tanpa auth) | `GET /api/weather/current?city=Padang&lat=-0.9471&lon=100.4172` | 200 | **200** | 913 ms |
| 2 | Pencarian lokasi "Solok" | `GET /api/weather/search?q=Solok` | 200 | **200** | 736 ms |
| 3 | Registrasi user | `POST /api/auth/register` | 201 | **201** | 207 ms |
| 4 | Login user | `POST /api/auth/login` | 200 | **200** | 178 ms |
| 5 | Route terproteksi tanpa token | `GET /api/favorites` | 401 | **401** | 4 ms |
| 6 | Simpan favorite berlangganan | `POST /api/favorites` | 201 | **201** | 31 ms |
| 7 | Daftar favorite | `GET /api/favorites` | 200 | **200** (1 item) | 28 ms |
| 8 | Manual refresh cuaca Solok | `POST /api/weather/refresh?city=Solok%2C%20Indonesia&lat=-0.7893&lon=100.6543` | 200 | **200** | 1224 ms |
| 9 | Notifikasi masuk via RabbitMQ consumer | `GET /api/notifications` | 200 | **200** (13 ms setelah refresh) | 13 ms |
| 10 | Tandai notifikasi dibaca | `PATCH /api/notifications/2/read` | 200 | **200** (`is_read: true`) | 34 ms |
| 11 | Toggle langganan (jeda) | `PATCH /api/favorites/6/toggle` | 200 | **200** (`is_subscribed: false`) | 34 ms |
| 12 | Toggle langganan kembali | `PATCH /api/favorites/6/toggle` | 200 | **200** | 28 ms |
| 13 | Hapus favorite | `DELETE /api/favorites/6` | 200 | **200** | 35 ms |
| 14 | Route terproteksi token tidak valid | `GET /api/favorites` (Bearer invalid) | 401 | **401** | 24 ms |

**Hasil: 14/14 langkah PASS.**

### 2.3 Detail data yang diverifikasi

- Respons cuaca publik memuat `location`, `temperature` (27,6 °C), `humidity` (86%), `condition` ("Mendung"), `wind_speed`, `forecast` (5 hari), `updated_at`, dan `is_stale: false`.
- Pencarian "Solok" mengembalikan 5 hasil lokasi.
- Refresh cuaca Solok mengembalikan `location: "Solok, Indonesia"` dengan `updated_at` baru (`2027-01-01T10:52:01.871657+00:00`).
- Event `weather.updated` diterbitkan weather-service ke exchange `weather.events`, diterima consumer, dan notifikasi `"Update Cuaca: Solok, Indonesia"` muncul untuk user yang berlangganan.
- Respons 401 tanpa token: `{ "error": "Token JWT diperlukan" }`; token tidak valid: `{ "error": "Token JWT tidak valid atau kedaluwarsa" }`.
- Log consumer menunjukkan `{"service":"subscription-consumer","level":"INFO","event":"weather.updated","location":"Solok, Indonesia","notified_count":1}`.

### 2.4 Kesesuaian dengan Functional Requirements (Group C)

| Functional Requirement | Bukti pengujian | Status |
|---|---|---|
| 1. Landing page menampilkan cuaca tanpa autentikasi | Langkah 1 berhasil tanpa token | Terpenuhi |
| 2. Pencarian lokasi & menampilkan suhu, kelembapan, kondisi, prakiraan | Langkah 1–2 | Terpenuhi |
| 3. User terautentikasi menyimpan favorit & mengelola langganan | Langkah 3–7, 11–13 | Terpenuhi |
| 4. Notifikasi dalam aplikasi untuk lokasi subscribed, dipicu `weather.updated` | Langkah 8–10 | Terpenuhi |
| 5. Jika API eksternal gagal, tampilkan data terakhir + waktu pembaruan | Simulasi kegagalan A (bagian 3.1) | Terpenuhi (dengan catatan timeout — lihat 4) |
| 6. Pembaruan data cuaca dapat dipicu manual refresh | Langkah 8 | Terpenuhi |

---

## 3. Simulasi Kegagalan

### 3.1 Simulasi A — External API (Open-Meteo) gagal

**Tujuan:** Memverifikasi Functional Requirement 5: saat API eksternal gagal, weather-service mengembalikan data terakhir yang tersimpan beserta waktu pembaruannya (`is_stale: true`).

**Cara simulasi (tanpa mengubah source code):**
1. Pastikan cache cuaca Padang sudah ada di MongoDB (dari pengujian sebelumnya).
2. Jalankan instance sementara weather-service dari image yang sama dengan environment `OPEN_METEO_FORECAST_URL=http://127.0.0.1:9/v1/forecast` (port yang tidak dapat dihubungi), dipetakan ke host port `5001`.
3. Panggil `GET http://localhost:5001/weather/current?city=Padang&lat=-0.9471&lon=100.4172`.
4. Sambil menunggu respons, lakukan probe `GET /health` untuk melihat pengaruh retry terhadap event loop.
5. Hapus container sementara setelah selesai.

**Hasil aktual:**

| Pengamatan | Hasil |
|---|---|
| Status respons fallback | **200 OK** |
| Waktu respons | **1565 ms** (3 percobaan ke API eksternal + jeda retry 0,5 s dan 1,0 s) |
| `location` | Padang |
| `temperature` | 27.6 |
| `is_stale` | **true** |
| `updated_at` | `2027-01-01T10:51:59.472142+00:00` (waktu pembaruan terakhir dari cache) |
| Log weather-service | `External API attempt failed` (attempt 1–3), lalu fallback cache berhasil |
| Probe `/health` selama fallback | maksimum **500 ms** pada pengujian ini |

**Kesimpulan simulasi A:** fallback data terakhir + waktu pembaruan **bekerja**. Namun terlihat retry memakai `time.sleep` sinkron sehingga event loop sempat tertahan (probe `/health` ikut tertunda).

> **Catatan risiko:** Pada kondisi API eksternal *hang* (bukan langsung menolak koneksi), weather-service dapat membutuhkan hingga ±16,5 detik (3 attempt × timeout 5 detik + jeda retry), sedangkan timeout API Gateway 6 detik. Gateway berpotensi mengembalikan 502 sebelum weather-service selesai fallback. Disarankan menyelaraskan timeout/retry (lihat bagian 4).

### 3.2 Simulasi B — Weather Service mati (Circuit Breaker API Gateway)

**Tujuan:** Memverifikasi resilience pattern API Gateway (retry + circuit breaker) saat service upstream tidak tersedia.

**Cara simulasi:**
1. Pastikan state breaker `weather` = `CLOSED` melalui `GET /health`.
2. Hentikan service: `docker stop ww-weather-service`.
3. Panggil `GET /api/weather/current?city=Padang&lat=-0.9471&lon=100.4172` melalui API Gateway sebanyak 4 kali.
4. Periksa `GET /health` dan `GET /health/stats`.
5. Nyalakan kembali service: `docker start ww-weather-service`, tunggu service sehat dan cooldown breaker 15 detik.
6. Panggil endpoint yang sama dan periksa state breaker.

**Hasil aktual:**

| Request | Kondisi | Status | Waktu respons | Pesan |
|---|---|---|---|---|
| #1 | weather-service DOWN | **502** | 9183 ms | `Gagal menghubungi weather-service` |
| #2 | weather-service DOWN | **502** | 8054 ms | `Gagal menghubungi weather-service` |
| #3 | weather-service DOWN | **502** | 8011 ms | `Gagal menghubungi weather-service` |
| #4 | setelah 3 kegagalan | **503** | **3 ms** | `Layanan weather sedang tidak tersedia (Circuit Breaker OPEN)` |

- `GET /health` setelah kegagalan: `"breakers": { "weather": "OPEN", "subscription": "CLOSED" }`.
- `GET /health/stats`: `failed_requests: 4`, `retries: 3`, `circuit_open_rejects: 1`.
- Setelah weather-service dinyalakan kembali dan cooldown 15 detik terlewati (dihitung dari kegagalan terakhir), request berikutnya menghasilkan **200 OK dalam 895 ms** dan breaker kembali **`CLOSED`** (failures = 0).

**Kesimpulan simulasi B:** circuit breaker **bekerja** — setelah 3 kegagalan, request berikutnya langsung ditolak 503 dalam 3 ms tanpa mengganggu upstream. Setelah service pulih dan cooldown lewat, breaker menutup kembali dan trafik normal dilanjutkan.

**Catatan:** Kegagalan upstream terdeteksi memakan 8–9 detik per request (timeout 6 detik × 2 percobaan + backoff 300 ms) karena container yang berhenti tidak langsung menolak koneksi dari sisi gateway. Ini perlu diperhatikan untuk pengalaman pengguna saat gangguan.

### 3.3 Simulasi C — Event asynchronous (tercakup pada E2E)

Pada langkah 8–9 E2E, event `weather.updated` dipublikasikan ke RabbitMQ dan diproses consumer hingga notifikasi tersedia dalam **±13 ms** setelah refresh selesai. Ini membuktikan komunikasi asynchronous berjalan dan tidak memblokir respons HTTP refresh.

---

## 4. Temuan Tambahan & Rekomendasi (Belum Diperbaiki)

Pengujian ini juga mencatat beberapa temuan performa/kegagalan yang tidak mengubah fitur utama, namun sebaiknya diperbaiki setelah UAS:

1. **Belum ada cache-first di weather-service** — setiap `/weather/current` dan `/weather/search` tetap memanggil Open-Meteo (±0,75–1,3 detik per request). Cache di MongoDB baru dipakai saat API gagal. Rekomendasi: cache-first dengan TTL + manual refresh tetap memaksa fetch baru.
2. **Blocking call di FastAPI** — `time.sleep` pada retry dan `pika.BlockingConnection` sinkron di handler async dapat membekukan event loop (terukur probe `/health` tertunda 500 ms pada simulasi A).
3. **Ketidakselarasan timeout/retry** — timeout gateway 6 detik vs budget retry weather-service hingga ±16,5 detik; route `POST /api/weather/refresh` juga masih di-retry oleh gateway sehingga berisiko event/notifikasi ganda saat timeout.
4. **Subscription service memakai `php artisan serve`** — PHP built-in server berjalan single-threaded (tanpa `PHP_CLI_SERVER_WORKERS`). Pada uji beban terpisah, 4 login concurrent selesai bertahap hingga ±720 ms (satu login ±190 ms).
5. **Consumer notifikasi** — query `LIKE '%keyword%'` belum memakai index dan insert notifikasi dilakukan per subscriber (N+1), berpotensi lambat jika subscriber banyak.

Rekomendasi di atas **tidak diubah** dalam pengerjaan dokumen ini; source code aplikasi tidak dimodifikasi.

---

## 5. Cara Mengulang Pengujian

### 5.1 Menjalankan aplikasi

```bash
# 1. Siapkan environment
cp .env.example .env
# ganti semua placeholder CHANGE_ME dengan kredensial Anda sendiri
cp subscription-service/.env.example subscription-service/.env

# 2. Jalankan seluruh komponen
docker compose up --build -d

# 3. Jalankan migrasi database (jika volume MySQL masih kosong)
docker compose exec subscription-service php artisan migrate --force

# 4. Cek kesehatan
curl http://localhost:8000/health
```

### 5.2 End-to-end via Postman

1. Import `docs/api-collection.json` ke Postman.
2. Jalankan request **Login** (atau **Register** terlebih dahulu); token JWT otomatis tersimpan ke variable `token`.
3. Jalankan **Simpan Favorit / Langganan** dengan `is_subscribed: true` (catat variable `favorite_id`).
4. Jalankan **Manual Refresh Cuaca** untuk lokasi yang sama (misal `city=Padang&lat=-0.9471&lon=100.4172`).
5. Jalankan **Daftar Notifikasi**; notifikasi untuk lokasi tersebut akan muncul.
6. Jalankan **Tandai Notifikasi Dibaca**, **Toggle Langganan**, dan **Hapus Favorit** untuk memverifikasi fitur lainnya.

### 5.3 End-to-end via curl (ringkas)

```bash
BASE=http://localhost:8000

# Cuaca publik tanpa login
curl "$BASE/api/weather/current?city=Padang&lat=-0.9471&lon=100.4172"

# Registrasi / login
curl -X POST "$BASE/api/auth/register" -H "Content-Type: application/json" \
  -d '{"name":"Demo","email":"demo@example.com","password":"Password123"}'

TOKEN="<token dari respons login/register>"

# Simpan favorite berlangganan
curl -X POST "$BASE/api/favorites" \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"location":"Padang, Indonesia","latitude":-0.9471,"longitude":100.4172,"is_subscribed":true}'

# Manual refresh (memicu weather.updated)
curl -X POST "$BASE/api/weather/refresh?city=Padang&lat=-0.9471&lon=100.4172"

# Notifikasi (tunggu ±1 detik setelah refresh)
curl "$BASE/api/notifications" -H "Authorization: Bearer $TOKEN"
```

### 5.4 Simulasi kegagalan service

```bash
# Hentikan weather-service
docker stop ww-weather-service

# Panggil 4x melalui gateway: 3x 502, lalu 503 (Circuit Breaker OPEN)
curl -i "$BASE/api/weather/current?city=Padang&lat=-0.9471&lon=100.4172"
curl "$BASE/health"   # breaker weather = OPEN

# Pulihkan dan tunggu > 15 detik sejak kegagalan terakhir
docker start ww-weather-service
sleep 16
curl "$BASE/api/weather/current?city=Padang&lat=-0.9471&lon=100.4172"  # 200, breaker CLOSED
```

---

## 6. Pembersihan Data Uji & Status Akhir

- Akun uji `e2e_<timestamp>@example.com` beserta favorite/notifikasinya dihapus dari MySQL (cascade). Data baseline tetap: `users = 6`, `favorites = 1`, `notifications = 0` setelah pengujian.
- Container sementara simulasi kegagalan (`ww-weather-failtest`) dihapus; dokumen cache uji "Solok, Indonesia" dihapus dari MongoDB.
- Seluruh container utama kembali berstatus **Up/healthy**, circuit breaker gateway `weather: CLOSED` dan `subscription: CLOSED`.
- Tidak ada source code aplikasi yang diubah selama pengujian.

**Kesimpulan:** seluruh Functional Requirement Group C dan Technical Requirement 4, 5, 6, 8 (E2E + simulasi kegagalan) yang diuji **terpenuhi dan terdokumentasi**.
