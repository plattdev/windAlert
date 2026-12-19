import Overlay from 'ol/Overlay.js';

// Obtén el popup, su contenido y los elementos de cierre
const container = document.getElementById('popup');
const content = document.getElementById('popup-content');
const closer = document.getElementById('popup-closer');

const dateFormatter = new Intl.DateTimeFormat('en-GB', {
    dateStyle: 'short',
    timeStyle: 'short'
});

const CARDINALS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];

function formatWindDirection(degrees) {
    if (typeof degrees !== 'number' || Number.isNaN(degrees)) {
        return null;
    }
    const normalized = ((degrees % 360) + 360) % 360;
    const index = Math.round(normalized / 45) % 8;
    return `${Math.round(normalized)}° (${CARDINALS[index]})`;
}

function formatTimestamp(isoString) {
    if (!isoString) return null;
    const date = new Date(isoString);
    if (Number.isNaN(date.getTime())) return null;
    return dateFormatter.format(date);
}

function appendDetailRow(parent, label, value) {
    const row = document.createElement('div');
    row.className = 'popup-row';
    const labelEl = document.createElement('span');
    labelEl.className = 'popup-label';
    labelEl.textContent = `${label}: `;
    const valueEl = document.createElement('span');
    valueEl.textContent = value;
    row.append(labelEl, valueEl);
    parent.appendChild(row);
}

// Crea un Overlay de OpenLayers para el popup
const popupOverlay = new Overlay({
    element: container,
    autoPan: {
        animation: {
            duration: 250,
        },
    },
});

// Agrega un controlador de clic al botón de cierre para ocultar el popup
closer.onclick = function() {
    popupOverlay.setPosition(undefined);
    closer.blur();
    return false;
};

/**
 * Displays the popup with real observation data for an AEMET station.
 * Uses DOM nodes / textContent to avoid HTML injection from external data.
 *
 * @param {Object} station - Station properties.
 * @param {import('ol/coordinate').Coordinate} coordinate - Map coordinate.
 */
function showPopup(station, coordinate) {
    content.replaceChildren();

    const title = document.createElement('strong');
    title.className = 'popup-title';
    title.textContent = station.NOMBRE || 'Unnamed station';
    content.appendChild(title);

    if (station.INDICATIVO) {
        appendDetailRow(content, 'Station ID', String(station.INDICATIVO));
    }

    const windSpeedText = typeof station.windSpeed === 'number' && !Number.isNaN(station.windSpeed)
        ? `${station.windSpeed.toFixed(1)} km/h`
        : 'No data';
    appendDetailRow(content, 'Mean wind', windSpeedText);

    if (typeof station.maxGust === 'number' && !Number.isNaN(station.maxGust)) {
        appendDetailRow(content, 'Max gust', `${station.maxGust.toFixed(1)} km/h`);
    }

    const directionText = formatWindDirection(station.windDir);
    if (directionText) {
        appendDetailRow(content, 'Direction', directionText);
    }

    const obsTimeText = formatTimestamp(station.observationTime);
    if (obsTimeText) {
        appendDetailRow(content, 'Observed', obsTimeText);
    }

    popupOverlay.setPosition(coordinate);
}

/**
 * Función para ocultar el popup.
 */
function hidePopup() {
    popupOverlay.setPosition(undefined);
}

// Exporta el overlay del popup y las funciones
export { popupOverlay, showPopup, hidePopup };
