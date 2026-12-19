const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

// Cargar variables de .env si existe (Node 20.12+ / 24)
const envPath = path.join(__dirname, '.env');
if (fs.existsSync(envPath) && typeof process.loadEnvFile === 'function') {
    process.loadEnvFile(envPath);
}

const PORT = Number(process.env.PORT) || 3000;
const DIST_DIR = path.join(__dirname, 'dist');
const AEMET_OBSERVATIONS_URL = 'https://opendata.aemet.es/opendata/api/observacion/convencional/todas';
const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutos para respetar límites de AEMET
const MIN_REFRESH_INTERVAL_MS = 30 * 1000; // Evita refrescos manuales abusivos

const MIME_TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.geojson': 'application/geo+json; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon',
    '.map': 'application/json; charset=utf-8'
};

let cache = {
    timestamp: 0,
    payload: null
};

function sendJson(res, statusCode, data) {
    res.writeHead(statusCode, {
        'Content-Type': 'application/json; charset=utf-8',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store'
    });
    res.end(JSON.stringify(data));
}

function toKmh(valueMs) {
    if (typeof valueMs !== 'number' || Number.isNaN(valueMs)) {
        return null;
    }
    return Math.round(valueMs * 3.6 * 100) / 100;
}

function normalizeIdema(id) {
    return String(id || '').trim().toUpperCase();
}

function indexLatestObservations(rawRows) {
    const observations = {};
    let latestTimestamp = null;

    for (const row of rawRows) {
        const idema = normalizeIdema(row.idema);
        if (!idema) continue;

        const fint = row.fint || null;
        const fintMs = fint ? Date.parse(fint) : 0;
        const existing = observations[idema];

        if (existing && existing._fintMs > fintMs) {
            continue;
        }

        const windSpeedKmh = toKmh(row.vv);
        const maxGustKmh = toKmh(row.vmax);
        const windDirDeg = typeof row.dv === 'number' && !Number.isNaN(row.dv) ? row.dv : null;

        observations[idema] = {
            idema,
            nombre: row.ubi || null,
            fecha: fint,
            windSpeedKmh,
            maxGustKmh,
            windDirDeg,
            _fintMs: fintMs
        };

        if (fintMs && (!latestTimestamp || fintMs > latestTimestamp.ms)) {
            latestTimestamp = { ms: fintMs, iso: fint };
        }
    }

    for (const key of Object.keys(observations)) {
        delete observations[key]._fintMs;
    }

    return {
        observations,
        latestObservationTime: latestTimestamp ? latestTimestamp.iso : null
    };
}

async function decodeAemetResponse(response) {
    const buffer = await response.arrayBuffer();
    const contentType = response.headers.get('content-type') || '';
    const isUtf8 = /utf-?8/i.test(contentType);
    const decoder = new TextDecoder(isUtf8 ? 'utf-8' : 'iso-8859-15');
    return JSON.parse(decoder.decode(buffer));
}

async function fetchAemetObservations(apiKey) {
    // Paso 1: solicitar la URL temporal de datos a AEMET OpenData
    const metaResponse = await fetch(AEMET_OBSERVATIONS_URL, {
        headers: {
            Accept: 'application/json',
            api_key: apiKey
        },
        signal: AbortSignal.timeout(15000)
    });

    if (metaResponse.status === 401 || metaResponse.status === 403) {
        const err = new Error('The AEMET API key is invalid or unauthorized.');
        err.statusCode = 401;
        throw err;
    }

    if (metaResponse.status === 429) {
        const err = new Error('AEMET rate limit reached. Please try again in a few minutes.');
        err.statusCode = 429;
        throw err;
    }

    if (!metaResponse.ok) {
        const err = new Error(`Error querying AEMET OpenData (HTTP ${metaResponse.status}).`);
        err.statusCode = 502;
        throw err;
    }

    const meta = await metaResponse.json();
    if (meta.estado !== 200 || !meta.datos) {
        const err = new Error(meta.descripcion || 'AEMET did not return a valid data URL.');
        err.statusCode = 502;
        throw err;
    }

    // Step 2: download the JSON file from the temporary URL returned in "datos"
    const dataResponse = await fetch(meta.datos, {
        signal: AbortSignal.timeout(20000)
    });

    if (!dataResponse.ok) {
        const err = new Error(`Could not download AEMET data file (HTTP ${dataResponse.status}).`);
        err.statusCode = 502;
        throw err;
    }

    const rawRows = await decodeAemetResponse(dataResponse);
    if (!Array.isArray(rawRows)) {
        const err = new Error('Unexpected format in AEMET observation data.');
        err.statusCode = 502;
        throw err;
    }

    const { observations, latestObservationTime } = indexLatestObservations(rawRows);
    return {
        source: 'AEMET OpenData (observacion/convencional/todas)',
        updatedAt: new Date().toISOString(),
        latestObservationTime,
        stationCount: Object.keys(observations).length,
        observations
    };
}

async function handleObservations(req, res, urlObj) {
    const apiKey = (process.env.AEMET_API_KEY || '').trim();
    if (!apiKey) {
        sendJson(res, 503, {
            error: 'Missing AEMET_API_KEY. Create a .env file from .env.example and add your AEMET OpenData key.'
        });
        return;
    }

    const now = Date.now();
    const forceRefresh = urlObj.searchParams.get('refresh') === '1';
    const cacheAge = now - cache.timestamp;

    if (cache.payload && (!forceRefresh ? cacheAge < CACHE_TTL_MS : cacheAge < MIN_REFRESH_INTERVAL_MS)) {
        sendJson(res, 200, {
            ...cache.payload,
            cached: true
        });
        return;
    }

    try {
        const payload = await fetchAemetObservations(apiKey);
        cache = {
            timestamp: now,
            payload
        };
        sendJson(res, 200, {
            ...payload,
            cached: false
        });
    } catch (error) {
        console.error('[AEMET]', error.message);
        const statusCode = error.statusCode || 500;
        sendJson(res, statusCode, {
            error: error.message || 'Internal error fetching AEMET data.'
        });
    }
}

function serveStatic(req, res, urlObj) {
    const requestPath = urlObj.pathname === '/' ? '/index.html' : urlObj.pathname;
    const safePath = path.normalize(requestPath).replace(/^(\.\.(\/|\\|$))+/, '');
    const filePath = path.join(DIST_DIR, safePath);

    if (!filePath.startsWith(DIST_DIR)) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
    }

    fs.stat(filePath, (err, stats) => {
        if (err || !stats.isFile()) {
            sendJson(res, 404, {
                error: 'Resource not found. If you have not built the project yet, run: npm run build'
            });
            return;
        }

        const ext = path.extname(filePath).toLowerCase();
        res.writeHead(200, {
            'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
            'X-Content-Type-Options': 'nosniff'
        });
        fs.createReadStream(filePath).pipe(res);
    });
}

const server = http.createServer((req, res) => {
    const urlObj = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

    if (req.method === 'GET' && urlObj.pathname === '/api/aemet/observaciones') {
        handleObservations(req, res, urlObj);
        return;
    }

    if (req.method === 'GET' && urlObj.pathname === '/api/health') {
        sendJson(res, 200, {
            status: 'ok',
            apiKeyConfigured: Boolean((process.env.AEMET_API_KEY || '').trim())
        });
        return;
    }

    if (req.method === 'GET' || req.method === 'HEAD') {
        serveStatic(req, res, urlObj);
        return;
    }

    sendJson(res, 405, { error: 'Method not allowed' });
});

server.listen(PORT, () => {
    const hasKey = Boolean((process.env.AEMET_API_KEY || '').trim());
    console.log(`windAlert server running at http://localhost:${PORT}`);
    if (!hasKey) {
        console.warn('WARNING: AEMET_API_KEY is not configured. Add it to .env before querying live data.');
    }
});
