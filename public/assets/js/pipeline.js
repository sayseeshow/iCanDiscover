import { createIcon } from './icons.js';
import { t } from './i18n.js';

/**
 * Pure helper to summarize session pipeline telemetry for the Gemini Pipeline modal
 * and unit tests.
 *
 * @param {Array<Record<string, any>>} pipelineLog
 * @returns {{ totalCalls: number, liveCalls: number, cachedCalls: number, avgLatencyMs: number, totalPromptTokens: number, totalCachedTokens: number, totalOutputTokens: number, totalThoughtTokens: number }}
 */
export function summarizePipelineCalls(pipelineLog) {
  const calls = Array.isArray(pipelineLog) ? pipelineLog : [];
  let liveCalls = 0;
  let cachedCalls = 0;
  let latencySum = 0;
  let totalPromptTokens = 0;
  let totalCachedTokens = 0;
  let totalOutputTokens = 0;
  let totalThoughtTokens = 0;

  for (const call of calls) {
    if (!call || typeof call !== 'object') continue;
    if (call.cacheHit) {
      cachedCalls++;
    } else {
      liveCalls++;
    }
    latencySum += Math.max(0, Number(call.latencyMs) || 0);
    const u = call.usage && typeof call.usage === 'object' ? call.usage : null;
    if (u) {
      totalPromptTokens += Math.max(0, Number(u.promptTokens) || 0);
      totalCachedTokens += Math.max(0, Number(u.cachedTokens) || 0);
      totalOutputTokens += Math.max(0, Number(u.outputTokens) || 0);
      totalThoughtTokens += Math.max(0, Number(u.thoughtTokens) || 0);
    }
  }

  return {
    totalCalls: calls.length,
    liveCalls,
    cachedCalls,
    avgLatencyMs: calls.length > 0 ? Math.round(latencySum / calls.length) : 0,
    totalPromptTokens,
    totalCachedTokens,
    totalOutputTokens,
    totalThoughtTokens,
  };
}

/**
 * Formats latency cleanly for human inspection.
 * @param {number} ms
 * @returns {string}
 */
export function formatLatencyMs(ms) {
  const val = Math.max(0, Math.round(Number(ms) || 0));
  if (val >= 1000) {
    return `${(val / 1000).toFixed(2)} s`;
  }
  return `${val} ms`;
}

/**
 * Formats tool identifiers cleanly for badge display.
 * @param {string} tool
 * @returns {string}
 */
export function formatToolLabel(tool) {
  switch (String(tool || '')) {
    case 'google_search':
      return 'Google Search';
    case 'url_context':
      return 'URL Context';
    case 'code_execution':
      return 'Code Execution';
    case 'file_search':
      return 'Files API';
    default:
      return String(tool || '');
  }
}

function el(tag, className = '', text = null) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== null && text !== undefined) node.textContent = String(text);
  return node;
}

function formatNumber(n, lang) {
  const num = Math.max(0, Math.round(Number(n) || 0));
  try {
    return new Intl.NumberFormat(lang === 'fr' ? 'fr-FR' : 'en-US').format(num);
  } catch {
    return String(num);
  }
}

/**
 * Renders the visual Gemini Pipeline Inspector inside `#pipeline-body` using strict DOM APIs.
 *
 * @param {HTMLElement} container
 * @param {{ lang: string, health: Record<string, any>|null, config: Record<string, any>|null, pipelineLog: Array<Record<string, any>>, onRefresh?: () => void }} opts
 */
export function renderPipelineInspector(container, opts) {
  if (!container) return;
  const lang = opts?.lang === 'fr' ? 'fr' : 'en';
  const health = opts?.health && typeof opts.health === 'object' ? opts.health : null;
  const config = opts?.config && typeof opts.config === 'object' ? opts.config : null;
  const pipelineLog = Array.isArray(opts?.pipelineLog) ? opts.pipelineLog : [];
  const stats = summarizePipelineCalls(pipelineLog);

  container.replaceChildren();

  // 1. Top Header Strip (Status + Actions)
  const topBar = el('div', 'pipeline-top-bar');
  const statusPill = el(
    'span',
    `pipeline-status-pill ${health?.status === 'ok' && health?.geminiConfigured ? 'is-ok' : 'is-warn'}`
  );
  const dot = el('span', 'pipeline-status-dot');
  dot.setAttribute('aria-hidden', 'true');
  const statusLabel = health
    ? (health.geminiConfigured
      ? t(lang, 'pipeline.statusLive')
      : t(lang, 'pipeline.statusNoKey'))
    : t(lang, 'pipeline.statusOffline');
  statusPill.append(dot, document.createTextNode(statusLabel));

  const topRight = el('div', 'pipeline-top-actions');
  if (health?.phpVersion || health?.dbDriver) {
    const runtimeChip = el(
      'span',
      'meta-pill',
      `PHP ${health.phpVersion || '8.2+'} · ${String(health.dbDriver || 'mysql').toUpperCase()}`
    );
    topRight.appendChild(runtimeChip);
  }
  if (typeof opts?.onRefresh === 'function') {
    const refreshBtn = el('button', 'btn btn-ghost btn-xs');
    refreshBtn.type = 'button';
    refreshBtn.append(createIcon('refresh', 14), document.createTextNode(t(lang, 'pipeline.refresh')));
    refreshBtn.addEventListener('click', opts.onRefresh);
    topRight.appendChild(refreshBtn);
  }
  topBar.append(statusPill, topRight);
  container.appendChild(topBar);

  // 2. KPI Summary Grid
  const kpiGrid = el('div', 'pipeline-kpi-grid');

  const kpiCache = el('div', 'pipeline-kpi-card');
  kpiCache.append(
    el('span', 'pipeline-kpi-label', t(lang, 'pipeline.cacheRatio')),
    el('strong', 'pipeline-kpi-value', health ? `${Math.round((Number(health.cacheHitRatio) || 0) * 100)}%` : '—'),
    el('span', 'pipeline-kpi-sub', t(lang, 'pipeline.cacheSub'))
  );

  const kpiSession = el('div', 'pipeline-kpi-card');
  kpiSession.append(
    el('span', 'pipeline-kpi-label', t(lang, 'pipeline.sessionCalls')),
    el('strong', 'pipeline-kpi-value', String(stats.totalCalls)),
    el('span', 'pipeline-kpi-sub', t(lang, 'pipeline.sessionBreakdown', {
      live: stats.liveCalls,
      cached: stats.cachedCalls,
    }))
  );

  const kpiLatency = el('div', 'pipeline-kpi-card');
  kpiLatency.append(
    el('span', 'pipeline-kpi-label', t(lang, 'pipeline.avgLatency')),
    el('strong', 'pipeline-kpi-value', stats.totalCalls > 0 ? formatLatencyMs(stats.avgLatencyMs) : '—'),
    el('span', 'pipeline-kpi-sub', t(lang, 'pipeline.avgLatencySub'))
  );

  const totalTok = stats.totalPromptTokens + stats.totalOutputTokens + stats.totalThoughtTokens;
  const kpiTokens = el('div', 'pipeline-kpi-card');
  kpiTokens.append(
    el('span', 'pipeline-kpi-label', t(lang, 'pipeline.sessionTokens')),
    el('strong', 'pipeline-kpi-value', totalTok > 0 ? formatNumber(totalTok, lang) : '—'),
    el('span', 'pipeline-kpi-sub', totalTok > 0
      ? t(lang, 'pipeline.tokenBreakdown', {
        inTok: formatNumber(stats.totalPromptTokens, lang),
        thoughtTok: formatNumber(stats.totalThoughtTokens, lang),
        outTok: formatNumber(stats.totalOutputTokens, lang),
      })
      : t(lang, 'pipeline.tokenEmpty'))
  );

  kpiGrid.append(kpiCache, kpiSession, kpiLatency, kpiTokens);
  container.appendChild(kpiGrid);

  // 3. Multi-Model Routing Section
  const modelsSec = el('section', 'pipeline-section');
  modelsSec.appendChild(el('h4', 'pipeline-section-title', t(lang, 'pipeline.modelsTitle')));
  const modelsGrid = el('div', 'pipeline-models-grid');

  const activeModels = health?.activeModels && typeof health.activeModels === 'object'
    ? health.activeModels
    : { primary: 'gemini-helium', fast: 'gemini-3.5-flash-lite', decision: 'gemini-decision-2' };

  const modelSpecs = [
    {
      roleKey: 'pipeline.roleDecision',
      model: activeModels.decision || 'gemini-decision-2',
      descKey: 'pipeline.roleDecisionDesc',
      tone: 'is-purple',
    },
    {
      roleKey: 'pipeline.roleFast',
      model: activeModels.fast || 'gemini-3.5-flash-lite',
      descKey: 'pipeline.roleFastDesc',
      tone: 'is-accent',
    },
    {
      roleKey: 'pipeline.rolePrimary',
      model: activeModels.primary || 'gemini-helium',
      descKey: 'pipeline.rolePrimaryDesc',
      tone: 'is-emerald',
    },
  ];

  for (const spec of modelSpecs) {
    const card = el('div', `pipeline-model-card ${spec.tone}`);
    const head = el('div', 'pipeline-model-head');
    head.append(
      el('span', 'pipeline-model-role', t(lang, spec.roleKey)),
      el('code', 'pipeline-model-slug', spec.model)
    );
    card.append(head, el('p', 'pipeline-model-desc', t(lang, spec.descKey)));
    modelsGrid.appendChild(card);
  }
  modelsSec.appendChild(modelsGrid);
  container.appendChild(modelsSec);

  // 4. Runtime Capabilities & Tools (from /api/config)
  if (config) {
    const capSec = el('section', 'pipeline-section');
    capSec.appendChild(el('h4', 'pipeline-section-title', t(lang, 'pipeline.toolsTitle')));
    const capWrap = el('div', 'pipeline-cap-list');

    const caps = [
      { label: 'Google Search Grounding', enabled: Boolean(config.groundingAvailable) },
      { label: 'URL Context', enabled: Boolean(config.urlContextAvailable) },
      { label: 'Code Execution', enabled: Boolean(config.codeExecutionAvailable) },
      { label: 'Multimodal (Image/PDF)', enabled: Boolean(config.multimodalAvailable) },
      { label: 'YouTube Input', enabled: Boolean(config.youtubeAvailable) },
      {
        label: `Voice (${config.voiceMode || 'false'})`,
        enabled: config.voiceMode && config.voiceMode !== 'false',
      },
      { label: 'Files API (>4 MB PDF)', enabled: Boolean(config.fileSearchAvailable) },
      { label: 'REST v1beta + responseSchema', enabled: true },
    ];

    for (const c of caps) {
      const chip = el('span', `pipeline-cap-chip ${c.enabled ? 'is-on' : 'is-off'}`);
      const capDot = el('span', 'pipeline-cap-dot');
      capDot.setAttribute('aria-hidden', 'true');
      chip.append(capDot, document.createTextNode(c.label));
      capWrap.appendChild(chip);
    }
    capSec.appendChild(capWrap);
    container.appendChild(capSec);
  }

  // 5. Recent Session Calls Trace
  const traceSec = el('section', 'pipeline-section');
  const traceHeader = el('div', 'pipeline-trace-header');
  traceHeader.append(
    el('h4', 'pipeline-section-title', t(lang, 'pipeline.traceTitle')),
    el('span', 'pipeline-trace-count', t(lang, 'pipeline.traceCount', { count: pipelineLog.length }))
  );
  traceSec.appendChild(traceHeader);

  if (pipelineLog.length === 0) {
    traceSec.appendChild(el('p', 'pipeline-empty-hint', t(lang, 'pipeline.emptyTrace')));
  } else {
    const list = el('div', 'pipeline-trace-list');
    for (const entry of pipelineLog) {
      const row = el('div', 'pipeline-trace-item');

      const rowTop = el('div', 'pipeline-trace-top');
      const left = el('div', 'pipeline-trace-left');
      left.append(
        el('code', 'pipeline-endpoint-code', entry.endpoint || '/api/...'),
        el(
          'span',
          `pipeline-origin-badge ${entry.cacheHit ? 'is-cache' : 'is-live'}`,
          entry.cacheHit ? t(lang, 'pipeline.badgeCache') : t(lang, 'pipeline.badgeLive')
        )
      );
      const right = el('div', 'pipeline-trace-right');
      right.append(
        el('span', 'pipeline-latency-pill', formatLatencyMs(entry.latencyMs)),
        el('span', 'pipeline-time-text', entry.ts || '')
      );
      rowTop.append(left, right);
      row.appendChild(rowTop);

      const rowMeta = el('div', 'pipeline-trace-meta');
      rowMeta.appendChild(el('span', 'meta-pill', entry.modelUsed || 'unknown'));

      const thinking = entry.usage?.thinkingLevel;
      if (thinking && thinking !== 'DEFAULT') {
        rowMeta.appendChild(el('span', 'meta-pill pipeline-pill-thinking', `thinking: ${thinking}`));
      }

      if (Array.isArray(entry.toolsUsed)) {
        for (const tool of entry.toolsUsed) {
          rowMeta.appendChild(el('span', 'meta-pill pipeline-pill-tool', formatToolLabel(tool)));
        }
      }

      const u = entry.usage;
      if (u && (u.promptTokens || u.outputTokens || u.thoughtTokens || u.cachedTokens)) {
        const parts = [];
        if (u.promptTokens) parts.push(`${formatNumber(u.promptTokens, lang)} in`);
        if (u.cachedTokens) parts.push(`${formatNumber(u.cachedTokens, lang)} cached`);
        if (u.thoughtTokens) parts.push(`${formatNumber(u.thoughtTokens, lang)} thought`);
        if (u.outputTokens) parts.push(`${formatNumber(u.outputTokens, lang)} out`);
        rowMeta.appendChild(el('span', 'pipeline-usage-text', parts.join(' · ')));
      }

      row.appendChild(rowMeta);
      list.appendChild(row);
    }
    traceSec.appendChild(list);
  }
  container.appendChild(traceSec);

  // 6. Collapsible Raw Telemetry JSON (for deep inspection)
  const rawDetails = el('details', 'pipeline-raw-details');
  const rawSummary = el('summary', 'pipeline-raw-summary', t(lang, 'pipeline.rawJson'));
  const rawPre = el(
    'pre',
    'pipeline-raw-pre',
    JSON.stringify(
      {
        status: health?.status || 'unknown',
        dbDriver: health?.dbDriver || null,
        cacheHitRatio: health?.cacheHitRatio ?? null,
        activeModels: activeModels,
        recentCalls: pipelineLog,
      },
      null,
      2
    )
  );
  rawDetails.append(rawSummary, rawPre);
  container.appendChild(rawDetails);
}
