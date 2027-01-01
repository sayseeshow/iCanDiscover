import { t } from './i18n.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

const STATE_STYLES = {
  locked: { bg: 'var(--node-locked-bg)', border: 'var(--node-locked-border)', dash: '', opacity: '0.72' },
  available: { bg: 'var(--node-available-bg)', border: 'var(--node-available-border)', dash: '', opacity: '1' },
  in_progress: { bg: 'var(--node-progress-bg)', border: 'var(--node-progress-border)', dash: '', opacity: '1' },
  mastered: { bg: 'var(--node-mastered-bg)', border: 'var(--node-mastered-border)', dash: '', opacity: '1' },
  needs_remediation: { bg: 'var(--node-needs-rem-bg)', border: 'var(--node-needs-rem-border)', dash: '', opacity: '1' },
  remediation: { bg: 'var(--node-rem-bg)', border: 'var(--node-rem-border)', dash: '6 4', opacity: '1' },
};

function wrapLabel(text, maxChars = 22) {
  const words = String(text || '').split(/\s+/);
  const lines = [];
  let current = '';
  for (const w of words) {
    if ((current + ' ' + w).trim().length > maxChars && current) {
      lines.push(current);
      current = w;
    } else {
      current = (current + ' ' + w).trim();
    }
    if (lines.length === 2) break;
  }
  if (current && lines.length < 2) lines.push(current);
  if (lines.length === 2 && words.join(' ').length > lines.join(' ').length + 2) {
    lines[1] = lines[1].slice(0, Math.max(4, maxChars - 1)) + '…';
  }
  return lines;
}

/**
 * Deterministic layered DAG layout with sub-layer insertion for targeted remediation nodes.
 */
export function computeDagLayout(modules, isMobile) {
  const byId = new Map(modules.map((m) => [m.id, m]));
  const memoDepth = new Map();

  function getBaseDepth(id, visiting = new Set()) {
    if (memoDepth.has(id)) return memoDepth.get(id);
    if (visiting.has(id)) return 0;
    visiting.add(id);
    const mod = byId.get(id);
    if (!mod) return 0;
    if (mod.isRemediation && mod.parentModuleId && byId.has(mod.parentModuleId)) {
      return 0; // Computed relative to parent below
    }
    let maxParent = -1;
    for (const dep of mod.dependsOn || []) {
      const depMod = byId.get(dep);
      if (depMod && depMod.isRemediation) continue;
      maxParent = Math.max(maxParent, getBaseDepth(dep, visiting));
    }
    const d = maxParent + 1;
    memoDepth.set(id, d);
    return d;
  }

  for (const mod of modules) {
    if (!mod.isRemediation) getBaseDepth(mod.id);
  }

  // Assign layer index (remediation sits at parentLayer - 0.5, then normalized into integer column slots)
  const rawLayers = new Map();
  for (const mod of modules) {
    if (mod.isRemediation && mod.parentModuleId && memoDepth.has(mod.parentModuleId)) {
      rawLayers.set(mod.id, memoDepth.get(mod.parentModuleId) - 0.5);
    } else {
      rawLayers.set(mod.id, memoDepth.get(mod.id) ?? 0);
    }
  }

  const distinctLayers = Array.from(new Set(rawLayers.values())).sort((a, b) => a - b);
  const layerIndex = new Map(distinctLayers.map((val, idx) => [val, idx]));

  const buckets = new Map();
  for (const mod of modules) {
    const col = layerIndex.get(rawLayers.get(mod.id)) ?? 0;
    if (!buckets.has(col)) buckets.set(col, []);
    buckets.get(col).push(mod);
  }

  const nodeW = isMobile ? 210 : 196;
  const nodeH = 76;
  const colGap = isMobile ? 28 : 54;
  const rowGap = isMobile ? 48 : 26;
  const pad = 28;

  let maxNodesInBucket = 1;
  for (const arr of buckets.values()) {
    maxNodesInBucket = Math.max(maxNodesInBucket, arr.length);
  }

  const positions = new Map();
  let width = 0;
  let height = 0;

  if (!isMobile) {
    // Desktop/Tablet: Left -> Right columns
    const maxSpanY = maxNodesInBucket * nodeH + Math.max(0, maxNodesInBucket - 1) * rowGap;
    for (let c = 0; c < distinctLayers.length; c++) {
      const list = buckets.get(c) || [];
      const bucketSpan = list.length * nodeH + Math.max(0, list.length - 1) * rowGap;
      const startY = pad + (maxSpanY - bucketSpan) / 2;
      const x = pad + c * (nodeW + colGap);
      list.forEach((mod, idx) => {
        const y = startY + idx * (nodeH + rowGap);
        positions.set(mod.id, { x, y, w: nodeW, h: nodeH });
      });
    }
    width = pad * 2 + distinctLayers.length * nodeW + Math.max(0, distinctLayers.length - 1) * colGap;
    height = pad * 2 + maxSpanY;
  } else {
    // Mobile: Top -> Bottom layers
    const maxSpanX = maxNodesInBucket * nodeW + Math.max(0, maxNodesInBucket - 1) * colGap;
    for (let r = 0; r < distinctLayers.length; r++) {
      const list = buckets.get(r) || [];
      const bucketSpan = list.length * nodeW + Math.max(0, list.length - 1) * colGap;
      const startX = pad + (maxSpanX - bucketSpan) / 2;
      const y = pad + r * (nodeH + rowGap);
      list.forEach((mod, idx) => {
        const x = startX + idx * (nodeW + colGap);
        positions.set(mod.id, { x, y, w: nodeW, h: nodeH });
      });
    }
    width = pad * 2 + maxSpanX;
    height = pad * 2 + distinctLayers.length * nodeH + Math.max(0, distinctLayers.length - 1) * rowGap;
  }

  return { positions, width: Math.max(320, width), height: Math.max(240, height) };
}

export class SkillGraphRenderer {
  constructor(container, { onSelectModule, lang = 'en' }) {
    this.container = container;
    this.onSelectModule = onSelectModule;
    this.lang = lang;
    this.scale = 1;
    this.panX = 0;
    this.panY = 0;
    this.isDragging = false;
    this.lastPointer = null;
    this.viewportGroup = null;
    this.svg = null;
    this.modules = [];
    this.selectedId = null;

    this.bindPanEvents();
  }

  setLanguage(lang) {
    this.lang = lang;
  }

  zoom(delta) {
    this.scale = Math.max(0.55, Math.min(2.2, this.scale + delta));
    this.applyTransform();
  }

  recenter() {
    this.scale = 1;
    this.panX = 0;
    this.panY = 0;
    this.applyTransform();
  }

  applyTransform() {
    if (!this.viewportGroup) return;
    this.viewportGroup.setAttribute('transform', `translate(${this.panX}, ${this.panY}) scale(${this.scale})`);
  }

  bindPanEvents() {
    this.container.addEventListener('pointerdown', (e) => {
      if (e.target.closest('.graph-node')) return;
      this.isDragging = true;
      this.lastPointer = { x: e.clientX, y: e.clientY };
      this.container.setPointerCapture?.(e.pointerId);
    });
    this.container.addEventListener('pointermove', (e) => {
      if (!this.isDragging || !this.lastPointer) return;
      this.panX += e.clientX - this.lastPointer.x;
      this.panY += e.clientY - this.lastPointer.y;
      this.lastPointer = { x: e.clientX, y: e.clientY };
      this.applyTransform();
    });
    const endDrag = () => {
      this.isDragging = false;
      this.lastPointer = null;
    };
    this.container.addEventListener('pointerup', endDrag);
    this.container.addEventListener('pointercancel', endDrag);
  }

  render(modules, selectedId = null) {
    this.modules = modules || [];
    this.selectedId = selectedId;
    const isMobile = window.innerWidth < 768;
    const { positions, width, height } = computeDagLayout(this.modules, isMobile);

    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    svg.setAttribute('role', 'region');
    svg.setAttribute('aria-label', t(this.lang, 'graph.title'));

    const defs = document.createElementNS(SVG_NS, 'defs');
    defs.appendChild(this.createArrowMarker('arrow-default', 'var(--border-color)'));
    defs.appendChild(this.createArrowMarker('arrow-remediation', 'var(--node-rem-border)'));
    svg.appendChild(defs);

    const vp = document.createElementNS(SVG_NS, 'g');
    this.viewportGroup = vp;
    svg.appendChild(vp);

    // Draw edges first
    for (const mod of this.modules) {
      const targetPos = positions.get(mod.id);
      if (!targetPos) continue;
      for (const depId of mod.dependsOn || []) {
        const srcPos = positions.get(depId);
        if (!srcPos) continue;
        const srcMod = this.modules.find((m) => m.id === depId);
        const isRemEdge = Boolean(mod.isRemediation || (srcMod && srcMod.isRemediation));
        vp.appendChild(this.createBezierEdge(srcPos, targetPos, isMobile, isRemEdge));
      }
    }

    // Draw nodes
    for (const mod of this.modules) {
      const pos = positions.get(mod.id);
      if (!pos) continue;
      vp.appendChild(this.createNodeGroup(mod, pos));
    }

    this.svg = svg;
    this.container.replaceChildren(svg);
    this.applyTransform();
  }

  createArrowMarker(id, color) {
    const marker = document.createElementNS(SVG_NS, 'marker');
    marker.setAttribute('id', id);
    marker.setAttribute('markerWidth', '9');
    marker.setAttribute('markerHeight', '9');
    marker.setAttribute('refX', '8');
    marker.setAttribute('refY', '4.5');
    marker.setAttribute('orient', 'auto');
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', 'M0,1 L8,4.5 L0,8 Z');
    path.setAttribute('fill', color);
    marker.appendChild(path);
    return marker;
  }

  createBezierEdge(src, dst, isMobile, isRemEdge) {
    const path = document.createElementNS(SVG_NS, 'path');
    let d = '';
    if (!isMobile) {
      const x1 = src.x + src.w;
      const y1 = src.y + src.h / 2;
      const x2 = dst.x;
      const y2 = dst.y + dst.h / 2;
      const mx = (x1 + x2) / 2;
      d = `M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`;
    } else {
      const x1 = src.x + src.w / 2;
      const y1 = src.y + src.h;
      const x2 = dst.x + dst.w / 2;
      const y2 = dst.y;
      const my = (y1 + y2) / 2;
      d = `M ${x1} ${y1} C ${x1} ${my}, ${x2} ${my}, ${x2} ${y2}`;
    }
    path.setAttribute('d', d);
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', isRemEdge ? 'var(--node-rem-border)' : 'var(--border-color)');
    path.setAttribute('stroke-width', isRemEdge ? '2.2' : '2');
    if (isRemEdge) path.setAttribute('stroke-dasharray', '6 4');
    path.setAttribute('marker-end', `url(#${isRemEdge ? 'arrow-remediation' : 'arrow-default'})`);
    return path;
  }

  createNodeGroup(mod, pos) {
    const visualKey = mod.isRemediation && mod.status !== 'mastered' ? 'remediation' : (mod.status || 'locked');
    const style = STATE_STYLES[visualKey] || STATE_STYLES.locked;
    const isSelected = this.selectedId === mod.id;

    const g = document.createElementNS(SVG_NS, 'g');
    g.setAttribute('class', `graph-node node-${visualKey}`);
    g.setAttribute('tabindex', '0');
    g.setAttribute('role', 'button');
    const badgeLabel = mod.isRemediation
      ? t(this.lang, 'status.remediation')
      : t(this.lang, `status.${mod.status || 'locked'}`);
    g.setAttribute('aria-label', `${mod.title} — ${badgeLabel}`);
    g.setAttribute('opacity', style.opacity);

    if (mod.status === 'in_progress') {
      const halo = document.createElementNS(SVG_NS, 'rect');
      halo.setAttribute('class', 'node-halo');
      halo.setAttribute('x', String(pos.x - 4));
      halo.setAttribute('y', String(pos.y - 4));
      halo.setAttribute('width', String(pos.w + 8));
      halo.setAttribute('height', String(pos.h + 8));
      halo.setAttribute('rx', '14');
      halo.setAttribute('fill', 'none');
      halo.setAttribute('stroke', style.border);
      halo.setAttribute('stroke-width', '2.5');
      g.appendChild(halo);
    }

    const rect = document.createElementNS(SVG_NS, 'rect');
    rect.setAttribute('class', 'node-rect');
    rect.setAttribute('x', String(pos.x));
    rect.setAttribute('y', String(pos.y));
    rect.setAttribute('width', String(pos.w));
    rect.setAttribute('height', String(pos.h));
    rect.setAttribute('rx', '11');
    rect.setAttribute('fill', style.bg);
    rect.setAttribute('stroke', style.border);
    rect.setAttribute('stroke-width', isSelected ? '3' : '2');
    if (style.dash) rect.setAttribute('stroke-dasharray', style.dash);
    g.appendChild(rect);

    const badge = document.createElementNS(SVG_NS, 'text');
    badge.setAttribute('x', String(pos.x + 12));
    badge.setAttribute('y', String(pos.y + 19));
    badge.setAttribute('font-size', '10.5');
    badge.setAttribute('font-weight', '700');
    badge.setAttribute('fill', style.border);
    let badgeText = badgeLabel;
    if (mod.status === 'mastered' && typeof mod.scorePct === 'number') {
      badgeText = `✓ ${badgeLabel} (${mod.scorePct}%)`;
    } else if (mod.reinforced) {
      badgeText = `${t(this.lang, 'module.reinforcedBadge')}`;
    } else if (mod.status === 'locked') {
      badgeText = `🔒 ${badgeLabel}`;
    }
    badge.textContent = badgeText;
    g.appendChild(badge);

    const lines = wrapLabel(mod.title, 22);
    lines.forEach((line, idx) => {
      const txt = document.createElementNS(SVG_NS, 'text');
      txt.setAttribute('x', String(pos.x + 12));
      txt.setAttribute('y', String(pos.y + 40 + idx * 17));
      txt.setAttribute('font-size', '12.5');
      txt.setAttribute('font-weight', '600');
      txt.setAttribute('fill', 'var(--text-primary)');
      txt.textContent = line;
      g.appendChild(txt);
    });

    const activate = () => this.onSelectModule(mod);
    g.addEventListener('click', activate);
    g.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        activate();
      }
    });

    return g;
  }
}
