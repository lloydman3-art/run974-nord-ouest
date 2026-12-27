// Profil altimétrique Canvas HiDPI interactif (pentes colorées + curseur synchronisé carte)

function gradeColor(pct) {
  const a = Math.abs(pct);
  if (a < 5) return '#14b88a';
  if (a < 10) return '#e5b832';
  if (a < 16) return '#ff7a2b';
  return '#ef4444';
}

function haversineM(a, b) {
  const r = 6371000;
  const p1 = (a[0] * Math.PI) / 180;
  const p2 = (b[0] * Math.PI) / 180;
  const dp = p2 - p1;
  const dl = ((b[1] - a[1]) * Math.PI) / 180;
  const s =
    Math.sin(dp * 0.5) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl * 0.5) ** 2;
  return 2 * r * Math.asin(Math.min(1, Math.sqrt(s)));
}

export class ElevationChart {
  constructor(canvas, tooltipEl, onHoverPoint) {
    this.canvas = canvas;
    this.tooltipEl = tooltipEl;
    this.onHoverPoint = onHoverPoint || (() => {});
    this.ctx = canvas.getContext('2d');
    this.samples = [];
    this.totalDist = 0;
    this.minEle = 0;
    this.maxEle = 100;
    this.hoverIdx = null;
    this.pad = { left: 42, right: 14, top: 14, bottom: 24 };

    this._bindEvents();
    this._ro = new ResizeObserver(() => this.render());
    if (canvas.parentElement) {
      this._ro.observe(canvas.parentElement);
    }
  }

  setCoords(coords) {
    if (!coords || coords.length < 2) {
      this.samples = [];
      this.totalDist = 0;
      this.hoverIdx = null;
      this._hideTooltip();
      this.render();
      return;
    }

    // Construire série (dist cumulée, lat, lon, ele)
    const raw = [];
    let cum = 0;
    for (let i = 0; i < coords.length; i++) {
      if (i > 0) cum += haversineM(coords[i - 1], coords[i]);
      raw.push({
        d: cum,
        lat: coords[i][0],
        lon: coords[i][1],
        ele: Number.isFinite(coords[i][2]) ? coords[i][2] : 0,
      });
    }

    // Sous-échantillonner à ~220 points max pour un tracé fluide & pente lissée
    const target = 220;
    const step = Math.max(1, Math.floor(raw.length / target));
    const samples = [];
    for (let i = 0; i < raw.length; i += step) samples.push(raw[i]);
    if (samples[samples.length - 1] !== raw[raw.length - 1]) {
      samples.push(raw[raw.length - 1]);
    }

    // Calcul pente locale lissée
    for (let i = 0; i < samples.length; i++) {
      const a = samples[Math.max(0, i - 1)];
      const b = samples[Math.min(samples.length - 1, i + 1)];
      const dd = Math.max(15, b.d - a.d);
      samples[i].grade = ((b.ele - a.ele) / dd) * 100;
    }

    let minE = Infinity;
    let maxE = -Infinity;
    for (const s of samples) {
      if (s.ele < minE) minE = s.ele;
      if (s.ele > maxE) maxE = s.ele;
    }
    const span = Math.max(30, maxE - minE);
    this.minEle = Math.max(0, Math.floor((minE - span * 0.08) / 10) * 10);
    this.maxEle = Math.ceil((maxE + span * 0.1) / 10) * 10;
    this.totalDist = Math.max(1, cum);
    this.samples = samples;
    this.hoverIdx = null;
    this.render();
  }

  _bindEvents() {
    const handleMove = (clientX) => {
      if (!this.samples.length) return;
      const rect = this.canvas.getBoundingClientRect();
      const x = clientX - rect.left;
      const innerW = Math.max(1, rect.width - this.pad.left - this.pad.right);
      const t = Math.max(0, Math.min(1, (x - this.pad.left) / innerW));
      const targetD = t * this.totalDist;

      let bestIdx = 0;
      let bestDiff = Infinity;
      for (let i = 0; i < this.samples.length; i++) {
        const diff = Math.abs(this.samples[i].d - targetD);
        if (diff < bestDiff) {
          bestDiff = diff;
          bestIdx = i;
        }
      }
      this.hoverIdx = bestIdx;
      const s = this.samples[bestIdx];
      this.onHoverPoint(s);
      this._showTooltip(s, rect);
      this.render();
    };

    this.canvas.addEventListener('pointermove', (e) => handleMove(e.clientX));
    this.canvas.addEventListener('pointerdown', (e) => handleMove(e.clientX));
    this.canvas.addEventListener('pointerleave', () => {
      this.hoverIdx = null;
      this._hideTooltip();
      this.onHoverPoint(null);
      this.render();
    });
  }

  _showTooltip(s, rect) {
    if (!this.tooltipEl) return;
    const innerW = Math.max(1, rect.width - this.pad.left - this.pad.right);
    const xPx = this.pad.left + (s.d / this.totalDist) * innerW;
    const sign = s.grade >= 0 ? '+' : '';
    this.tooltipEl.innerHTML = `<strong>${(s.d / 1000).toFixed(2)} km</strong> · ${Math.round(s.ele)} m · <span style="color:${gradeColor(s.grade)}">${sign}${s.grade.toFixed(1)}%</span>`;
    this.tooltipEl.style.display = 'block';
    const tw = this.tooltipEl.offsetWidth || 120;
    const clampedX = Math.max(8, Math.min(rect.width - tw - 8, xPx - tw / 2));
    this.tooltipEl.style.left = `${clampedX}px`;
  }

  _hideTooltip() {
    if (this.tooltipEl) this.tooltipEl.style.display = 'none';
  }

  render() {
    const parent = this.canvas.parentElement;
    if (!parent) return;
    const w = parent.clientWidth;
    const h = parent.clientHeight;
    if (w <= 0 || h <= 0) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (this.canvas.width !== Math.round(w * dpr) || this.canvas.height !== Math.round(h * dpr)) {
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
      this.canvas.style.width = `${w}px`;
      this.canvas.style.height = `${h}px`;
    }

    const ctx = this.ctx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    if (!this.samples.length) return;

    const { left, right, top, bottom } = this.pad;
    const innerW = Math.max(10, w - left - right);
    const innerH = Math.max(10, h - top - bottom);
    const eSpan = Math.max(1, this.maxEle - this.minEle);

    const xOf = (d) => left + (d / this.totalDist) * innerW;
    const yOf = (e) => top + (1 - (e - this.minEle) / eSpan) * innerH;

    // Lignes horizontales discrètes + labels altitude
    ctx.font = '10px "JetBrains Mono", monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    const yTicks = 3;
    for (let i = 0; i <= yTicks; i++) {
      const val = this.minEle + (eSpan * i) / yTicks;
      const y = yOf(val);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.07)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(left, y);
      ctx.lineTo(w - right, y);
      ctx.stroke();
      ctx.fillStyle = '#8b99a4';
      ctx.fillText(`${Math.round(val)}m`, left - 6, y);
    }

    // Labels distance axe X
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    const totalKm = this.totalDist / 1000;
    const xStepKm =
      totalKm <= 6 ? 1 : totalKm <= 16 ? 2 : totalKm <= 30 ? 5 : totalKm <= 50 ? 10 : 15;
    for (let km = 0; km <= totalKm + 0.05; km += xStepKm) {
      const x = xOf(Math.min(this.totalDist, km * 1000));
      ctx.fillStyle = '#8b99a4';
      ctx.fillText(`${km} km`, x, h - bottom + 5);
    }

    // Remplissage doux par dégradé vertical
    const grad = ctx.createLinearGradient(0, top, 0, top + innerH);
    grad.addColorStop(0, 'rgba(255, 92, 40, 0.28)');
    grad.addColorStop(1, 'rgba(255, 92, 40, 0.02)');
    ctx.beginPath();
    ctx.moveTo(xOf(this.samples[0].d), top + innerH);
    for (const s of this.samples) {
      ctx.lineTo(xOf(s.d), yOf(s.ele));
    }
    ctx.lineTo(xOf(this.samples[this.samples.length - 1].d), top + innerH);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();

    // Courbe colorée segment par segment selon la pente
    ctx.lineWidth = 2.4;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    for (let i = 1; i < this.samples.length; i++) {
      const a = this.samples[i - 1];
      const b = this.samples[i];
      ctx.beginPath();
      ctx.moveTo(xOf(a.d), yOf(a.ele));
      ctx.lineTo(xOf(b.d), yOf(b.ele));
      ctx.strokeStyle = gradeColor(b.grade);
      ctx.stroke();
    }

    // Curseur interactif
    if (this.hoverIdx != null && this.samples[this.hoverIdx]) {
      const s = this.samples[this.hoverIdx];
      const hx = xOf(s.d);
      const hy = yOf(s.ele);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(hx, top);
      ctx.lineTo(hx, top + innerH);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.beginPath();
      ctx.arc(hx, hy, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = '#fff';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = gradeColor(s.grade);
      ctx.stroke();
    }
  }
}
