// Moteur de routage trail & running 100 % client-side (ES module pur, zéro dépendance)
// Compatible navigateur & Node.js

import {
  FLAG_RISKY,
  FLAG_NAMED_TRAIL,
  FLAG_ROUTE_REL,
  FLAG_GR,
  DIRECTIONS,
  PACE_PROFILES,
} from './config.js';

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const EARTH_R = 6371000;
const GRID_STEP = 0.005; // ~550 m

export function haversineM(lat1, lon1, lat2, lon2) {
  const p1 = lat1 * DEG2RAD;
  const p2 = lat2 * DEG2RAD;
  const dp = p2 - p1;
  const dl = (lon2 - lon1) * DEG2RAD;
  const a = Math.sin(dp * 0.5) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl * 0.5) ** 2;
  return 2 * EARTH_R * Math.asin(Math.min(1, Math.sqrt(a)));
}

export function bearingDeg(lat1, lon1, lat2, lon2) {
  const p1 = lat1 * DEG2RAD;
  const p2 = lat2 * DEG2RAD;
  const dl = (lon2 - lon1) * DEG2RAD;
  const y = Math.sin(dl) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return ((Math.atan2(y, x) * RAD2DEG) + 360) % 360;
}

function angleDiffDeg(a, b) {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

class MinHeap {
  constructor() {
    this.keys = [];
    this.vals = [];
  }
  get size() {
    return this.keys.length;
  }
  push(key, val) {
    const keys = this.keys;
    const vals = this.vals;
    let i = keys.length;
    keys.push(key);
    vals.push(val);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (keys[p] <= key) break;
      keys[i] = keys[p];
      vals[i] = vals[p];
      i = p;
    }
    keys[i] = key;
    vals[i] = val;
  }
  pop() {
    const keys = this.keys;
    const vals = this.vals;
    const n = keys.length;
    if (n === 0) return -1;
    const topVal = vals[0];
    const lastK = keys.pop();
    const lastV = vals.pop();
    if (n > 1) {
      let i = 0;
      const len = n - 1;
      while (true) {
        let l = (i << 1) + 1;
        let r = l + 1;
        let smallest = i;
        let smallestK = lastK;
        if (l < len && keys[l] < smallestK) {
          smallest = l;
          smallestK = keys[l];
        }
        if (r < len && keys[r] < smallestK) {
          smallest = r;
          smallestK = keys[r];
        }
        if (smallest === i) break;
        keys[i] = keys[smallest];
        vals[i] = vals[smallest];
        i = smallest;
      }
      keys[i] = lastK;
      vals[i] = lastV;
    }
    return topVal;
  }
}

export class TrailRouter {
  constructor(graphData) {
    this.meta = graphData.meta || {};
    this.names = graphData.names || [];

    const rawNodes = graphData.nodes;
    this.nodeCount = rawNodes.length / 3;
    this.nodeLat = new Float32Array(this.nodeCount);
    this.nodeLon = new Float32Array(this.nodeCount);
    this.nodeEle = new Int16Array(this.nodeCount);

    for (let i = 0; i < this.nodeCount; i++) {
      this.nodeLat[i] = rawNodes[i * 3] * 1e-5;
      this.nodeLon[i] = rawNodes[i * 3 + 1] * 1e-5;
      this.nodeEle[i] = rawNodes[i * 3 + 2];
    }

    const rawEdges = graphData.edges;
    this.edgeCount = rawEdges.length;
    this.edgeU = new Int32Array(this.edgeCount);
    this.edgeV = new Int32Array(this.edgeCount);
    this.edgeDist = new Int32Array(this.edgeCount);
    this.edgeUp = new Int16Array(this.edgeCount);
    this.edgeDn = new Int16Array(this.edgeCount);
    this.edgePop = new Uint8Array(this.edgeCount);
    this.edgeCls = new Uint8Array(this.edgeCount);
    this.edgeFlags = new Uint8Array(this.edgeCount);
    this.edgeName = new Int32Array(this.edgeCount);
    this.edgePts = new Array(this.edgeCount);

    // Adjacence compacte : chaque entrée packe edgeIdx & dir (1=u->v, 0=v->u)
    const adjCounts = new Int32Array(this.nodeCount);
    for (let i = 0; i < this.edgeCount; i++) {
      const e = rawEdges[i];
      this.edgeU[i] = e[0];
      this.edgeV[i] = e[1];
      this.edgeDist[i] = e[2];
      this.edgeUp[i] = e[3];
      this.edgeDn[i] = e[4];
      this.edgePop[i] = e[5];
      this.edgeCls[i] = e[6];
      this.edgeFlags[i] = e[7];
      this.edgeName[i] = e[8];
      this.edgePts[i] = e[9] || [];
      adjCounts[e[0]]++;
      adjCounts[e[1]]++;
    }

    this.adjStart = new Int32Array(this.nodeCount + 1);
    for (let i = 0; i < this.nodeCount; i++) {
      this.adjStart[i + 1] = this.adjStart[i] + adjCounts[i];
    }
    this.adjEdge = new Int32Array(this.edgeCount * 2);
    this.adjDir = new Uint8Array(this.edgeCount * 2); // 1: u->v, 0: v->u
    this.adjTo = new Int32Array(this.edgeCount * 2);
    const cursor = this.adjStart.slice();
    for (let i = 0; i < this.edgeCount; i++) {
      const u = this.edgeU[i];
      const v = this.edgeV[i];
      const p1 = cursor[u]++;
      this.adjEdge[p1] = i;
      this.adjDir[p1] = 1;
      this.adjTo[p1] = v;
      const p2 = cursor[v]++;
      this.adjEdge[p2] = i;
      this.adjDir[p2] = 0;
      this.adjTo[p2] = u;
    }

    // Drapeau de nœud sûr (au moins une arête non risquée) & degré
    this.nodeSafe = new Uint8Array(this.nodeCount);
    this.nodeHasTrail = new Uint8Array(this.nodeCount);
    for (let i = 0; i < this.edgeCount; i++) {
      const safe = (this.edgeFlags[i] & FLAG_RISKY) === 0;
      const isTrail = this.edgeCls[i] <= 1;
      if (safe) {
        this.nodeSafe[this.edgeU[i]] = 1;
        this.nodeSafe[this.edgeV[i]] = 1;
      }
      if (isTrail && safe) {
        this.nodeHasTrail[this.edgeU[i]] = 1;
        this.nodeHasTrail[this.edgeV[i]] = 1;
      }
    }

    // Taille des composantes connexes (évite de s'accrocher sur un îlot isolé)
    const compId = new Int32Array(this.nodeCount).fill(-1);
    const compSizes = [];
    let cid = 0;
    for (let i = 0; i < this.nodeCount; i++) {
      if (compId[i] !== -1) continue;
      const stack = [i];
      compId[i] = cid;
      let sz = 0;
      while (stack.length) {
        const u = stack.pop();
        sz++;
        const s = this.adjStart[u];
        const e = this.adjStart[u + 1];
        for (let k = s; k < e; k++) {
          const v = this.adjTo[k];
          if (compId[v] === -1) {
            compId[v] = cid;
            stack.push(v);
          }
        }
      }
      compSizes.push(sz);
      cid++;
    }
    this.nodeCompSize = new Int32Array(this.nodeCount);
    let maxSz = 0;
    for (let i = 0; i < this.nodeCount; i++) {
      const sz = compSizes[compId[i]];
      this.nodeCompSize[i] = sz;
      if (sz > maxSz) maxSz = sz;
    }
    this.mainCompThreshold = Math.max(500, Math.floor(maxSz * 0.25));

    // Index spatial en grille (~550 m)
    this.grid = new Map();
    for (let i = 0; i < this.nodeCount; i++) {
      const key = this._cellKey(this.nodeLat[i], this.nodeLon[i]);
      let bucket = this.grid.get(key);
      if (!bucket) {
        bucket = [];
        this.grid.set(key, bucket);
      }
      bucket.push(i);
    }
  }

  _cellKey(lat, lon) {
    const r = Math.floor(lat / GRID_STEP);
    const c = Math.floor(lon / GRID_STEP);
    return (r + 10000) * 100000 + (c + 10000);
  }

  /**
   * Trouve le nœud routable le plus proche (favorise la composante principale et les sentiers sûrs).
   */
  snapToGraph(lat, lon, opts = {}) {
    const strictSafe = opts.strictSafe !== false;
    const preferTrail = opts.preferTrail === true;
    const radii = [1, 2, 4, 8, 16]; // en cellules (~550m..8.8km)
    const r0 = Math.floor(lat / GRID_STEP);
    const c0 = Math.floor(lon / GRID_STEP);

    for (const requireMain of [true, false]) {
      for (const rad of radii) {
        if (requireMain && rad > 4) break;
        let bestNode = -1;
        let bestScore = Infinity;
        let bestDist = Infinity;
        for (let dr = -rad; dr <= rad; dr++) {
          for (let dc = -rad; dc <= rad; dc++) {
            const key = (r0 + dr + 10000) * 100000 + (c0 + dc + 10000);
            const bucket = this.grid.get(key);
            if (!bucket) continue;
            for (let k = 0; k < bucket.length; k++) {
              const nid = bucket[k];
              if (strictSafe && !this.nodeSafe[nid]) continue;
              if (requireMain && this.nodeCompSize[nid] < this.mainCompThreshold) continue;
              const d = haversineM(lat, lon, this.nodeLat[nid], this.nodeLon[nid]);
              let score = d;
              if (preferTrail && this.nodeHasTrail[nid] && d < 220) {
                score -= 45;
              }
              if (score < bestScore) {
                bestScore = score;
                bestDist = d;
                bestNode = nid;
              }
            }
          }
        }
        if (bestNode !== -1 && (bestDist < rad * 620 || (!requireMain && rad === 16))) {
          return {
            node: bestNode,
            lat: this.nodeLat[bestNode],
            lon: this.nodeLon[bestNode],
            ele: this.nodeEle[bestNode],
            distM: Math.round(bestDist),
            label: this._bestNodeName(bestNode),
          };
        }
      }
    }
    return null;
  }

  _bestNodeName(nid) {
    const s = this.adjStart[nid];
    const e = this.adjStart[nid + 1];
    let bestName = '';
    let bestPop = -1;
    for (let i = s; i < e; i++) {
      const ei = this.adjEdge[i];
      const ni = this.edgeName[ei];
      if (ni >= 0 && this.edgePop[ei] > bestPop) {
        bestPop = this.edgePop[ei];
        bestName = this.names[ni];
      }
    }
    return bestName || 'Sentier / voie locale';
  }

  edgeCost(edgeIdx, dir, prefs, penalties) {
    const flags = this.edgeFlags[edgeIdx];
    if (prefs.strictSafe && (flags & FLAG_RISKY)) return Infinity;

    const d = this.edgeDist[edgeIdx];
    if (d <= 0) return 0.5;
    const cls = this.edgeCls[edgeIdx];
    const pop = this.edgePop[edgeIdx];

    let mult = 1.0;
    if (prefs.terrain === 'trail') {
      if (cls === 0) mult = 0.62;
      else if (cls === 1) mult = 0.78;
      else mult = 1.65;
    } else if (prefs.terrain === 'road') {
      if (cls === 0) mult = 1.55;
      else if (cls === 1) mult = 1.15;
      else mult = 0.72;
    } else {
      // mixed
      if (cls === 0) mult = 0.80;
      else if (cls === 1) mult = 0.85;
      else mult = 1.05;
    }

    // Bonus Heatmap / Fréquentation
    mult *= 1.25 - 0.55 * (pop / 100);

    // Bonus léger si sentier GR/PR connu
    if (flags & FLAG_GR) mult *= 0.90;
    else if (flags & FLAG_ROUTE_REL) mult *= 0.94;

    if (!prefs.strictSafe && (flags & FLAG_RISKY)) {
      mult *= 2.4;
    }

    const up = dir === 1 ? this.edgeUp[edgeIdx] : this.edgeDn[edgeIdx];
    let cost = d * mult;
    if (prefs.elevPref === 'flat') {
      cost += up * 8.0;
    } else if (prefs.elevPref === 'balanced') {
      cost += up * 1.4;
    } else if (prefs.elevPref === 'hilly') {
      if (cls <= 1 && up / Math.max(1, d) > 0.05) {
        cost *= 0.85;
      }
    }

    if (penalties) {
      const p = penalties.get(edgeIdx);
      if (p) cost *= p;
    }
    return cost;
  }

  /**
   * Plus court chemin A* entre startNode et endNode.
   */
  findPath(startNode, endNode, prefs = {}, penalties = null) {
    if (startNode === endNode) {
      return { nodes: [startNode], edges: [], dirs: [], distM: 0, cost: 0 };
    }
    const normPrefs = {
      terrain: prefs.terrain || 'trail',
      elevPref: prefs.elevPref || 'balanced',
      strictSafe: prefs.strictSafe !== false,
    };

    const gScore = new Map();
    const parentNode = new Map();
    const parentEdge = new Map();
    const parentDir = new Map();
    const closed = new Set();

    const tLat = this.nodeLat[endNode];
    const tLon = this.nodeLon[endNode];
    const hFactor = 0.35; // strictement admissible (min mult * min pop * min hilly)

    const heap = new MinHeap();
    gScore.set(startNode, 0);
    heap.push(haversineM(this.nodeLat[startNode], this.nodeLon[startNode], tLat, tLon) * hFactor, startNode);

    let iters = 0;
    const maxIters = prefs.maxIters || 45000;

    while (heap.size > 0 && iters++ < maxIters) {
      const cur = heap.pop();
      if (closed.has(cur)) continue;
      if (cur === endNode) {
        const nodes = [endNode];
        const edges = [];
        const dirs = [];
        let distM = 0;
        let x = endNode;
        while (x !== startNode) {
          const ei = parentEdge.get(x);
          const dr = parentDir.get(x);
          const px = parentNode.get(x);
          edges.push(ei);
          dirs.push(dr);
          nodes.push(px);
          distM += this.edgeDist[ei];
          x = px;
        }
        nodes.reverse();
        edges.reverse();
        dirs.reverse();
        return { nodes, edges, dirs, distM, cost: gScore.get(endNode) };
      }
      closed.add(cur);
      const curG = gScore.get(cur);
      const s = this.adjStart[cur];
      const e = this.adjStart[cur + 1];
      for (let i = s; i < e; i++) {
        const nb = this.adjTo[i];
        if (closed.has(nb)) continue;
        const ei = this.adjEdge[i];
        const dr = this.adjDir[i];
        const stepCost = this.edgeCost(ei, dr, normPrefs, penalties);
        if (!Number.isFinite(stepCost)) continue;
        const ng = curG + stepCost;
        const old = gScore.get(nb);
        if (old === undefined || ng < old) {
          gScore.set(nb, ng);
          parentNode.set(nb, cur);
          parentEdge.set(nb, ei);
          parentDir.set(nb, dr);
          const h = haversineM(this.nodeLat[nb], this.nodeLon[nb], tLat, tLon) * hFactor;
          heap.push(ng + h, nb);
        }
      }
    }
    return null;
  }

  /**
   * Dijkstra exploratoire limité en distance réelle cumulée.
   */
  _explore(startNode, maxRealDistM, prefs) {
    const costMap = new Map();
    const realDistMap = new Map();
    const parentNode = new Map();
    const parentEdge = new Map();
    const parentDir = new Map();
    const popSumMap = new Map();
    const trailDistMap = new Map();
    const closed = new Set();
    const settled = [];

    const heap = new MinHeap();
    costMap.set(startNode, 0);
    realDistMap.set(startNode, 0);
    popSumMap.set(startNode, 0);
    trailDistMap.set(startNode, 0);
    heap.push(0, startNode);

    const sLat = this.nodeLat[startNode];
    const sLon = this.nodeLon[startNode];

    while (heap.size > 0) {
      const cur = heap.pop();
      if (closed.has(cur)) continue;
      closed.add(cur);
      const rDist = realDistMap.get(cur);
      const curCost = costMap.get(cur);
      if (cur !== startNode && rDist >= maxRealDistM * 0.18) {
        settled.push({
          node: cur,
          realDist: rDist,
          cost: curCost,
          avgPop: popSumMap.get(cur) / Math.max(1, rDist),
          trailPct: trailDistMap.get(cur) / Math.max(1, rDist),
          brg: bearingDeg(sLat, sLon, this.nodeLat[cur], this.nodeLon[cur]),
        });
      }
      if (rDist >= maxRealDistM) continue;

      const s = this.adjStart[cur];
      const e = this.adjStart[cur + 1];
      for (let i = s; i < e; i++) {
        const nb = this.adjTo[i];
        if (closed.has(nb)) continue;
        const ei = this.adjEdge[i];
        const dr = this.adjDir[i];
        const stepCost = this.edgeCost(ei, dr, prefs, null);
        if (!Number.isFinite(stepCost)) continue;
        const stepDist = this.edgeDist[ei];
        const nr = rDist + stepDist;
        if (nr > maxRealDistM * 1.15) continue;
        const ng = curCost + stepCost;
        const old = costMap.get(nb);
        if (old === undefined || ng < old) {
          costMap.set(nb, ng);
          realDistMap.set(nb, nr);
          parentNode.set(nb, cur);
          parentEdge.set(nb, ei);
          parentDir.set(nb, dr);
          popSumMap.set(nb, popSumMap.get(cur) + this.edgePop[ei] * stepDist);
          trailDistMap.set(
            nb,
            trailDistMap.get(cur) + (this.edgeCls[ei] <= 1 ? stepDist : 0)
          );
          heap.push(ng, nb);
        }
      }
    }

    return { settled, parentNode, parentEdge, parentDir, realDistMap };
  }

  _reconstructFromTree(startNode, targetNode, tree) {
    const nodes = [targetNode];
    const edges = [];
    const dirs = [];
    let x = targetNode;
    while (x !== startNode) {
      const p = tree.parentNode.get(x);
      if (p === undefined) return null;
      edges.push(tree.parentEdge.get(x));
      dirs.push(tree.parentDir.get(x));
      nodes.push(p);
      x = p;
    }
    nodes.reverse();
    edges.reverse();
    dirs.reverse();
    return { nodes, edges, dirs };
  }

  _expandEdgeCoords(edgeIdx, dir) {
    const u = this.edgeU[edgeIdx];
    const v = this.edgeV[edgeIdx];
    const rawPts = this.edgePts[edgeIdx];
    const list = [];

    let prevLat = Math.round(this.nodeLat[u] * 1e5);
    let prevLon = Math.round(this.nodeLon[u] * 1e5);
    let prevEle = this.nodeEle[u];
    list.push([this.nodeLat[u], this.nodeLon[u], this.nodeEle[u]]);

    for (let i = 0; i < rawPts.length; i += 3) {
      prevLat += rawPts[i];
      prevLon += rawPts[i + 1];
      prevEle += rawPts[i + 2];
      list.push([prevLat * 1e-5, prevLon * 1e-5, prevEle]);
    }
    list.push([this.nodeLat[v], this.nodeLon[v], this.nodeEle[v]]);

    if (dir === 0) list.reverse();
    return list;
  }

  /**
   * Construit l'objet itinéraire complet (géométrie, D+, surfaces, confiance, temps, noms).
   */
  buildRouteObject(edges, dirs, meta = {}) {
    const coords = [];
    let distM = 0;
    let gainM = 0;
    let lossM = 0;
    let popSum = 0;
    let trailDist = 0;
    let trackDist = 0;
    let roadDist = 0;
    let safeDist = 0;
    let hasRisky = false;
    const edgeSeen = new Set();
    let repeatedDist = 0;
    const nameWeights = new Map();

    for (let i = 0; i < edges.length; i++) {
      const ei = edges[i];
      const dr = dirs[i];
      const d = this.edgeDist[ei];
      distM += d;
      gainM += dr === 1 ? this.edgeUp[ei] : this.edgeDn[ei];
      lossM += dr === 1 ? this.edgeDn[ei] : this.edgeUp[ei];
      popSum += this.edgePop[ei] * d;

      const cls = this.edgeCls[ei];
      if (cls === 0) trailDist += d;
      else if (cls === 1) trackDist += d;
      else roadDist += d;

      const flags = this.edgeFlags[ei];
      if (flags & FLAG_RISKY) {
        hasRisky = true;
      } else if (this.edgePop[ei] >= 48 || (flags & (FLAG_NAMED_TRAIL | FLAG_ROUTE_REL | FLAG_GR))) {
        safeDist += d;
      }

      if (edgeSeen.has(ei)) {
        repeatedDist += d;
      } else {
        edgeSeen.add(ei);
      }

      const nIdx = this.edgeName[ei];
      if (nIdx >= 0) {
        const nm = this.names[nIdx];
        nameWeights.set(nm, (nameWeights.get(nm) || 0) + d);
      }

      const seg = this._expandEdgeCoords(ei, dr);
      for (let k = i === 0 ? 0 : 1; k < seg.length; k++) {
        coords.push(seg[k]);
      }
    }

    let minEle = Infinity;
    let maxEle = -Infinity;
    for (let i = 0; i < coords.length; i++) {
      const el = coords[i][2];
      if (el < minEle) minEle = el;
      if (el > maxEle) maxEle = el;
    }
    if (!Number.isFinite(minEle)) {
      minEle = 0;
      maxEle = 0;
    }

    const denom = Math.max(1, distM);
    const avgPop = Math.round(popSum / denom);
    const trailPct = Math.round((trailDist / denom) * 100);
    const trackPct = Math.round((trackDist / denom) * 100);
    const roadPct = Math.max(0, 100 - trailPct - trackPct);
    const confidencePct = Math.min(99, Math.round((safeDist / denom) * 100));
    const overlapPct = Math.round((repeatedDist / denom) * 100);

    const topNames = [...nameWeights.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
      .map((x) => x[0]);

    const distKm = distM / 1000;
    const kmEffort = distKm + gainM / 100;
    const paceKey = meta.pace || 'medium';
    const pace = PACE_PROFILES[paceKey] || PACE_PROFILES.medium;
    const estTimeMin = Math.round((kmEffort / pace.kmEffortPerHour) * 60);

    return {
      id: meta.id || `route-${Math.random().toString(36).slice(2, 8)}`,
      name: meta.name || topNames[0] || 'Itinéraire Trail 974',
      label: meta.label || '',
      kind: meta.kind || 'loop',
      distanceM: Math.round(distM),
      gainM: Math.round(gainM),
      lossM: Math.round(lossM),
      minEle: Math.round(minEle),
      maxEle: Math.round(maxEle),
      avgPop,
      surfacePct: { trail: trailPct, track: trackPct, road: roadPct },
      confidencePct,
      overlapPct,
      hasRisky,
      kmEffort: Number(kmEffort.toFixed(1)),
      estTimeMin,
      topNames,
      coords,
      edgeSet: edgeSeen,
      edges,
      dirs,
    };
  }

  _jaccardOverlap(routeA, routeB) {
    let interDist = 0;
    let unionDist = 0;
    const seen = new Set();
    for (const ei of routeA.edgeSet) {
      seen.add(ei);
      const d = this.edgeDist[ei];
      unionDist += d;
      if (routeB.edgeSet.has(ei)) interDist += d;
    }
    for (const ei of routeB.edgeSet) {
      if (!seen.has(ei)) unionDist += this.edgeDist[ei];
    }
    return unionDist > 0 ? interDist / unionDist : 0;
  }

  _targetDirectionDeg(dirId) {
    const found = DIRECTIONS.find((d) => d.id === dirId);
    return found ? found.deg : null;
  }

  _assignLabels(routes) {
    if (!routes.length) return routes;
    routes[0].label = 'Recommandée';
    if (routes.length >= 2) {
      const rest = routes.slice(1);
      const maxGain = Math.max(...rest.map((r) => r.gainM));
      const maxTrail = Math.max(...rest.map((r) => r.surfacePct.trail));
      rest.forEach((r, idx) => {
        if (idx === 0 && r.gainM === maxGain && r.gainM > routes[0].gainM + 60) {
          r.label = 'Plus de D+';
        } else if (r.surfacePct.trail === maxTrail && r.surfacePct.trail > routes[0].surfacePct.trail + 5) {
          r.label = 'Plus de sentier';
        } else {
          r.label = `Variante ${idx + 2}`;
        }
      });
    }
    return routes;
  }

  /**
   * Génère jusqu'à 3 itinéraires Aller-Retour distincts.
   */
  generateOutAndBack(startLat, startLon, options = {}) {
    const targetDistM = Math.max(2000, (options.distKm || 10) * 1000);
    const prefs = {
      terrain: options.terrain || 'trail',
      elevPref: options.elevPref || 'balanced',
      strictSafe: options.strictSafe !== false,
    };
    const dirDeg = this._targetDirectionDeg(options.direction || 'auto');
    const snap = this.snapToGraph(startLat, startLon, {
      strictSafe: prefs.strictSafe,
      preferTrail: prefs.terrain === 'trail',
    });
    if (!snap) return { snap: null, routes: [] };

    const halfTarget = targetDistM * 0.5;
    const tree = this._explore(snap.node, halfTarget * 1.24, prefs);

    const pickCandidates = (loRatio, hiRatio, allowWideDir) => {
      const lo = halfTarget * loRatio;
      const hi = halfTarget * hiRatio;
      const cands = [];
      for (let i = 0; i < tree.settled.length; i++) {
        const s = tree.settled[i];
        if (s.realDist < lo || s.realDist > hi) continue;
        if (dirDeg !== null && !allowWideDir && angleDiffDeg(s.brg, dirDeg) > 48) continue;
        const distErr = Math.abs(s.realDist - halfTarget) / halfTarget;
        const terrainMatch =
          prefs.terrain === 'trail'
            ? s.trailPct
            : prefs.terrain === 'road'
              ? 1 - s.trailPct
              : 0.7;
        const eleDiff = this.nodeEle[s.node] - this.nodeEle[snap.node];
        const elevBonus =
          prefs.elevPref === 'hilly'
            ? Math.min(0.25, Math.max(0, eleDiff / 1200))
            : prefs.elevPref === 'flat'
              ? -Math.min(0.3, Math.abs(eleDiff) / 600)
              : 0;
        const score =
          (1 - distErr) * 1.6 +
          (s.avgPop / 100) * 1.15 +
          terrainMatch * 0.7 +
          elevBonus;
        cands.push({ ...s, score });
      }
      cands.sort((a, b) => b.score - a.score);
      return cands;
    };

    let cands = pickCandidates(0.84, 1.16, false);
    if (cands.length < 3) cands = pickCandidates(0.70, 1.28, false);
    if (cands.length < 3 && dirDeg !== null) cands = pickCandidates(0.70, 1.28, true);

    const selected = [];
    for (const c of cands) {
      if (selected.length >= 3) break;
      const tooClose = selected.some((s) => angleDiffDeg(s.brg, c.brg) < 38);
      if (tooClose && selected.length < 3 && cands.length > 6) continue;
      const out = this._reconstructFromTree(snap.node, c.node, tree);
      if (!out || !out.edges.length) continue;
      const backEdges = out.edges.slice().reverse();
      const backDirs = out.dirs.slice().reverse().map((d) => (d === 1 ? 0 : 1));
      const fullEdges = out.edges.concat(backEdges);
      const fullDirs = out.dirs.concat(backDirs);
      const targetName = this._bestNodeName(c.node);
      const route = this.buildRouteObject(fullEdges, fullDirs, {
        kind: 'out-and-back',
        pace: options.pace,
        name:
          targetName && targetName !== 'Sentier / voie locale'
            ? `A/R · ${targetName}`
            : `Aller-Retour ${Math.round((fullEdges.length ? c.realDist * 2 : targetDistM) / 1000)} km`,
      });
      const dup = selected.some((r) => r.route && this._jaccardOverlap(r.route, route) > 0.55);
      if (!dup) {
        selected.push({ brg: c.brg, route });
      }
    }

    const routes = selected.map((x) => x.route);
    return { snap, routes: this._assignLabels(routes) };
  }

  /**
   * Génère jusqu'à 3 Boucles distinctes (privilégie recouvrement faible & sentiers populaires).
   */
  generateLoops(startLat, startLon, options = {}) {
    const targetDistM = Math.max(2000, (options.distKm || 10) * 1000);
    const prefs = {
      terrain: options.terrain || 'trail',
      elevPref: options.elevPref || 'balanced',
      strictSafe: options.strictSafe !== false,
    };
    const dirDeg = this._targetDirectionDeg(options.direction || 'auto');
    const snap = this.snapToGraph(startLat, startLon, {
      strictSafe: prefs.strictSafe,
      preferTrail: prefs.terrain === 'trail',
    });
    if (!snap) return { snap: null, routes: [] };

    const tree = this._explore(snap.node, targetDistM * 0.58, prefs);
    if (!tree.settled.length) return { snap, routes: [] };

    const sectors = [];
    for (let deg = 0; deg < 360; deg += 30) {
      if (dirDeg === null || angleDiffDeg(deg, dirDeg) <= 55) {
        sectors.push(deg);
      }
    }

    const pickSectorNode = (sectorDeg, minR, maxR, halfCone = 28) => {
      let best = null;
      let bestScore = -Infinity;
      for (let i = 0; i < tree.settled.length; i++) {
        const s = tree.settled[i];
        if (s.realDist < minR || s.realDist > maxR) continue;
        if (angleDiffDeg(s.brg, sectorDeg) > halfCone) continue;
        const distCenter = 1 - Math.abs(s.realDist - (minR + maxR) * 0.5) / ((maxR - minR) * 0.6 + 1);
        const trailMatch =
          prefs.terrain === 'trail' ? s.trailPct : prefs.terrain === 'road' ? 1 - s.trailPct : 0.7;
        const sc = distCenter * 0.9 + (s.avgPop / 100) * 1.2 + trailMatch * 0.75;
        if (sc > bestScore) {
          bestScore = sc;
          best = s;
        }
      }
      return best;
    };

    const buildPenalties = (outPath) => {
      const pen = new Map();
      for (let i = 0; i < outPath.edges.length; i++) {
        pen.set(outPath.edges[i], 8.5);
      }
      // Pénaliser légèrement les arêtes incidentes aux nœuds intermédiaires pour écarter le retour
      for (let i = 1; i < outPath.nodes.length - 1; i++) {
        const nid = outPath.nodes[i];
        const s = this.adjStart[nid];
        const e = this.adjStart[nid + 1];
        for (let k = s; k < e; k++) {
          const ei = this.adjEdge[k];
          if (!pen.has(ei)) pen.set(ei, 2.2);
        }
      }
      return pen;
    };

    const attemptLoop = (anchor, lateralDeg) => {
      const out = this._reconstructFromTree(snap.node, anchor.node, tree);
      if (!out || out.edges.length < 2) return null;
      const pen = buildPenalties(out);

      const candidates = [];
      // 1) Retour direct pénalisé
      const retDirect = this.findPath(anchor.node, snap.node, { ...prefs, maxIters: 28000 }, pen);
      if (retDirect && retDirect.edges.length) {
        candidates.push({
          edges: out.edges.concat(retDirect.edges),
          dirs: out.dirs.concat(retDirect.dirs),
          distM: anchor.realDist + retDirect.distM,
        });
      }

      // 2) Retour triangulaire via point latéral W
      const wCand = pickSectorNode(
        (lateralDeg + 360) % 360,
        targetDistM * 0.22,
        targetDistM * 0.42,
        36
      );
      if (wCand && wCand.node !== anchor.node) {
        const legMW = this.findPath(anchor.node, wCand.node, { ...prefs, maxIters: 22000 }, pen);
        if (legMW && legMW.edges.length) {
          const pen2 = new Map(pen);
          for (const ei of legMW.edges) pen2.set(ei, 7.0);
          const legWS = this.findPath(wCand.node, snap.node, { ...prefs, maxIters: 25000 }, pen2);
          if (legWS && legWS.edges.length) {
            candidates.push({
              edges: out.edges.concat(legMW.edges, legWS.edges),
              dirs: out.dirs.concat(legMW.dirs, legWS.dirs),
              distM: anchor.realDist + legMW.distM + legWS.distM,
            });
          }
        }
      }

      let bestRoute = null;
      let bestScore = -Infinity;
      for (const c of candidates) {
        if (c.distM < targetDistM * 0.50 || c.distM > targetDistM * 1.60) continue;
        const route = this.buildRouteObject(c.edges, c.dirs, {
          kind: 'loop',
          pace: options.pace,
        });
        if (route.overlapPct > 55) continue;
        const score = this._scoreLoop(route, targetDistM, prefs);
        if (score > bestScore) {
          bestScore = score;
          bestRoute = { route, score };
        }
      }
      return bestRoute;
    };

    const pool = [];
    for (const deg of sectors) {
      let anchor = pickSectorNode(deg, targetDistM * 0.28, targetDistM * 0.46, 28);
      if (!anchor) continue;
      let res = attemptLoop(anchor, deg + 55);
      if (!res) continue;

      // 1 passe d'affinage si l'écart dépasse 12%
      const errRatio = res.route.distanceM / targetDistM;
      if (errRatio > 0.55 && errRatio < 1.55 && Math.abs(errRatio - 1) > 0.12) {
        const adj = Math.max(0.55, Math.min(1.45, targetDistM / res.route.distanceM));
        const anchor2 = pickSectorNode(
          deg,
          targetDistM * 0.28 * adj,
          targetDistM * 0.46 * adj,
          30
        );
        if (anchor2 && anchor2.node !== anchor.node) {
          const res2 = attemptLoop(anchor2, deg - 55);
          if (res2 && res2.score > res.score) {
            res = res2;
          }
        }
      }
      if (res.route.distanceM >= targetDistM * 0.60 && res.route.distanceM <= targetDistM * 1.45) {
        pool.push(res);
      }
    }

    // Fallback si moins de 3 boucles (ex. départ littoral étroit ou cul-de-sac Maïdo) : relancer sur tous les secteurs avec overlap max plus souple
    if (pool.length < 3 && dirDeg !== null) {
      for (let deg = 0; deg < 360; deg += 45) {
        if (angleDiffDeg(deg, dirDeg) <= 55) continue;
        const anchor = pickSectorNode(deg, targetDistM * 0.26, targetDistM * 0.48, 32);
        if (!anchor) continue;
        const res = attemptLoop(anchor, deg + 55);
        if (res && res.route.distanceM >= targetDistM * 0.60 && res.route.distanceM <= targetDistM * 1.45) {
          pool.push({ route: res.route, score: res.score - 0.35 });
        }
      }
    }

    pool.sort((a, b) => b.score - a.score);

    const picked = [];
    for (const item of pool) {
      if (picked.length >= 3) break;
      const dup = picked.some((p) => this._jaccardOverlap(p, item.route) > 0.50);
      if (dup) continue;
      const r = item.route;
      const baseName = r.topNames[0] || `Boucle ${Math.round(r.distanceM / 1000)} km`;
      r.name =
        r.overlapPct >= 26
          ? `Raquette · ${baseName}`
          : `Boucle · ${baseName}`;
      picked.push(r);
    }

    // Dernier recours : compléter avec Aller-Retour étiqueté si cul-de-sac complet
    if (picked.length === 0) {
      const fallback = this.generateOutAndBack(startLat, startLon, options);
      fallback.routes.forEach((r) => {
        r.label = 'A/R secours';
      });
      return fallback;
    }

    return { snap, routes: this._assignLabels(picked) };
  }

  _scoreLoop(route, targetDistM, prefs) {
    const distErr = Math.abs(route.distanceM - targetDistM) / targetDistM;
    const distScore = Math.max(0, 1 - distErr * 2.1);

    let overlapScore = 1.0;
    if (route.overlapPct <= 12) overlapScore = 1.15;
    else if (route.overlapPct <= 25) overlapScore = 0.90;
    else if (route.overlapPct <= 40) overlapScore = 0.52;
    else overlapScore = 0.15;

    const terrainMatch =
      prefs.terrain === 'trail'
        ? route.surfacePct.trail / 100 + (route.surfacePct.track / 100) * 0.55
        : prefs.terrain === 'road'
          ? route.surfacePct.road / 100
          : 0.7;

    let elevBonus = 0;
    if (prefs.elevPref === 'hilly') {
      elevBonus = Math.min(0.45, route.gainM / 900);
    } else if (prefs.elevPref === 'flat') {
      elevBonus = -Math.min(0.6, route.gainM / 700);
    }

    return (
      distScore * 2.0 +
      overlapScore * 1.45 +
      (route.avgPop / 100) * 1.05 +
      terrainMatch * 0.85 +
      elevBonus
    );
  }

  /**
   * Relie le point de départ au sentier sélectionné du catalogue.
   */
  connectToCatalogTrail(startLat, startLon, trail, options = {}) {
    const prefs = {
      terrain: options.terrain || 'trail',
      elevPref: options.elevPref || 'balanced',
      strictSafe: options.strictSafe !== false,
    };
    const startSnap = this.snapToGraph(startLat, startLon, { strictSafe: prefs.strictSafe });
    if (!startSnap || !trail || !trail.coords || trail.coords.length < 2) return null;

    // Trouver le point d'entrée du sentier le plus proche du départ
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < trail.coords.length; i++) {
      const d = haversineM(startLat, startLon, trail.coords[i][0], trail.coords[i][1]);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }

    const entryPt = trail.coords[bestIdx];
    const entrySnap = this.snapToGraph(entryPt[0], entryPt[1], { strictSafe: false });
    if (!entrySnap) return null;

    const approach = this.findPath(startSnap.node, entrySnap.node, { ...prefs, maxIters: 60000 });
    if (!approach) return null;

    const trailCoords = trail.coords;
    const isLong = trail.distanceM > 14000;
    let segmentCoords = [];

    if (trail.isLoop) {
      // Tour complet à partir de bestIdx
      for (let i = bestIdx; i < trailCoords.length; i++) segmentCoords.push(trailCoords[i]);
      for (let i = 1; i <= bestIdx; i++) segmentCoords.push(trailCoords[i]);
    } else if (bestIdx < trailCoords.length / 2) {
      // Avancer vers la fin (plafonné si GR ultra-long)
      let acc = 0;
      segmentCoords.push(trailCoords[bestIdx]);
      for (let i = bestIdx + 1; i < trailCoords.length; i++) {
        acc += haversineM(
          trailCoords[i - 1][0],
          trailCoords[i - 1][1],
          trailCoords[i][0],
          trailCoords[i][1]
        );
        segmentCoords.push(trailCoords[i]);
        if (isLong && acc >= 6000) break;
      }
      // Retour sur le sentier jusqu'à l'entrée
      for (let i = segmentCoords.length - 2; i >= 0; i--) {
        segmentCoords.push(segmentCoords[i]);
      }
    } else {
      let acc = 0;
      segmentCoords.push(trailCoords[bestIdx]);
      for (let i = bestIdx - 1; i >= 0; i--) {
        acc += haversineM(
          trailCoords[i + 1][0],
          trailCoords[i + 1][1],
          trailCoords[i][0],
          trailCoords[i][1]
        );
        segmentCoords.push(trailCoords[i]);
        if (isLong && acc >= 6000) break;
      }
      for (let i = segmentCoords.length - 2; i >= 0; i--) {
        segmentCoords.push(segmentCoords[i]);
      }
    }

    // Construire coords complètes approche + sentier + retour miroir
    const fullCoords = [];
    const approachObj = approach.edges.length
      ? this.buildRouteObject(approach.edges, approach.dirs, { pace: options.pace })
      : null;

    if (approachObj) {
      for (const c of approachObj.coords) fullCoords.push(c);
    }
    for (let i = fullCoords.length ? 1 : 0; i < segmentCoords.length; i++) {
      fullCoords.push(segmentCoords[i]);
    }
    if (approachObj) {
      for (let i = approachObj.coords.length - 2; i >= 0; i--) {
        fullCoords.push(approachObj.coords[i]);
      }
    }

    // Stats globales
    let distM = 0;
    let gainM = 0;
    let lossM = 0;
    let minEle = Infinity;
    let maxEle = -Infinity;
    for (let i = 0; i < fullCoords.length; i++) {
      const el = fullCoords[i][2];
      if (el < minEle) minEle = el;
      if (el > maxEle) maxEle = el;
      if (i > 0) {
        distM += haversineM(fullCoords[i - 1][0], fullCoords[i - 1][1], fullCoords[i][0], fullCoords[i][1]);
        const de = el - fullCoords[i - 1][2];
        if (de > 0) gainM += de;
        else lossM -= de;
      }
    }
    // Lissage approximatif si la liaison est purement géométrique
    if (approachObj) {
      const segLenM = Math.max(0, distM - approachObj.distanceM * 2);
      const ratio = segLenM / Math.max(1, trail.distanceM);
      gainM = Math.round(approachObj.gainM + approachObj.lossM + trail.gainM * ratio + trail.lossM * (trail.isLoop ? ratio * 0 : 0.4 * ratio));
      lossM = gainM;
    }

    const pace = PACE_PROFILES[options.pace || 'medium'] || PACE_PROFILES.medium;
    const kmEffort = distM / 1000 + gainM / 100;

    return {
      id: `connect-${trail.id}`,
      name: `Liaison · ${trail.name}`,
      label: isLong ? 'Portion A/R' : trail.isLoop ? 'Boucle liée' : 'Sentier lié',
      kind: 'linked',
      distanceM: Math.round(distM),
      gainM: Math.round(gainM),
      lossM: Math.round(lossM),
      minEle: Math.round(minEle),
      maxEle: Math.round(maxEle),
      avgPop: Math.round(((approachObj ? approachObj.avgPop : trail.popularity) + trail.popularity) / 2),
      surfacePct: approachObj
        ? {
            trail: Math.round((trail.surfaceTrailPct * 0.65 + approachObj.surfacePct.trail * 0.35)),
            track: Math.round(approachObj.surfacePct.track * 0.5),
            road: Math.max(
              0,
              100 -
                Math.round(trail.surfaceTrailPct * 0.65 + approachObj.surfacePct.trail * 0.35) -
                Math.round(approachObj.surfacePct.track * 0.5)
            ),
          }
        : { trail: trail.surfaceTrailPct, track: 0, road: 100 - trail.surfaceTrailPct },
      confidencePct: Math.max(82, trail.popularity),
      overlapPct: trail.isLoop ? 15 : 48,
      hasRisky: false,
      kmEffort: Number(kmEffort.toFixed(1)),
      estTimeMin: Math.round((kmEffort / pace.kmEffortPerHour) * 60),
      topNames: [trail.name, ...(approachObj ? approachObj.topNames : [])].slice(0, 4),
      coords: fullCoords,
      approachDistM: approachObj ? approachObj.distanceM : 0,
    };
  }

  /**
   * Calcule un itinéraire multi-jalons (mode Tracer sur Heatmap).
   */
  routeWaypoints(waypoints, options = {}) {
    if (!waypoints || waypoints.length < 2) return null;
    const prefs = {
      terrain: options.terrain || 'trail',
      elevPref: options.elevPref || 'balanced',
      strictSafe: options.strictSafe !== false,
      maxIters: 55000,
    };
    const snapped = waypoints.map((wp) =>
      this.snapToGraph(wp[0], wp[1], { strictSafe: prefs.strictSafe, preferTrail: true })
    );
    if (snapped.some((s) => !s)) return null;

    const allEdges = [];
    const allDirs = [];
    for (let i = 0; i < snapped.length - 1; i++) {
      const seg = this.findPath(snapped[i].node, snapped[i + 1].node, prefs);
      if (!seg) return null;
      for (let k = 0; k < seg.edges.length; k++) {
        allEdges.push(seg.edges[k]);
        allDirs.push(seg.dirs[k]);
      }
    }
    if (!allEdges.length) return null;
    return this.buildRouteObject(allEdges, allDirs, {
      id: 'manual-trace',
      name: `Tracé libre (${(allEdges.length ? waypoints.length : 0)} pts)`,
      label: 'Tracé manuel',
      kind: 'manual',
      pace: options.pace,
    });
  }
}
