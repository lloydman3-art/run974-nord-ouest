// RUN974 · Nord & Ouest — Orchestration principale
import {
  MAP_MAX_BOUNDS,
  INITIAL_VIEW,
  ZONE_POLYGON,
  SPOTS,
  BASEMAPS,
  OVERLAYS,
  DIRECTIONS,
  isInsideZone,
} from './config.js';
import { TrailRouter, haversineM } from './router.js';
import { createVectorHeatmapLayer } from './heatmap-layer.js';
import { ElevationChart } from './elevation.js';
import { downloadGpx, encodeStateToHash, decodeStateFromHash } from './gpx.js';

const $ = (id) => document.getElementById(id);

const state = {
  router: null,
  heatmapData: null,
  trails: [],
  startLat: null,
  startLon: null,
  startSnap: null,
  tab: 'generate',
  mode: 'loop',
  distKm: 10,
  terrain: 'trail',
  elevPref: 'balanced',
  direction: 'auto',
  strictSafe: true,
  pace: 'medium',
  basemap: 'dark',
  heatEnabled: true,
  heatMode: 'fusion',
  heatOpacity: 0.85,
  showAvoid: false,
  showSlopes: false,
  showKmMarkers: true,
  generatedRoutes: [],
  selectedRouteId: null,
  selectedTrail: null,
  activeRoute: null,
  trailFilter: 'all',
  trailSearch: '',
  waypoints: [],
  manualRoute: null,
};

// Couches Leaflet
let map;
let basemapLayer;
let hillshadeLayer;
let slopesLayer;
let stravaLayer;
let osmGpsLayer;
let waymarkedLayer;
let vectorHeatLayer;
let startMarker;
let hoverMarker;
let routesLayerGroup;
let kmMarkersGroup;
let catalogLayerGroup;
let traceLayerGroup;
let elevChart;

// -----------------------------------------------------------------------------
// Utilitaires UI
// -----------------------------------------------------------------------------
let toastTimer = null;
function toast(msg) {
  const el = $('toast');
  if (!el) return;
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.hidden = true;
  }, 2600);
}

function fmtDist(m) {
  return `${(m / 1000).toFixed(m >= 10000 ? 1 : 2)} km`;
}

function fmtTime(min) {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h > 0 ? `${h}h${String(m).padStart(2, '0')}` : `${m} min`;
}

function syncHash() {
  const hash = encodeStateToHash({
    startLat: state.startLat,
    startLon: state.startLon,
    tab: state.tab,
    mode: state.mode,
    distKm: state.distKm,
    terrain: state.terrain,
    direction: state.direction,
    elevPref: state.elevPref,
    strictSafe: state.strictSafe,
    heatMode: state.heatMode,
  });
  history.replaceState(null, '', hash);
}

// -----------------------------------------------------------------------------
// Initialisation carte Leaflet verrouillée Nord & Ouest
// -----------------------------------------------------------------------------
function initMap() {
  map = L.map('map', {
    center: INITIAL_VIEW.center,
    zoom: INITIAL_VIEW.zoom,
    minZoom: 11,
    maxZoom: 18,
    maxBounds: MAP_MAX_BOUNDS,
    maxBoundsViscosity: 0.9,
    zoomControl: false,
    preferCanvas: true,
  });

  L.control.zoom({ position: 'bottomright' }).addTo(map);

  // Masque inversé hors Réunion Nord & Ouest
  const worldRing = [
    [-30, 40],
    [-30, 70],
    [-10, 70],
    [-10, 40],
  ];
  L.polygon([worldRing, ZONE_POLYGON], {
    fillColor: '#0a0d0f',
    fillOpacity: 0.58,
    stroke: true,
    color: 'rgba(255, 92, 40, 0.42)',
    weight: 1.5,
    dashArray: '6, 5',
    interactive: false,
  }).addTo(map);

  // Couches externes (les erreurs individuelles de tuiles sont silencieuses)
  hillshadeLayer = L.tileLayer(OVERLAYS.hillshade.url, {
    opacity: OVERLAYS.hillshade.opacity,
    maxZoom: OVERLAYS.hillshade.maxZoom,
    crossOrigin: true,
  });
  slopesLayer = L.tileLayer(OVERLAYS.slopes.url, {
    opacity: OVERLAYS.slopes.opacity,
    maxZoom: OVERLAYS.slopes.maxZoom,
    crossOrigin: true,
  });
  stravaLayer = L.tileLayer(OVERLAYS.stravaRun.url, {
    subdomains: OVERLAYS.stravaRun.subdomains,
    maxNativeZoom: OVERLAYS.stravaRun.maxNativeZoom,
    maxZoom: OVERLAYS.stravaRun.maxZoom,
    opacity: 0.45,
    attribution: OVERLAYS.stravaRun.attribution,
  });
  osmGpsLayer = L.tileLayer(OVERLAYS.osmGps.url, {
    maxNativeZoom: OVERLAYS.osmGps.maxNativeZoom,
    maxZoom: OVERLAYS.osmGps.maxZoom,
    opacity: 0.38,
    attribution: OVERLAYS.osmGps.attribution,
  });
  waymarkedLayer = L.tileLayer(OVERLAYS.waymarked.url, {
    maxNativeZoom: OVERLAYS.waymarked.maxNativeZoom,
    maxZoom: OVERLAYS.waymarked.maxZoom,
    opacity: 0.85,
    attribution: OVERLAYS.waymarked.attribution,
  });

  // Groupes vectoriels
  catalogLayerGroup = L.layerGroup().addTo(map);
  routesLayerGroup = L.layerGroup().addTo(map);
  kmMarkersGroup = L.layerGroup().addTo(map);
  traceLayerGroup = L.layerGroup().addTo(map);

  setBasemap(state.basemap);

  // Événements carte
  map.on('click', (e) => {
    closePopovers();
    const { lat, lng } = e.latlng;
    if (!isInsideZone(lat, lng)) {
      toast('Zone limitée à La Réunion Nord & Ouest');
      return;
    }
    if (state.tab === 'trace') {
      addTraceWaypoint(lat, lng);
    } else {
      setStartPoint(lat, lng, true);
    }
  });

  map.on('zoomend', () => {
    renderKmMarkers();
  });
}

function setBasemap(id) {
  const cfg = BASEMAPS[id] || BASEMAPS.dark;
  state.basemap = cfg.id;
  if (basemapLayer) map.removeLayer(basemapLayer);
  basemapLayer = L.tileLayer(cfg.url, {
    subdomains: cfg.subdomains || 'abc',
    maxZoom: cfg.maxZoom || 18,
    attribution: cfg.attribution,
    className: cfg.className || '',
  });
  basemapLayer.addTo(map);
  basemapLayer.bringToBack();

  if (cfg.hillshade) {
    if (!map.hasLayer(hillshadeLayer)) hillshadeLayer.addTo(map);
    hillshadeLayer.setZIndex(50);
  } else if (map.hasLayer(hillshadeLayer)) {
    map.removeLayer(hillshadeLayer);
  }

  $('active-basemap-label').textContent =
    cfg.id === 'dark' ? 'Relief' : cfg.id === 'ign' ? 'IGN' : cfg.id === 'ortho' ? 'Satellite' : 'Topo';

  document.querySelectorAll('.basemap-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.basemap === cfg.id);
  });

  if (vectorHeatLayer) {
    vectorHeatLayer.setOptions({ darkBg: cfg.isDark });
  }
}

function applyHeatmapLayers() {
  if (!map) return;
  const on = state.heatEnabled;
  const mode = state.heatMode;
  const op = state.heatOpacity;

  // Retirer d'abord les couches externes
  [stravaLayer, osmGpsLayer, waymarkedLayer].forEach((lyr) => {
    if (lyr && map.hasLayer(lyr)) map.removeLayer(lyr);
  });

  if (on) {
    if (mode === 'fusion') {
      stravaLayer.setOpacity(Math.min(0.45, op * 0.5));
      stravaLayer.addTo(map);
      osmGpsLayer.setOpacity(Math.min(0.32, op * 0.35));
      osmGpsLayer.addTo(map);
    } else if (mode === 'strava') {
      stravaLayer.setOpacity(Math.min(0.95, op));
      stravaLayer.addTo(map);
    } else if (mode === 'osmgps') {
      osmGpsLayer.setOpacity(Math.min(0.95, op));
      osmGpsLayer.addTo(map);
    } else if (mode === 'waymarked') {
      waymarkedLayer.setOpacity(Math.min(0.95, op));
      waymarkedLayer.addTo(map);
    }
  }

  if (vectorHeatLayer) {
    vectorHeatLayer.setOptions({
      showHeat: on && (mode === 'fusion'),
      showAvoid: state.showAvoid,
      opacity: op,
      darkBg: (BASEMAPS[state.basemap] || BASEMAPS.dark).isDark,
    });
  }

  $('btn-heat-popover').classList.toggle('active', on || state.showAvoid);
  syncHash();
}

// -----------------------------------------------------------------------------
// Point de départ
// -----------------------------------------------------------------------------
function setStartPoint(lat, lon, autoFocusLabel = false) {
  state.startLat = lat;
  state.startLon = lon;
  if (state.router) {
    state.startSnap = state.router.snapToGraph(lat, lon, {
      strictSafe: state.strictSafe,
      preferTrail: state.terrain === 'trail',
    });
  }

  if (!startMarker) {
    startMarker = L.marker([lat, lon], {
      draggable: true,
      icon: L.divIcon({
        className: 'start-marker-pin',
        iconSize: [24, 24],
        iconAnchor: [12, 12],
      }),
      zIndexOffset: 900,
    }).addTo(map);

    startMarker.on('dragend', () => {
      const p = startMarker.getLatLng();
      if (!isInsideZone(p.lat, p.lng)) {
        toast('Départ replacé dans la zone Nord & Ouest');
        startMarker.setLatLng([state.startLat, state.startLon]);
        return;
      }
      setStartPoint(p.lat, p.lng, true);
      if (state.tab === 'generate' && state.generatedRoutes.length) {
        runGenerate();
      }
    });
  } else {
    startMarker.setLatLng([lat, lon]);
  }

  const matchedSpot = SPOTS.find((s) => haversineM(s.lat, s.lon, lat, lon) < 350);
  $('start-indicator').classList.add('set');
  $('btn-clear-start').hidden = false;
  $('map-hint').hidden = true;

  if (matchedSpot) {
    $('start-label').textContent = matchedSpot.name;
    $('spot-select').value = matchedSpot.id;
  } else {
    $('start-label').textContent = `${lat.toFixed(4)}, ${lon.toFixed(4)}`;
    $('spot-select').value = '';
  }

  if (state.startSnap) {
    const snapNote = state.startSnap.distM > 40 ? ` · accroché à ${state.startSnap.distM} m` : '';
    $('start-meta').textContent = `${state.startSnap.ele} m · ${state.startSnap.label}${snapNote}`;
  } else {
    $('start-meta').textContent = 'Prêt à générer';
  }

  if (autoFocusLabel && state.tab === 'trails') {
    renderTrailsList();
    if (state.selectedTrail) renderTrailDetail(state.selectedTrail);
  }
  syncHash();
}

function clearStartPoint() {
  state.startLat = null;
  state.startLon = null;
  state.startSnap = null;
  if (startMarker) {
    map.removeLayer(startMarker);
    startMarker = null;
  }
  $('start-indicator').classList.remove('set');
  $('start-label').textContent = 'Aucun départ sélectionné';
  $('start-meta').textContent = 'Clique sur la carte ou choisis un spot ci-dessous';
  $('spot-select').value = '';
  $('btn-clear-start').hidden = true;
  $('map-hint').hidden = false;
  state.generatedRoutes = [];
  state.selectedRouteId = null;
  $('results-container').innerHTML = '';
  routesLayerGroup.clearLayers();
  kmMarkersGroup.clearLayers();
  if (!state.selectedTrail && !state.manualRoute) {
    hideElevDrawer();
  }
  syncHash();
}

// -----------------------------------------------------------------------------
// Générateur (Boucle & Aller-Retour)
// -----------------------------------------------------------------------------
function runGenerate() {
  if (!state.router) {
    toast('Données encore en cours de chargement…');
    return;
  }
  if (state.startLat == null || state.startLon == null) {
    toast('Pose d’abord un point de départ sur la carte ou choisis un spot.');
    return;
  }

  const btn = $('btn-generate');
  btn.disabled = true;
  const origText = btn.querySelector('span').textContent;
  btn.querySelector('span').textContent = 'Calcul des tracés…';

  // Laisser le navigateur repeindre avant le calcul rapide (< 250 ms)
  requestAnimationFrame(() => {
    setTimeout(() => {
      const opts = {
        distKm: state.distKm,
        terrain: state.terrain,
        elevPref: state.elevPref,
        direction: state.direction,
        strictSafe: state.strictSafe,
        pace: state.pace,
      };
      const t0 = performance.now();
      const res =
        state.mode === 'loop'
          ? state.router.generateLoops(state.startLat, state.startLon, opts)
          : state.router.generateOutAndBack(state.startLat, state.startLon, opts);
      const ms = Math.round(performance.now() - t0);

      btn.disabled = false;
      btn.querySelector('span').textContent = origText;

      state.generatedRoutes = res.routes || [];
      if (!state.generatedRoutes.length) {
        $('results-container').innerHTML =
          '<div class="empty-state">Aucun itinéraire trouvé ici avec ces contraintes. Essaie en désactivant « Éviter zones douteuses » ou change la distance/direction.</div>';
        routesLayerGroup.clearLayers();
        kmMarkersGroup.clearLayers();
        hideElevDrawer();
        return;
      }

      state.selectedRouteId = state.generatedRoutes[0].id;
      renderGeneratedResults(ms);
      showRouteOnMap(state.generatedRoutes[0], state.generatedRoutes, true);
      syncHash();
    }, 15);
  });
}

function renderGeneratedResults(calcMs) {
  const wrap = $('results-container');
  wrap.innerHTML = '';

  if (typeof calcMs === 'number') {
    const info = document.createElement('div');
    info.className = 'micro-label';
    info.style.marginTop = '2px';
    info.textContent = `${state.generatedRoutes.length} propositions trouvées en ${calcMs} ms`;
    wrap.appendChild(info);
  }

  state.generatedRoutes.forEach((r) => {
    const card = document.createElement('article');
    card.className = `result-card${r.id === state.selectedRouteId ? ' active' : ''}`;
    const isLoop = r.kind === 'loop';
    const overlapBadge = isLoop
      ? r.overlapPct <= 18
        ? `<span class="tag-pill safe">Boucle ${100 - r.overlapPct}%</span>`
        : `<span class="tag-pill warn">Raquette</span>`
      : `<span class="tag-pill">A/R</span>`;

    card.innerHTML = `
      <div class="result-head">
        <span class="result-title">${r.name}</span>
        <span class="tag-pill primary">${r.label}</span>
      </div>
      <div class="result-metrics">
        <span><strong>${fmtDist(r.distanceM)}</strong></span>
        <span>D+ <strong>${r.gainM} m</strong></span>
        <span class="dim">${fmtTime(r.estTimeMin)}</span>
      </div>
      <div class="surface-bar" title="Sentier ${r.surfacePct.trail}% · Piste ${r.surfacePct.track}% · Route ${r.surfacePct.road}%">
        <span class="seg-trail" style="width:${r.surfacePct.trail}%"></span>
        <span class="seg-track" style="width:${r.surfacePct.track}%"></span>
        <span class="seg-road" style="width:${r.surfacePct.road}%"></span>
      </div>
      <div class="result-sub">
        <span>Confiance ${r.confidencePct}% · Sentier ${r.surfacePct.trail}%</span>
        ${overlapBadge}
      </div>
    `;
    card.addEventListener('click', () => {
      state.selectedRouteId = r.id;
      renderGeneratedResults();
      showRouteOnMap(r, state.generatedRoutes, true);
      if (window.innerWidth <= 900) {
        $('sidebar').classList.remove('open');
      }
    });
    wrap.appendChild(card);
  });
}

// -----------------------------------------------------------------------------
// Affichage trace active + variantes fantômes + bornes km
// -----------------------------------------------------------------------------
function showRouteOnMap(route, allRoutes = [], fit = true) {
  state.activeRoute = route;
  routesLayerGroup.clearLayers();
  kmMarkersGroup.clearLayers();

  if (!route || !route.coords || route.coords.length < 2) {
    hideElevDrawer();
    return;
  }

  // Variantes fantômes cliquables
  allRoutes.forEach((alt) => {
    if (alt.id === route.id || !alt.coords || alt.coords.length < 2) return;
    const latlngs = alt.coords.map((c) => [c[0], c[1]]);
    const poly = L.polyline(latlngs, {
      color: '#cbd5e1',
      opacity: 0.45,
      weight: 4,
      dashArray: '5, 7',
    }).addTo(routesLayerGroup);
    poly.on('click', (e) => {
      L.DomEvent.stopPropagation(e);
      state.selectedRouteId = alt.id;
      renderGeneratedResults();
      showRouteOnMap(alt, allRoutes, false);
    });
    poly.bindTooltip(`${alt.label} · ${fmtDist(alt.distanceM)} · D+ ${alt.gainM} m`, {
      sticky: true,
    });
  });

  // Trace active (contour sombre + trait vif)
  const mainLatLngs = route.coords.map((c) => [c[0], c[1]]);
  L.polyline(mainLatLngs, {
    color: '#0b0e11',
    opacity: 0.85,
    weight: 7.5,
    lineCap: 'round',
    lineJoin: 'round',
  }).addTo(routesLayerGroup);

  const activePoly = L.polyline(mainLatLngs, {
    color: '#ff5c28',
    opacity: 1,
    weight: 4.5,
    lineCap: 'round',
    lineJoin: 'round',
  }).addTo(routesLayerGroup);

  renderKmMarkers();
  openElevDrawer(route);

  if (fit) {
    const padBottom = window.innerWidth <= 900 ? 180 : 210;
    const padLeft = window.innerWidth <= 900 ? 24 : 420;
    map.fitBounds(activePoly.getBounds(), {
      paddingTopLeft: [padLeft, 65],
      paddingBottomRight: [40, padBottom],
      maxZoom: 15,
    });
  }
}

function renderKmMarkers() {
  kmMarkersGroup.clearLayers();
  if (!state.showKmMarkers || !state.activeRoute || !state.activeRoute.coords) return;
  if (map.getZoom() < 13) return;
  const coords = state.activeRoute.coords;
  let cum = 0;
  let nextKm = 1;
  for (let i = 1; i < coords.length; i++) {
    cum += haversineM(coords[i - 1][0], coords[i - 1][1], coords[i][0], coords[i][1]);
    if (cum >= nextKm * 1000) {
      L.marker([coords[i][0], coords[i][1]], {
        interactive: false,
        icon: L.divIcon({
          className: '',
          html: `<span class="km-badge">${nextKm}k</span>`,
          iconSize: [28, 16],
          iconAnchor: [14, 8],
        }),
      }).addTo(kmMarkersGroup);
      nextKm++;
    }
  }
}

// -----------------------------------------------------------------------------
// Tiroir profil altimétrique
// -----------------------------------------------------------------------------
function openElevDrawer(route) {
  const drawer = $('elev-drawer');
  drawer.hidden = false;
  drawer.classList.remove('collapsed');
  $('app').classList.add('drawer-open');
  $('app').classList.remove('drawer-collapsed');

  $('elev-route-badge').textContent = route.label || (route.kind === 'loop' ? 'Boucle' : 'Itinéraire');
  $('elev-route-name').textContent = route.name || 'Itinéraire Trail';

  $('elev-stats-inline').innerHTML = `
    <span><strong>${fmtDist(route.distanceM)}</strong></span>
    <span>D+ <strong>${route.gainM} m</strong></span>
    <span>D- <strong>${route.lossM} m</strong></span>
    <span><strong>${fmtTime(route.estTimeMin)}</strong></span>
  `;

  const s = route.surfacePct || { trail: 0, track: 0, road: 0 };
  const namesTxt = route.topNames && route.topNames.length ? route.topNames.slice(0, 3).join(' · ') : '';
  $('elev-meta-strip').innerHTML = `
    <span>Alt ${route.minEle}–${route.maxEle} m</span>
    <span>Sentier ${s.trail}% · Piste ${s.track}% · Route ${s.road}%</span>
    <span>Confiance ${route.confidencePct}%</span>
    <span>${route.kmEffort} km-eff</span>
    ${namesTxt ? `<span style="color:#b8c5ce">${namesTxt}</span>` : ''}
  `;

  if (elevChart) {
    setTimeout(() => elevChart.setCoords(route.coords), 20);
  }
}

function hideElevDrawer() {
  $('elev-drawer').hidden = true;
  $('app').classList.remove('drawer-open', 'drawer-collapsed');
  if (hoverMarker) {
    map.removeLayer(hoverMarker);
    hoverMarker = null;
  }
}

// -----------------------------------------------------------------------------
// Onglet Sentiers (catalogue réel)
// -----------------------------------------------------------------------------
function renderCatalogPolylines() {
  catalogLayerGroup.clearLayers();
  if (state.tab !== 'trails') return;

  filteredTrails().forEach((t) => {
    const isSel = state.selectedTrail && state.selectedTrail.id === t.id;
    const latlngs = t.coords.map((c) => [c[0], c[1]]);
    const poly = L.polyline(latlngs, {
      color: isSel ? '#14b88a' : t.type === 'GR / PR' ? '#ffd166' : '#ff8a34',
      weight: isSel ? 5.5 : 3.2,
      opacity: isSel ? 1 : 0.72,
    }).addTo(catalogLayerGroup);

    poly.bindTooltip(`<strong>${t.name}</strong><br>${fmtDist(t.distanceM)} · D+ ${t.gainM} m`, {
      sticky: true,
    });
    poly.on('click', (e) => {
      L.DomEvent.stopPropagation(e);
      selectCatalogTrail(t, true);
    });
  });
}

function filteredTrails() {
  const q = state.trailSearch.trim().toLowerCase();
  const f = state.trailFilter;
  let list = state.trails.slice();

  if (q) {
    list = list.filter(
      (t) =>
        t.name.toLowerCase().includes(q) ||
        t.sector.toLowerCase().includes(q) ||
        (t.tags || []).some((tg) => tg.toLowerCase().includes(q))
    );
  }

  if (f === 'GR / PR') list = list.filter((t) => t.type === 'GR / PR');
  else if (f === 'Hauts Ouest' || f === 'Nord' || f === 'Littoral Ouest' || f === 'Mafate Bordure') {
    list = list.filter((t) => t.sector === f);
  }

  // Distance depuis le point de départ si défini
  if (state.startLat != null && state.startLon != null) {
    list = list.map((t) => {
      let minD = Infinity;
      const step = Math.max(1, Math.floor(t.coords.length / 20));
      for (let i = 0; i < t.coords.length; i += step) {
        const d = haversineM(state.startLat, state.startLon, t.coords[i][0], t.coords[i][1]);
        if (d < minD) minD = d;
      }
      return { ...t, _distFromStart: minD };
    });
    if (f === 'nearby') {
      list = list.filter((t) => t._distFromStart < 9000).sort((a, b) => a._distFromStart - b._distFromStart);
    }
  } else if (f === 'nearby') {
    toast('Pose un point de départ pour trier par proximité');
  }

  return list;
}

function renderTrailsList() {
  const wrap = $('trails-list');
  wrap.innerHTML = '';
  const list = filteredTrails();

  if (!list.length) {
    wrap.innerHTML = '<div class="empty-state">Aucun sentier ne correspond à ce filtre.</div>';
    return;
  }

  list.forEach((t) => {
    const card = document.createElement('article');
    const isSel = state.selectedTrail && state.selectedTrail.id === t.id;
    card.className = `result-card${isSel ? ' active' : ''}`;
    const prox =
      Number.isFinite(t._distFromStart) && t._distFromStart < 50000
        ? `à ${(t._distFromStart / 1000).toFixed(1)} km`
        : t.sector;

    card.innerHTML = `
      <div class="result-head">
        <span class="result-title">${t.name}</span>
        <span class="tag-pill ${t.type === 'GR / PR' ? 'primary' : ''}">${t.type}</span>
      </div>
      <div class="result-metrics">
        <span><strong>${fmtDist(t.distanceM)}</strong></span>
        <span>D+ <strong>${t.gainM} m</strong></span>
        <span class="dim">${t.minEle}–${t.maxEle} m</span>
      </div>
      <div class="result-sub">
        <span>${prox}</span>
        <span>Trail ${t.surfaceTrailPct}%</span>
      </div>
    `;
    card.addEventListener('click', () => {
      selectCatalogTrail(t, true);
      if (window.innerWidth <= 900) $('sidebar').classList.remove('open');
    });
    wrap.appendChild(card);
  });
}

function selectCatalogTrail(t, fit = true) {
  state.selectedTrail = t;
  renderTrailDetail(t);
  renderTrailsList();
  renderCatalogPolylines();

  const routeLike = {
    id: t.id,
    name: t.name,
    label: t.type,
    kind: t.isLoop ? 'loop' : 'trail',
    distanceM: t.distanceM,
    gainM: t.gainM,
    lossM: t.lossM,
    minEle: t.minEle,
    maxEle: t.maxEle,
    avgPop: t.popularity,
    surfacePct: { trail: t.surfaceTrailPct, track: 0, road: Math.max(0, 100 - t.surfaceTrailPct) },
    confidencePct: Math.max(85, t.popularity),
    kmEffort: Number((t.distanceM / 1000 + t.gainM / 100).toFixed(1)),
    estTimeMin: Math.round(((t.distanceM / 1000 + t.gainM / 100) / (state.pace === 'fast' ? 11.5 : state.pace === 'easy' ? 6.5 : 9)) * 60),
    topNames: [t.sector, ...(t.tags || [])],
    coords: t.coords,
  };
  showRouteOnMap(routeLike, [], fit);
}

function renderTrailDetail(t) {
  const box = $('trail-detail');
  if (!t) {
    box.hidden = true;
    return;
  }
  box.hidden = false;
  const canLink = state.startLat != null && state.startLon != null;
  box.innerHTML = `
    <div class="result-head">
      <h3>${t.name}</h3>
      <span class="tag-pill safe">${t.sector}</span>
    </div>
    <div class="result-metrics">
      <span><strong>${fmtDist(t.distanceM)}</strong></span>
      <span>D+ <strong>${t.gainM} m</strong></span>
      <span>D- <strong>${t.lossM} m</strong></span>
    </div>
    <div class="trail-detail-actions">
      <button id="btn-link-trail" class="btn-primary" style="height:35px;font-size:12.5px" type="button" ${canLink ? '' : 'disabled'}>
        ${canLink ? 'Relier depuis mon départ' : 'Pose un départ pour relier'}
      </button>
      <button id="btn-trail-gpx" class="btn-secondary" type="button" style="height:35px">GPX</button>
    </div>
  `;

  const linkBtn = $('btn-link-trail');
  if (linkBtn && canLink) {
    linkBtn.addEventListener('click', () => {
      const linked = state.router.connectToCatalogTrail(state.startLat, state.startLon, t, {
        terrain: state.terrain,
        elevPref: state.elevPref,
        strictSafe: state.strictSafe,
        pace: state.pace,
      });
      if (!linked) {
        toast('Impossible de relier ce sentier depuis ce point.');
        return;
      }
      showRouteOnMap(linked, [], true);
      toast(`Liaison calculée (${fmtDist(linked.distanceM)})`);
    });
  }

  $('btn-trail-gpx').addEventListener('click', () => {
    const fn = downloadGpx(state.activeRoute || t);
    toast(`GPX téléchargé : ${fn}`);
  });
}

// -----------------------------------------------------------------------------
// Onglet Tracer (accrochage auto sur la heatmap)
// -----------------------------------------------------------------------------
function addTraceWaypoint(lat, lon) {
  state.waypoints.push([lat, lon]);
  recomputeManualTrace();
}

function recomputeManualTrace() {
  traceLayerGroup.clearLayers();
  state.waypoints.forEach((wp, idx) => {
    L.marker(wp, {
      icon: L.divIcon({
        className: '',
        html: `<span class="wp-badge">${idx + 1}</span>`,
        iconSize: [22, 22],
        iconAnchor: [11, 11],
      }),
    }).addTo(traceLayerGroup);
  });

  $('trace-wp-count').textContent = String(state.waypoints.length);
  $('btn-trace-undo').disabled = state.waypoints.length === 0;
  $('btn-trace-clear').disabled = state.waypoints.length === 0;
  $('btn-trace-reverse').disabled = state.waypoints.length < 2;
  $('btn-trace-close').disabled = state.waypoints.length < 3;

  if (state.waypoints.length < 2) {
    state.manualRoute = null;
    $('trace-dist-val').textContent = '0.0 km';
    $('trace-gain-val').textContent = '0 m';
    $('trace-status').textContent =
      state.waypoints.length === 0
        ? 'Clique un premier point sur la carte.'
        : 'Clique un deuxième point pour tracer le segment.';
    routesLayerGroup.clearLayers();
    kmMarkersGroup.clearLayers();
    hideElevDrawer();
    return;
  }

  const route = state.router.routeWaypoints(state.waypoints, {
    terrain: state.terrain,
    elevPref: state.elevPref,
    strictSafe: state.strictSafe,
    pace: state.pace,
  });

  if (!route) {
    $('trace-status').textContent = 'Segment introuvable entre ces points (essaie plus près d’un sentier).';
    return;
  }
  state.manualRoute = route;
  $('trace-dist-val').textContent = fmtDist(route.distanceM);
  $('trace-gain-val').textContent = `${route.gainM} m`;
  $('trace-status').textContent = `Sentier ${route.surfacePct.trail}% · Confiance ${route.confidencePct}%`;
  showRouteOnMap(route, [], false);
}

// -----------------------------------------------------------------------------
// Navigation & popovers
// -----------------------------------------------------------------------------
function switchTab(tab) {
  state.tab = tab;
  document.querySelectorAll('.tab-btn').forEach((b) => {
    const active = b.dataset.tab === tab;
    b.classList.toggle('active', active);
    b.setAttribute('aria-selected', active ? 'true' : 'false');
  });
  ['generate', 'trails', 'trace'].forEach((id) => {
    $(`panel-${id}`).hidden = id !== tab;
  });

  if (tab === 'trails') {
    renderCatalogPolylines();
    renderTrailsList();
  } else {
    catalogLayerGroup.clearLayers();
  }

  if (tab === 'trace') {
    recomputeManualTrace();
  } else {
    traceLayerGroup.clearLayers();
    if (tab === 'generate' && state.generatedRoutes.length) {
      const sel =
        state.generatedRoutes.find((r) => r.id === state.selectedRouteId) ||
        state.generatedRoutes[0];
      showRouteOnMap(sel, state.generatedRoutes, false);
    }
  }
  syncHash();
}

function closePopovers() {
  $('heat-popover').hidden = true;
  $('layers-popover').hidden = true;
  $('btn-heat-popover').setAttribute('aria-expanded', 'false');
  $('btn-layers-popover').setAttribute('aria-expanded', 'false');
}

function populateControls() {
  // Spots populaires
  const spotSel = $('spot-select');
  SPOTS.forEach((s) => {
    const opt = document.createElement('option');
    opt.value = s.id;
    opt.textContent = `${s.name} (${s.sector} · ${s.ele} m)`;
    spotSel.appendChild(opt);
  });

  // Directions cardinales
  const dirWrap = $('dir-selector');
  DIRECTIONS.forEach((d) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `dir-btn${d.id === state.direction ? ' active' : ''}`;
    btn.dataset.dir = d.id;
    btn.textContent = d.label;
    btn.addEventListener('click', () => {
      state.direction = d.id;
      dirWrap.querySelectorAll('.dir-btn').forEach((b) =>
        b.classList.toggle('active', b.dataset.dir === d.id)
      );
      syncHash();
    });
    dirWrap.appendChild(btn);
  });

  // Fonds de carte
  const bmWrap = $('basemap-list');
  Object.values(BASEMAPS).forEach((cfg) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `basemap-btn${cfg.id === state.basemap ? ' active' : ''}`;
    btn.dataset.basemap = cfg.id;
    btn.textContent = cfg.label;
    btn.addEventListener('click', () => setBasemap(cfg.id));
    bmWrap.appendChild(btn);
  });
}

function bindEvents() {
  // Mobile drawer
  $('mobile-panel-toggle').addEventListener('click', () => $('sidebar').classList.add('open'));
  $('mobile-panel-close').addEventListener('click', () => $('sidebar').classList.remove('open'));

  // Popovers
  $('btn-heat-popover').addEventListener('click', (e) => {
    e.stopPropagation();
    const open = $('heat-popover').hidden;
    closePopovers();
    $('heat-popover').hidden = !open;
    $('btn-heat-popover').setAttribute('aria-expanded', open ? 'true' : 'false');
  });
  $('btn-layers-popover').addEventListener('click', (e) => {
    e.stopPropagation();
    const open = $('layers-popover').hidden;
    closePopovers();
    $('layers-popover').hidden = !open;
    $('btn-layers-popover').setAttribute('aria-expanded', open ? 'true' : 'false');
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.map-controls-tr')) closePopovers();
  });

  // Géolocalisation & recentrage
  $('btn-locate').addEventListener('click', () => {
    if (!navigator.geolocation) {
      toast('Géolocalisation indisponible sur ce navigateur');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const { latitude, longitude } = pos.coords;
        if (!isInsideZone(latitude, longitude)) {
          toast('Ta position est hors de la zone Réunion Nord & Ouest');
          return;
        }
        setStartPoint(latitude, longitude, true);
        map.setView([latitude, longitude], 14);
        toast('Position définie comme point de départ');
      },
      () => toast('Impossible d’obtenir ta position GPS')
    );
  });

  $('btn-reset-view').addEventListener('click', () => {
    map.setView(INITIAL_VIEW.center, INITIAL_VIEW.zoom);
  });

  // Heatmap controls
  $('heat-enabled').addEventListener('change', (e) => {
    state.heatEnabled = e.target.checked;
    applyHeatmapLayers();
  });
  document.querySelectorAll('[data-heat-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.heatMode = btn.dataset.heatMode;
      state.heatEnabled = true;
      $('heat-enabled').checked = true;
      document.querySelectorAll('[data-heat-mode]').forEach((b) =>
        b.classList.toggle('active', b.dataset.heatMode === state.heatMode)
      );
      applyHeatmapLayers();
    });
  });
  $('heat-opacity').addEventListener('input', (e) => {
    const v = Number(e.target.value);
    state.heatOpacity = v / 100;
    $('heat-opacity-val').textContent = `${v}%`;
    applyHeatmapLayers();
  });
  $('show-avoid-layer').addEventListener('change', (e) => {
    state.showAvoid = e.target.checked;
    applyHeatmapLayers();
  });

  $('toggle-slopes').addEventListener('change', (e) => {
    state.showSlopes = e.target.checked;
    if (state.showSlopes) slopesLayer.addTo(map);
    else if (map.hasLayer(slopesLayer)) map.removeLayer(slopesLayer);
  });
  $('toggle-km-markers').addEventListener('change', (e) => {
    state.showKmMarkers = e.target.checked;
    renderKmMarkers();
  });

  // Spot select & clear
  $('spot-select').addEventListener('change', (e) => {
    const s = SPOTS.find((x) => x.id === e.target.value);
    if (!s) return;
    setStartPoint(s.lat, s.lon, true);
    map.setView([s.lat, s.lon], 13);
  });
  $('btn-clear-start').addEventListener('click', clearStartPoint);

  // Partage URL
  $('btn-share').addEventListener('click', async () => {
    syncHash();
    try {
      await navigator.clipboard.writeText(window.location.href);
      toast('Lien copié dans le presse-papiers !');
    } catch {
      toast('URL mise à jour dans la barre d’adresse');
    }
  });

  // Tabs
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  // Générateur controls
  $('mode-selector').querySelectorAll('.seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.mode = btn.dataset.mode;
      $('mode-selector').querySelectorAll('.seg-btn').forEach((b) =>
        b.classList.toggle('active', b.dataset.mode === state.mode)
      );
      syncHash();
    });
  });

  const setDist = (km) => {
    state.distKm = km;
    $('dist-slider').value = String(km);
    $('dist-val').textContent = String(km);
    $('dist-presets').querySelectorAll('.chip').forEach((c) =>
      c.classList.toggle('active', Number(c.dataset.dist) === km)
    );
    syncHash();
  };
  $('dist-slider').addEventListener('input', (e) => setDist(Number(e.target.value)));
  $('dist-presets').querySelectorAll('.chip').forEach((c) => {
    c.addEventListener('click', () => setDist(Number(c.dataset.dist)));
  });

  $('terrain-selector').querySelectorAll('.seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.terrain = btn.dataset.terrain;
      $('terrain-selector').querySelectorAll('.seg-btn').forEach((b) =>
        b.classList.toggle('active', b.dataset.terrain === state.terrain)
      );
      syncHash();
    });
  });
  $('elev-selector').querySelectorAll('.seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.elevPref = btn.dataset.elev;
      $('elev-selector').querySelectorAll('.seg-btn').forEach((b) =>
        b.classList.toggle('active', b.dataset.elev === state.elevPref)
      );
      syncHash();
    });
  });
  $('strict-safe').addEventListener('change', (e) => {
    state.strictSafe = e.target.checked;
    syncHash();
  });

  $('btn-generate').addEventListener('click', runGenerate);

  // Sentiers controls
  $('trail-search').addEventListener('input', (e) => {
    state.trailSearch = e.target.value;
    renderTrailsList();
    renderCatalogPolylines();
  });
  $('trail-filters').querySelectorAll('.chip').forEach((c) => {
    c.addEventListener('click', () => {
      state.trailFilter = c.dataset.filter;
      $('trail-filters').querySelectorAll('.chip').forEach((x) =>
        x.classList.toggle('active', x.dataset.filter === state.trailFilter)
      );
      renderTrailsList();
      renderCatalogPolylines();
    });
  });

  // Trace manual controls
  $('btn-trace-undo').addEventListener('click', () => {
    state.waypoints.pop();
    recomputeManualTrace();
  });
  $('btn-trace-close').addEventListener('click', () => {
    if (state.waypoints.length >= 3) {
      state.waypoints.push([...state.waypoints[0]]);
      recomputeManualTrace();
    }
  });
  $('btn-trace-reverse').addEventListener('click', () => {
    state.waypoints.reverse();
    recomputeManualTrace();
  });
  $('btn-trace-clear').addEventListener('click', () => {
    state.waypoints = [];
    recomputeManualTrace();
  });

  // Elevation drawer controls
  $('pace-select').addEventListener('change', (e) => {
    state.pace = e.target.value;
    if (state.activeRoute) {
      const k = state.pace === 'fast' ? 11.5 : state.pace === 'easy' ? 6.5 : 9;
      state.activeRoute.estTimeMin = Math.round((state.activeRoute.kmEffort / k) * 60);
      openElevDrawer(state.activeRoute);
    }
    if (state.generatedRoutes.length) {
      const k = state.pace === 'fast' ? 11.5 : state.pace === 'easy' ? 6.5 : 9;
      state.generatedRoutes.forEach((r) => {
        r.estTimeMin = Math.round((r.kmEffort / k) * 60);
      });
      renderGeneratedResults();
    }
  });
  $('btn-export-gpx').addEventListener('click', () => {
    if (!state.activeRoute) return;
    const fn = downloadGpx(state.activeRoute);
    toast(`GPX téléchargé : ${fn}`);
  });
  $('btn-toggle-drawer').addEventListener('click', () => {
    const drawer = $('elev-drawer');
    const col = drawer.classList.toggle('collapsed');
    $('app').classList.toggle('drawer-collapsed', col);
    $('app').classList.toggle('drawer-open', !col);
  });
}

// -----------------------------------------------------------------------------
// Bootstrap
// -----------------------------------------------------------------------------
async function boot() {
  populateControls();
  initMap();
  bindEvents();

  elevChart = new ElevationChart($('elev-canvas'), $('elev-tooltip'), (pt) => {
    if (!pt) {
      if (hoverMarker) {
        map.removeLayer(hoverMarker);
        hoverMarker = null;
      }
      return;
    }
    if (!hoverMarker) {
      hoverMarker = L.marker([pt.lat, pt.lon], {
        interactive: false,
        icon: L.divIcon({
          className: 'hover-pulse-dot',
          iconSize: [14, 14],
          iconAnchor: [7, 7],
        }),
        zIndexOffset: 1000,
      }).addTo(map);
    } else {
      hoverMarker.setLatLng([pt.lat, pt.lon]);
    }
  });

  try {
    const [graphRes, heatRes, trailsRes] = await Promise.all([
      fetch('./data/graph.json'),
      fetch('./data/heatmap.json'),
      fetch('./data/trails.json'),
    ]);
    if (!graphRes.ok || !heatRes.ok || !trailsRes.ok) {
      throw new Error('Impossible de charger les fichiers data/*.json');
    }

    $('loading-status').textContent = 'Indexation spatiale des sentiers…';
    const [graphData, heatData, trailsData] = await Promise.all([
      graphRes.json(),
      heatRes.json(),
      trailsRes.json(),
    ]);

    state.router = new TrailRouter(graphData);
    state.heatmapData = heatData;
    state.trails = trailsData.trails || [];

    vectorHeatLayer = createVectorHeatmapLayer(heatData, {
      opacity: state.heatOpacity,
      showHeat: true,
      showAvoid: state.showAvoid,
      darkBg: true,
    });
    vectorHeatLayer.addTo(map);
    applyHeatmapLayers();

    // Restaurer état depuis URL hash si présent
    const h = decodeStateFromHash();
    if (h) {
      if (h.distKm) {
        state.distKm = h.distKm;
        $('dist-slider').value = String(h.distKm);
        $('dist-val').textContent = String(h.distKm);
        $('dist-presets').querySelectorAll('.chip').forEach((c) =>
          c.classList.toggle('active', Number(c.dataset.dist) === h.distKm)
        );
      }
      if (h.mode === 'loop' || h.mode === 'out-and-back') {
        state.mode = h.mode;
        $('mode-selector').querySelectorAll('.seg-btn').forEach((b) =>
          b.classList.toggle('active', b.dataset.mode === h.mode)
        );
      }
      if (['trail', 'mixed', 'road'].includes(h.terrain)) {
        state.terrain = h.terrain;
        $('terrain-selector').querySelectorAll('.seg-btn').forEach((b) =>
          b.classList.toggle('active', b.dataset.terrain === h.terrain)
        );
      }
      if (['flat', 'balanced', 'hilly'].includes(h.elevPref)) {
        state.elevPref = h.elevPref;
        $('elev-selector').querySelectorAll('.seg-btn').forEach((b) =>
          b.classList.toggle('active', b.dataset.elev === h.elevPref)
        );
      }
      if (h.strictSafe === false) {
        state.strictSafe = false;
        $('strict-safe').checked = false;
      }
      if (['fusion', 'strava', 'osmgps', 'waymarked'].includes(h.heatMode)) {
        state.heatMode = h.heatMode;
        document.querySelectorAll('[data-heat-mode]').forEach((b) =>
          b.classList.toggle('active', b.dataset.heatMode === h.heatMode)
        );
        applyHeatmapLayers();
      }
      if (h.startLat != null && h.startLon != null && isInsideZone(h.startLat, h.startLon)) {
        setStartPoint(h.startLat, h.startLon, false);
        map.setView([h.startLat, h.startLon], 13);
      }
      if (['generate', 'trails', 'trace'].includes(h.tab)) {
        switchTab(h.tab);
      }
    }

    if (state.startLat == null) {
      $('map-hint').hidden = false;
    }

    renderTrailsList();
    $('loading-overlay').classList.add('done');
    setTimeout(() => $('loading-overlay').remove(), 320);
  } catch (err) {
    console.error(err);
    $('loading-status').textContent = `Erreur : ${err.message}`;
  }
}

boot();
