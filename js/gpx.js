// Générateur GPX 1.1 propre (Garmin / Coros / Suunto / Strava / Intervals.icu) + partage URL hash

function escapeXml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function slugify(text) {
  return String(text || 'itineraire')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'itineraire';
}

/**
 * Construit un XML GPX 1.1 valide à partir d'un tableau de points [lat, lon, ele].
 */
export function buildGpxString(route) {
  const name = route.name || 'Itinéraire RUN974';
  const distKm = ((route.distanceM || 0) / 1000).toFixed(2);
  const gainM = Math.round(route.gainM || 0);
  const desc = `RUN974 Nord & Ouest · ${distKm} km · D+ ${gainM} m`;
  const iso = new Date().toISOString();

  const coords = route.coords || [];
  const trkpts = coords
    .map((p) => {
      const lat = Number(p[0]).toFixed(6);
      const lon = Number(p[1]).toFixed(6);
      const ele = Number.isFinite(p[2]) ? `<ele>${Math.round(p[2])}</ele>` : '';
      return `      <trkpt lat="${lat}" lon="${lon}">${ele}</trkpt>`;
    })
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="RUN974 Nord &amp; Ouest" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata>
    <name>${escapeXml(name)}</name>
    <desc>${escapeXml(desc)}</desc>
    <time>${iso}</time>
  </metadata>
  <trk>
    <name>${escapeXml(name)}</name>
    <type>trail_running</type>
    <trkseg>
${trkpts}
    </trkseg>
  </trk>
</gpx>
`;
}

export function downloadGpx(route) {
  const xml = buildGpxString(route);
  const blob = new Blob([xml], { type: 'application/gpx+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const distLabel = ((route.distanceM || 0) / 1000).toFixed(1).replace('.', '-');
  const filename = `run974-${slugify(route.name)}-${distLabel}km.gpx`;
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, 150);
  return filename;
}

export function encodeStateToHash(state) {
  const p = new URLSearchParams();
  if (state.startLat != null && state.startLon != null) {
    p.set('lat', state.startLat.toFixed(5));
    p.set('lon', state.startLon.toFixed(5));
  }
  if (state.tab) p.set('tab', state.tab);
  if (state.mode) p.set('mode', state.mode);
  if (state.distKm) p.set('dist', String(state.distKm));
  if (state.terrain) p.set('terrain', state.terrain);
  if (state.direction && state.direction !== 'auto') p.set('dir', state.direction);
  if (state.elevPref && state.elevPref !== 'balanced') p.set('elev', state.elevPref);
  if (state.strictSafe === false) p.set('safe', '0');
  if (state.heatMode && state.heatMode !== 'fusion') p.set('heat', state.heatMode);
  return '#' + p.toString();
}

export function decodeStateFromHash() {
  const raw = (window.location.hash || '').replace(/^#/, '');
  if (!raw) return null;
  const p = new URLSearchParams(raw);
  const lat = p.has('lat') ? parseFloat(p.get('lat')) : null;
  const lon = p.has('lon') ? parseFloat(p.get('lon')) : null;
  return {
    startLat: Number.isFinite(lat) ? lat : null,
    startLon: Number.isFinite(lon) ? lon : null,
    tab: p.get('tab') || null,
    mode: p.get('mode') || null,
    distKm: p.has('dist') ? Math.max(3, Math.min(45, Number(p.get('dist')))) : null,
    terrain: p.get('terrain') || null,
    direction: p.get('dir') || null,
    elevPref: p.get('elev') || null,
    strictSafe: p.has('safe') ? p.get('safe') !== '0' : null,
    heatMode: p.get('heat') || null,
  };
}
