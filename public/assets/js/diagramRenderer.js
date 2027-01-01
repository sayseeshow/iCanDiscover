import { t } from './i18n.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

const ALLOWED_SVG_TAGS = new Set([
  'svg', 'defs', 'marker', 'path', 'g', 'rect', 'circle', 'polygon', 'line', 'text', 'tspan',
]);

const ALLOWED_SVG_ATTRS = new Set([
  'viewBox', 'width', 'height', 'xmlns', 'd', 'x', 'y', 'cx', 'cy', 'r', 'rx', 'ry',
  'points', 'x1', 'y1', 'x2', 'y2', 'fill', 'stroke', 'stroke-width', 'stroke-dasharray',
  'marker-end', 'text-anchor', 'font-size', 'font-weight', 'font-family', 'transform',
  'id', 'markerWidth', 'markerHeight', 'refX', 'refY', 'orient', 'opacity',
]);

function resolveCssVars(value) {
  if (!value || !value.includes('var(')) return value;
  const styles = getComputedStyle(document.documentElement);
  return value.replace(/var\((--[a-zA-Z0-9_-]+)\)/g, (_, name) => {
    const resolved = styles.getPropertyValue(name).trim();
    return resolved || '#334155';
  });
}

function sanitizeSvgNode(node) {
  const tag = node.tagName.toLowerCase();
  if (!ALLOWED_SVG_TAGS.has(tag)) return null;
  const clone = document.createElementNS(SVG_NS, tag);
  for (const attr of node.attributes) {
    if (attr.name.toLowerCase().startsWith('on')) continue;
    if (!ALLOWED_SVG_ATTRS.has(attr.name)) continue;
    clone.setAttribute(attr.name, resolveCssVars(attr.value));
  }
  if (tag === 'svg') {
    clone.setAttribute('xmlns', SVG_NS);
  }
  for (const child of node.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) {
      clone.appendChild(document.createTextNode(child.textContent || ''));
    } else if (child.nodeType === Node.ELEMENT_NODE) {
      const safeChild = sanitizeSvgNode(child);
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

function wrapTextLines(str, maxChars = 18) {
  const words = String(str || '').split(/\s+/);
  const lines = [];
  let cur = '';
  for (const w of words) {
    if ((cur + ' ' + w).trim().length > maxChars && cur) {
      lines.push(cur);
      cur = w;
    } else {
      cur = (cur + ' ' + w).trim();
    }
    if (lines.length === 2) break;
  }
  if (cur && lines.length < 2) lines.push(cur);
  return lines;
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

  const nodeW = 156;
  const nodeH = 62;
  const gapX = isMobile ? 20 : 48;
  const gapY = isMobile ? 42 : 24;
  const pad = 20;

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

/**
 * Renders any of the 5 structured diagram contracts cleanly using DOM/SVG APIs (zero innerHTML).
 */
export function renderDiagram(container, diagram, { lang = 'en', onInspectNode } = {}) {
  container.replaceChildren();
  const box = document.createElement('div');
  box.className = 'diagram-box';

  const toolbar = document.createElement('div');
  toolbar.className = 'diagram-toolbar';

  const title = document.createElement('strong');
  title.textContent = diagram?.title || t(lang, 'module.diagram');
  toolbar.appendChild(title);

  const controls = document.createElement('div');
  controls.className = 'zoom-controls';

  const isGraphType = diagram?.type === 'concept_map' || diagram?.type === 'flowchart';
  const hasNodes = Array.isArray(diagram?.nodes) && diagram.nodes.length > 0;
  let showFallbackList = !isGraphType && !['timeline', 'comparison', 'code_walkthrough'].includes(diagram?.type);
  let scale = 1;
  let panX = 0;
  let panY = 0;
  let activeSvg = null;
  let vpGroup = null;

  function applyDiagTransform() {
    if (vpGroup) vpGroup.setAttribute('transform', `translate(${panX}, ${panY}) scale(${scale})`);
  }

  const contentHost = document.createElement('div');
  const inspectorHost = document.createElement('div');

  const hasFallback = Array.isArray(diagram?.fallbackNodes) && diagram.fallbackNodes.length > 0;
  const btnToggleView = document.createElement('button');
  btnToggleView.type = 'button';
  btnToggleView.className = 'btn btn-ghost btn-xs';
  btnToggleView.textContent = t(lang, 'module.listView');

  if (isGraphType && hasNodes) {
    const btnOut = document.createElement('button');
    btnOut.type = 'button';
    btnOut.className = 'btn btn-ghost btn-xs';
    btnOut.setAttribute('aria-label', 'Zoom out');
    btnOut.textContent = '−';
    btnOut.addEventListener('click', () => {
      scale = Math.max(0.6, Math.round((scale - 0.15) * 100) / 100);
      applyDiagTransform();
    });

    const btnReset = document.createElement('button');
    btnReset.type = 'button';
    btnReset.className = 'btn btn-ghost btn-xs';
    btnReset.textContent = t(lang, 'graph.recenter');
    btnReset.addEventListener('click', () => {
      scale = 1;
      panX = 0;
      panY = 0;
      applyDiagTransform();
    });

    const btnIn = document.createElement('button');
    btnIn.type = 'button';
    btnIn.className = 'btn btn-ghost btn-xs';
    btnIn.setAttribute('aria-label', 'Zoom in');
    btnIn.textContent = '+';
    btnIn.addEventListener('click', () => {
      scale = Math.min(2.0, Math.round((scale + 0.15) * 100) / 100);
      applyDiagTransform();
    });

    const btnDl = document.createElement('button');
    btnDl.type = 'button';
    btnDl.className = 'btn btn-ghost btn-xs';
    btnDl.textContent = t(lang, 'module.downloadSvg');
    btnDl.addEventListener('click', () => {
      if (activeSvg) downloadTrustedSvg(activeSvg, 'icandiscover-diagram.svg');
    });

    controls.append(btnOut, btnReset, btnIn);
    if (hasFallback) controls.append(btnToggleView);
    controls.append(btnDl);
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

      const svg = document.createElementNS(SVG_NS, 'svg');
      svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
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

      const edgeElements = [];
      for (const e of edges) {
        const s = pos.get(e.from);
        const dPos = pos.get(e.to);
        if (!s || !dPos) continue;
        const p = document.createElementNS(SVG_NS, 'path');
        let pathD = '';
        if (!isMobile) {
          const x1 = s.x + s.w;
          const y1 = s.y + s.h / 2;
          const x2 = dPos.x;
          const y2 = dPos.y + dPos.h / 2;
          const mx = (x1 + x2) / 2;
          pathD = `M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`;
        } else {
          const x1 = s.x + s.w / 2;
          const y1 = s.y + s.h;
          const x2 = dPos.x + dPos.w / 2;
          const y2 = dPos.y;
          const my = (y1 + y2) / 2;
          pathD = `M ${x1} ${y1} C ${x1} ${my}, ${x2} ${my}, ${x2} ${y2}`;
        }
        p.setAttribute('d', pathD);
        p.setAttribute('fill', 'none');
        p.setAttribute('stroke', 'var(--border-color)');
        p.setAttribute('stroke-width', '2');
        p.setAttribute('marker-end', 'url(#diag-arrow)');
        g.appendChild(p);
        edgeElements.push({ el: p, from: e.from, to: e.to });

        const lblTxt = e.label || e.condition;
        if (lblTxt) {
          const shortLbl = String(lblTxt).slice(0, 22);
          const lx = !isMobile ? (s.x + s.w + dPos.x) / 2 : (s.x + s.w / 2 + dPos.x + dPos.w / 2) / 2;
          const ly = !isMobile ? (s.y + s.h / 2 + dPos.y + dPos.h / 2) / 2 - 4 : (s.y + s.h + dPos.y) / 2;
          const pillW = Math.max(38, shortLbl.length * 6 + 12);
          const pill = document.createElementNS(SVG_NS, 'rect');
          pill.setAttribute('x', String(lx - pillW / 2));
          pill.setAttribute('y', String(ly - 10));
          pill.setAttribute('width', String(pillW));
          pill.setAttribute('height', '15');
          pill.setAttribute('rx', '4');
          pill.setAttribute('fill', 'var(--bg-card)');
          pill.setAttribute('stroke', 'var(--border-color)');
          pill.setAttribute('stroke-width', '1');
          const et = document.createElementNS(SVG_NS, 'text');
          et.setAttribute('x', String(lx));
          et.setAttribute('y', String(ly + 1));
          et.setAttribute('text-anchor', 'middle');
          et.setAttribute('font-size', '9.5');
          et.setAttribute('font-weight', '600');
          et.setAttribute('fill', 'var(--text-secondary)');
          et.textContent = shortLbl;
          g.append(pill, et);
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

        const rx = n.kind === 'start' || n.kind === 'end' ? '28' : '9';
        const baseStroke = n.kind === 'decision' ? 'var(--amber)' : 'var(--accent)';
        const rect = document.createElementNS(SVG_NS, 'rect');
        rect.setAttribute('x', String(np.x));
        rect.setAttribute('y', String(np.y));
        rect.setAttribute('width', String(np.w));
        rect.setAttribute('height', String(np.h));
        rect.setAttribute('rx', rx);
        rect.setAttribute('fill', 'var(--bg-card)');
        rect.setAttribute('stroke', baseStroke);
        rect.setAttribute('stroke-width', '2');
        ng.appendChild(rect);
        nodeRects.push({ id: n.id, rect, baseStroke });

        const lines = wrapTextLines(n.label, 18);
        lines.forEach((line, idx) => {
          const txt = document.createElementNS(SVG_NS, 'text');
          txt.setAttribute('x', String(np.x + np.w / 2));
          txt.setAttribute('y', String(np.y + (lines.length === 1 ? 35 : 26 + idx * 16)));
          txt.setAttribute('text-anchor', 'middle');
          txt.setAttribute('font-size', '12');
          txt.setAttribute('font-weight', '600');
          txt.setAttribute('fill', 'var(--text-primary)');
          txt.textContent = line;
          ng.appendChild(txt);
        });

        const selectNode = () => {
          for (const edgeObj of edgeElements) {
            const connected = edgeObj.from === n.id || edgeObj.to === n.id;
            edgeObj.el.setAttribute('stroke', connected ? 'var(--accent)' : 'var(--border-color)');
            edgeObj.el.setAttribute('stroke-width', connected ? '2.8' : '2');
          }
          for (const nr of nodeRects) {
            nr.rect.setAttribute('stroke-width', nr.id === n.id ? '3.4' : '2');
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
        g.appendChild(ng);
      }

      const viewport = document.createElement('div');
      viewport.className = 'svg-viewport';
      viewport.style.minHeight = '240px';
      viewport.appendChild(svg);

      let dragging = false;
      let lastPt = null;
      viewport.addEventListener('pointerdown', (e) => {
        if (e.target.closest('g[role="button"]')) return;
        dragging = true;
        lastPt = { x: e.clientX, y: e.clientY };
        viewport.classList.add('is-panning');
        viewport.setPointerCapture?.(e.pointerId);
      });
      viewport.addEventListener('pointermove', (e) => {
        if (!dragging || !lastPt) return;
        panX += e.clientX - lastPt.x;
        panY += e.clientY - lastPt.y;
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

      const hint = document.createElement('p');
      hint.className = 'diagram-hint';
      hint.textContent = t(lang, 'module.diagramHint');

      activeSvg = svg;
      applyDiagTransform();
      contentHost.replaceChildren(viewport, hint);
      return;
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
    btnToggleView.textContent = showFallbackList ? t(lang, 'module.svgView') : t(lang, 'module.listView');
    renderRichView();
  });

  renderRichView();
}
