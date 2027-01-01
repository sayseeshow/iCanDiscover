import { t } from './i18n.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

const STATE_STYLES = {
  locked: { bg: 'var(--node-locked-bg)', border: 'var(--node-locked-border)', text: 'var(--node-locked-text)', dash: '', opacity: '0.76' },
  available: { bg: 'var(--node-available-bg)', border: 'var(--node-available-border)', text: 'var(--node-available-text)', dash: '', opacity: '1' },
  in_progress: { bg: 'var(--node-progress-bg)', border: 'var(--node-progress-border)', text: 'var(--node-progress-text)', dash: '', opacity: '1' },
  mastered: { bg: 'var(--node-mastered-bg)', border: 'var(--node-mastered-border)', text: 'var(--node-mastered-text)', dash: '', opacity: '1' },
  needs_remediation: { bg: 'var(--node-needs-rem-bg)', border: 'var(--node-needs-rem-border)', text: 'var(--node-needs-rem-text)', dash: '', opacity: '1' },
  remediation: { bg: 'var(--node-rem-bg)', border: 'var(--node-rem-border)', text: 'var(--node-rem-text)', dash: '6 4', opacity: '1' },
};

function wrapLabel(text, maxChars = 24) {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  const lines = [];
  let current = '';
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if ((current + ' ' + w).trim().length > maxChars && current) {
      lines.push(current);
      current = w;
      if (lines.length === 2) {
        const rest = [current, ...words.slice(i + 1)].join(' ');
        if (rest.length > 0) {
          lines[1] = lines[1].slice(0, Math.max(4, maxChars - 1)) + '…';
        }
        current = '';
        break;
      }
    } else {
      current = (current + ' ' + w).trim();
    }
  }
  if (current && lines.length < 2) {
    lines.push(current.length > maxChars + 2 ? current.slice(0, maxChars) + '…' : current);
  }
  return lines.length > 0 ? lines : ['Module'];
}

function appendMiniStatusIcon(parent, kind, x, y, color) {
  const g = document.createElementNS(SVG_NS, 'g');
  g.setAttribute('transform', `translate(${x}, ${y})`);
  g.setAttribute('fill', 'none');
  g.setAttribute('stroke', color);
  g.setAttribute('stroke-width', '1.8');
  g.setAttribute('stroke-linecap', 'round');
  g.setAttribute('stroke-linejoin', 'round');

  if (kind === 'mastered') {
    const p = document.createElementNS(SVG_NS, 'polyline');
    p.setAttribute('points', '1.5 6.5 4.5 9.5 10.5 2.5');
    g.appendChild(p);
  } else if (kind === 'locked') {
    const r = document.createElementNS(SVG_NS, 'rect');
    r.setAttribute('x', '2');
    r.setAttribute('y', '5.5');
    r.setAttribute('width', '8');
    r.setAttribute('height', '5.5');
    r.setAttribute('rx', '1.2');
    const arc = document.createElementNS(SVG_NS, 'path');
    arc.setAttribute('d', 'M3.8 5.5V4a2.2 2.2 0 0 1 4.4 0v1.5');
    g.append(r, arc);
  } else if (kind === 'needs_remediation' || kind === 'remediation') {
    const c = document.createElementNS(SVG_NS, 'circle');
    c.setAttribute('cx', '6');
    c.setAttribute('cy', '6');
    c.setAttribute('r', '4.5');
    const l = document.createElementNS(SVG_NS, 'path');
    l.setAttribute('d', 'M6 3.8v2.6M6 8.3h.01');
    g.append(c, l);
  } else if (kind === 'in_progress') {
    const c = document.createElementNS(SVG_NS, 'circle');
    c.setAttribute('cx', '6');
    c.setAttribute('cy', '6');
    c.setAttribute('r', '4');
    c.setAttribute('fill', color);
    c.setAttribute('fill-opacity', '0.28');
    g.appendChild(c);
  } else {
    const p = document.createElementNS(SVG_NS, 'polygon');
    p.setAttribute('points', '3.5,2.2 9.5,6 3.5,9.8');
    p.setAttribute('fill', color);
    g.appendChild(p);
  }

  parent.appendChild(g);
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

  const nodeW = isMobile ? 228 : 216;
  const nodeH = 88;
  const colGap = isMobile ? 26 : 56;
  const rowGap = isMobile ? 48 : 28;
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
  constructor(container, { onSelectModule, onZoomChange, lang = 'en' }) {
    this.container = container;
    this.onSelectModule = onSelectModule;
    this.onZoomChange = onZoomChange;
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
    this.vbWidth = 320;
    this.vbHeight = 240;

    this.bindPanEvents();
  }

  setLanguage(lang) {
    this.lang = lang;
  }

  zoom(delta) {
    this.scale = Math.max(0.55, Math.min(2.2, Math.round((this.scale + delta) * 100) / 100));
    this.applyTransform();
  }

  recenter() {
    this.scale = 1;
    this.panX = 0;
    this.panY = 0;
    this.applyTransform();
  }

  applyTransform() {
    if (this.viewportGroup) {
      const cx = this.vbWidth / 2;
      const cy = this.vbHeight / 2;
      this.viewportGroup.setAttribute(
        'transform',
        `translate(${cx + this.panX}, ${cy + this.panY}) scale(${this.scale}) translate(${-cx}, ${-cy})`
      );
    }
    if (typeof this.onZoomChange === 'function') {
      this.onZoomChange(Math.round(this.scale * 100));
    }
  }

  bindPanEvents() {
    this.container.addEventListener('pointerdown', (e) => {
      if (e.target.closest('.graph-node')) return;
      this.isDragging = true;
      this.lastPointer = { x: e.clientX, y: e.clientY };
      this.container.classList.add('is-panning');
      this.container.setPointerCapture?.(e.pointerId);
    });
    this.container.addEventListener('pointermove', (e) => {
      if (!this.isDragging || !this.lastPointer) return;
      const rect = this.svg?.getBoundingClientRect();
      const ratioX = rect && rect.width > 0 ? this.vbWidth / rect.width : 1;
      const ratioY = rect && rect.height > 0 ? this.vbHeight / rect.height : 1;
      const ratio = Math.max(ratioX, ratioY);
      this.panX += (e.clientX - this.lastPointer.x) * ratio;
      this.panY += (e.clientY - this.lastPointer.y) * ratio;
      this.lastPointer = { x: e.clientX, y: e.clientY };
      this.applyTransform();
    });
    const endDrag = () => {
      this.isDragging = false;
      this.lastPointer = null;
      this.container.classList.remove('is-panning');
    };
    this.container.addEventListener('pointerup', endDrag);
    this.container.addEventListener('pointercancel', endDrag);
    this.container.addEventListener(
      'wheel',
      (e) => {
        if (!this.svg) return;
        e.preventDefault();
        const step = e.deltaY < 0 ? 0.12 : -0.12;
        this.zoom(step);
      },
      { passive: false }
    );
  }

  render(modules, selectedId = null) {
    this.modules = modules || [];
    this.selectedId = selectedId;
    const isMobile = window.innerWidth < 768;
    const { positions, width, height } = computeDagLayout(this.modules, isMobile);
    this.vbWidth = width;
    this.vbHeight = height;

    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
    svg.setAttribute('role', 'region');
    svg.setAttribute('aria-label', t(this.lang, 'graph.title'));
    const maxAspect = isMobile ? 2.0 : 4.6;
    const aspect = Math.max(0.75, Math.min(maxAspect, width / Math.max(1, height)));
    this.container.style.aspectRatio = String(aspect);

    const defs = document.createElementNS(SVG_NS, 'defs');
    defs.appendChild(this.createArrowMarker('arrow-default', 'var(--border-strong)'));
    defs.appendChild(this.createArrowMarker('arrow-mastered', 'var(--node-mastered-border)'));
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
        const isMasteredEdge = Boolean(srcMod && srcMod.status === 'mastered' && !isRemEdge);
        vp.appendChild(this.createBezierEdge(srcPos, targetPos, isMobile, isRemEdge, isMasteredEdge));
      }
    }

    // Draw nodes
    const nodeGroups = [];
    this.modules.forEach((mod, idx) => {
      const pos = positions.get(mod.id);
      if (!pos) return;
      const g = this.createNodeGroup(mod, pos, idx, nodeGroups);
      nodeGroups.push(g);
      vp.appendChild(g);
    });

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

  createBezierEdge(src, dst, isMobile, isRemEdge, isMasteredEdge = false) {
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
    const strokeColor = isRemEdge
      ? 'var(--node-rem-border)'
      : isMasteredEdge
        ? 'var(--node-mastered-border)'
        : 'var(--border-strong)';
    path.setAttribute('stroke', strokeColor);
    path.setAttribute('stroke-width', isRemEdge || isMasteredEdge ? '2.2' : '2');
    if (isRemEdge) path.setAttribute('stroke-dasharray', '6 4');
    const markerId = isRemEdge ? 'arrow-remediation' : isMasteredEdge ? 'arrow-mastered' : 'arrow-default';
    path.setAttribute('marker-end', `url(#${markerId})`);
    return path;
  }

  createNodeGroup(mod, pos, idx, nodeGroups) {
    const visualKey = mod.isRemediation && mod.status !== 'mastered' ? 'remediation' : (mod.status || 'locked');
    const style = STATE_STYLES[visualKey] || STATE_STYLES.locked;
    const isSelected = this.selectedId === mod.id;

    const g = document.createElementNS(SVG_NS, 'g');
    g.setAttribute('class', `graph-node node-${visualKey}${isSelected ? ' is-selected' : ''}`);
    g.setAttribute('tabindex', '0');
    g.setAttribute('role', 'button');
    const badgeLabel = mod.isRemediation
      ? t(this.lang, 'status.remediation')
      : t(this.lang, `status.${mod.status || 'locked'}`);
    g.setAttribute('aria-label', `${mod.title} — ${badgeLabel}`);
    g.setAttribute('aria-pressed', String(isSelected));
    g.setAttribute('opacity', style.opacity);

    const nativeTitle = document.createElementNS(SVG_NS, 'title');
    nativeTitle.textContent = `${mod.title} (${badgeLabel})${mod.objective ? ' — ' + mod.objective : ''}`;
    g.appendChild(nativeTitle);

    if (isSelected) {
      const selRing = document.createElementNS(SVG_NS, 'rect');
      selRing.setAttribute('class', 'node-select-ring');
      selRing.setAttribute('x', String(pos.x - 5));
      selRing.setAttribute('y', String(pos.y - 5));
      selRing.setAttribute('width', String(pos.w + 10));
      selRing.setAttribute('height', String(pos.h + 10));
      selRing.setAttribute('rx', '15');
      selRing.setAttribute('fill', 'none');
      selRing.setAttribute('stroke', style.border);
      selRing.setAttribute('stroke-width', '2.5');
      selRing.setAttribute('stroke-opacity', '0.55');
      g.appendChild(selRing);
    }

    if (mod.status === 'in_progress') {
      const halo = document.createElementNS(SVG_NS, 'rect');
      halo.setAttribute('class', 'node-halo');
      halo.setAttribute('x', String(pos.x - 3));
      halo.setAttribute('y', String(pos.y - 3));
      halo.setAttribute('width', String(pos.w + 6));
      halo.setAttribute('height', String(pos.h + 6));
      halo.setAttribute('rx', '13');
      halo.setAttribute('fill', 'none');
      halo.setAttribute('stroke', style.border);
      halo.setAttribute('stroke-width', '2');
      g.appendChild(halo);
    }

    const rect = document.createElementNS(SVG_NS, 'rect');
    rect.setAttribute('class', 'node-rect');
    rect.setAttribute('x', String(pos.x));
    rect.setAttribute('y', String(pos.y));
    rect.setAttribute('width', String(pos.w));
    rect.setAttribute('height', String(pos.h));
    rect.setAttribute('rx', '14');
    rect.setAttribute('fill', style.bg);
    rect.setAttribute('stroke', style.border);
    rect.setAttribute('stroke-width', isSelected ? '2.6' : '1.6');
    if (style.dash) rect.setAttribute('stroke-dasharray', style.dash);
    g.appendChild(rect);

    appendMiniStatusIcon(g, visualKey, pos.x + 11, pos.y + 11, style.text);

    const badge = document.createElementNS(SVG_NS, 'text');
    badge.setAttribute('x', String(pos.x + 27));
    badge.setAttribute('y', String(pos.y + 21));
    badge.setAttribute('font-size', '10.5');
    badge.setAttribute('font-weight', '700');
    badge.setAttribute('fill', style.text);
    let badgeText = badgeLabel;
    if (mod.status === 'mastered' && typeof mod.scorePct === 'number') {
      badgeText = `${badgeLabel} (${mod.scorePct}%)`;
    } else if (mod.reinforced) {
      badgeText = t(this.lang, 'module.reinforcedBadge');
    }
    badge.textContent = badgeText.slice(0, 22);
    g.appendChild(badge);

    if (mod.estimatedMinutes) {
      const timeTxt = document.createElementNS(SVG_NS, 'text');
      timeTxt.setAttribute('x', String(pos.x + pos.w - 11));
      timeTxt.setAttribute('y', String(pos.y + 21));
      timeTxt.setAttribute('text-anchor', 'end');
      timeTxt.setAttribute('font-size', '10');
      timeTxt.setAttribute('font-weight', '600');
      timeTxt.setAttribute('fill', 'var(--text-muted)');
      timeTxt.textContent = `~${mod.estimatedMinutes}m`;
      g.appendChild(timeTxt);
    }

    const lines = wrapLabel(mod.title, 24);
    lines.forEach((line, lineIdx) => {
      const txt = document.createElementNS(SVG_NS, 'text');
      txt.setAttribute('x', String(pos.x + 12));
      txt.setAttribute('y', String(pos.y + 44 + lineIdx * 18));
      txt.setAttribute('font-size', '13');
      txt.setAttribute('font-weight', '700');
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
      } else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
        e.preventDefault();
        nodeGroups[(idx + 1) % nodeGroups.length]?.focus();
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
        e.preventDefault();
        nodeGroups[(idx - 1 + nodeGroups.length) % nodeGroups.length]?.focus();
      }
    });

    return g;
  }
}
