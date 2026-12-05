// Tile providers.
//
// The tile URL is kept configurable (OSM tile usage policy, section 3:
// "Avoid hard-coding the tile URL; allow switching without needing a software
// update") so the basemap can be changed without shipping a new release.
//
// The default is no longer tile.openstreetmap.org, which blocks traffic from
// apps that do not follow its tile usage policy (see issue #26). CARTO builds
// its tiles from OSM data, is CDN-backed and does not require an API key for
// light, non-commercial use.
//
// Note: the bundled OpenLayers (5.3.0) only substitutes the {z}/{x}/{y}/{-y}
// placeholders, so single-host URLs are used (no {a-c} subdomain templates).
var MAP_PROVIDERS = {
    carto: {
        name: 'CARTO Voyager',
        url: 'https://a.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}.png',
        attributions: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>',
        maxZoom: 20
    },
    cartoLight: {
        name: 'CARTO Light',
        url: 'https://a.basemaps.cartocdn.com/light_all/{z}/{x}/{y}.png',
        attributions: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>',
        maxZoom: 20
    },
    cartoDark: {
        name: 'CARTO Dark',
        url: 'https://a.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png',
        attributions: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>',
        maxZoom: 20
    },
    osmorg: {
        name: 'OpenStreetMap',
        url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
        attributions: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
        maxZoom: 19
    },
    osmfr: {
        name: 'OSM France',
        url: 'https://a.tile.openstreetmap.fr/osmfr/{z}/{x}/{y}.png',
        attributions: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors, tiles <a href="https://www.openstreetmap.fr/">OSM France</a>',
        maxZoom: 20
    },
    osmde: {
        name: 'OpenStreetMap.de',
        url: 'https://tile.openstreetmap.de/{z}/{x}/{y}.png',
        attributions: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors, tiles <a href="https://www.openstreetmap.de/">openstreetmap.de</a>',
        maxZoom: 18
    },
    opentopomap: {
        name: 'OpenTopoMap',
        url: 'https://a.tile.opentopomap.org/{z}/{x}/{y}.png',
        attributions: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors, SRTM | style <a href="https://opentopomap.org">OpenTopoMap</a> (CC-BY-SA)',
        maxZoom: 17
    },
    cyclosm: {
        name: 'CyclOSM',
        url: 'https://a.tile-cyclosm.openstreetmap.fr/cyclosm/{z}/{x}/{y}.png',
        attributions: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors, style <a href="https://www.cyclosm.org">CyclOSM</a> (CC-BY-SA)',
        maxZoom: 19
    }
};

var DEFAULT_MAP_PROVIDER = 'carto';

var mapProviderKey = DEFAULT_MAP_PROVIDER;
try {
    var storedMapProvider = window.localStorage.getItem('mapProvider');
    if (storedMapProvider && MAP_PROVIDERS[storedMapProvider]) {
        mapProviderKey = storedMapProvider;
    }
} catch (e) {
    // localStorage may be unavailable in some webview configurations
}

var mapProvider = MAP_PROVIDERS[mapProviderKey];

// create a tile source for the given provider
function createTileSource(provider) {
    return new ol.source.XYZ({
        url: provider.url,
        attributions: provider.attributions,
        maxZoom: provider.maxZoom
    });
}

// create a layer with the selected tile provider
var layer = new ol.layer.Tile({
    source: createTileSource(mapProvider)
});

// center on london, transforming to map projection
var center = ol.proj.transform([8.535850, 47.403583], 'EPSG:4326', 'EPSG:3857');

// view, starting at the center
var view = new ol.View({
    center: center,
    zoom: 15
});

var iconFeatures = [];

var iconFeature = new ol.Feature({
    geometry: new ol.geom.Point(ol.proj.transform([8.535850, 47.403583], 'EPSG:4326', 'EPSG:3857')),
    name: 'Tracker'
});

iconFeatures.push(iconFeature);

var iconStyle = new ol.style.Style({
    image: new ol.style.Icon(/** @type {olx.style.IconOptions} */ ({
        anchor: [1, 1],
        anchorXUnits: 'fraction',
        anchorYUnits: 'fraction',
        scale: 0.15,
        src: '/images/icons/tracker-map-icon.png'
    }))
});

var vectorSource = new ol.source.Vector({
    features: iconFeatures //add an array of features
});

var vectorLayer = new ol.layer.Vector({
    source: vectorSource,
    style: iconStyle
});

// finally, the map with our custom interactions, controls and overlays
var map = new ol.Map({
    target: 'map',
    layers: [layer, vectorLayer],
    view: view,
    controls: ol.control.defaults({
        attributionOptions: {
            collapsible: false
        }
    })
});

// populate the basemap selector and switch the tile source on change
var providerSelect = document.getElementById('map-provider-select');
if (providerSelect) {
    Object.keys(MAP_PROVIDERS).forEach(function (key) {
        var option = document.createElement('option');
        option.value = key;
        option.textContent = MAP_PROVIDERS[key].name;
        providerSelect.appendChild(option);
    });
    providerSelect.value = mapProviderKey;
    providerSelect.addEventListener('change', function () {
        var key = providerSelect.value;
        if (!MAP_PROVIDERS[key]) {
            return;
        }
        mapProviderKey = key;
        try {
            window.localStorage.setItem('mapProvider', key);
        } catch (e) {
            // ignore: the choice just won't persist
        }
        layer.setSource(createTileSource(MAP_PROVIDERS[key]));
    });
}


window.addEventListener('message', function (e) {
    var data = e.data;
    var origin = e.origin;
});

window.addEventListener('message', function (e) {
    var mainWindow = e.source;
    var result = '';
    try {
        switch (e.data.action) {
            case 'zoom_in':
                var zoom = map.getZoom();
                zoom++;
                map.setZoom(zoom);
                break;
            case 'zoom_out':
                var zoom = map.getZoom();
                zoom--;
                map.setZoom(zoom);
                break;
            case 'center':
                iconFeature.setGeometry(new ol.geom.Point(ol.proj.transform([e.data.lon, e.data.lat], 'EPSG:4326', 'EPSG:3857')));
                view.setCenter(ol.proj.transform([e.data.lon, e.data.lat], 'EPSG:4326', 'EPSG:3857'));
        }
    } catch (e) {
        console.log('message error');
    }
});

//addMarker(8.535850, 47.403583);

//function loadMapScript() {
//    var script = document.createElement('script');
//    script.type = 'text/javascript';
//    script.src = 'https://maps.googleapis.com/maps/api/js?v=3.exp&sensor=true&callback=initialize';
//    document.head.appendChild(script);
//}
//
//window.onload = loadMapScript;
//
//var map;
//var marker;
//var circle;
//
//function zoom_in() {
//    var zoom = map.getZoom();
//    zoom++;
//    map.setZoom(zoom);
//}
//
//function initialize() {
//
//    var mapOptions = {
//        zoom: 17,
//        zoomControl: false,
//        streetViewControl: false,
//        center: {lat: 47.403583, lng: 8.535850}
//    };
//    map = new google.maps.Map(document.getElementById('map-canvas'), mapOptions);
//
//    var image = {
//        url: '/images/icons/tracker-map-icon.png',
//        scaledSize: new google.maps.Size(40, 40),
//        origin: new google.maps.Point(0, 0),
//        anchor: new google.maps.Point(40 / 2, 40 / 2)
//    };
//
//    var icon = {
//        url: '/images/icons/tracker-map-icon.png',
//        size: new google.maps.Size(40, 40),
//        origin: new google.maps.Point(0, 0),
//        anchor: new google.maps.Point(40 / 2, 40 / 2)
//    };
//
//    circle = new google.maps.Circle({
//        center: {lat: 47.403583, lng: 8.535850},
//        radius: 20,
//        strokeColor: "#FF0000",
//        strokeOpacity: 0.8,
//        strokeWeight: 2,
//        fillColor: "#FF0000",
//        fillOpacity: 0.35,
//        map: map
//    });
//
//    marker = new google.maps.Marker({
//        icon: image,
//        position: new google.maps.LatLng(47.403583, 8.535850),
//        map: map
//    });
//
//    var infowindow = new google.maps.InfoWindow();
//
//    google.maps.event.addListener(marker, 'click', function () {
//        infowindow.setContent('<p>Your Location: ' + map.getCenter() + '</p>');
//        infowindow.open(map, marker);
//    });
//
//    window.addEventListener('message', function (e) {
//        var data = e.data;
//        var origin = e.origin;
//    });
//}

