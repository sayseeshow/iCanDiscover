const SVG_NS = 'http://www.w3.org/2000/svg';

const ICON_PATHS = {
  brand: [
    ['circle', { cx: '12', cy: '12', r: '9' }],
    ['path', { d: 'M8.5 14.5L11 9.5l4.5-1.5-2.5 5-4.5 1.5z' }],
  ],
  history: [
    ['path', { d: 'M3 12a9 9 0 1 0 3-6.7L3 8' }],
    ['path', { d: 'M3 3v5h5' }],
    ['path', { d: 'M12 7v5l3 2' }],
  ],
  moon: [
    ['path', { d: 'M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8z' }],
  ],
  sun: [
    ['circle', { cx: '12', cy: '12', r: '4' }],
    ['path', { d: 'M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4' }],
  ],
  mic: [
    ['rect', { x: '9', y: '2', width: '6', height: '11', rx: '3' }],
    ['path', { d: 'M5 10a7 7 0 0 0 14 0M12 17v5M8 22h8' }],
  ],
  sparkles: [
    ['path', { d: 'M12 3l1.8 4.6L18.5 9l-4.7 1.4L12 15l-1.8-4.6L5.5 9l4.7-1.4L12 3z' }],
    ['path', { d: 'M19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9L19 15z' }],
  ],
  paperclip: [
    ['path', { d: 'M21.4 11.1l-9.2 9.2a6 6 0 0 1-8.5-8.5l9.2-9.2a4 4 0 0 1 5.7 5.7l-9.2 9.2a2 2 0 0 1-2.8-2.8l8.5-8.5' }],
  ],
  shield: [
    ['path', { d: 'M12 2l7 4v6c0 5-3.5 9-7 10-3.5-1-7-5-7-10V6l7-4z' }],
  ],
  recycle: [
    ['path', { d: 'M7 19H4.8a1.8 1.8 0 0 1-1.5-2.7l2.5-4.3' }],
    ['path', { d: 'M11 5l2-3 2 3M5.5 8.5L11 3l5.5 5.5' }],
    ['path', { d: 'M17 19h2.2a1.8 1.8 0 0 0 1.5-2.7l-2.5-4.3' }],
    ['path', { d: 'M9 19h6' }],
  ],
  code: [
    ['polyline', { points: '16 18 22 12 16 6' }],
    ['polyline', { points: '8 6 2 12 8 18' }],
  ],
  copy: [
    ['rect', { x: '9', y: '9', width: '13', height: '13', rx: '2' }],
    ['path', { d: 'M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1' }],
  ],
  share: [
    ['circle', { cx: '18', cy: '5', r: '3' }],
    ['circle', { cx: '6', cy: '12', r: '3' }],
    ['circle', { cx: '18', cy: '19', r: '3' }],
    ['line', { x1: '8.6', y1: '13.5', x2: '15.4', y2: '17.5' }],
    ['line', { x1: '15.4', y1: '6.5', x2: '8.6', y2: '10.5' }],
  ],
  graph: [
    ['circle', { cx: '5', cy: '12', r: '2.5' }],
    ['circle', { cx: '19', cy: '6', r: '2.5' }],
    ['circle', { cx: '19', cy: '18', r: '2.5' }],
    ['line', { x1: '7.2', y1: '10.9', x2: '16.8', y2: '7.1' }],
    ['line', { x1: '7.2', y1: '13.1', x2: '16.8', y2: '16.9' }],
  ],
  book: [
    ['path', { d: 'M4 19.5A2.5 2.5 0 0 1 6.5 17H20' }],
    ['path', { d: 'M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z' }],
  ],
  flask: [
    ['path', { d: 'M9 3h6M10 3v5.5L5 18a2 2 0 0 0 1.8 3h10.4A2 2 0 0 0 19 18l-5-9.5V3' }],
  ],
  cpu: [
    ['rect', { x: '6', y: '6', width: '12', height: '12', rx: '2' }],
    ['path', { d: 'M9 1v3M15 1v3M9 20v3M15 20v3M1 9h3M1 15h3M20 9h3M20 15h3' }],
  ],
  lock: [
    ['rect', { x: '5', y: '11', width: '14', height: '10', rx: '2' }],
    ['path', { d: 'M8 11V7a4 4 0 0 1 8 0v4' }],
  ],
  check: [
    ['polyline', { points: '20 6 9 17 4 12' }],
  ],
  download: [
    ['path', { d: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4' }],
    ['polyline', { points: '7 10 12 15 17 10' }],
    ['line', { x1: '12', y1: '15', x2: '12', y2: '3' }],
  ],
  volume: [
    ['polygon', { points: '11 5 6 9 2 9 2 15 6 15 11 19 11 5' }],
    ['path', { d: 'M15.5 8.5a5 5 0 0 1 0 7' }],
  ],
  play: [
    ['polygon', { points: '6 4 20 12 6 20 6 4' }],
  ],
  pause: [
    ['rect', { x: '6', y: '4', width: '4', height: '16', rx: '1' }],
    ['rect', { x: '14', y: '4', width: '4', height: '16', rx: '1' }],
  ],
  stop: [
    ['rect', { x: '5', y: '5', width: '14', height: '14', rx: '2' }],
  ],
  refresh: [
    ['polyline', { points: '23 4 23 10 17 10' }],
    ['path', { d: 'M20.5 15a9 9 0 1 1-2.1-9.4L23 10' }],
  ],
  trash: [
    ['polyline', { points: '3 6 5 6 21 6' }],
    ['path', { d: 'M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6' }],
  ],
  arrowLeft: [
    ['line', { x1: '19', y1: '12', x2: '5', y2: '12' }],
    ['polyline', { points: '12 19 5 12 12 5' }],
  ],
  arrowRight: [
    ['line', { x1: '5', y1: '12', x2: '19', y2: '12' }],
    ['polyline', { points: '12 5 19 12 12 19' }],
  ],
  arrowDown: [
    ['line', { x1: '12', y1: '5', x2: '12', y2: '19' }],
    ['polyline', { points: '19 12 12 19 5 12' }],
  ],
  lightbulb: [
    ['path', { d: 'M9 18h6M10 22h4' }],
    ['path', { d: 'M15.09 14c.18-.98.65-1.74 1.41-2.5A4.65 4.65 0 0 0 18 8 6 6 0 0 0 6 8c0 1 .23 2.23 1.5 3.5A4.61 4.61 0 0 1 8.91 14' }],
  ],
  alert: [
    ['circle', { cx: '12', cy: '12', r: '10' }],
    ['line', { x1: '12', y1: '8', x2: '12', y2: '12' }],
    ['line', { x1: '12', y1: '16', x2: '12.01', y2: '16' }],
  ],
  target: [
    ['circle', { cx: '12', cy: '12', r: '10' }],
    ['circle', { cx: '12', cy: '12', r: '6' }],
    ['circle', { cx: '12', cy: '12', r: '2' }],
  ],
  award: [
    ['circle', { cx: '12', cy: '8', r: '6' }],
    ['path', { d: 'M15.477 12.89L17 22l-5-3-5 3 1.523-9.11' }],
  ],
  chevronDown: [
    ['polyline', { points: '6 9 12 15 18 9' }],
  ],
  chevronUp: [
    ['polyline', { points: '18 15 12 9 6 15' }],
  ],
  list: [
    ['line', { x1: '8', y1: '6', x2: '21', y2: '6' }],
    ['line', { x1: '8', y1: '12', x2: '21', y2: '12' }],
    ['line', { x1: '8', y1: '18', x2: '21', y2: '18' }],
    ['line', { x1: '3', y1: '6', x2: '3.01', y2: '6' }],
    ['line', { x1: '3', y1: '12', x2: '3.01', y2: '12' }],
    ['line', { x1: '3', y1: '18', x2: '3.01', y2: '18' }],
  ],
  recenter: [
    ['circle', { cx: '12', cy: '12', r: '3' }],
    ['path', { d: 'M12 2v3M12 19v3M2 12h3M19 12h3' }],
  ],
  send: [
    ['line', { x1: '22', y1: '2', x2: '11', y2: '13' }],
    ['polygon', { points: '22 2 15 22 11 13 2 9 22 2' }],
  ],
  message: [
    ['path', { d: 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z' }],
  ],
  mail: [
    ['rect', { x: '2', y: '4', width: '20', height: '16', rx: '2' }],
    ['polyline', { points: '22,6 12,13 2,6' }],
  ],
};

/**
 * Builds an inline SVG icon safely via createElementNS (zero innerHTML).
 * @param {string} name
 * @param {number} size
 * @returns {SVGSVGElement}
 */
export function createIcon(name, size = 18) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');

  const shapes = ICON_PATHS[name] || ICON_PATHS.sparkles;
  for (const [tag, attrs] of shapes) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) {
      el.setAttribute(k, v);
    }
    svg.appendChild(el);
  }
  return svg;
}

export function hydrateIcons(root = document) {
  const slots = root.querySelectorAll('[data-icon]');
  for (const slot of slots) {
    const iconName = slot.getAttribute('data-icon');
    slot.replaceChildren(createIcon(iconName));
  }
}
