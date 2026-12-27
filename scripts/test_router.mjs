import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { TrailRouter, haversineM } from '../js/router.js';
import { ZONE_BOUNDS } from '../js/config.js';
import { buildGpxString } from '../js/gpx.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.join(__dirname, '..', 'data');

const graphData = JSON.parse(fs.readFileSync(path.join(dataDir, 'graph.json'), 'utf-8'));
const trailsData = JSON.parse(fs.readFileSync(path.join(dataDir, 'trails.json'), 'utf-8'));
const router = new TrailRouter(graphData);

console.log(`Loaded graph: ${router.nodeCount} nodes, ${router.edgeCount} edges, ${trailsData.trails.length} catalog trails.\n`);

const testSpots = [
  { name: 'Tan Rouge', lat: -21.0460, lon: 55.3130 },
  { name: "Dos d'Âne", lat: -20.9855, lon: 55.3775 },
  { name: 'Piton Maïdo', lat: -21.0695, lon: 55.3860 },
  { name: 'Saint-Paul Étang', lat: -21.0095, lon: 55.2690 },
  { name: 'Le Barachois', lat: -20.8732, lon: 55.4488 },
  { name: 'Parc du Colorado', lat: -20.9163, lon: 55.4375 },
];

let failures = 0;

function checkRoute(label, r) {
  const errs = [];
  if (!r || !r.coords || r.coords.length < 2) {
    errs.push('missing coords');
  } else {
    let maxJump = 0;
    for (let i = 0; i < r.coords.length; i++) {
      const [la, lo, el] = r.coords[i];
      if (!Number.isFinite(la) || !Number.isFinite(lo) || !Number.isFinite(el)) {
        errs.push(`NaN coord at ${i}`);
        break;
      }
      if (la < ZONE_BOUNDS.latMin - 0.005 || la > ZONE_BOUNDS.latMax + 0.005 ||
          lo < ZONE_BOUNDS.lonMin - 0.005 || lo > ZONE_BOUNDS.lonMax + 0.005) {
        errs.push(`out of bounds at ${i}: (${la},${lo})`);
        break;
      }
      if (i > 0) {
        const d = haversineM(r.coords[i - 1][0], r.coords[i - 1][1], la, lo);
        if (d > maxJump) maxJump = d;
      }
    }
    // Check GPX
    const gpx = buildGpxString(r);
    if (!gpx.includes('<gpx') || !gpx.includes('<trkpt') || !gpx.includes('</gpx>')) {
      errs.push('invalid GPX XML');
    }
    if (maxJump > 1200) {
      errs.push(`large jump=${Math.round(maxJump)}m`);
    }
  }
  if (errs.length) {
    console.log(`  [FAIL] ${label}: ${errs.join(', ')}`);
    failures++;
  }
}

console.log('=== BOUCLES (5, 10, 20 km) ===');
let goodLoopSpots = 0;
for (const spot of testSpots) {
  let spotLowOverlap = 0;
  for (const distKm of [5, 10, 20]) {
    const t0 = performance.now();
    const res = router.generateLoops(spot.lat, spot.lon, { distKm, terrain: 'trail', strictSafe: true });
    const ms = Math.round(performance.now() - t0);
    const best = res.routes[0];
    if (!best) {
      console.log(`  [FAIL] ${spot.name} ${distKm}km: 0 routes (${ms}ms)`);
      failures++;
      continue;
    }
    const overlapOk = best.kind === 'loop' && best.overlapPct <= 40;
    if (overlapOk) spotLowOverlap++;
    console.log(
      `  ${spot.name.padEnd(18)} ${String(distKm).padStart(2)}km | n=${res.routes.length} | ${String(ms).padStart(3)}ms | ` +
      `best=${(best.distanceM / 1000).toFixed(1)}km D+${best.gainM}m ovlp=${best.overlapPct}% trail=${best.surfacePct.trail}% ` +
      `conf=${best.confidencePct}% [${best.kind}] ${best.name}`
    );
    res.routes.forEach((r, idx) => checkRoute(`${spot.name} loop ${distKm}k #${idx}`, r));
  }
  if (spotLowOverlap >= 2) goodLoopSpots++;
}
console.log(`Spots with >=2 clean loops (<=40% overlap): ${goodLoopSpots}/${testSpots.length}\n`);

console.log('=== ALLER-RETOURS (8, 15 km) ===');
for (const spot of testSpots) {
  for (const distKm of [8, 15]) {
    const t0 = performance.now();
    const res = router.generateOutAndBack(spot.lat, spot.lon, { distKm, terrain: 'trail', strictSafe: true });
    const ms = Math.round(performance.now() - t0);
    const best = res.routes[0];
    if (!best) {
      console.log(`  [FAIL] ${spot.name} A/R ${distKm}km: 0 routes`);
      failures++;
      continue;
    }
    console.log(
      `  ${spot.name.padEnd(18)} A/R ${String(distKm).padStart(2)}km | n=${res.routes.length} | ${String(ms).padStart(3)}ms | ` +
      `best=${(best.distanceM / 1000).toFixed(1)}km D+${best.gainM}m trail=${best.surfacePct.trail}% conf=${best.confidencePct}% ${best.name}`
    );
    res.routes.forEach((r, idx) => checkRoute(`${spot.name} A/R ${distKm}k #${idx}`, r));
  }
}

console.log('\n=== LIAISON CATALOGUE (connectToCatalogTrail) ===');
const scout = trailsData.trails.find((t) => /scout|cap noir|providence|colorado/i.test(t.name)) || trailsData.trails[0];
const linked = router.connectToCatalogTrail(-20.9855, 55.3775, scout, { terrain: 'trail' });
if (linked) {
  console.log(`  Dos d'Âne -> ${scout.name}: ${(linked.distanceM / 1000).toFixed(1)} km, D+${linked.gainM} m`);
  checkRoute('connectToCatalogTrail', linked);
} else {
  console.log(`  [WARN] Dos d'Âne -> ${scout.name} returned null`);
}

console.log('\n=== MODE TRACER (3 waypoints) ===');
const manual = router.routeWaypoints([
  [-21.0460, 55.3130],
  [-21.0360, 55.3320],
  [-21.0490, 55.3250],
], { terrain: 'trail' });
if (manual) {
  console.log(`  Manual Tan Rouge 3 pts: ${(manual.distanceM / 1000).toFixed(2)} km, D+${manual.gainM} m, trail=${manual.surfacePct.trail}%`);
  checkRoute('manualTrace', manual);
} else {
  console.log('  [FAIL] manualTrace returned null');
  failures++;
}

console.log(`\nDONE — Failures: ${failures}`);
process.exit(failures > 0 ? 1 : 0);
