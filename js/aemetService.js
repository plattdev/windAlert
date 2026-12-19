const OBSERVATIONS_ENDPOINT = '/api/aemet/observaciones';

function normalizeIndicativo(value) {
    return String(value || '').trim().toUpperCase();
}

/**
 * Descarga las últimas observaciones de viento desde el proxy local de AEMET OpenData
 * y actualiza las propiedades de cada estación en el origen vectorial de OpenLayers.
 *
 * @param {import('ol/source/Vector').default} stationsSource
 * @param {import('ol/source/Cluster').default} clusterSource
 * @param {Object} [options]
 * @param {boolean} [options.forceRefresh=false]
 * @returns {Promise<{
 *   totalStations: number,
 *   matchedStations: number,
 *   withWindSpeed: number,
 *   updatedAt: string | null,
 *   latestObservationTime: string | null,
 *   cached: boolean
 * }>}
 */
export async function updateWindFromAemet(stationsSource, clusterSource, { forceRefresh = false } = {}) {
    const url = forceRefresh ? `${OBSERVATIONS_ENDPOINT}?refresh=1` : OBSERVATIONS_ENDPOINT;
    const response = await fetch(url, {
        headers: { Accept: 'application/json' }
    });

    const contentType = response.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
        throw new Error(
            'Local AEMET proxy is not available. Start the app with "npm run serve" (or run "npm run server" in another terminal).'
        );
    }

    const payload = await response.json();
    if (!response.ok) {
        throw new Error(payload.error || `Error fetching AEMET data (HTTP ${response.status}).`);
    }

    const observations = payload.observations || {};
    const features = stationsSource.getFeatures();
    let matchedStations = 0;
    let withWindSpeed = 0;

    features.forEach(feature => {
        const indicativo = normalizeIndicativo(feature.get('INDICATIVO'));
        const obs = observations[indicativo];

        if (obs) {
            matchedStations++;
            const windSpeed = typeof obs.windSpeedKmh === 'number' ? obs.windSpeedKmh : null;
            const maxGust = typeof obs.maxGustKmh === 'number' ? obs.maxGustKmh : null;
            const windDir = typeof obs.windDirDeg === 'number' ? obs.windDirDeg : null;

            if (windSpeed !== null) {
                withWindSpeed++;
            }

            feature.set('windSpeed', windSpeed);
            feature.set('maxGust', maxGust);
            feature.set('windDir', windDir);
            feature.set('observationTime', obs.fecha || null);
        } else {
            feature.set('windSpeed', null);
            feature.set('maxGust', null);
            feature.set('windDir', null);
            feature.set('observationTime', null);
        }
    });

    clusterSource.refresh();

    return {
        totalStations: features.length,
        matchedStations,
        withWindSpeed,
        updatedAt: payload.updatedAt || null,
        latestObservationTime: payload.latestObservationTime || null,
        cached: Boolean(payload.cached)
    };
}
