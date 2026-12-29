const express = require('express');
const cors = require('cors');
const axios = require('axios');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const fs = require('node:fs');
const path = require('node:path');

const app = express();
app.use(cors());
app.use(express.json());

const PORT = process.env.PORT || 8000;
const rootEnvPath = path.resolve(__dirname, '../../.env');
if (typeof process.loadEnvFile === 'function' && fs.existsSync(rootEnvPath)) {
  process.loadEnvFile(rootEnvPath);
}
const JWT_SECRET =
  process.env.JWT_SECRET || 'weatherwatch_super_secret_jwt_key_2026_minimal_32_chars';
const WEATHER_SERVICE_URL = process.env.WEATHER_SERVICE_URL || 'http://weather-service:5000';
const SUBSCRIPTION_SERVICE_URL = process.env.SUBSCRIPTION_SERVICE_URL || 'http://subscription-service:8080';

// --- Structured JSON Logger ---
function log(level, message, meta = {}) {
  console.log(
    JSON.stringify({
      timestamp: new Date().toISOString(),
      level,
      service: 'api-gateway',
      message,
      ...meta,
    })
  );
}

// --- Simple Circuit Breaker State per Service ---
const breakers = {
  weather: { state: 'CLOSED', failures: 0, lastFailure: 0, threshold: 3, cooldownMs: 15000 },
  subscription: { state: 'CLOSED', failures: 0, lastFailure: 0, threshold: 3, cooldownMs: 15000 },
};

const stats = {
  total_requests: 0,
  failed_requests: 0,
  retries: 0,
  circuit_open_rejects: 0,
};

function canCall(serviceKey) {
  const b = breakers[serviceKey];
  if (b.state === 'OPEN') {
    if (Date.now() - b.lastFailure > b.cooldownMs) {
      b.state = 'HALF_OPEN';
      return true;
    }
    return false;
  }
  return true;
}

function recordSuccess(serviceKey) {
  const b = breakers[serviceKey];
  b.failures = 0;
  b.state = 'CLOSED';
}

function recordFailure(serviceKey) {
  const b = breakers[serviceKey];
  b.failures += 1;
  b.lastFailure = Date.now();
  if (b.failures >= b.threshold) {
    b.state = 'OPEN';
    log('WARN', `Circuit breaker OPEN for ${serviceKey}`, { failures: b.failures });
  }
}

// --- Request ID & Logging Middleware ---
app.use((req, res, next) => {
  const requestId = req.headers['x-request-id'] || crypto.randomUUID();
  req.requestId = requestId;
  res.setHeader('X-Request-ID', requestId);
  stats.total_requests += 1;

  const start = Date.now();
  res.on('finish', () => {
    log('INFO', 'HTTP Request', {
      request_id: requestId,
      method: req.method,
      path: req.originalUrl,
      status: res.statusCode,
      duration_ms: Date.now() - start,
    });
  });
  next();
});

// --- JWT Auth Middleware ---
function requireAuth(req, res, next) {
  const authHeader = req.headers.authorization || '';
  const bearerMatch = authHeader.match(/^Bearer\s+(\S+)$/i);
  if (!bearerMatch) {
    return res.status(401).json({ error: 'Token JWT diperlukan' });
  }
  const token = bearerMatch[1];
  try {
    req.user = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] });
    next();
  } catch (err) {
    return res.status(401).json({ error: 'Token JWT tidak valid atau kedaluwarsa' });
  }
}

// --- Proxy Helper with Timeout, Retry & Circuit Breaker ---
async function forwardRequest(serviceKey, targetUrl, req, res, retries = 1, timeoutMs = 6000) {
  if (!canCall(serviceKey)) {
    stats.circuit_open_rejects += 1;
    stats.failed_requests += 1;
    return res.status(503).json({
      error: `Layanan ${serviceKey} sedang tidak tersedia (Circuit Breaker OPEN)`,
      request_id: req.requestId,
    });
  }

  const headers = {
    'X-Request-ID': req.requestId,
    'Content-Type': 'application/json',
  };
  const authorization = req.get('Authorization');
  if (authorization) {
    headers.Authorization = authorization;
  }

  let lastError;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const response = await axios({
        method: req.method,
        url: targetUrl,
        params: req.query,
        data: ['POST', 'PUT', 'PATCH'].includes(req.method) ? req.body : undefined,
        headers,
        timeout: timeoutMs,
        validateStatus: () => true,
      });

      if (response.status >= 500) {
        throw new Error(`Upstream ${serviceKey} returned HTTP ${response.status}`);
      }

      recordSuccess(serviceKey);
      return res.status(response.status).json(response.data);
    } catch (err) {
      lastError = err;
      log('WARN', `Upstream call failed (${serviceKey})`, {
        request_id: req.requestId,
        targetUrl,
        attempt: attempt + 1,
        error: err.message,
      });
      if (attempt < retries) {
        stats.retries += 1;
        await new Promise((r) => setTimeout(r, 300 * (attempt + 1)));
      }
    }
  }

  recordFailure(serviceKey);
  stats.failed_requests += 1;
  return res.status(502).json({
    error: `Gagal menghubungi ${serviceKey}-service`,
    detail: lastError?.message,
    request_id: req.requestId,
  });
}

// --- Health & Observability ---
app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    service: 'api-gateway',
    breakers: {
      weather: breakers.weather.state,
      subscription: breakers.subscription.state,
    },
  });
});

app.get('/health/stats', (req, res) => {
  res.json({
    service: 'api-gateway',
    stats,
    breakers,
  });
});

// --- Public Weather Routes ---
app.get('/api/weather/search', (req, res) =>
  forwardRequest('weather', `${WEATHER_SERVICE_URL}/weather/search`, req, res)
);
app.get('/api/weather/current', (req, res) =>
  forwardRequest('weather', `${WEATHER_SERVICE_URL}/weather/current`, req, res)
);
app.post('/api/weather/refresh', (req, res) =>
  forwardRequest('weather', `${WEATHER_SERVICE_URL}/weather/refresh`, req, res)
);

// --- Public Auth Routes ---
app.post('/api/auth/register', (req, res) =>
  forwardRequest('subscription', `${SUBSCRIPTION_SERVICE_URL}/api/register`, req, res, 0)
);
app.post('/api/auth/login', (req, res) =>
  forwardRequest('subscription', `${SUBSCRIPTION_SERVICE_URL}/api/login`, req, res, 0)
);

// --- Protected Subscription & Notification Routes (JWT Required) ---
app.get('/api/favorites', requireAuth, (req, res) =>
  forwardRequest('subscription', `${SUBSCRIPTION_SERVICE_URL}/api/favorites`, req, res)
);
app.post('/api/favorites', requireAuth, (req, res) =>
  forwardRequest('subscription', `${SUBSCRIPTION_SERVICE_URL}/api/favorites`, req, res, 0)
);
app.patch('/api/favorites/:id/toggle', requireAuth, (req, res) =>
  forwardRequest('subscription', `${SUBSCRIPTION_SERVICE_URL}/api/favorites/${req.params.id}/toggle`, req, res, 0)
);
app.delete('/api/favorites/:id', requireAuth, (req, res) =>
  forwardRequest('subscription', `${SUBSCRIPTION_SERVICE_URL}/api/favorites/${req.params.id}`, req, res, 0)
);

app.get('/api/notifications', requireAuth, (req, res) =>
  forwardRequest('subscription', `${SUBSCRIPTION_SERVICE_URL}/api/notifications`, req, res)
);
app.patch('/api/notifications/:id/read', requireAuth, (req, res) =>
  forwardRequest('subscription', `${SUBSCRIPTION_SERVICE_URL}/api/notifications/${req.params.id}/read`, req, res, 0)
);

app.listen(PORT, () => {
  log('INFO', `API Gateway running on port ${PORT}`);
});
