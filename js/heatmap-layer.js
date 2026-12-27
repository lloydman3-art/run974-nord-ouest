// Couche Canvas Leaflet haute performance pour la Heatmap Trail 974 & zones douteuses

/**
 * Prépare les boîtes englobantes de chaque polyligne pour un culling ultra-rapide (< 12 ms).
 */
function preprocessLines(flatLines) {
  if (!flatLines || !flatLines.length) return [];
  const out = new Array(flatLines.length);
  for (let i = 0; i < flatLines.length; i++) {
    const arr = flatLines[i];
    let minLat = Infinity;
    let maxLat = -Infinity;
    let minLon = Infinity;
    let maxLon = -Infinity;
    for (let j = 0; j < arr.length; j += 2) {
      const la = arr[j] * 1e-5;
      const lo = arr[j + 1] * 1e-5;
      if (la < minLat) minLat = la;
      if (la > maxLat) maxLat = la;
      if (lo < minLon) minLon = lo;
      if (lo > maxLon) maxLon = lo;
    }
    out[i] = { arr, minLat, maxLat, minLon, maxLon };
  }
  return out;
}

export function createVectorHeatmapLayer(data, options = {}) {
  const hot = preprocessLines(data.hot);
  const warm = preprocessLines(data.warm);
  const mild = preprocessLines(data.mild);
  const avoid = preprocessLines(data.avoid);

  const LayerClass = L.Layer.extend({
    initialize(opts) {
      this._opts = {
        opacity: 0.85,
        showHeat: true,
        showAvoid: false,
        darkBg: true,
        ...opts,
      };
    },

    onAdd(map) {
      this._map = map;
      const pane = map.getPane('overlayPane');
      this._canvas = L.DomUtil.create('canvas', 'leaflet-zoom-animated run974-heat-canvas');
      this._canvas.style.pointerEvents = 'none';
      this._canvas.style.zIndex = '240';
      pane.appendChild(this._canvas);
      this._ctx = this._canvas.getContext('2d');

      map.on('moveend zoomend resize', this._redraw, this);
      this._redraw();
    },

    onRemove(map) {
      map.off('moveend zoomend resize', this._redraw, this);
      if (this._canvas && this._canvas.parentNode) {
        this._canvas.parentNode.removeChild(this._canvas);
      }
      this._canvas = null;
      this._ctx = null;
    },

    setOptions(partial) {
      Object.assign(this._opts, partial);
      if (this._map) this._redraw();
    },

    _redraw() {
      const map = this._map;
      const canvas = this._canvas;
      const ctx = this._ctx;
      if (!map || !canvas || !ctx) return;

      const size = map.getSize();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const topLeft = map.containerPointToLayerPoint([0, 0]);
      L.DomUtil.setPosition(canvas, topLeft);

      if (canvas.width !== Math.round(size.x * dpr) || canvas.height !== Math.round(size.y * dpr)) {
        canvas.width = Math.round(size.x * dpr);
        canvas.height = Math.round(size.y * dpr);
        canvas.style.width = `${size.x}px`;
        canvas.style.height = `${size.y}px`;
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, size.x, size.y);

      const op = this._opts.opacity;
      if (op <= 0.01 || (!this._opts.showHeat && !this._opts.showAvoid)) return;

      const bounds = map.getBounds().pad(0.08);
      const bMinLat = bounds.getSouth();
      const bMaxLat = bounds.getNorth();
      const bMinLon = bounds.getWest();
      const bMaxLon = bounds.getEast();
      const z = map.getZoom();

      // Échelle d'épaisseur adaptative au zoom
      const zScale = Math.max(0.65, Math.min(2.3, Math.pow(1.22, z - 12)));
      const origin = map.getPixelOrigin();
      const offsetX = topLeft.x;
      const offsetY = topLeft.y;
      const dark = this._opts.darkBg;

      const drawBatch = (items, strokeStyle, lineWidth, dash = null) => {
        if (!items.length) return;
        ctx.beginPath();
        for (let i = 0; i < items.length; i++) {
          const it = items[i];
          if (it.maxLat < bMinLat || it.minLat > bMaxLat || it.maxLon < bMinLon || it.minLon > bMaxLon) {
            continue;
          }
          const arr = it.arr;
          for (let j = 0; j < arr.length; j += 2) {
            const p = map.project([arr[j] * 1e-5, arr[j + 1] * 1e-5], z);
            const x = p.x - origin.x - offsetX;
            const y = p.y - origin.y - offsetY;
            if (j === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
        }
        ctx.strokeStyle = strokeStyle;
        ctx.lineWidth = lineWidth;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.setLineDash(dash || []);
        ctx.stroke();
      };

      if (this._opts.showHeat) {
        ctx.save();
        ctx.globalAlpha = op;
        if (dark) {
          ctx.globalCompositeOperation = 'lighter';
        }

        // Mild (sentiers secondaires)
        if (z >= 12) {
          drawBatch(
            mild,
            dark ? 'rgba(255, 92, 30, 0.20)' : 'rgba(220, 68, 22, 0.24)',
            1.6 * zScale
          );
        }

        // Warm (sentiers nommés, pistes fréquentées)
        drawBatch(
          warm,
          dark ? 'rgba(255, 78, 22, 0.16)' : 'rgba(235, 70, 20, 0.20)',
          5.0 * zScale
        );
        drawBatch(
          warm,
          dark ? 'rgba(255, 138, 36, 0.50)' : 'rgba(235, 108, 24, 0.58)',
          2.0 * zScale
        );

        // Hot (GR, PR, ONF, grands classiques Réunion)
        drawBatch(
          hot,
          dark ? 'rgba(255, 58, 18, 0.24)' : 'rgba(220, 48, 18, 0.26)',
          7.6 * zScale
        );
        drawBatch(
          hot,
          dark ? 'rgba(255, 142, 34, 0.62)' : 'rgba(240, 104, 18, 0.72)',
          3.1 * zScale
        );
        drawBatch(
          hot,
          dark ? 'rgba(255, 228, 128, 0.88)' : 'rgba(255, 214, 92, 0.88)',
          1.25 * zScale
        );

        ctx.restore();
      }

      if (this._opts.showAvoid && avoid.length) {
        ctx.save();
        ctx.globalAlpha = Math.max(0.75, op);
        drawBatch(avoid, 'rgba(15, 18, 22, 0.65)', Math.max(3.6, 3.2 * zScale), [6, 5]);
        drawBatch(avoid, 'rgba(239, 68, 68, 0.92)', Math.max(2.1, 1.9 * zScale), [6, 5]);
        ctx.restore();
      }
    },
  });

  return new LayerClass(options);
}
