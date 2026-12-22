import json
import logging
import os
import sys
import time
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

import httpx
import pika
from fastapi import FastAPI, HTTPException, Query, Request
from motor.motor_asyncio import AsyncIOMotorClient

# --- Structured JSON Logging ---
class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        log_record = {
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "level": record.levelname,
            "service": "weather-service",
            "message": record.getMessage(),
        }
        if hasattr(record, "extra_data") and isinstance(record.extra_data, dict):
            log_record.update(record.extra_data)
        return json.dumps(log_record)

logger = logging.getLogger("weather-service")
logger.setLevel(logging.INFO)
handler = logging.StreamHandler(sys.stdout)
handler.setFormatter(JsonFormatter())
logger.handlers = [handler]

# --- Env Config ---
MONGO_USER = os.getenv("MONGO_INITDB_ROOT_USERNAME", "weather_user")
MONGO_PASS = os.getenv("MONGO_INITDB_ROOT_PASSWORD", "weather_secret_password")
MONGO_DB = os.getenv("MONGO_DB", "weather_db")
MONGO_HOST = os.getenv("MONGO_HOST", "mongodb")
MONGO_PORT = os.getenv("MONGO_PORT", "27017")
MONGO_URI = f"mongodb://{MONGO_USER}:{MONGO_PASS}@{MONGO_HOST}:{MONGO_PORT}/{MONGO_DB}?authSource=admin"

RABBITMQ_USER = os.getenv("RABBITMQ_DEFAULT_USER", "rabbit_user")
RABBITMQ_PASS = os.getenv("RABBITMQ_DEFAULT_PASS", "rabbit_secret_password")
RABBITMQ_HOST = os.getenv("RABBITMQ_HOST", "rabbitmq")
RABBITMQ_PORT = int(os.getenv("RABBITMQ_PORT", "5672"))

GEO_URL = os.getenv("OPEN_METEO_GEO_URL", "https://geocoding-api.open-meteo.com/v1/search")
FORECAST_URL = os.getenv("OPEN_METEO_FORECAST_URL", "https://api.open-meteo.com/v1/forecast")

app = FastAPI(title="Weather Service", version="1.0.0")
mongo_client: Optional[AsyncIOMotorClient] = None
db = None

# Pemetaan kode cuaca WMO (Open-Meteo) ke Bahasa Indonesia
WMO_CODES = {
    0: "Cerah",
    1: "Cerah berawan",
    2: "Berawan sebagian",
    3: "Mendung",
    45: "Berkabut",
    48: "Kabut tebal",
    51: "Gerimis ringan",
    53: "Gerimis sedang",
    55: "Gerimis lebat",
    61: "Hujan ringan",
    63: "Hujan sedang",
    65: "Hujan lebat",
    80: "Hujan lokal ringan",
    81: "Hujan lokal sedang",
    82: "Hujan lokal lebat",
    95: "Badai petir",
}

@app.on_event("startup")
async def startup_event():
    global mongo_client, db
    mongo_client = AsyncIOMotorClient(MONGO_URI)
    db = mongo_client[MONGO_DB]
    await db.weather_cache.create_index("location_key", unique=True)
    logger.info("Weather Service started and connected to MongoDB")

@app.on_event("shutdown")
async def shutdown_event():
    if mongo_client:
        mongo_client.close()

# --- Middleware untuk Request ID ---
@app.middleware("http")
async def add_request_id(request: Request, call_next):
    request_id = request.headers.get("X-Request-ID", str(uuid.uuid4()))
    request.state.request_id = request_id
    response = await call_next(request)
    response.headers["X-Request-ID"] = request_id
    return response

# --- Resilience: HTTP GET dengan Timeout & Retry ---
async def fetch_with_retry(url: str, params: dict, request_id: str, retries: int = 2, timeout: float = 5.0):
    last_error = None
    for attempt in range(1, retries + 2):
        try:
            async with httpx.AsyncClient(timeout=timeout) as client:
                res = await client.get(url, params=params)
                res.raise_for_status()
                return res.json()
        except Exception as exc:
            last_error = exc
            logger.warning(
                "External API attempt failed",
                extra={"extra_data": {"request_id": request_id, "url": url, "attempt": attempt, "error": str(exc)}},
            )
            if attempt <= retries:
                time.sleep(0.5 * attempt)
    raise last_error

# --- Publish Event Asynchronous ke RabbitMQ ---
def publish_weather_updated(payload: Dict[str, Any], request_id: str):
    try:
        credentials = pika.PlainCredentials(RABBITMQ_USER, RABBITMQ_PASS)
        parameters = pika.ConnectionParameters(host=RABBITMQ_HOST, port=RABBITMQ_PORT, credentials=credentials, heartbeat=30)
        connection = pika.BlockingConnection(parameters)
        channel = connection.channel()
        channel.exchange_declare(exchange="weather.events", exchange_type="topic", durable=True)
        channel.basic_publish(
            exchange="weather.events",
            routing_key="weather.updated",
            body=json.dumps(payload),
            properties=pika.BasicProperties(delivery_mode=2, content_type="application/json"),
        )
        connection.close()
        logger.info(
            "Published weather.updated event",
            extra={"extra_data": {"request_id": request_id, "location": payload.get("location")}},
        )
    except Exception as exc:
        logger.error(
            "Failed to publish event to RabbitMQ",
            extra={"extra_data": {"request_id": request_id, "error": str(exc)}},
        )

@app.get("/health")
async def health():
    return {"status": "ok", "service": "weather-service"}

@app.get("/weather/search")
async def search_locations(request: Request, q: str = Query(..., min_length=2)):
    req_id = request.state.request_id
    try:
        data = await fetch_with_retry(
            GEO_URL,
            {"name": q, "count": 5, "language": "id", "format": "json"},
            request_id=req_id,
        )
        results = data.get("results", [])
        return {
            "query": q,
            "results": [
                {
                    "name": item.get("name"),
                    "admin1": item.get("admin1"),
                    "country": item.get("country"),
                    "latitude": item.get("latitude"),
                    "longitude": item.get("longitude"),
                }
                for item in results
            ],
        }
    except Exception as exc:
        logger.error("Geocoding API failed", extra={"extra_data": {"request_id": req_id, "error": str(exc)}})
        raise HTTPException(status_code=503, detail="Layanan pencarian lokasi sedang tidak tersedia")

async def _get_weather_for_coords(location_name: str, lat: float, lon: float, req_id: str, publish_event: bool = False):
    location_key = f"{location_name.lower().strip()}:{round(lat, 2)}:{round(lon, 2)}"
    try:
        data = await fetch_with_retry(
            FORECAST_URL,
            {
                "latitude": lat,
                "longitude": lon,
                "current": "temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m",
                "daily": "temperature_2m_max,temperature_2m_min,weather_code,precipitation_probability_max",
                "timezone": "Asia/Jakarta",
                "forecast_days": 5,
            },
            request_id=req_id,
        )
        current = data.get("current", {})
        daily = data.get("daily", {})
        wmo = current.get("weather_code", 0)
        now_iso = datetime.now(timezone.utc).isoformat()

        forecast_list: List[Dict[str, Any]] = []
        dates = daily.get("time", [])
        for i in range(len(dates)):
            d_code = daily.get("weather_code", [0])[i]
            forecast_list.append({
                "date": dates[i],
                "temp_max": daily.get("temperature_2m_max", [None])[i],
                "temp_min": daily.get("temperature_2m_min", [None])[i],
                "condition": WMO_CODES.get(d_code, "Berawan"),
                "rain_probability": daily.get("precipitation_probability_max", [0])[i],
            })

        weather_doc = {
            "location_key": location_key,
            "location": location_name,
            "latitude": lat,
            "longitude": lon,
            "temperature": current.get("temperature_2m"),
            "humidity": current.get("relative_humidity_2m"),
            "wind_speed": current.get("wind_speed_10m"),
            "condition": WMO_CODES.get(wmo, "Berawan"),
            "forecast": forecast_list,
            "updated_at": now_iso,
            "is_stale": False,
        }

        await db.weather_cache.update_one(
            {"location_key": location_key},
            {"$set": weather_doc},
            upsert=True,
        )

        if publish_event:
            publish_weather_updated(
                {
                    "event": "weather.updated",
                    "location": location_name,
                    "temperature": weather_doc["temperature"],
                    "humidity": weather_doc["humidity"],
                    "condition": weather_doc["condition"],
                    "updated_at": now_iso,
                },
                request_id=req_id,
            )

        return weather_doc

    except Exception as exc:
        logger.error(
            "Open-Meteo forecast failed, attempting cache fallback",
            extra={"extra_data": {"request_id": req_id, "location": location_name, "error": str(exc)}},
        )
        cached = await db.weather_cache.find_one({"location_key": location_key}, {"_id": 0})
        if cached:
            cached["is_stale"] = True
            return cached
        raise HTTPException(
            status_code=503,
            detail="External API cuaca gagal dan belum ada data tersimpan untuk lokasi ini",
        )

@app.get("/weather/current")
async def get_current_weather(
    request: Request,
    city: str = Query("Padang", min_length=2),
    lat: Optional[float] = None,
    lon: Optional[float] = None,
):
    req_id = request.state.request_id
    if lat is None or lon is None:
        # Cari koordinat kota dulu
        try:
            geo = await fetch_with_retry(GEO_URL, {"name": city, "count": 1, "language": "id"}, request_id=req_id)
            results = geo.get("results", [])
            if not results:
                raise HTTPException(status_code=404, detail=f"Lokasi '{city}' tidak ditemukan")
            lat = results[0]["latitude"]
            lon = results[0]["longitude"]
            city = f"{results[0]['name']}, {results[0].get('country', '')}".strip(", ")
        except HTTPException:
            raise
        except Exception:
            # Fallback cari dari cache berdasarkan nama kota jika geocoding ikut gagal
            cached = await db.weather_cache.find_one(
                {"location": {"$regex": city, "$options": "i"}}, {"_id": 0}
            )
            if cached:
                cached["is_stale"] = True
                return cached
            raise HTTPException(status_code=503, detail="Gagal mengambil koordinat lokasi")

    return await _get_weather_for_coords(city, lat, lon, req_id, publish_event=False)

@app.post("/weather/refresh")
async def manual_refresh_weather(
    request: Request,
    city: str = Query("Padang", min_length=2),
    lat: Optional[float] = None,
    lon: Optional[float] = None,
):
    req_id = request.state.request_id
    if lat is None or lon is None:
        geo = await fetch_with_retry(GEO_URL, {"name": city, "count": 1, "language": "id"}, request_id=req_id)
        results = geo.get("results", [])
        if not results:
            raise HTTPException(status_code=404, detail=f"Lokasi '{city}' tidak ditemukan")
        lat = results[0]["latitude"]
        lon = results[0]["longitude"]
        city = f"{results[0]['name']}, {results[0].get('country', '')}".strip(", ")

    # publish_event=True agar memicu weather.updated di RabbitMQ
    return await _get_weather_for_coords(city, lat, lon, req_id, publish_event=True)
