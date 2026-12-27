// Configuration RUN974 · Nord & Ouest (100 % statique, compatible GitHub Pages)

export const ZONE_BOUNDS = {
  latMin: -21.225,
  lonMin: 55.205,
  latMax: -20.855,
  lonMax: 55.665,
};

export const MAP_MAX_BOUNDS = [
  [-21.26, 55.16],
  [-20.82, 55.70],
];

export const INITIAL_VIEW = {
  center: [-21.015, 55.385],
  zoom: 11,
};

// Polygone strict Réunion Nord & Ouest (doit correspondre à build_reunion_data.py)
export const ZONE_POLYGON = [
  [-20.855, 55.205],
  [-20.855, 55.655],
  [-20.945, 55.655],
  [-20.985, 55.565],
  [-21.015, 55.475],
  [-21.075, 55.450],
  [-21.135, 55.410],
  [-21.185, 55.355],
  [-21.225, 55.310],
  [-21.225, 55.205],
];

// 16 spots populaires du Nord & de l'Ouest
export const SPOTS = [
  { id: 'tan-rouge', name: 'Tan Rouge', sector: 'Hauts Ouest', lat: -21.0460, lon: 55.3130, ele: 800 },
  { id: 'maido', name: 'Piton Maïdo', sector: 'Mafate Bordure', lat: -21.0695, lon: 55.3860, ele: 2170 },
  { id: 'sans-souci', name: 'Sans-Souci / Orangers', sector: 'Hauts Ouest', lat: -21.0285, lon: 55.3240, ele: 440 },
  { id: 'dos-dane', name: "Dos d'Âne / Cap Noir", sector: 'Mafate Bordure', lat: -20.9855, lon: 55.3775, ele: 985 },
  { id: 'barachois', name: 'Le Barachois', sector: 'Nord', lat: -20.8732, lon: 55.4488, ele: 8 },
  { id: 'colorado', name: 'Parc du Colorado', sector: 'Nord', lat: -20.9163, lon: 55.4375, ele: 650 },
  { id: 'providence', name: 'La Providence / Brûlé', sector: 'Nord', lat: -20.9035, lon: 55.4555, ele: 165 },
  { id: 'chemin-anglais', name: 'Chemin des Anglais', sector: 'Nord', lat: -20.9145, lon: 55.3560, ele: 110 },
  { id: 'saint-paul', name: 'Saint-Paul · Étang', sector: 'Littoral Ouest', lat: -21.0095, lon: 55.2690, ele: 6 },
  { id: 'savane', name: 'Cap La Houssaye', sector: 'Littoral Ouest', lat: -21.0288, lon: 55.2368, ele: 15 },
  { id: 'boucan', name: 'Boucan Canot', sector: 'Littoral Ouest', lat: -21.0273, lon: 55.2248, ele: 5 },
  { id: 'ermitage', name: "L'Ermitage / Saline", sector: 'Littoral Ouest', lat: -21.0845, lon: 55.2245, ele: 4 },
  { id: 'saint-leu', name: 'Saint-Leu · Pointe au Sel', sector: 'Littoral Ouest', lat: -21.1860, lon: 55.2800, ele: 12 },
  { id: 'trois-bassins', name: 'Trois-Bassins (Hauts)', sector: 'Hauts Ouest', lat: -21.1060, lon: 55.3160, ele: 460 },
  { id: 'port-poss', name: 'La Possession · Littoral', sector: 'Littoral Ouest', lat: -20.9285, lon: 55.3315, ele: 8 },
  { id: 'ste-suzanne', name: 'Sainte-Suzanne · Niagara', sector: 'Nord', lat: -20.9065, lon: 55.6110, ele: 55 },
];

// Fonds de carte (tous testés CORS=*, sans clé API)
export const BASEMAPS = {
  dark: {
    id: 'dark',
    label: 'Sombre + Relief',
    url: 'https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2&STYLE=normal&FORMAT=image/png&TILEMATRIXSET=PM&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}',
    attribution: '&copy; IGN Géoplateforme',
    maxZoom: 18,
    className: 'basemap-dark-filter',
    hillshade: true,
    isDark: true,
  },
  ign: {
    id: 'ign',
    label: 'Plan IGN 974',
    url: 'https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2&STYLE=normal&FORMAT=image/png&TILEMATRIXSET=PM&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}',
    attribution: '&copy; IGN Géoplateforme',
    maxZoom: 18,
    hillshade: false,
    isDark: false,
  },
  ortho: {
    id: 'ortho',
    label: 'Satellite IGN',
    url: 'https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=ORTHOIMAGERY.ORTHOPHOTOS&STYLE=normal&FORMAT=image/jpeg&TILEMATRIXSET=PM&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}',
    attribution: '&copy; IGN BD ORTHO®',
    maxZoom: 18,
    hillshade: false,
    isDark: true,
  },
  topo: {
    id: 'topo',
    label: 'OpenTopo',
    url: 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png',
    attribution: '&copy; OpenTopoMap (CC-BY-SA)',
    subdomains: 'abc',
    maxZoom: 17,
    hillshade: false,
    isDark: false,
  },
};

export const OVERLAYS = {
  hillshade: {
    url: 'https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=ELEVATION.ELEVATIONGRIDCOVERAGE.SHADOW&STYLE=estompage_grayscale&FORMAT=image/png&TILEMATRIXSET=PM&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}',
    opacity: 0.34,
    maxZoom: 16,
  },
  slopes: {
    url: 'https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=GEOGRAPHICALGRIDSYSTEMS.SLOPES.MOUNTAIN&STYLE=normal&FORMAT=image/png&TILEMATRIXSET=PM&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}',
    opacity: 0.42,
    maxZoom: 16,
  },
  stravaRun: {
    url: 'https://heatmap-external-{s}.strava.com/tiles/run/hot/{z}/{x}/{y}.png',
    subdomains: 'abc',
    maxNativeZoom: 11,
    maxZoom: 18,
    attribution: 'Strava Global Heatmap',
  },
  osmGps: {
    url: 'https://gps.tile.openstreetmap.org/lines/{z}/{x}/{y}.png',
    maxNativeZoom: 18,
    maxZoom: 18,
    attribution: '&copy; OSM Public GPS Traces',
  },
  waymarked: {
    url: 'https://tile.waymarkedtrails.org/hiking/{z}/{x}/{y}.png',
    maxNativeZoom: 18,
    maxZoom: 18,
    attribution: '&copy; Waymarked Trails',
  },
};

export const PACE_PROFILES = {
  easy: { id: 'easy', label: 'Rando-Trail', kmEffortPerHour: 6.5 },
  medium: { id: 'medium', label: 'Trail Moyen', kmEffortPerHour: 9.0 },
  fast: { id: 'fast', label: 'Trail Rapide', kmEffortPerHour: 11.5 },
};

export const DIRECTIONS = [
  { id: 'auto', label: 'Auto', deg: null },
  { id: 'N', label: 'N', deg: 0 },
  { id: 'NE', label: 'NE', deg: 45 },
  { id: 'E', label: 'E', deg: 90 },
  { id: 'SE', label: 'SE', deg: 135 },
  { id: 'S', label: 'S', deg: 180 },
  { id: 'SW', label: 'SO', deg: 225 },
  { id: 'W', label: 'O', deg: 270 },
  { id: 'NW', label: 'NO', deg: 315 },
];

export const FLAG_RISKY = 1;
export const FLAG_NAMED_TRAIL = 2;
export const FLAG_ROUTE_REL = 4;
export const FLAG_GR = 8;

export function isInsideZone(lat, lon) {
  if (
    lat < ZONE_BOUNDS.latMin ||
    lat > ZONE_BOUNDS.latMax ||
    lon < ZONE_BOUNDS.lonMin ||
    lon > ZONE_BOUNDS.lonMax
  ) {
    return false;
  }
  let inside = false;
  const n = ZONE_POLYGON.length;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const yi = ZONE_POLYGON[i][0];
    const xi = ZONE_POLYGON[i][1];
    const yj = ZONE_POLYGON[j][0];
    const xj = ZONE_POLYGON[j][1];
    const intersect =
      yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}
