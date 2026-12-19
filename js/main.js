import { map, drawSource } from './map.js';
import { stationsLayer, stationsSource, clusterSource } from './stations.js';
import { updateWindFromAemet } from './aemetService.js';
import { popupOverlay, showPopup, hidePopup } from './popup.js';
import Draw from 'ol/interaction/Draw.js';
import Select from 'ol/interaction/Select.js';
import { singleClick } from 'ol/events/condition.js';
import * as turf from '@turf/turf';

const REFRESH_INTERVAL_MS = 10 * 60 * 1000; // 10 minutos (AEMET actualiza observaciones periódicamente)
const timeFormatter = new Intl.DateTimeFormat('en-GB', {
    dateStyle: 'short',
    timeStyle: 'short'
});

// Añadir capas y overlays
map.addLayer(stationsLayer);
map.addOverlay(popupOverlay);

// Panel de alertas
const alertStatus = document.getElementById('alert-status');
const lastUpdatedEl = document.getElementById('last-updated');
const zoneStatus = document.getElementById('zone-status');
const alertWarning = document.getElementById('alert-warning');
const drawBtn = document.getElementById('draw-btn');
const refreshBtn = document.getElementById('refresh-btn');

let refreshTimer = null;
let isLoading = false;
let lastLoadMeta = null;
let lastError = null;

// Interacciones de selección
const selectClick = new Select({
    condition: singleClick,
    layers: [stationsLayer],
    style: null,
});
map.addInteraction(selectClick);

selectClick.on('select', function(event) {
    const selectedFeatures = event.selected;
    if (selectedFeatures.length > 0) {
        const feature = selectedFeatures[0];
        const originalFeatures = feature.get('features');
        const stationFeature = originalFeatures ? originalFeatures[0] : feature;
        const stationData = stationFeature.getProperties();
        const coordinate = feature.getGeometry().getCoordinates();
        showPopup(stationData, coordinate);
    } else {
        hidePopup();
    }
});

function formatIsoTime(isoString) {
    if (!isoString) return null;
    const date = new Date(isoString);
    return Number.isNaN(date.getTime()) ? null : timeFormatter.format(date);
}

// Update side panel status
function updatePanelStatus() {
    if (isLoading) {
        alertStatus.classList.remove('alert-status--error');
        alertStatus.textContent = 'Status: Fetching data from AEMET OpenData...';
    } else if (lastError) {
        alertStatus.classList.add('alert-status--error');
        alertStatus.textContent = `Error: ${lastError}`;
    } else if (lastLoadMeta) {
        alertStatus.classList.remove('alert-status--error');
        alertStatus.textContent =
            `Status: ${lastLoadMeta.withWindSpeed}/${lastLoadMeta.totalStations} stations reporting wind data`;
        const obsTime = formatIsoTime(lastLoadMeta.latestObservationTime);
        const fetchTime = formatIsoTime(lastLoadMeta.updatedAt);
        const parts = [];
        if (obsTime) parts.push(`Latest obs.: ${obsTime}`);
        if (fetchTime) parts.push(`Fetched: ${fetchTime}${lastLoadMeta.cached ? ' (cached)' : ''}`);
        lastUpdatedEl.textContent = parts.join(' · ');
    } else {
        alertStatus.classList.remove('alert-status--error');
        alertStatus.textContent = 'Status: Loading stations...';
        lastUpdatedEl.textContent = '';
    }

    if (monitoringZone) {
        const polygon4326 = monitoringZone.clone().transform('EPSG:3857', 'EPSG:4326');
        const turfPolygon = turf.polygon([polygon4326.getCoordinates()[0]]);

        const features = stationsSource.getFeatures();
        let count = 0;
        let alertCount = 0;

        features.forEach(f => {
            const coord4326 = f.getGeometry().clone().transform('EPSG:3857', 'EPSG:4326').getCoordinates();
            const turfPoint = turf.point(coord4326);

            if (turf.booleanPointInPolygon(turfPoint, turfPolygon)) {
                count++;
                const speed = f.get('windSpeed');
                if (typeof speed === 'number' && speed >= 50) {
                    alertCount++;
                }
            }
        });

        zoneStatus.textContent = `Monitored zone with ${count} stations (${alertCount} ≥ 50 km/h)`;
        if (alertCount >= 3) {
            alertWarning.style.display = 'block';
            alertWarning.textContent = 'Alert! At least 3 stations have wind ≥ 50 km/h in the monitored zone.';
        } else {
            alertWarning.style.display = 'none';
            alertWarning.textContent = '';
        }
    } else {
        zoneStatus.textContent = 'Monitored zone: none';
        alertWarning.style.display = 'none';
        alertWarning.textContent = '';
    }
}

async function refreshWindData(forceRefresh = false) {
    if (isLoading) return;
    isLoading = true;
    lastError = null;
    refreshBtn.disabled = true;
    updatePanelStatus();

    try {
        lastLoadMeta = await updateWindFromAemet(stationsSource, clusterSource, { forceRefresh });
    } catch (error) {
        lastError = error.message || 'Could not fetch data from AEMET.';
        console.error('[windAlert]', error);
    } finally {
        isLoading = false;
        refreshBtn.disabled = false;
        updatePanelStatus();
    }
}

function startAutoRefresh() {
    refreshWindData(false);
    if (refreshTimer) {
        clearInterval(refreshTimer);
    }
    refreshTimer = setInterval(() => {
        refreshWindData(false);
    }, REFRESH_INTERVAL_MS);
}

stationsSource.once('featuresloadend', startAutoRefresh);
if (stationsSource.getFeatures().length > 0) {
    startAutoRefresh();
}

// Dibujo de zona de monitoreo
let drawInteraction = null;
let monitoringZone = null;

function activateDrawInteraction() {
    if (drawInteraction) {
        map.removeInteraction(drawInteraction);
    }
    drawSource.clear();
    monitoringZone = null;
    updatePanelStatus();

    drawInteraction = new Draw({
        source: drawSource,
        type: 'Polygon',
    });
    map.addInteraction(drawInteraction);

    drawInteraction.on('drawend', function(event) {
        monitoringZone = event.feature.getGeometry();
        map.removeInteraction(drawInteraction);
        drawInteraction = null;
        updatePanelStatus();
    });
}

// Eventos de botones
drawBtn.onclick = activateDrawInteraction;
refreshBtn.onclick = () => refreshWindData(true);

// Inicializar panel al cargar
updatePanelStatus();
