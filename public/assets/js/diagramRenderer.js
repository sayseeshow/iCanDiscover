import { t } from './i18n.js';
import { createIcon } from './icons.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

const CANONICAL_SVG_TAGS = new Map([
  ['svg', 'svg'],
  ['defs', 'defs'],
  ['marker', 'marker'],
  ['lineargradient', 'linearGradient'],
  ['radialgradient', 'radialGradient'],
  ['stop', 'stop'],
  ['clippath', 'clipPath'],
  ['pattern', 'pattern'],
  ['path', 'path'],
  ['g', 'g'],
  ['rect', 'rect'],
  ['circle', 'circle'],
  ['ellipse', 'ellipse'],
  ['polyline', 'polyline'],
  ['polygon', 'polygon'],
  ['line', 'line'],
  ['text', 'text'],
  ['tspan', 'tspan'],
  ['title', 'title'],
]);

const ALLOWED_SVG_ATTRS = new Set([
  'viewBox', 'width', 'height', 'preserveAspectRatio', 'xmlns',
  'd', 'x', 'y', 'cx', 'cy', 'r', 'rx', 'ry', 'points', 'x1', 'y1', 'x2', 'y2',
  'fill', 'fill-opacity', 'fill-rule', 'clip-rule',
  'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'stroke-dasharray', 'stroke-dashoffset', 'stroke-opacity',
  'marker-end', 'marker-start', 'text-anchor', 'dominant-baseline',
  'font-size', 'font-weight', 'font-family', 'letter-spacing',
  'transform', 'id', 'markerWidth', 'markerHeight', 'refX', 'refY', 'orient', 'opacity',
  'offset', 'stop-color', 'stop-opacity', 'gradientUnits', 'gradientTransform', 'patternUnits', 'clip-path',
]);

const DARK_INK_COLORS = new Set([
  '#000', '#000000', '#111', '#111111', '#222', '#222222', '#0f172a', '#1e293b', 'black',
]);

export function parseSvgViewBox(rawViewBox) {
  if (typeof rawViewBox === 'string') {
    const parts = rawViewBox.trim().split(/[\s,]+/).map(Number);
    if (parts.length === 4 && parts.every((n) => Number.isFinite(n)) && parts[2] > 0 && parts[3] > 0) {
      return { minX: parts[0], minY: parts[1], width: parts[2], height: parts[3] };
    }
  }
  return { minX: 0, minY: 0, width: 720, height: 420 };
}

export function sanitizeSvgAttrValue(attrName, rawValue, tagName = '', { adaptThemeColors = false, idPrefix = '' } = {}) {
  const val = String(rawValue ?? '').trim();
  if (!val) return null;
  const lower = val.toLowerCase();
  if (lower.includes('javascript:') || lower.includes('vbscript:') || lower.includes('data:') || lower.includes('expression(')) {
    return null;
  }

  if (attrName === 'id') {
    if (!/^[a-zA-Z_][a-zA-Z0-9_:-]*$/.test(val)) return null;
    return idPrefix ? `${idPrefix}${val}` : val;
  }

  if (attrName === 'transform') {
    if (!/^[a-zA-Z0-9\s.,+\-()]+$/.test(val)) return null;
    return val;
  }

  if (lower.includes('url(')) {
    const match = val.match(/^url\(\s*#([a-zA-Z_][a-zA-Z0-9_:-]*)\s*\)$/);
    if (!match) return null;
    return idPrefix ? `url(#${idPrefix}${match[1]})` : `url(#${match[1]})`;
  }

  if (adaptThemeColors && (attrName === 'stroke' || (attrName === 'fill' && tagName === 'text'))) {
    if (DARK_INK_COLORS.has(lower)) {
      return 'var(--text-primary)';
    }
  }

  return val;
}

function resolveCssVars(value) {
  if (!value || !value.includes('var(')) return value;
  const styles = getComputedStyle(document.documentElement);
  return value.replace(/var\((--[a-zA-Z0-9_-]+)\)/g, (_, name) => {
    const resolved = styles.getPropertyValue(name).trim();
    return resolved || '#334155';
  });
}

function sanitizeSvgNode(node, opts = {}) {
  const { resolveVars = true, adaptThemeColors = false, idPrefix = '', originalIdMap = null } = opts;
  const lowerTag = node.tagName.toLowerCase();
  const canonicalTag = CANONICAL_SVG_TAGS.get(lowerTag);
  if (!canonicalTag) return null;
  const clone = document.createElementNS(SVG_NS, canonicalTag);
  let originalId = null;
  for (const attr of node.attributes) {
    if (attr.name.toLowerCase().startsWith('on')) continue;
    if (!ALLOWED_SVG_ATTRS.has(attr.name)) continue;
    const safeVal = sanitizeSvgAttrValue(attr.name, attr.value, lowerTag, { adaptThemeColors, idPrefix });
    if (safeVal === null) continue;
    if (attr.name === 'id') {
      originalId = attr.value.trim();
    }
    clone.setAttribute(attr.name, resolveVars ? resolveCssVars(safeVal) : safeVal);
  }
  if (originalId && originalIdMap && !originalIdMap.has(originalId)) {
    originalIdMap.set(originalId, clone);
  }
  if (lowerTag === 'svg') {
    clone.setAttribute('xmlns', SVG_NS);
  }
  for (const child of node.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) {
      clone.appendChild(document.createTextNode(child.textContent || ''));
    } else if (child.nodeType === Node.ELEMENT_NODE) {
      const safeChild = sanitizeSvgNode(child, opts);
      if (safeChild) clone.appendChild(safeChild);
    }
  }
  return clone;
}

export function downloadTrustedSvg(svgElement, filename = 'diagram.svg') {
  const cleanSvg = sanitizeSvgNode(svgElement);
  if (!cleanSvg) return;
  const serializer = new XMLSerializer();
  const xml = '<?xml version="1.0" encoding="UTF-8"?>\n' + serializer.serializeToString(cleanSvg);
  const blob = new Blob([xml], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function wrapTextLines(str, maxChars = 17) {
  const words = String(str || '').split(/\s+/).filter(Boolean);
  const lines = [];
  let cur = '';
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if ((cur + ' ' + w).trim().length > maxChars && cur) {
      lines.push(cur);
      cur = w;
      if (lines.length === 2) {
        const rest = [cur, ...words.slice(i + 1)].join(' ');
        if (rest.length > 0) {
          lines[1] = lines[1].slice(0, Math.max(4, maxChars - 1)) + '…';
        }
        cur = '';
        break;
      }
    } else {
      cur = (cur + ' ' + w).trim();
    }
  }
  if (cur && lines.length < 2) {
    lines.push(cur.length > maxChars + 2 ? cur.slice(0, maxChars) + '…' : cur);
  }
  return lines.length > 0 ? lines : ['Node'];
}

function computeDiagramDag(nodes, edges, isMobile) {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const incoming = new Map(nodes.map((n) => [n.id, []]));
  for (const e of edges || []) {
    if (byId.has(e.from) && byId.has(e.to) && e.from !== e.to) {
      incoming.get(e.to).push(e.from);
    }
  }

  const depth = new Map();
  const getDepth = (id, seen = new Set()) => {
    if (depth.has(id)) return depth.get(id);
    if (seen.has(id)) return 0;
    seen.add(id);
    let maxP = -1;
    for (const p of incoming.get(id) || []) {
      maxP = Math.max(maxP, getDepth(p, seen));
    }
    const d = maxP + 1;
    depth.set(id, d);
    return d;
  };
  for (const n of nodes) getDepth(n.id);

  const cols = new Map();
  let maxLayer = 0;
  for (const n of nodes) {
    const l = depth.get(n.id) || 0;
    maxLayer = Math.max(maxLayer, l);
    if (!cols.has(l)) cols.set(l, []);
    cols.get(l).push(n);
  }

  const hasLabels = (edges || []).some((e) => Boolean(e.label || e.condition));
  const nodeW = isMobile ? 132 : 142;
  const nodeH = 48;
  const gapX = isMobile ? 26 : (hasLabels ? 128 : 64);
  const gapY = isMobile ? (hasLabels ? 68 : 46) : 34;
  const pad = 24;

  let maxBucket = 1;
  for (const arr of cols.values()) maxBucket = Math.max(maxBucket, arr.length);

  const pos = new Map();
  let width = 320;
  let height = 220;

  if (!isMobile) {
    const maxSpanY = maxBucket * nodeH + Math.max(0, maxBucket - 1) * gapY;
    for (let l = 0; l <= maxLayer; l++) {
      const list = cols.get(l) || [];
      const span = list.length * nodeH + Math.max(0, list.length - 1) * gapY;
      const startY = pad + (maxSpanY - span) / 2;
      const x = pad + l * (nodeW + gapX);
      list.forEach((n, i) => {
        pos.set(n.id, { x, y: startY + i * (nodeH + gapY), w: nodeW, h: nodeH });
      });
    }
    width = pad * 2 + (maxLayer + 1) * nodeW + maxLayer * gapX;
    height = pad * 2 + maxSpanY;
  } else {
    const maxSpanX = maxBucket * nodeW + Math.max(0, maxBucket - 1) * gapX;
    for (let l = 0; l <= maxLayer; l++) {
      const list = cols.get(l) || [];
      const span = list.length * nodeW + Math.max(0, list.length - 1) * gapX;
      const startX = pad + (maxSpanX - span) / 2;
      const y = pad + l * (nodeH + gapY);
      list.forEach((n, i) => {
        pos.set(n.id, { x: startX + i * (nodeW + gapX), y, w: nodeW, h: nodeH });
      });
    }
    width = pad * 2 + maxSpanX;
    height = pad * 2 + (maxLayer + 1) * nodeH + maxLayer * gapY;
  }

  return { pos, width: Math.max(300, width), height: Math.max(180, height) };
}

let visualSvgUid = 0;

/**
 * Parses and strictly sanitizes an LLM-generated `visual_svg` markup string into a
 * self-contained `<svg>` element with unique local `id` scoping and theme color adaptation.
 *
 * @returns {{ svg: SVGSVGElement, vpGroup: SVGGElement, vb: { minX: number, minY: number, width: number, height: number }, originalIdMap: Map<string, Element> } | null}
 */
export function buildSanitizedVisualSvg(
  svgMarkup,
  { ariaLabel = 'Visual illustration', decorative = false, adaptThemeColors = true } = {}
) {
  if (typeof svgMarkup !== 'string' || svgMarkup.trim().length === 0) {
    return null;
  }
  const parser = new DOMParser();
  const doc = parser.parseFromString(svgMarkup, 'image/svg+xml');
  const parserErr = doc.querySelector('parsererror');
  const srcSvg = doc.documentElement;
  if (parserErr || !srcSvg || srcSvg.tagName.toLowerCase() !== 'svg') {
    return null;
  }

  const vb = parseSvgViewBox(srcSvg.getAttribute('viewBox'));
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', `${vb.minX} ${vb.minY} ${vb.width} ${vb.height}`);
  svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
  if (decorative) {
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
  } else {
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', ariaLabel);
  }

  const vpGroup = document.createElementNS(SVG_NS, 'g');
  svg.appendChild(vpGroup);

  const idPrefix = `vsvg-${++visualSvgUid}-`;
  const originalIdMap = new Map();
  for (const child of srcSvg.childNodes) {
    if (child.nodeType !== Node.ELEMENT_NODE) continue;
    const safeChild = sanitizeSvgNode(child, {
      resolveVars: false,
      adaptThemeColors,
      idPrefix,
      originalIdMap,
    });
    if (safeChild) vpGroup.appendChild(safeChild);
  }

  if (vpGroup.childElementCount === 0) {
    return null;
  }

  return { svg, vpGroup, vb, originalIdMap };
}

/**
 * Renders any of the 6 structured diagram contracts cleanly using DOM/SVG APIs (zero innerHTML).
 */
export function renderDiagram(container, diagram, { lang = 'en', onInspectNode } = {}) {
  container.replaceChildren();
  const box = document.createElement('div');
  box.className = 'diagram-box';

  const toolbar = document.createElement('div');
  toolbar.className = 'diagram-toolbar';

  const title = document.createElement('strong');
  title.className = 'diagram-title';
  title.textContent = diagram?.title || t(lang, 'module.diagram');
  toolbar.appendChild(title);

  const controls = document.createElement('div');
  controls.className = 'diagram-controls-bar';

  const isGraphType = diagram?.type === 'concept_map' || diagram?.type === 'flowchart';
  const hasNodes = Array.isArray(diagram?.nodes) && diagram.nodes.length > 0;
  const isVisualSvg = diagram?.type === 'visual_svg' && typeof diagram?.svgMarkup === 'string' && diagram.svgMarkup.trim().length > 0;
  const isSvgCapable = (isGraphType && hasNodes) || isVisualSvg;
  let showFallbackList = !isSvgCapable && !['timeline', 'comparison', 'code_walkthrough'].includes(diagram?.type);
  let scale = 1;
  let panX = 0;
  let panY = 0;
  let vbMinX = 0;
  let vbMinY = 0;
  let vbWidth = 320;
  let vbHeight = 220;
  let activeSvg = null;
  let vpGroup = null;
  const zoomReadout = document.createElement('span');
  zoomReadout.className = 'zoom-readout';
  zoomReadout.textContent = '100%';

  function applyDiagTransform() {
    if (vpGroup) {
      const cx = vbMinX + vbWidth / 2;
      const cy = vbMinY + vbHeight / 2;
      vpGroup.setAttribute(
        'transform',
        `translate(${cx + panX}, ${cy + panY}) scale(${scale}) translate(${-cx}, ${-cy})`
      );
    }
    zoomReadout.textContent = `${Math.round(scale * 100)}%`;
  }

  const contentHost = document.createElement('div');
  const inspectorHost = document.createElement('div');

  const hasFallback = Array.isArray(diagram?.fallbackNodes) && diagram.fallbackNodes.length > 0;
  const btnToggleView = document.createElement('button');
  btnToggleView.type = 'button';
  btnToggleView.className = 'btn btn-ghost btn-xs diagram-action-btn';
  btnToggleView.append(createIcon('list', 14), document.createTextNode(t(lang, 'module.listView')));

  if (isSvgCapable) {
    const zoomPill = document.createElement('div');
    zoomPill.className = 'segmented-zoom';
    zoomPill.setAttribute('role', 'group');
    zoomPill.setAttribute('aria-label', 'Diagram zoom controls');

    const btnOut = document.createElement('button');
    btnOut.type = 'button';
    btnOut.className = 'btn btn-ghost btn-xs';
    btnOut.setAttribute('aria-label', 'Zoom out');
    btnOut.textContent = '−';
    btnOut.addEventListener('click', () => {
      scale = Math.max(0.55, Math.round((scale - 0.15) * 100) / 100);
      applyDiagTransform();
    });

    const btnIn = document.createElement('button');
    btnIn.type = 'button';
    btnIn.className = 'btn btn-ghost btn-xs';
    btnIn.setAttribute('aria-label', 'Zoom in');
    btnIn.textContent = '+';
    btnIn.addEventListener('click', () => {
      scale = Math.min(2.2, Math.round((scale + 0.15) * 100) / 100);
      applyDiagTransform();
    });

    const btnReset = document.createElement('button');
    btnReset.type = 'button';
    btnReset.className = 'btn btn-ghost btn-xs';
    btnReset.setAttribute('title', t(lang, 'graph.recenter'));
    btnReset.setAttribute('aria-label', t(lang, 'graph.recenter'));
    btnReset.append(createIcon('recenter', 14), document.createTextNode(t(lang, 'graph.recenter')));
    btnReset.addEventListener('click', () => {
      scale = 1;
      panX = 0;
      panY = 0;
      applyDiagTransform();
    });

    zoomPill.append(btnOut, zoomReadout, btnIn, btnReset);

    const actionGroup = document.createElement('div');
    actionGroup.className = 'diagram-action-group';

    const btnDl = document.createElement('button');
    btnDl.type = 'button';
    btnDl.className = 'btn btn-ghost btn-xs diagram-action-btn';
    btnDl.setAttribute('title', t(lang, 'module.downloadSvg'));
    btnDl.append(createIcon('download', 14), document.createTextNode('SVG'));
    btnDl.addEventListener('click', () => {
      if (activeSvg) downloadTrustedSvg(activeSvg, 'icandiscover-diagram.svg');
    });

    if (hasFallback) actionGroup.append(btnToggleView);
    actionGroup.append(btnDl);
    controls.append(zoomPill, actionGroup);
  } else if (hasFallback) {
    controls.append(btnToggleView);
  }

  toolbar.appendChild(controls);
  box.append(toolbar, contentHost, inspectorHost);
  container.appendChild(box);

  function renderFallback() {
    const list = document.createElement('ul');
    list.className = 'steps-list';
    const items = Array.isArray(diagram?.fallbackNodes) ? diagram.fallbackNodes : [];
    for (const item of items) {
      const li = document.createElement('li');
      li.className = 'step-item';
      const strong = document.createElement('strong');
      strong.textContent = item.label || '';
      const p = document.createElement('p');
      p.textContent = item.summary || '';
      p.style.margin = '0.25rem 0 0';
      li.append(strong, p);
      if (onInspectNode && item.label) {
        const inspectBtn = document.createElement('button');
        inspectBtn.type = 'button';
        inspectBtn.className = 'btn btn-secondary btn-xs';
        inspectBtn.style.marginTop = '0.45rem';
        inspectBtn.textContent = t(lang, 'lab.inspectNode');
        inspectBtn.addEventListener('click', () => onInspectNode(item.label));
        li.appendChild(inspectBtn);
      }
      list.appendChild(li);
    }
    contentHost.replaceChildren(list);
    inspectorHost.replaceChildren();
  }

  function showInspector(node) {
    const panel = document.createElement('div');
    panel.className = 'diagram-node-inspector';
    const info = document.createElement('div');
    const lbl = document.createElement('strong');
    lbl.textContent = node.label || '';
    const desc = document.createElement('p');
    desc.textContent = node.description || '';
    desc.style.margin = '0.2rem 0 0';
    info.append(lbl, desc);
    panel.appendChild(info);

    if (onInspectNode) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-secondary btn-sm';
      btn.textContent = t(lang, 'lab.inspectNode');
      btn.addEventListener('click', () => onInspectNode(node.label || ''));
      panel.appendChild(btn);
    }
    inspectorHost.replaceChildren(panel);
  }

  function renderRichView() {
    if (showFallbackList) {
      renderFallback();
      return;
    }

    if (isGraphType && hasNodes) {
      const isMobile = window.innerWidth < 768;
      const nodes = diagram.nodes;
      const edges = Array.isArray(diagram.edges) ? diagram.edges : [];
      const { pos, width, height } = computeDiagramDag(nodes, edges, isMobile);
      let minX = 0;
      let minY = 0;
      let maxX = width;
      let maxY = height;

      const svg = document.createElementNS(SVG_NS, 'svg');
      svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
      svg.setAttribute('role', 'img');
      svg.setAttribute('aria-label', diagram.title || 'Concept diagram');

      const defs = document.createElementNS(SVG_NS, 'defs');
      const marker = document.createElementNS(SVG_NS, 'marker');
      marker.setAttribute('id', 'diag-arrow');
      marker.setAttribute('markerWidth', '8');
      marker.setAttribute('markerHeight', '8');
      marker.setAttribute('refX', '7');
      marker.setAttribute('refY', '4');
      marker.setAttribute('orient', 'auto');
      const mPath = document.createElementNS(SVG_NS, 'path');
      mPath.setAttribute('d', 'M0,1 L7,4 L0,7 Z');
      mPath.setAttribute('fill', 'var(--accent)');
      marker.appendChild(mPath);
      defs.appendChild(marker);
      svg.appendChild(defs);

      const g = document.createElementNS(SVG_NS, 'g');
      vpGroup = g;
      svg.appendChild(g);

      const edgesLayer = document.createElementNS(SVG_NS, 'g');
      const nodesLayer = document.createElementNS(SVG_NS, 'g');
      const labelsLayer = document.createElementNS(SVG_NS, 'g');
      g.append(edgesLayer, nodesLayer, labelsLayer);

      const edgeElements = [];
      for (const e of edges) {
        const s = pos.get(e.from);
        const dPos = pos.get(e.to);
        if (!s || !dPos) continue;
        const p = document.createElementNS(SVG_NS, 'path');
        let pathD = '';
        let lx = 0;
        let ly = 0;

        if (!isMobile) {
          if (dPos.x > s.x + 10) {
            const x1 = s.x + s.w;
            const y1 = s.y + s.h / 2;
            const x2 = dPos.x;
            const y2 = dPos.y + dPos.h / 2;
            const mx = (x1 + x2) / 2;
            pathD = `M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`;
            lx = (x1 + 3 * mx + 3 * mx + x2) / 8;
            ly = (y1 + 3 * y1 + 3 * y2 + y2) / 8;
          } else {
            // Backward or same-column edge: arc cleanly above/below
            const x1 = s.x + s.w / 2;
            const y1 = s.y;
            const x2 = dPos.x + dPos.w / 2;
            const y2 = dPos.y;
            const arcY = Math.min(y1, y2) - 34;
            pathD = `M ${x1} ${y1} C ${x1} ${arcY}, ${x2} ${arcY}, ${x2} ${y2}`;
            lx = (x1 + x2) / 2;
            ly = arcY + 12;
            minY = Math.min(minY, arcY - 16);
          }
        } else {
          if (dPos.y > s.y + 10) {
            const x1 = s.x + s.w / 2;
            const y1 = s.y + s.h;
            const x2 = dPos.x + dPos.w / 2;
            const y2 = dPos.y;
            const my = (y1 + y2) / 2;
            pathD = `M ${x1} ${y1} C ${x1} ${my}, ${x2} ${my}, ${x2} ${y2}`;
            lx = (x1 + 3 * x1 + 3 * x2 + x2) / 8;
            ly = (y1 + 3 * my + 3 * my + y2) / 8;
          } else {
            const x1 = s.x + s.w;
            const y1 = s.y + s.h / 2;
            const x2 = dPos.x + dPos.w;
            const y2 = dPos.y + dPos.h / 2;
            const arcX = Math.max(x1, x2) + 32;
            pathD = `M ${x1} ${y1} C ${arcX} ${y1}, ${arcX} ${y2}, ${x2} ${y2}`;
            lx = arcX - 8;
            ly = (y1 + y2) / 2;
            maxX = Math.max(maxX, arcX + 48);
          }
        }

        p.setAttribute('d', pathD);
        p.setAttribute('fill', 'none');
        p.setAttribute('stroke', 'var(--border-strong)');
        p.setAttribute('stroke-width', '1.9');
        p.setAttribute('marker-end', 'url(#diag-arrow)');
        edgesLayer.appendChild(p);
        edgeElements.push({ el: p, from: e.from, to: e.to });

        const lblTxt = e.label || e.condition;
        if (lblTxt) {
          const fullLbl = String(lblTxt).trim();
          const shortLbl = fullLbl.length > 18 ? `${fullLbl.slice(0, 17)}…` : fullLbl;
          const pillW = Math.min(114, Math.max(40, shortLbl.length * 5.8 + 12));
          const lblGroup = document.createElementNS(SVG_NS, 'g');
          const tip = document.createElementNS(SVG_NS, 'title');
          tip.textContent = fullLbl;
          lblGroup.appendChild(tip);

          const pill = document.createElementNS(SVG_NS, 'rect');
          pill.setAttribute('x', String(lx - pillW / 2));
          pill.setAttribute('y', String(ly - 8.5));
          pill.setAttribute('width', String(pillW));
          pill.setAttribute('height', '17');
          pill.setAttribute('rx', '5');
          pill.setAttribute('fill', 'var(--bg-card)');
          pill.setAttribute('stroke', 'var(--border-strong)');
          pill.setAttribute('stroke-width', '1');
          const et = document.createElementNS(SVG_NS, 'text');
          et.setAttribute('x', String(lx));
          et.setAttribute('y', String(ly + 3));
          et.setAttribute('text-anchor', 'middle');
          et.setAttribute('font-size', '9.2');
          et.setAttribute('font-weight', '600');
          et.setAttribute('fill', 'var(--text-secondary)');
          et.textContent = shortLbl;
          lblGroup.append(pill, et);
          labelsLayer.appendChild(lblGroup);
        }
      }

      const nodeRects = [];
      for (const n of nodes) {
        const np = pos.get(n.id);
        if (!np) continue;
        const ng = document.createElementNS(SVG_NS, 'g');
        ng.setAttribute('tabindex', '0');
        ng.setAttribute('role', 'button');
        ng.setAttribute('aria-label', `${n.label}: ${n.description || ''}`);
        ng.style.cursor = 'pointer';

        const tip = document.createElementNS(SVG_NS, 'title');
        tip.textContent = n.label + (n.description ? ` — ${n.description}` : '');
        ng.appendChild(tip);

        const rx = n.kind === 'start' || n.kind === 'end' ? '22' : '8';
        const baseStroke = n.kind === 'decision' ? 'var(--amber)' : 'var(--accent)';
        const rect = document.createElementNS(SVG_NS, 'rect');
        rect.setAttribute('x', String(np.x));
        rect.setAttribute('y', String(np.y));
        rect.setAttribute('width', String(np.w));
        rect.setAttribute('height', String(np.h));
        rect.setAttribute('rx', rx);
        rect.setAttribute('fill', 'var(--bg-card)');
        rect.setAttribute('stroke', baseStroke);
        rect.setAttribute('stroke-width', '1.8');
        ng.appendChild(rect);
        nodeRects.push({ id: n.id, rect, baseStroke });

        const lines = wrapTextLines(n.label, 17);
        lines.forEach((line, idx) => {
          const txt = document.createElementNS(SVG_NS, 'text');
          txt.setAttribute('x', String(np.x + np.w / 2));
          txt.setAttribute('y', String(np.y + (lines.length === 1 ? 28 : 20 + idx * 14)));
          txt.setAttribute('text-anchor', 'middle');
          txt.setAttribute('font-size', '11.2');
          txt.setAttribute('font-weight', '600');
          txt.setAttribute('fill', 'var(--text-primary)');
          txt.textContent = line;
          ng.appendChild(txt);
        });

        const selectNode = () => {
          for (const edgeObj of edgeElements) {
            const connected = edgeObj.from === n.id || edgeObj.to === n.id;
            edgeObj.el.setAttribute('stroke', connected ? 'var(--accent)' : 'var(--border-strong)');
            edgeObj.el.setAttribute('stroke-width', connected ? '2.6' : '1.9');
          }
          for (const nr of nodeRects) {
            nr.rect.setAttribute('stroke-width', nr.id === n.id ? '3' : '1.8');
            nr.rect.setAttribute('fill', nr.id === n.id ? 'var(--accent-soft)' : 'var(--bg-card)');
          }
          showInspector(n);
        };
        ng.addEventListener('click', selectNode);
        ng.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            selectNode();
          }
        });
        nodesLayer.appendChild(ng);
      }

      vbMinX = minX;
      vbMinY = minY;
      vbWidth = Math.max(300, maxX - minX);
      vbHeight = Math.max(180, maxY - minY);
      svg.setAttribute('viewBox', `${vbMinX} ${vbMinY} ${vbWidth} ${vbHeight}`);

      const viewport = document.createElement('div');
      viewport.className = 'svg-viewport diagram-svg-viewport';
      const aspect = Math.max(0.75, Math.min(2.3, vbWidth / Math.max(1, vbHeight)));
      viewport.style.aspectRatio = String(aspect);
      viewport.appendChild(svg);

      attachViewportPanZoom(viewport, svg);

      const hint = document.createElement('p');
      hint.className = 'diagram-hint';
      hint.textContent = t(lang, 'module.diagramHint');

      activeSvg = svg;
      applyDiagTransform();
      contentHost.replaceChildren(viewport, hint);
      return;
    }

    if (isVisualSvg) {
      const built = buildSanitizedVisualSvg(diagram.svgMarkup, {
        ariaLabel: diagram.title || 'Visual illustration',
        decorative: false,
        adaptThemeColors: true,
      });
      if (!built) {
        renderFallback();
        return;
      }

      const { svg, vb, originalIdMap } = built;
      vbMinX = vb.minX;
      vbMinY = vb.minY;
      vbWidth = vb.width;
      vbHeight = vb.height;
      vpGroup = built.vpGroup;

      const viewport = document.createElement('div');
      viewport.className = 'svg-viewport diagram-svg-viewport diagram-visual-svg-viewport';
      const aspect = Math.max(0.85, Math.min(2.2, vbWidth / Math.max(1, vbHeight)));
      viewport.style.aspectRatio = String(aspect);
      viewport.appendChild(svg);
      attachViewportPanZoom(viewport, svg);

      const nodesOut = [viewport];
      if (diagram.caption) {
        const cap = document.createElement('p');
        cap.className = 'diagram-caption';
        cap.textContent = diagram.caption;
        nodesOut.push(cap);
      }

      if (hasNodes) {
        const partsRow = document.createElement('div');
        partsRow.className = 'diagram-part-chips';
        const partsLabel = document.createElement('span');
        partsLabel.className = 'diagram-parts-label';
        partsLabel.textContent = t(lang, 'module.visualParts');
        partsRow.appendChild(partsLabel);

        const partRefs = [];
        const selectPart = (node) => {
          for (const pr of partRefs) {
            const isActive = pr.node.id === node.id;
            pr.chip.classList.toggle('is-selected', isActive);
            pr.chip.setAttribute('aria-pressed', isActive ? 'true' : 'false');
            if (pr.svgEl) {
              pr.svgEl.classList.toggle('is-svg-part-active', isActive);
              pr.svgEl.classList.toggle('is-svg-part-dimmed', !isActive);
            }
          }
          showInspector(node);
        };

        for (const n of diagram.nodes) {
          const chip = document.createElement('button');
          chip.type = 'button';
          chip.className = 'chip diagram-part-chip';
          chip.setAttribute('aria-pressed', 'false');
          chip.textContent = n.label || n.id || '';
          chip.addEventListener('click', () => selectPart(n));
          partsRow.appendChild(chip);

          const svgEl = n.id ? originalIdMap.get(n.id) || null : null;
          if (svgEl) {
            svgEl.classList.add('svg-part-interactive');
            svgEl.setAttribute('tabindex', '0');
            svgEl.setAttribute('role', 'button');
            svgEl.setAttribute('aria-label', `${n.label || n.id}: ${n.description || ''}`);
            const tip = document.createElementNS(SVG_NS, 'title');
            tip.textContent = (n.label || n.id) + (n.description ? ` — ${n.description}` : '');
            svgEl.appendChild(tip);
            svgEl.addEventListener('click', (e) => {
              e.stopPropagation();
              selectPart(n);
            });
            svgEl.addEventListener('keydown', (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                selectPart(n);
              }
            });
          }
          partRefs.push({ node: n, chip, svgEl });
        }

        nodesOut.push(partsRow);
        const hint = document.createElement('p');
        hint.className = 'diagram-hint';
        hint.textContent = t(lang, 'module.visualHint');
        nodesOut.push(hint);
      }

      activeSvg = svg;
      applyDiagTransform();
      contentHost.replaceChildren(...nodesOut);
      return;
    }

    function attachViewportPanZoom(viewport, svg) {
      let dragging = false;
      let lastPt = null;
      viewport.addEventListener('pointerdown', (e) => {
        if (e.target.closest('[role="button"]')) return;
        dragging = true;
        lastPt = { x: e.clientX, y: e.clientY };
        viewport.classList.add('is-panning');
        viewport.setPointerCapture?.(e.pointerId);
      });
      viewport.addEventListener('pointermove', (e) => {
        if (!dragging || !lastPt) return;
        const r = svg.getBoundingClientRect();
        const ratioX = r.width > 0 ? vbWidth / r.width : 1;
        const ratioY = r.height > 0 ? vbHeight / r.height : 1;
        const ratio = Math.max(ratioX, ratioY);
        panX += (e.clientX - lastPt.x) * ratio;
        panY += (e.clientY - lastPt.y) * ratio;
        lastPt = { x: e.clientX, y: e.clientY };
        applyDiagTransform();
      });
      const stopPan = () => {
        dragging = false;
        lastPt = null;
        viewport.classList.remove('is-panning');
      };
      viewport.addEventListener('pointerup', stopPan);
      viewport.addEventListener('pointercancel', stopPan);
      viewport.addEventListener(
        'wheel',
        (e) => {
          e.preventDefault();
          const step = e.deltaY < 0 ? 0.12 : -0.12;
          scale = Math.max(0.55, Math.min(2.2, Math.round((scale + step) * 100) / 100));
          applyDiagTransform();
        },
        { passive: false }
      );
    }

    if (diagram?.type === 'timeline' && Array.isArray(diagram.steps)) {
      const tl = document.createElement('div');
      tl.className = 'timeline-list';
      const sorted = [...diagram.steps].sort((a, b) => (a.order || 0) - (b.order || 0));
      for (const st of sorted) {
        const card = document.createElement('div');
        card.className = 'step-item';
        const badge = document.createElement('span');
        badge.className = 'hero-badge';
        badge.textContent = st.timeLabel || `#${st.order}`;
        const h = document.createElement('strong');
        h.style.display = 'block';
        h.textContent = st.label || '';
        const p = document.createElement('p');
        p.style.margin = '0.25rem 0 0';
        p.textContent = st.description || '';
        card.append(badge, h, p);
        tl.appendChild(card);
      }
      contentHost.replaceChildren(tl);
      return;
    }

    if (diagram?.type === 'comparison' && Array.isArray(diagram.columns)) {
      const grid = document.createElement('div');
      grid.className = 'comparison-grid';
      for (const col of diagram.columns) {
        const c = document.createElement('div');
        c.className = 'comparison-col';
        const h = document.createElement('strong');
        h.textContent = col.title || '';
        const sum = document.createElement('p');
        sum.style.fontSize = '0.85rem';
        sum.style.color = 'var(--text-secondary)';
        sum.textContent = col.summary || '';
        const ul = document.createElement('ul');
        ul.style.paddingLeft = '1.1rem';
        for (const pt of col.points || []) {
          const li = document.createElement('li');
          li.textContent = pt;
          ul.appendChild(li);
        }
        c.append(h, sum, ul);
        grid.appendChild(c);
      }
      contentHost.replaceChildren(grid);
      return;
    }

    if (diagram?.type === 'code_walkthrough' && Array.isArray(diagram.codeLines)) {
      const containerWrap = document.createElement('div');
      containerWrap.className = 'code-walkthrough-wrap';

      const bar = document.createElement('div');
      bar.className = 'code-walkthrough-bar';
      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'btn btn-ghost btn-xs';
      copyBtn.textContent = t(lang, 'module.copyCode');
      copyBtn.addEventListener('click', async () => {
        const raw = diagram.codeLines.map((l) => l.code ?? '').join('\n');
        try {
          await navigator.clipboard.writeText(raw);
          copyBtn.textContent = t(lang, 'module.codeCopied');
          setTimeout(() => {
            copyBtn.textContent = t(lang, 'module.copyCode');
          }, 1800);
        } catch {
          // Clipboard optional
        }
      });
      bar.appendChild(copyBtn);

      const wrap = document.createElement('div');
      wrap.className = 'code-walkthrough';
      for (const line of diagram.codeLines) {
        const row = document.createElement('div');
        row.className = 'code-line';
        const num = document.createElement('span');
        num.className = 'code-lineno';
        num.textContent = String(line.lineNumber ?? '');
        const code = document.createElement('code');
        code.textContent = line.code ?? '';
        row.append(num, code);
        if (line.annotation) {
          const anno = document.createElement('span');
          anno.className = 'code-anno';
          anno.textContent = `↳ ${line.annotation}`;
          row.appendChild(anno);
        }
        wrap.appendChild(row);
      }
      containerWrap.append(bar, wrap);
      contentHost.replaceChildren(containerWrap);
      return;
    }

    renderFallback();
  }

  btnToggleView.addEventListener('click', () => {
    showFallbackList = !showFallbackList;
    btnToggleView.replaceChildren(
      createIcon(showFallbackList ? 'graph' : 'list', 14),
      document.createTextNode(showFallbackList ? t(lang, 'module.svgView') : t(lang, 'module.listView'))
    );
    renderRichView();
  });

  renderRichView();
}
