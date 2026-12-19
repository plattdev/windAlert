const AEMET_OBSERVATIONS_URL = 'https://opendata.aemet.es/opendata/api/observacion/convencional/todas';
const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes
const MIN_REFRESH_INTERVAL_MS = 30 * 1000; // 30 seconds

let cache = {
    timestamp: 0,
    payload: null
};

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

        observations[idema] = {
            idema,
            nombre: row.ubi || null,
            fecha: fint,
            windSpeedKmh: toKmh(row.vv),
            maxGustKmh: toKmh(row.vmax),
            windDirDeg: typeof row.dv === 'number' && !Number.isNaN(row.dv) ? row.dv : null,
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

module.exports = async function handler(req, res) {
    if (req.method !== 'GET') {
        res.status(405).json({ error: 'Method not allowed' });
        return;
    }

    const apiKey = (process.env.AEMET_API_KEY || '').trim();
    if (!apiKey) {
        res.status(503).json({
            error: 'Missing AEMET_API_KEY environment variable in Vercel.'
        });
        return;
    }

    const now = Date.now();
    const forceRefresh = req.query && req.query.refresh === '1';
    const cacheAge = now - cache.timestamp;

    if (cache.payload && (!forceRefresh ? cacheAge < CACHE_TTL_MS : cacheAge < MIN_REFRESH_INTERVAL_MS)) {
        res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=60');
        res.status(200).json({ ...cache.payload, cached: true });
        return;
    }

    try {
        const payload = await fetchAemetObservations(apiKey);
        cache = { timestamp: now, payload };
        res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=60');
        res.status(200).json({ ...payload, cached: false });
    } catch (error) {
        console.error('[AEMET]', error.message);
        res.status(error.statusCode || 500).json({
            error: error.message || 'Internal error fetching AEMET data.'
        });
    }
};
