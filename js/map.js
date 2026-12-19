import Map from 'ol/Map.js';
import View from 'ol/View.js';
import TileLayer from 'ol/layer/Tile.js';
import OSM from 'ol/source/OSM.js';
import { fromLonLat } from 'ol/proj.js';
import VectorLayer from 'ol/layer/Vector.js';
import VectorSource from 'ol/source/Vector.js';
import Style from 'ol/style/Style.js';
import Fill from 'ol/style/Fill.js';
import Stroke from 'ol/style/Stroke.js';

//mapa base
const map = new Map({
    target: 'map', // el id del contenedor del mapa en el HTML
    layers: [
        new TileLayer({
            className: 'minimal-basemap',
            source: new OSM()
        })
    ],
    view: new View({
        center: fromLonLat([-3.7038, 40.4168]), // se centra en Madrid
        zoom: 6.5 
    })
});

// se crea una fuente vectorial y capa para dibujar zonas de monitoreo
const drawSource = new VectorSource();
const drawLayer = new VectorLayer({
    source: drawSource,
    style: new Style({
        fill: new Fill({
            color: 'rgba(255, 0, 0, 0.2)'
        }),
        stroke: new Stroke({
            color: '#ff0000',
            width: 2
        })
    })
});

// Agrega la capa de dibujo al mapa
map.addLayer(drawLayer);

// Exporta mapa, fuente y capa de dibujo para usar en otros módulos
export { map, drawSource, drawLayer };