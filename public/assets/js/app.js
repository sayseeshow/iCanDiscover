import { apiDelete, apiGet, apiPostForm, apiPostJson, ApiError, streamRoadmap } from './api.js';
import { buildSanitizedVisualSvg, renderDiagram } from './diagramRenderer.js';
import { SkillGraphRenderer } from './graphRenderer.js';
import { applyDomTranslations, detectDefaultUiLanguage, t } from './i18n.js';
import { createIcon, hydrateIcons } from './icons.js';
import { renderPipelineInspector } from './pipeline.js';
import { applyDocumentMeta, buildPageMeta, buildSharePayload, buildShareTargets, canUseWebShare, invokeWebShare } from './share.js';
import { getLocalModule, getLocalRoadmap, getLocalRoadmapPreviewSvg, saveLocalModule, saveLocalRoadmap } from './storage.js';
import {
  buildModuleSpeechSegments,
  buildRemediationSpeechSegments,
  VoiceController,
} from './voice.js';

const state = {
  uiLang: detectDefaultUiLanguage(),
  activeLang: detectDefaultUiLanguage(),
  isRtl: false,
  theme: localStorage.getItem('icd_theme') || 'light',
  config: null,
  depthMode: 'standard',
  compressedFile: null,
  scopeData: null,
  scopeInput: null,
  roadmap: null,       // { id, topic, title, language, level, depthMode, progressPct, graph }
  activeModuleId: null,
  loadedModules: new Map(), // moduleId -> module payload
  focusedNode: null,
  isShareReadOnly: false,
  shareToken: null,
  freeExplore: false,
  graphCollapsed: localStorage.getItem('icd_graph_collapsed') === '1',
  busy: false,
  pipelineLog: [],
  preloadTimer: null,
  ttsUnsubscribe: null,
};

let graphRenderer = null;
let voiceCtrl = new VoiceController('false');
let debounceTimer = null;

function $(id) {
  return document.getElementById(id);
}

function formatMmSs(totalSec) {
  const sec = Math.max(0, Math.floor(Number(totalSec) || 0));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function isRtlLanguage(lang) {
  return ['ar', 'he', 'fa', 'ur'].includes(String(lang || '').toLowerCase());
}

function formatLanguageLabel(code, uiLang) {
  const norm = String(code || '').toLowerCase();
  if (norm === 'fr') return 'Français';
  if (norm === 'en') return 'English';
  try {
    const dn = new Intl.DisplayNames([uiLang || 'en'], { type: 'language' });
    return dn.of(norm) || norm.toUpperCase();
  } catch {
    return norm.toUpperCase();
  }
}

function buildVideoChapterElement(ts, youtubeUrl) {
  const sec = Math.max(0, Math.floor(Number(ts.timeSec) || 0));
  const timeTag = `[${formatMmSs(sec)}]`;
  const text = `${timeTag} ${ts.label || ''}`.trim();
  if (youtubeUrl && youtubeUrl.startsWith('https://')) {
    const a = document.createElement('a');
    a.className = 'video-chapter-chip';
    a.href = `${youtubeUrl}&t=${sec}s`;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.textContent = text;
    return a;
  }
  const span = document.createElement('span');
  span.className = 'video-chapter-chip';
  span.textContent = text;
  return span;
}

function showBanner(bannerId, textId, msg) {
  $(textId).textContent = msg;
  $(bannerId).hidden = false;
}

function showToast(msg, variant = 'default') {
  const region = $('toast-region');
  if (!region || !msg) return;
  const item = document.createElement('div');
  item.className = `toast-item${variant === 'warn' ? ' is-warn' : variant === 'success' ? ' is-success' : ''}`;
  const txt = document.createElement('span');
  txt.textContent = msg;
  item.appendChild(txt);
  region.appendChild(item);
  setTimeout(() => {
    item.remove();
  }, 3200);
}

function showIntakeError(msg) {
  const el = $('intake-error');
  if (!el) return;
  if (!msg) {
    el.hidden = true;
    el.textContent = '';
    return;
  }
  el.textContent = msg;
  el.hidden = false;
}

function updateMediaCountBadge() {
  const badge = $('media-count-badge');
  if (!badge) return;
  let count = 0;
  if (state.compressedFile) count++;
  if ($('youtube-input')?.value.trim()) count++;
  if ($('source-url-input')?.value.trim()) count++;
  badge.textContent = String(count);
  badge.hidden = count === 0;
}

function syncPageMeta() {
  const origin = window.location.origin || 'https://icandiscover.com';
  const scriptSrc = document.querySelector('script[type="module"][src*="/assets/"]')?.getAttribute('src') || '';
  const tagMatch = scriptSrc.match(/\/assets\/(v[0-9A-Za-z]+)\//);
  const assetTag = tagMatch ? tagMatch[1] : 'v20270109a';

  if (!state.roadmap || $('view-workspace')?.hidden) {
    applyDocumentMeta(buildPageMeta({
      view: 'home',
      lang: state.uiLang,
      origin,
      assetTag,
    }));
    return;
  }

  const mods = Array.isArray(state.roadmap.graph?.modules) ? state.roadmap.graph.modules : [];
  const coreMods = mods.filter((m) => m && !m.isRemediation);
  const activeMod = mods.find((m) => m && m.id === state.activeModuleId) || null;
  const firstModId = coreMods[0]?.id || mods[0]?.id || '';
  const estMin = Number(state.roadmap.graph?.estimatedTotalMinutes)
    || coreMods.reduce((acc, m) => acc + Math.max(0, Number(m.estimatedMinutes) || 0), 0);

  applyDocumentMeta(buildPageMeta({
    view: state.isShareReadOnly ? 'share' : 'workspace',
    lang: state.activeLang || state.uiLang,
    origin,
    roadmapTitle: state.roadmap.title || state.roadmap.topic || '',
    moduleTitle: activeMod?.title || '',
    moduleObjective: activeMod?.objective || '',
    shareToken: state.isShareReadOnly ? (state.shareToken || '') : '',
    moduleId: state.isShareReadOnly && activeMod && activeMod.id !== firstModId ? activeMod.id : '',
    stepCount: coreMods.length,
    estimatedMinutes: estMin,
    assetTag,
  }));
}

function setTheme(theme) {
  state.theme = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', state.theme);
  localStorage.setItem('icd_theme', state.theme);
  const themeMeta = document.querySelector('meta[name="theme-color"]');
  if (themeMeta) {
    themeMeta.setAttribute('content', state.theme === 'dark' ? '#1C1C1E' : '#0071E3');
  }
  const btn = $('btn-theme-toggle');
  btn.setAttribute('aria-pressed', String(state.theme === 'dark'));
  const iconSlot = btn.querySelector('.btn-icon');
  if (iconSlot) iconSlot.replaceChildren(createIcon(state.theme === 'dark' ? 'sun' : 'moon'));
  if (graphRenderer && state.roadmap) {
    graphRenderer.render(state.roadmap.graph.modules, state.activeModuleId);
  }
}

function setLanguage(lang) {
  state.uiLang = lang === 'fr' ? 'fr' : 'en';
  localStorage.setItem('icd_ui_lang', state.uiLang);
  applyDomTranslations(state.uiLang);
  $('btn-lang-en').classList.toggle('is-active', state.uiLang === 'en');
  $('btn-lang-fr').classList.toggle('is-active', state.uiLang === 'fr');
  $('btn-lang-en').setAttribute('aria-pressed', String(state.uiLang === 'en'));
  $('btn-lang-fr').setAttribute('aria-pressed', String(state.uiLang === 'fr'));
  renderDemoButtons();
  renderGraphLegend();
  applyGraphCollapseState();
  renderModuleStepper();
  if (graphRenderer) {
    graphRenderer.setLanguage(state.uiLang);
    if (state.roadmap) graphRenderer.render(state.roadmap.graph.modules, state.activeModuleId);
  }
  if (state.roadmap && state.activeModuleId) {
    renderActiveModule();
  } else {
    renderLabEmptyState();
  }
  syncPageMeta();
}

function renderActiveModule() {
  if (!state.roadmap || !state.activeModuleId) return;
  const mod = state.roadmap.graph.modules.find((m) => m.id === state.activeModuleId);
  if (mod) openModule(mod, false);
}

function recordPipelineEvent(endpoint, payload) {
  state.pipelineLog.unshift({
    ts: new Date().toLocaleTimeString(),
    endpoint,
    modelUsed: payload.modelUsed || (payload.cacheHit ? 'cache' : 'unknown'),
    cacheHit: Boolean(payload.cacheHit),
    latencyMs: payload.latencyMs || 0,
    toolsUsed: payload.toolsUsed || [],
    usage: payload.usage || null,
  });
  if (state.pipelineLog.length > 20) state.pipelineLog.pop();
}

function handleApiError(err) {
  if (err instanceof ApiError && err.code === 'RATE_LIMITED') {
    showBanner('rate-limit-banner', 'rate-limit-text', err.message);
    return;
  }
  const host = $('view-scoping');
  const box = document.createElement('div');
  box.className = 'refusal-box';
  box.textContent = err.message || 'An unexpected error occurred.';
  if (!$('view-intake').hidden) {
    host.hidden = false;
    host.replaceChildren(box);
  } else {
    showBanner('rate-limit-banner', 'rate-limit-text', err.message || 'Error');
  }
}

function renderAuthSlot() {
  const slot = $('auth-slot');
  if (!state.config || !state.config.googleSignInEnabled) {
    slot.hidden = true;
    return;
  }
  slot.hidden = false;
  slot.replaceChildren();
  if (state.config.user) {
    const span = document.createElement('span');
    span.className = 'ws-time-pill';
    span.textContent = state.config.user.name || 'Signed in';
    const outBtn = document.createElement('button');
    outBtn.type = 'button';
    outBtn.className = 'btn btn-ghost btn-xs';
    outBtn.textContent = t(state.uiLang, 'nav.signOut');
    outBtn.addEventListener('click', async () => {
      await apiPostJson('/api/auth/logout', {});
      window.location.reload();
    });
    slot.append(span, outBtn);
  } else {
    const a = document.createElement('a');
    a.className = 'btn btn-ghost btn-sm';
    const gid = localStorage.getItem('icd_guest_session_id') || '';
    a.href = `/api/auth/google/start?guestSessionId=${encodeURIComponent(gid)}`;
    a.textContent = t(state.uiLang, 'nav.signIn');
    slot.appendChild(a);
  }
}

function renderDemoButtons() {
  const container = $('demo-buttons');
  if (!container) return;
  const demos = state.config?.demoTopics || [
    { slug: 'cybersecurity-basics', labelEn: 'Cybersecurity Basics', labelFr: 'Bases de la cybersécurité', icon: 'shield' },
    { slug: 'circular-economy', labelEn: 'Circular Economy', labelFr: "Comprendre l'économie circulaire", icon: 'recycle' },
    { slug: 'python-for-data', labelEn: 'Python for Data', labelFr: 'Python pour la data', icon: 'code' },
  ];

  container.replaceChildren();
  for (const d of demos) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'demo-card-btn';
    const iconWrap = document.createElement('span');
    iconWrap.className = 'demo-card-icon';
    iconWrap.appendChild(createIcon(d.icon || 'sparkles', 18));
    const txt = document.createElement('span');
    txt.className = 'demo-card-label';
    txt.textContent = state.uiLang === 'fr' ? d.labelFr : d.labelEn;
    const arr = document.createElement('span');
    arr.className = 'demo-card-arrow';
    arr.appendChild(createIcon('arrowRight', 15));
    btn.append(iconWrap, txt, arr);
    btn.addEventListener('click', () => startDemo(d));
    container.appendChild(btn);
  }
}

function renderGraphLegend() {
  const legend = $('graph-legend');
  if (!legend) return;
  const items = [
    ['available', 'var(--node-available-bg)', 'var(--node-available-border)'],
    ['in_progress', 'var(--node-progress-bg)', 'var(--node-progress-border)'],
    ['mastered', 'var(--node-mastered-bg)', 'var(--node-mastered-border)'],
    ['needs_remediation', 'var(--node-needs-rem-bg)', 'var(--node-needs-rem-border)'],
    ['remediation', 'var(--node-rem-bg)', 'var(--node-rem-border)'],
    ['locked', 'var(--node-locked-bg)', 'var(--node-locked-border)'],
  ];
  legend.replaceChildren();
  for (const [key, bgColor, borderColor] of items) {
    const item = document.createElement('span');
    item.className = 'legend-item';
    const dot = document.createElement('span');
    dot.className = 'legend-dot';
    dot.style.backgroundColor = bgColor;
    dot.style.borderColor = borderColor;
    const lbl = document.createElement('span');
    lbl.textContent = t(state.uiLang, `status.${key}`);
    item.append(dot, lbl);
    legend.appendChild(item);
  }
}

/**
 * Client-side canvas image compression (max 1280px, JPEG/WEBP 0.82) per §7.2.
 */
async function compressImageIfNeeded(file) {
  if (!file) return null;
  if (file.type === 'application/pdf') return file;
  if (!file.type.startsWith('image/')) return file;

  return new Promise((resolve) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      const maxDim = 1280;
      let { width, height } = img;
      if (width > maxDim || height > maxDim) {
        const ratio = Math.min(maxDim / width, maxDim / height);
        width = Math.round(width * ratio);
        height = Math.round(height * ratio);
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, width, height);
      canvas.toBlob(
        (blob) => {
          if (!blob) {
            resolve(file);
            return;
          }
          resolve(new File([blob], file.name.replace(/\.[^.]+$/, '.jpg'), { type: 'image/jpeg' }));
        },
        'image/jpeg',
        0.82
      );
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(file);
    };
    img.src = url;
  });
}

async function startDemo(demo) {
  if (state.busy) return;
  $('lang-mismatch-banner').hidden = true;
  const label = state.uiLang === 'fr' ? demo.labelFr : demo.labelEn;
  const isPython = demo.slug === 'python-for-data';
  const grounding = !isPython;
  state.activeLang = state.uiLang;
  state.isRtl = false;
  state.scopeData = {
    detectedLanguage: state.uiLang,
    isRtl: false,
    isSafe: true,
    needsGrounding: grounding,
    needsCodeVerification: isPython,
  };
  state.scopeInput = {
    topic: label,
    youtubeUrl: null,
    sourceUrl: null,
    groundingEnabled: grounding,
    codeVerificationEnabled: isPython,
  };
  await generateRoadmap({
    topic: label,
    answers: [],
    language: state.uiLang,
    depthMode: 'standard',
    level: 'beginner',
    groundingEnabled: grounding,
  });
}

async function submitScope(e) {
  e.preventDefault();
  if (state.busy) return;

  const topic = $('topic-input').value.trim();
  const youtubeUrl = $('youtube-input').value.trim();
  const sourceUrl = $('source-url-input').value.trim();
  const hasFile = Boolean(state.compressedFile);

  if (!topic && !hasFile && !youtubeUrl && !sourceUrl) {
    showIntakeError(t(state.uiLang, 'intake.emptyError'));
    $('topic-input').focus();
    return;
  }
  showIntakeError('');

  state.busy = true;
  $('btn-scope-submit').disabled = true;
  const scopeHost = $('view-scoping');
  scopeHost.hidden = false;
  scopeHost.replaceChildren();
  const statusBar = document.createElement('div');
  statusBar.className = 'stream-status-bar';
  const sp = document.createElement('span');
  sp.className = 'stream-spinner';
  const st = document.createElement('span');
  st.textContent = t(state.uiLang, 'scope.loading');
  statusBar.append(sp, st);
  const skelWrap = document.createElement('div');
  renderSkeleton(skelWrap);
  scopeHost.append(statusBar, skelWrap);

  try {
    let data;
    if (hasFile) {
      const fd = new FormData();
      fd.append('topic', topic);
      fd.append('uiLanguage', state.uiLang);
      fd.append('file', state.compressedFile);
      if (youtubeUrl) fd.append('youtubeUrl', youtubeUrl);
      if (sourceUrl) fd.append('sourceUrl', sourceUrl);
      data = await apiPostForm('/api/scope', fd);
    } else {
      data = await apiPostJson('/api/scope', {
        topic,
        uiLanguage: state.uiLang,
        youtubeUrl: youtubeUrl || null,
        sourceUrl: sourceUrl || null,
      });
    }

    recordPipelineEvent('/api/scope', data);
    state.scopeData = data;
    state.scopeInput = {
      topic: topic || (youtubeUrl ? 'Video curriculum' : sourceUrl ? 'Web curriculum' : 'Uploaded curriculum'),
      youtubeUrl: youtubeUrl || null,
      sourceUrl: sourceUrl || null,
      groundingEnabled: $('chk-grounding').checked && Boolean(data.needsGrounding !== false),
      codeVerificationEnabled: Boolean(data.needsCodeVerification),
    };

    if (data.isSafe === false) {
      renderSafetyRefusal(data);
      return;
    }

    state.activeLang = data.detectedLanguage || state.uiLang;
    state.isRtl = Boolean(data.isRtl) || isRtlLanguage(state.activeLang);
    if (data.detectedLanguage && data.detectedLanguage !== state.uiLang) {
      const langName = formatLanguageLabel(data.detectedLanguage, state.uiLang);
      showBanner('lang-mismatch-banner', 'lang-mismatch-text', t(state.uiLang, 'lang.mismatch', { lang: langName }));
    } else {
      $('lang-mismatch-banner').hidden = true;
    }

    renderScopingQuestions(data);
    hostScrollIntoView($('view-scoping'));
  } catch (err) {
    handleApiError(err);
  } finally {
    state.busy = false;
    $('btn-scope-submit').disabled = false;
  }
}

function hostScrollIntoView(el) {
  if (!el || typeof el.scrollIntoView !== 'function') return;
  el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function renderSafetyRefusal(data) {
  const host = $('view-scoping');
  host.hidden = false;
  const box = document.createElement('div');
  box.className = 'refusal-box';
  const h = document.createElement('h3');
  h.textContent = t(state.uiLang, 'scope.refusalTitle');
  const p = document.createElement('p');
  p.textContent = data.refusalReason || 'This topic falls outside educational guidance. Please consult a qualified professional.';
  box.append(h, p);
  host.replaceChildren(box);
}

function renderScopingQuestions(data) {
  const host = $('view-scoping');
  host.hidden = false;
  host.replaceChildren();
  host.setAttribute('dir', state.isRtl ? 'rtl' : 'ltr');

  const heading = document.createElement('h3');
  heading.textContent = t(state.uiLang, 'scope.title');
  host.appendChild(heading);

  if (Array.isArray(data.videoTimestamps) && data.videoTimestamps.length > 0) {
    const chWrap = document.createElement('div');
    chWrap.className = 'video-chapters-bar';
    const chTitle = document.createElement('strong');
    chTitle.textContent = `${t(state.uiLang, 'scope.videoChapters')}:`;
    chWrap.appendChild(chTitle);
    const ytUrl = state.scopeInput?.youtubeUrl || null;
    for (const ts of data.videoTimestamps) {
      chWrap.appendChild(buildVideoChapterElement(ts, ytUrl));
    }
    host.appendChild(chWrap);
  }

  const selectedAnswers = new Map();
  const questions = Array.isArray(data.questions) ? data.questions : [];

  for (const q of questions) {
    const qDiv = document.createElement('div');
    qDiv.className = 'scope-question';
    const lbl = document.createElement('span');
    lbl.className = 'scope-q-label';
    lbl.textContent = q.label;
    const chips = document.createElement('div');
    chips.className = 'scope-chips';

    for (const opt of q.options || []) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chip';
      btn.setAttribute('aria-pressed', 'false');
      btn.textContent = opt.label;
      btn.addEventListener('click', () => {
        for (const sib of chips.querySelectorAll('.chip')) {
          sib.classList.remove('chip-active');
          sib.setAttribute('aria-pressed', 'false');
        }
        btn.classList.add('chip-active');
        btn.setAttribute('aria-pressed', 'true');
        selectedAnswers.set(q.id, { id: q.id, question: q.label, answer: opt.label });
      });
      chips.appendChild(btn);
    }

    qDiv.append(lbl, chips);
    host.appendChild(qDiv);
  }

  const actions = document.createElement('div');
  actions.className = 'scope-actions';

  const genBtn = document.createElement('button');
  genBtn.type = 'button';
  genBtn.className = 'btn btn-primary';
  genBtn.textContent = t(state.uiLang, 'scope.generate');
  genBtn.addEventListener('click', () => {
    generateRoadmap({
      topic: state.scopeInput.topic,
      answers: Array.from(selectedAnswers.values()),
      language: state.activeLang,
      depthMode: state.depthMode,
      level: 'beginner',
      groundingEnabled: state.scopeInput.groundingEnabled,
      materialContext: data.materialContext || null,
      materialContextSig: data.materialContextSig || null,
    });
  });

  const skipBtn = document.createElement('button');
  skipBtn.type = 'button';
  skipBtn.className = 'btn btn-ghost';
  skipBtn.textContent = t(state.uiLang, 'scope.skip');
  skipBtn.addEventListener('click', () => {
    generateRoadmap({
      topic: state.scopeInput.topic,
      answers: [],
      language: state.activeLang,
      depthMode: state.depthMode,
      level: 'beginner',
      groundingEnabled: state.scopeInput.groundingEnabled,
      materialContext: data.materialContext || null,
      materialContextSig: data.materialContextSig || null,
    });
  });

  actions.append(genBtn, skipBtn);
  host.appendChild(actions);
}

async function generateRoadmap(payload) {
  if (state.busy) return;
  voiceCtrl.stop();
  state.busy = true;
  state.isShareReadOnly = false;
  state.roadmap = null;
  state.activeModuleId = null;
  $('share-banner').hidden = true;
  $('graph-locked-notice').hidden = true;
  $('view-intake').hidden = true;
  $('view-workspace').hidden = false;
  $('view-workspace').classList.add('is-loading-roadmap');
  $('mobile-tab-bar').hidden = false;
  if (window.innerWidth < 768) {
    setMobileTab('graph');
  }
  $('ws-title').textContent = payload.topic;
  $('ws-progress-fill').style.width = '0%';
  $('ws-progress-bar').setAttribute('aria-valuenow', '0');
  $('ws-progress-text').textContent = '0%';
  $('ws-time-remaining').textContent = '';
  $('ws-stream-text').textContent = t(state.uiLang, 'ws.streamingInit');
  $('ws-stream-banner').hidden = false;
  renderGraphLegend();
  renderStepperSkeleton($('ws-module-stepper'));
  const graphLoader = renderGraphLoadingState($('skill-graph-wrap'));
  renderModuleLoadingState($('pane-module'), null);
  renderLabEmptyState();

  try {
    let chunkCount = 0;
    const res = await streamRoadmap(payload, {
      onStatus: (ev) => {
        const msg = ev.phase === 'scoping_applied'
          ? t(state.uiLang, 'ws.streamingGraph')
          : ev.message;
        if (msg) {
          $('graph-live-region').textContent = msg;
          $('ws-stream-text').textContent = msg;
        }
        if (ev.phase === 'scoping_applied') {
          graphLoader.setPhase(1);
        }
      },
      onChunk: () => {
        if (chunkCount === 0) {
          const msg = t(state.uiLang, 'ws.streamingGraphDrafting');
          $('ws-stream-text').textContent = msg;
          $('graph-live-region').textContent = msg;
          graphLoader.setPhase(2);
        }
        chunkCount++;
      },
    });
    recordPipelineEvent('/api/roadmap', res);

    state.roadmap = {
      id: res.roadmapId,
      topic: payload.topic,
      title: res.title,
      language: payload.language,
      isRtl: Boolean(state.isRtl),
      level: payload.level || 'beginner',
      depthMode: payload.depthMode || 'standard',
      progressPct: Number.isFinite(Number(res.progressPct)) ? Number(res.progressPct) : 0,
      youtubeUrl: state.scopeInput?.youtubeUrl || null,
      videoTimestamps: Array.isArray(state.scopeData?.videoTimestamps) ? state.scopeData.videoTimestamps : [],
      groundingEnabled: Boolean(payload.groundingEnabled),
      codeVerificationEnabled: Boolean(state.scopeInput?.codeVerificationEnabled),
      materialContext: payload.materialContext || null,
      materialContextSig: payload.materialContextSig || null,
      graph: {
        title: res.title,
        estimatedTotalMinutes: res.estimatedTotalMinutes,
        modules: res.modules || [],
        quizState: (res.quizState && typeof res.quizState === 'object') ? res.quizState : {},
      },
    };
    state.loadedModules.clear();
    await saveLocalRoadmap(state.roadmap);
    refreshRecentRoadmapsStrip();

    $('view-workspace').classList.remove('is-loading-roadmap');
    renderWorkspace();
    const first = state.roadmap.graph.modules.find((m) => m.status === 'available') || state.roadmap.graph.modules[0];
    if (first) {
      $('ws-stream-text').textContent = t(state.uiLang, 'ws.streamingModule', { title: first.title });
      await openModule(first);
    }
  } catch (err) {
    $('view-workspace').classList.remove('is-loading-roadmap');
    $('view-workspace').hidden = true;
    $('mobile-tab-bar').hidden = true;
    $('view-intake').hidden = false;
    handleApiError(err);
  } finally {
    $('view-workspace').classList.remove('is-loading-roadmap');
    $('ws-stream-banner').hidden = true;
    state.busy = false;
  }
}

function updateProgressAndUnlock() {
  const mods = state.roadmap.graph.modules;
  const nonRem = mods.filter((m) => !m.isRemediation);
  const masteredCount = nonRem.filter((m) => m.status === 'mastered').length;
  const pct = nonRem.length > 0 ? Math.round((masteredCount / nonRem.length) * 100) : 0;
  state.roadmap.progressPct = pct;

  for (const mod of mods) {
    if (mod.status === 'mastered' || mod.status === 'needs_remediation') continue;
    const depsOk = (mod.dependsOn || []).every((depId) => {
      const dep = mods.find((x) => x.id === depId);
      return dep && dep.status === 'mastered';
    });
    if (depsOk && mod.status === 'locked') {
      mod.status = 'available';
    }
  }

  $('ws-progress-fill').style.width = `${pct}%`;
  $('ws-progress-bar').setAttribute('aria-valuenow', String(pct));
  $('ws-progress-text').textContent = `${pct}%`;

  const remainingMin = mods
    .filter((m) => m.status !== 'mastered')
    .reduce((acc, m) => acc + (m.estimatedMinutes || 8), 0);
  $('ws-time-remaining').textContent = `~${remainingMin} min`;
  renderModuleStepper();
}

function applyGraphCollapseState() {
  const grid = $('workspace-grid');
  const toggleBtn = $('btn-graph-toggle');
  const toggleLbl = $('btn-graph-toggle-label');
  if (!grid || !toggleBtn) return;
  grid.classList.toggle('is-graph-collapsed', Boolean(state.graphCollapsed));
  toggleBtn.setAttribute('aria-expanded', String(!state.graphCollapsed));
  if (toggleLbl) {
    toggleLbl.textContent = t(state.uiLang, state.graphCollapsed ? 'ws.showGraph' : 'ws.hideGraph');
  }
}

function renderModuleStepper() {
  const nav = $('ws-module-stepper');
  if (!nav) return;
  nav.setAttribute('aria-label', t(state.uiLang, 'ws.moduleStepper'));
  nav.replaceChildren();
  const mods = state.roadmap?.graph?.modules || [];
  if (mods.length === 0) return;

  let coreIdx = 0;
  mods.forEach((mod) => {
    const isRem = Boolean(mod.isRemediation);
    if (!isRem) coreIdx++;
    const isActive = state.activeModuleId === mod.id;
    const isMastered = mod.status === 'mastered';
    const isLocked = mod.status === 'locked' && !state.freeExplore && !state.isShareReadOnly;

    const pill = document.createElement('button');
    pill.type = 'button';
    pill.className = 'stepper-pill';
    if (isActive) pill.classList.add('is-active');
    if (isMastered) pill.classList.add('is-mastered');
    if (isLocked) pill.classList.add('is-locked');
    if (isRem) pill.classList.add('is-remediation');
    pill.setAttribute('aria-current', isActive ? 'step' : 'false');
    pill.setAttribute('title', mod.title);

    const num = document.createElement('span');
    num.className = 'stepper-pill-num';
    if (isMastered) {
      num.appendChild(createIcon('check', 12));
    } else if (isLocked) {
      num.appendChild(createIcon('lock', 12));
    } else if (isRem) {
      num.textContent = '↺';
    } else {
      num.textContent = String(coreIdx);
    }

    const title = document.createElement('span');
    title.className = 'stepper-pill-title';
    title.textContent = mod.title;

    pill.append(num, title);
    pill.addEventListener('click', () => openModule(mod));
    nav.appendChild(pill);
    if (isActive && typeof pill.scrollIntoView === 'function') {
      pill.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
    }
  });
}

function renderWorkspace() {
  if (!state.roadmap) return;
  $('ws-title').textContent = state.roadmap.title || state.roadmap.topic;
  updateProgressAndUnlock();
  renderGraphLegend();
  applyGraphCollapseState();
  graphRenderer.render(state.roadmap.graph.modules, state.activeModuleId);
  syncPageMeta();
  if (window.innerWidth < 768) {
    setMobileTab('module');
  }
}

function showLockedNotice(mod) {
  const notice = $('graph-locked-notice');
  if (!notice) return;
  const mods = state.roadmap?.graph?.modules || [];
  const unmetId = (mod.dependsOn || []).find((depId) => {
    const dep = mods.find((m) => m.id === depId);
    return dep && dep.status !== 'mastered';
  });
  const prereq = mods.find((m) => m.id === unmetId);
  const prereqTitle = prereq ? prereq.title : (mod.dependsOn?.[0] || '');

  notice.replaceChildren();
  const txt = document.createElement('span');
  txt.textContent = prereqTitle
    ? t(state.uiLang, 'graph.lockedReason', { prereq: prereqTitle })
    : `${mod.title}: ${t(state.uiLang, 'status.locked')}`;
  notice.appendChild(txt);

  if (prereq && prereq.status !== 'locked') {
    const jumpBtn = document.createElement('button');
    jumpBtn.type = 'button';
    jumpBtn.className = 'btn btn-secondary btn-xs';
    jumpBtn.textContent = t(state.uiLang, 'graph.jumpPrereq');
    jumpBtn.addEventListener('click', () => openModule(prereq));
    notice.appendChild(jumpBtn);
  }
  notice.hidden = false;
  $('graph-live-region').textContent = txt.textContent;
}

async function openModule(mod, forceLive = false) {
  if (!mod) return;
  if (mod.status === 'locked' && !state.freeExplore && !state.isShareReadOnly) {
    showLockedNotice(mod);
    return;
  }

  voiceCtrl.stop();
  $('graph-locked-notice').hidden = true;
  state.activeModuleId = mod.id;
  state.focusedNode = null;
  updateLabFocusLabel();
  renderLabEmptyState();
  if (mod.status === 'available' && !state.isShareReadOnly) {
    mod.status = 'in_progress';
    saveLocalRoadmap(state.roadmap);
  }
  renderModuleStepper();
  graphRenderer.render(state.roadmap.graph.modules, state.activeModuleId);
  syncPageMeta();
  if (window.innerWidth < 768 && $('view-workspace').classList.contains('mobile-active-graph')) {
    setMobileTab('module');
  }

  if (mod.status === 'needs_remediation' && !state.freeExplore && !state.isShareReadOnly) {
    const activeRem = state.roadmap.graph.modules.find(
      (m) => m.isRemediation && m.parentModuleId === mod.id && m.status !== 'mastered'
    );
    if (activeRem) {
      const pane = $('pane-module');
      pane.replaceChildren();
      pane.setAttribute('dir', state.isRtl ? 'rtl' : 'ltr');
      const box = document.createElement('div');
      box.className = 'quiz-summary is-remediate';
      const msg = document.createElement('strong');
      msg.textContent = t(state.uiLang, 'module.needsRemediationNotice');
      const goBtn = document.createElement('button');
      goBtn.type = 'button';
      goBtn.className = 'btn btn-primary btn-sm';
      goBtn.textContent = t(state.uiLang, 'module.startRemediation');
      goBtn.addEventListener('click', () => openModule(activeRem));
      box.append(msg, goBtn);
      pane.appendChild(box);
      return;
    }
  }

  if (mod.isRemediation && mod.remediationData) {
    renderRemediationModule(mod);
    return;
  }

  if (!forceLive) {
    const cachedMem = state.loadedModules.get(mod.id);
    if (cachedMem) {
      renderModuleContent(mod, cachedMem);
      scheduleNextModulePreload(mod.id);
      return;
    }
    const cachedLocal = await getLocalModule(state.roadmap.id, mod.id);
    if (cachedLocal) {
      state.loadedModules.set(mod.id, cachedLocal);
      renderModuleContent(mod, cachedLocal);
      scheduleNextModulePreload(mod.id);
      return;
    }
  }

  renderModuleLoadingState($('pane-module'), mod);
  try {
    const data = await apiPostJson('/api/module', {
      roadmapId: state.roadmap.id,
      topic: state.roadmap.topic,
      moduleId: mod.id,
      moduleTitle: mod.title,
      objective: mod.objective,
      level: state.roadmap.level || 'beginner',
      language: state.roadmap.language || state.activeLang,
      groundingEnabled: state.roadmap.groundingEnabled !== undefined ? Boolean(state.roadmap.groundingEnabled) : true,
      codeVerificationEnabled: Boolean(state.roadmap.codeVerificationEnabled),
      materialContext: state.roadmap.materialContext || null,
      materialContextSig: state.roadmap.materialContextSig || null,
      youtubeUrl: state.roadmap.youtubeUrl || null,
      forceLive,
    });
    recordPipelineEvent('/api/module', data);
    state.loadedModules.set(mod.id, data);
    await saveLocalModule(state.roadmap.id, mod.id, data);
    if (state.activeModuleId === mod.id) {
      renderModuleContent(mod, data);
    }
    scheduleNextModulePreload(mod.id);
  } catch (err) {
    if (err instanceof ApiError && err.code === 'RATE_LIMITED') {
      handleApiError(err);
    }
    const pane = $('pane-module');
    const card = document.createElement('div');
    card.className = 'inline-retry-card';
    const msg = document.createElement('strong');
    msg.textContent = err.message || 'Unable to load module.';
    const retryBtn = document.createElement('button');
    retryBtn.type = 'button';
    retryBtn.className = 'btn btn-primary btn-sm';
    retryBtn.textContent = t(state.uiLang, 'module.retryLoad');
    retryBtn.addEventListener('click', () => openModule(mod, !state.isShareReadOnly));
    card.append(msg, retryBtn);
    pane.replaceChildren(card);
  }
}

function scheduleNextModulePreload(currentId) {
  clearTimeout(state.preloadTimer);
  if (state.isShareReadOnly || !state.roadmap) return;
  const mods = state.roadmap.graph.modules;
  const idx = mods.findIndex((m) => m.id === currentId);
  const next = idx >= 0 ? mods[idx + 1] : null;
  if (!next || next.isRemediation || state.loadedModules.has(next.id)) return;

  state.preloadTimer = setTimeout(async () => {
    try {
      const data = await apiPostJson('/api/module', {
        roadmapId: state.roadmap.id,
        topic: state.roadmap.topic,
        moduleId: next.id,
        moduleTitle: next.title,
        objective: next.objective,
        level: state.roadmap.level || 'beginner',
        language: state.roadmap.language || state.activeLang,
        groundingEnabled: Boolean(state.roadmap.groundingEnabled),
        codeVerificationEnabled: Boolean(state.roadmap.codeVerificationEnabled),
        materialContext: state.roadmap.materialContext || null,
        materialContextSig: state.roadmap.materialContextSig || null,
        youtubeUrl: state.roadmap.youtubeUrl || null,
      });
      state.loadedModules.set(next.id, data);
      await saveLocalModule(state.roadmap.id, next.id, data);
    } catch {
      // Silent optional preload
    }
  }, 10000);
}

function buildTtsControls(speechInput, speechLang) {
  const ttsGroup = document.createElement('div');
  ttsGroup.className = 'tts-controls';

  const ttsBtn = document.createElement('button');
  ttsBtn.type = 'button';
  ttsBtn.className = 'btn btn-ghost btn-xs';

  const ttsStopBtn = document.createElement('button');
  ttsStopBtn.type = 'button';
  ttsStopBtn.className = 'btn btn-ghost btn-xs tts-stop-btn';
  ttsStopBtn.append(createIcon('stop', 14), document.createTextNode(t(state.uiLang, 'module.listenStop')));
  ttsStopBtn.setAttribute('aria-label', t(state.uiLang, 'module.listenStop'));

  const syncTtsButtons = (playbackState) => {
    if (playbackState === 'playing') {
      ttsBtn.className = 'btn btn-secondary btn-xs';
      ttsBtn.setAttribute('aria-pressed', 'true');
      ttsBtn.replaceChildren(createIcon('pause', 14), document.createTextNode(t(state.uiLang, 'module.listenPause')));
      ttsStopBtn.hidden = false;
    } else if (playbackState === 'paused') {
      ttsBtn.className = 'btn btn-secondary btn-xs';
      ttsBtn.setAttribute('aria-pressed', 'true');
      ttsBtn.replaceChildren(createIcon('play', 14), document.createTextNode(t(state.uiLang, 'module.listenResume')));
      ttsStopBtn.hidden = false;
    } else if (playbackState === 'loading') {
      ttsBtn.className = 'btn btn-secondary btn-xs';
      ttsBtn.setAttribute('aria-pressed', 'true');
      ttsBtn.replaceChildren(createIcon('volume', 15), document.createTextNode(t(state.uiLang, 'module.listenLoading')));
      ttsStopBtn.hidden = false;
    } else {
      ttsBtn.className = 'btn btn-ghost btn-xs';
      ttsBtn.setAttribute('aria-pressed', 'false');
      ttsBtn.replaceChildren(createIcon('volume', 15), document.createTextNode(t(state.uiLang, 'module.listen')));
      ttsStopBtn.hidden = true;
    }
  };

  syncTtsButtons(voiceCtrl.getPlaybackState());
  if (typeof state.ttsUnsubscribe === 'function') {
    state.ttsUnsubscribe();
  }
  state.ttsUnsubscribe = voiceCtrl.onStateChange(syncTtsButtons);

  ttsBtn.addEventListener('click', () => {
    voiceCtrl.togglePlayPause(speechInput, speechLang);
  });
  ttsStopBtn.addEventListener('click', () => {
    voiceCtrl.stop();
  });

  ttsGroup.append(ttsBtn, ttsStopBtn);
  return ttsGroup;
}

function renderModuleContent(mod, data) {
  const pane = $('pane-module');
  pane.replaceChildren();
  pane.setAttribute('dir', state.isRtl ? 'rtl' : 'ltr');

  // Header
  const header = document.createElement('div');
  header.className = 'module-header';
  const titleWrap = document.createElement('div');
  const h2 = document.createElement('h2');
  h2.style.margin = '0';
  h2.textContent = mod.title;
  titleWrap.appendChild(h2);

  const metaRow = document.createElement('div');
  metaRow.className = 'module-title-meta';
  if (mod.estimatedMinutes) {
    const timePill = document.createElement('span');
    timePill.className = 'meta-pill';
    timePill.textContent = `~${mod.estimatedMinutes} min`;
    metaRow.appendChild(timePill);
  }
  const statusPill = document.createElement('span');
  statusPill.className = 'meta-pill';
  statusPill.textContent = t(state.uiLang, `status.${mod.status || 'available'}`);
  metaRow.appendChild(statusPill);
  if (mod.reinforced) {
    const b = document.createElement('span');
    b.className = 'hero-badge';
    b.style.marginBottom = '0';
    b.textContent = t(state.uiLang, 'module.reinforcedBadge');
    metaRow.appendChild(b);
  }
  titleWrap.appendChild(metaRow);

  const actions = document.createElement('div');
  actions.className = 'module-actions';

  if (!state.isShareReadOnly && Array.isArray(data.quiz) && data.quiz.length > 0 && mod.status !== 'mastered') {
    const jumpQuizBtn = document.createElement('button');
    jumpQuizBtn.type = 'button';
    jumpQuizBtn.className = 'btn btn-secondary btn-xs';
    jumpQuizBtn.append(createIcon('arrowDown', 14), document.createTextNode(t(state.uiLang, 'module.jumpToQuiz')));
    jumpQuizBtn.addEventListener('click', () => {
      const qEl = pane.querySelector('.quiz-box');
      if (qEl) hostScrollIntoView(qEl);
    });
    actions.appendChild(jumpQuizBtn);
  }

  if (voiceCtrl.isEnabled()) {
    const speechLang = state.roadmap.language || state.uiLang;
    const speechSegments = buildModuleSpeechSegments(mod, data, speechLang);
    if (speechSegments.length > 0) {
      actions.appendChild(buildTtsControls(speechSegments, speechLang));
    }
  }

  if (!state.isShareReadOnly) {
    const regenBtn = document.createElement('button');
    regenBtn.type = 'button';
    regenBtn.className = 'btn btn-ghost btn-xs';
    regenBtn.append(createIcon('refresh', 15), document.createTextNode(t(state.uiLang, 'module.regenerate')));
    regenBtn.addEventListener('click', () => openModule(mod, true));
    actions.appendChild(regenBtn);
  }

  if (data.videoJumpUrl && data.videoJumpUrl.startsWith('https://')) {
    let jumpSec = typeof data.videoJumpSec === 'number' ? data.videoJumpSec : null;
    if (jumpSec === null) {
      const m = data.videoJumpUrl.match(/[?&]t=(\d+)s?/);
      if (m) jumpSec = Number(m[1]);
    }
    const jLink = document.createElement('a');
    jLink.className = 'btn btn-secondary btn-xs';
    jLink.href = data.videoJumpUrl;
    jLink.target = '_blank';
    jLink.rel = 'noopener noreferrer';
    jLink.textContent = jumpSec !== null
      ? t(state.uiLang, 'module.jumpVideoAt', { time: formatMmSs(jumpSec) })
      : t(state.uiLang, 'module.jumpVideo');
    actions.appendChild(jLink);
  }

  header.append(titleWrap, actions);
  pane.appendChild(header);

  const ytChapters = Array.isArray(state.roadmap?.videoTimestamps) ? state.roadmap.videoTimestamps : [];
  if (ytChapters.length > 0 && state.roadmap?.youtubeUrl?.startsWith('https://')) {
    const chBar = document.createElement('div');
    chBar.className = 'video-chapters-bar';
    const chLbl = document.createElement('strong');
    chLbl.textContent = `${t(state.uiLang, 'module.videoChapters')}:`;
    chBar.appendChild(chLbl);
    for (const ts of ytChapters) {
      chBar.appendChild(buildVideoChapterElement(ts, state.roadmap.youtubeUrl));
    }
    pane.appendChild(chBar);
  }

  // 1. TL;DR
  const tldr = document.createElement('div');
  tldr.className = 'tldr-box';
  const tldrLbl = document.createElement('strong');
  tldrLbl.textContent = t(state.uiLang, 'module.tldr');
  const tldrP = document.createElement('p');
  tldrP.style.margin = '0.35rem 0 0';
  tldrP.textContent = data.summary || '';
  tldr.append(tldrLbl, tldrP);
  pane.appendChild(tldr);

  // 2. Step-by-step explanation
  const stepSec = document.createElement('div');
  stepSec.className = 'module-section';
  const stepH = document.createElement('h3');
  stepH.textContent = t(state.uiLang, 'module.steps');
  const stepOl = document.createElement('ol');
  stepOl.className = 'steps-list';
  (data.explanationSteps || []).forEach((st, stepIdx) => {
    const li = document.createElement('li');
    li.className = 'step-item step-item-numbered';
    const num = document.createElement('span');
    num.className = 'step-num-badge';
    num.textContent = String(stepIdx + 1);
    const bodyWrap = document.createElement('div');
    bodyWrap.className = 'step-item-body';
    const stTitle = document.createElement('strong');
    stTitle.textContent = st.title || '';
    const stBody = document.createElement('p');
    stBody.style.margin = '0.25rem 0 0';
    stBody.textContent = st.body || '';
    bodyWrap.append(stTitle, stBody);
    li.append(num, bodyWrap);
    stepOl.appendChild(li);
  });
  stepSec.append(stepH, stepOl);
  pane.appendChild(stepSec);

  // 3. Analogy
  const ana = document.createElement('div');
  ana.className = 'analogy-box';
  const anaLbl = document.createElement('strong');
  anaLbl.textContent = t(state.uiLang, 'module.analogy');
  const anaP = document.createElement('p');
  anaP.style.margin = '0.35rem 0 0';
  anaP.textContent = data.analogy || '';
  ana.append(anaLbl, anaP);
  pane.appendChild(ana);

  // 4. Interactive Vector Diagram
  if (data.diagram) {
    const diagHost = document.createElement('div');
    pane.appendChild(diagHost);
    renderDiagram(diagHost, data.diagram, {
      lang: state.uiLang,
      onInspectNode: (nodeLabel) => {
        state.focusedNode = nodeLabel;
        updateLabFocusLabel();
        if (window.innerWidth < 768) setMobileTab('lab');
        runConceptProbe('analogy');
      },
    });
  }

  // 5. 3 Key Takeaways
  const takeSec = document.createElement('div');
  takeSec.className = 'module-section';
  const takeH = document.createElement('h3');
  takeH.textContent = t(state.uiLang, 'module.takeaways');
  const takeUl = document.createElement('ul');
  takeUl.className = 'takeaways-list';
  for (const tk of data.keyTakeaways || []) {
    const li = document.createElement('li');
    li.className = 'takeaway-item';
    const chk = document.createElement('span');
    chk.className = 'takeaway-check';
    chk.setAttribute('aria-hidden', 'true');
    chk.textContent = '✓';
    const txt = document.createElement('span');
    txt.textContent = tk;
    li.append(chk, txt);
    takeUl.appendChild(li);
  }
  takeSec.append(takeH, takeUl);
  pane.appendChild(takeSec);

  // 6. Verified Sources (strictly https://)
  if (Array.isArray(data.sources) && data.sources.length > 0) {
    const srcSec = document.createElement('div');
    srcSec.className = 'module-section';
    const srcH = document.createElement('h3');
    srcH.textContent = t(state.uiLang, 'module.sources');
    const srcUl = document.createElement('ul');
    srcUl.className = 'sources-list';
    for (const s of data.sources) {
      if (!s.url || !s.url.startsWith('https://')) continue;
      const li = document.createElement('li');
      const a = document.createElement('a');
      a.className = 'source-link';
      a.href = s.url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = s.title || s.url;
      li.appendChild(a);
      srcUl.appendChild(li);
    }
    if (srcUl.childElementCount > 0) {
      srcSec.append(srcH, srcUl);
      pane.appendChild(srcSec);
    }
  }

  // 7. Diagnostic Quiz (or frictionless Next Module CTA if already mastered)
  if (!state.isShareReadOnly && Array.isArray(data.quiz) && data.quiz.length > 0) {
    if (mod.status === 'mastered') {
      const nextMod = state.roadmap.graph.modules.find((m) => m.status === 'available' && m.id !== mod.id);
      if (nextMod) {
        const doneBar = document.createElement('div');
        doneBar.className = 'quiz-summary is-pass';
        const doneLbl = document.createElement('strong');
        doneLbl.textContent = `${t(state.uiLang, 'status.mastered')} (${mod.scorePct ?? 100}%)`;
        const nextBtn = document.createElement('button');
        nextBtn.type = 'button';
        nextBtn.className = 'btn btn-primary btn-sm';
        nextBtn.textContent = t(state.uiLang, 'module.nextModule');
        nextBtn.addEventListener('click', () => openModule(nextMod));
        doneBar.append(doneLbl, nextBtn);
        pane.appendChild(doneBar);
      }
    }
    renderQuiz(pane, mod, data);
  }

  if (state.roadmap?.progressPct === 100) {
    pane.appendChild(buildCompletionBanner());
  }

  pane.appendChild(buildModuleNavFooter(mod));
}

function buildCompletionBanner() {
  const banner = document.createElement('div');
  banner.className = 'completion-banner';

  const info = document.createElement('div');
  const title = document.createElement('strong');
  title.style.display = 'flex';
  title.style.alignItems = 'center';
  title.style.gap = '0.4rem';
  title.append(createIcon('award', 18), document.createTextNode(t(state.uiLang, 'ws.completedTitle')));
  const desc = document.createElement('p');
  desc.style.margin = '0.25rem 0 0';
  desc.style.fontSize = '0.86rem';
  desc.textContent = t(state.uiLang, 'ws.completedDesc');
  info.append(title, desc);

  const actions = document.createElement('div');
  actions.className = 'completion-banner-actions';
  const mdBtn = document.createElement('button');
  mdBtn.type = 'button';
  mdBtn.className = 'btn btn-secondary btn-xs';
  mdBtn.textContent = t(state.uiLang, 'ws.exportMd');
  mdBtn.addEventListener('click', exportMarkdown);

  const ankiBtn = document.createElement('button');
  ankiBtn.type = 'button';
  ankiBtn.className = 'btn btn-secondary btn-xs';
  ankiBtn.textContent = t(state.uiLang, 'ws.exportAnki');
  ankiBtn.addEventListener('click', exportAnkiCsv);

  actions.append(mdBtn, ankiBtn);
  if (!state.isShareReadOnly) {
    const shareBtn = document.createElement('button');
    shareBtn.type = 'button';
    shareBtn.className = 'btn btn-primary btn-xs';
    shareBtn.textContent = t(state.uiLang, 'ws.share');
    shareBtn.addEventListener('click', openShareModal);
    actions.appendChild(shareBtn);
  }

  banner.append(info, actions);
  return banner;
}

function buildModuleNavFooter(currentMod) {
  const nav = document.createElement('nav');
  nav.className = 'module-nav-footer';
  nav.setAttribute('aria-label', 'Module navigation');

  const mods = (state.roadmap?.graph?.modules || []).filter((m) => !m.isRemediation);
  const idx = mods.findIndex((m) => m.id === currentMod.id);
  const prev = idx > 0 ? mods[idx - 1] : null;
  const next = idx >= 0 && idx < mods.length - 1 ? mods[idx + 1] : null;

  if (prev) {
    const prevBtn = document.createElement('button');
    prevBtn.type = 'button';
    prevBtn.className = 'btn btn-ghost btn-sm';
    prevBtn.append(createIcon('arrowLeft', 15), document.createTextNode(`${t(state.uiLang, 'module.prevModule')}: ${prev.title}`));
    prevBtn.addEventListener('click', () => openModule(prev));
    nav.appendChild(prevBtn);
  } else {
    nav.appendChild(document.createElement('span'));
  }

  if (next) {
    const nextLocked = next.status === 'locked' && !state.freeExplore && !state.isShareReadOnly;
    const nextBtn = document.createElement('button');
    nextBtn.type = 'button';
    nextBtn.className = `btn ${nextLocked ? 'btn-ghost' : 'btn-secondary'} btn-sm`;
    if (nextLocked) nextBtn.append(createIcon('lock', 14));
    nextBtn.append(document.createTextNode(`${t(state.uiLang, 'module.nextModuleBtn')}: ${next.title}`), createIcon('arrowRight', 15));
    nextBtn.addEventListener('click', () => openModule(next));
    nav.appendChild(nextBtn);
  }

  return nav;
}

function renderQuiz(pane, mod, moduleData) {
  const quizBox = document.createElement('section');
  quizBox.className = 'quiz-box';
  const qHeader = document.createElement('div');
  qHeader.className = 'quiz-header-row';
  const qH = document.createElement('h3');
  qH.style.margin = '0';
  qH.textContent = t(state.uiLang, 'module.quizTitle');

  const questions = moduleData.quiz;
  const userAnswers = new Map();
  const qProg = document.createElement('span');
  qProg.className = 'quiz-progress-pill';
  qProg.textContent = t(state.uiLang, 'module.quizProgress', { answered: 0, total: questions.length });
  qHeader.append(qH, qProg);
  quizBox.appendChild(qHeader);

  const summaryHost = document.createElement('div');
  const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];

  questions.forEach((q, qIdx) => {
    const qCard = document.createElement('div');
    qCard.className = 'quiz-question';

    const meta = document.createElement('div');
    meta.className = 'quiz-meta';
    meta.textContent = `${q.conceptTag || 'concept'} • ${q.cognitiveLevel || 'apply'}`;

    const qText = document.createElement('strong');
    qText.textContent = `${qIdx + 1}. ${q.question}`;

    const optsWrap = document.createElement('div');
    optsWrap.className = 'quiz-options';
    const fb = document.createElement('div');
    fb.className = 'quiz-feedback';
    fb.hidden = true;

    (q.options || []).forEach((optText, optIdx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn quiz-opt-btn';
      const prefix = document.createElement('span');
      prefix.className = 'quiz-opt-prefix';
      prefix.textContent = LETTERS[optIdx] || String(optIdx + 1);
      const lbl = document.createElement('span');
      lbl.textContent = optText;
      btn.append(prefix, lbl);

      btn.addEventListener('click', () => {
        if (userAnswers.has(qIdx)) return;
        const isCorrect = optIdx === q.correctIndex;
        userAnswers.set(qIdx, { selected: optIdx, isCorrect, conceptTag: q.conceptTag });
        qProg.textContent = t(state.uiLang, 'module.quizProgress', {
          answered: userAnswers.size,
          total: questions.length,
        });

        const allBtns = optsWrap.querySelectorAll('button');
        allBtns.forEach((b, i) => {
          b.disabled = true;
          if (i === q.correctIndex) b.classList.add('is-correct');
          else if (i === optIdx && !isCorrect) b.classList.add('is-wrong');
        });

        fb.hidden = false;
        fb.textContent = q.explanation || '';
        $('graph-live-region').textContent = `${isCorrect ? 'Correct' : 'Incorrect'}. ${q.explanation || ''}`;

        if (userAnswers.size === questions.length) {
          finalizeModuleQuiz(summaryHost, mod, moduleData, questions, userAnswers);
          hostScrollIntoView(summaryHost);
        }
      });
      optsWrap.appendChild(btn);
    });

    qCard.append(meta, qText, optsWrap, fb);
    quizBox.appendChild(qCard);
  });

  quizBox.appendChild(summaryHost);
  pane.appendChild(quizBox);
}

async function finalizeModuleQuiz(summaryHost, mod, moduleData, questions, userAnswers) {
  const correctCount = Array.from(userAnswers.values()).filter((a) => a.isCorrect).length;
  const scorePct = Math.round((correctCount / questions.length) * 100);
  const failedConcepts = Array.from(
    new Set(
      Array.from(userAnswers.values())
        .filter((a) => !a.isCorrect && a.conceptTag)
        .map((a) => a.conceptTag)
    )
  );

  const summary = document.createElement('div');
  summary.className = `quiz-summary ${scorePct >= 70 ? 'is-pass' : 'is-remediate'}`;

  if (scorePct >= 70) {
    mod.status = 'mastered';
    mod.scorePct = scorePct;
    state.roadmap.graph.quizState[mod.id] = {
      scorePct,
      failedConcepts: [],
      completedAt: new Date().toISOString(),
    };
    updateProgressAndUnlock();
    graphRenderer.render(state.roadmap.graph.modules, state.activeModuleId);
    await persistQuizAttempt(mod.id, scorePct, userAnswers, [], false);

    const msg = document.createElement('strong');
    msg.textContent = `${scorePct}% — ${t(state.uiLang, 'module.quizPassed')}`;
    summary.appendChild(msg);

    const nextMod = state.roadmap.graph.modules.find((m) => m.status === 'available' && m.id !== mod.id);
    if (nextMod) {
      const nextBtn = document.createElement('button');
      nextBtn.type = 'button';
      nextBtn.className = 'btn btn-primary btn-sm';
      nextBtn.textContent = t(state.uiLang, 'module.nextModule');
      nextBtn.addEventListener('click', () => openModule(nextMod));
      summary.appendChild(nextBtn);
    }
    if (state.roadmap.progressPct === 100) {
      summaryHost.replaceChildren(summary, buildCompletionBanner());
    } else {
      summaryHost.replaceChildren(summary);
    }
    return;
  }

  // Score < 70%: Trigger Adaptive Remediation Loop!
  mod.status = 'needs_remediation';
  mod.scorePct = scorePct;

  async function runRemediationRequest() {
    summary.replaceChildren();
    const loadingWrap = document.createElement('div');
    loadingWrap.className = 'inline-loading-row';
    const sp = document.createElement('span');
    sp.className = 'stream-spinner';
    const msg = document.createElement('strong');
    msg.textContent = `${scorePct}% — ${t(state.uiLang, 'module.quizFailed')}`;
    loadingWrap.append(sp, msg);
    summary.appendChild(loadingWrap);
    summaryHost.replaceChildren(summary);
    graphRenderer.render(state.roadmap.graph.modules, state.activeModuleId);

    try {
      const concepts = failedConcepts.length > 0 ? failedConcepts : (mod.keyConcepts || [mod.title]);
      const rem = await apiPostJson('/api/remediate', {
        roadmapId: state.roadmap.id,
        topic: state.roadmap.topic,
        moduleTitle: mod.title,
        failedConcepts: concepts.slice(0, 8),
        previousAnalogy: (moduleData.analogy || '').slice(0, 600),
        language: state.roadmap.language || state.activeLang,
        groundingEnabled: Boolean(state.roadmap.groundingEnabled),
      });
      recordPipelineEvent('/api/remediate', rem);

      const remNode = {
        id: rem.remediationModuleId,
        title: rem.title,
        objective: concepts.join(', '),
        estimatedMinutes: 5,
        dependsOn: [...(mod.dependsOn || [])],
        keyConcepts: concepts,
        status: 'available',
        scorePct: null,
        isRemediation: true,
        parentModuleId: mod.id,
        remediationData: rem,
      };

      const mods = state.roadmap.graph.modules;
      const parentIdx = mods.findIndex((m) => m.id === mod.id);
      mods.splice(Math.max(0, parentIdx), 0, remNode);
      if (!mod.dependsOn.includes(remNode.id)) {
        mod.dependsOn.push(remNode.id);
      }

      state.roadmap.graph.quizState[mod.id] = {
        scorePct,
        failedConcepts: concepts,
        completedAt: new Date().toISOString(),
      };
      updateProgressAndUnlock();
      graphRenderer.render(mods, state.activeModuleId);
      $('graph-live-region').textContent = `${t(state.uiLang, 'module.remediationBadge')}: ${remNode.title}`;
      await persistQuizAttempt(mod.id, scorePct, userAnswers, concepts, true);

      sp.remove();
      const goBtn = document.createElement('button');
      goBtn.type = 'button';
      goBtn.className = 'btn btn-primary btn-sm';
      goBtn.textContent = t(state.uiLang, 'module.startRemediation');
      goBtn.addEventListener('click', () => openModule(remNode));
      summary.appendChild(goBtn);
    } catch (err) {
      sp.remove();
      const errTxt = document.createElement('strong');
      errTxt.textContent = err.message || 'Remediation request failed.';
      const retryBtn = document.createElement('button');
      retryBtn.type = 'button';
      retryBtn.className = 'btn btn-primary btn-sm';
      retryBtn.textContent = t(state.uiLang, 'module.retryRemediation');
      retryBtn.addEventListener('click', runRemediationRequest);
      summary.replaceChildren(errTxt, retryBtn);
    }
  }

  await runRemediationRequest();
}

function renderRemediationModule(remMod) {
  const pane = $('pane-module');
  pane.replaceChildren();
  pane.setAttribute('dir', state.isRtl ? 'rtl' : 'ltr');
  const rem = remMod.remediationData;

  const badge = document.createElement('span');
  badge.className = 'hero-badge';
  badge.textContent = t(state.uiLang, 'module.remediationBadge');

  const header = document.createElement('div');
  header.className = 'module-header';
  const titleWrap = document.createElement('div');
  const h2 = document.createElement('h2');
  h2.style.margin = '0';
  h2.textContent = rem.title || remMod.title;
  titleWrap.append(badge, h2);
  header.appendChild(titleWrap);

  if (voiceCtrl.isEnabled()) {
    const actions = document.createElement('div');
    actions.className = 'module-actions';
    const speechLang = state.roadmap?.language || state.uiLang;
    const remSegments = buildRemediationSpeechSegments(remMod, rem, speechLang);
    if (remSegments.length > 0) {
      actions.appendChild(buildTtsControls(remSegments, speechLang));
      header.appendChild(actions);
    }
  }

  const exp = document.createElement('div');
  exp.className = 'tldr-box';
  exp.textContent = rem.explanation || '';

  const ana = document.createElement('div');
  ana.className = 'analogy-box';
  const anaLbl = document.createElement('strong');
  anaLbl.textContent = t(state.uiLang, 'module.analogy');
  const anaP = document.createElement('p');
  anaP.style.margin = '0.35rem 0 0';
  anaP.textContent = rem.newAnalogy || '';
  ana.append(anaLbl, anaP);

  pane.append(header, exp, ana);

  if (rem.simplifiedDiagram) {
    const diagHost = document.createElement('div');
    pane.appendChild(diagHost);
    renderDiagram(diagHost, rem.simplifiedDiagram, { lang: state.uiLang });
  }

  // Mini-Check
  const miniBox = document.createElement('section');
  miniBox.className = 'quiz-box';
  pane.appendChild(miniBox);

  const checks = rem.miniCheck || [];

  function renderMiniCheckBody() {
    miniBox.replaceChildren();
    const mh = document.createElement('h3');
    mh.textContent = t(state.uiLang, 'module.miniCheckTitle');
    miniBox.appendChild(mh);

    const answers = new Map();
    const sumHost = document.createElement('div');

    checks.forEach((q, qIdx) => {
      const qCard = document.createElement('div');
      qCard.className = 'quiz-question';
      const qt = document.createElement('strong');
      qt.textContent = q.question;
      const opts = document.createElement('div');
      opts.className = 'quiz-options';
      const fb = document.createElement('div');
      fb.className = 'quiz-feedback';
      fb.hidden = true;

      const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];
      (q.options || []).forEach((opt, optIdx) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn quiz-opt-btn';
        const prefix = document.createElement('span');
        prefix.className = 'quiz-opt-prefix';
        prefix.textContent = LETTERS[optIdx] || String(optIdx + 1);
        const lbl = document.createElement('span');
        lbl.textContent = opt;
        btn.append(prefix, lbl);
        btn.addEventListener('click', async () => {
          if (answers.has(qIdx)) return;
          const ok = optIdx === q.correctIndex;
          answers.set(qIdx, ok);
          opts.querySelectorAll('button').forEach((b, i) => {
            b.disabled = true;
            if (i === q.correctIndex) b.classList.add('is-correct');
            else if (i === optIdx && !ok) b.classList.add('is-wrong');
          });
          fb.hidden = false;
          fb.textContent = q.explanation || '';
          $('graph-live-region').textContent = `${ok ? 'Correct' : 'Incorrect'}. ${q.explanation || ''}`;

          if (answers.size === checks.length) {
            const allOk = Array.from(answers.values()).every(Boolean);
            if (allOk) {
              remMod.status = 'mastered';
              remMod.scorePct = 100;
              const parent = state.roadmap.graph.modules.find((m) => m.id === remMod.parentModuleId);
              if (parent) {
                parent.status = 'available';
                parent.reinforced = true;
              }
              updateProgressAndUnlock();
              graphRenderer.render(state.roadmap.graph.modules, state.activeModuleId);
              await persistQuizAttempt(remMod.id, 100, answers, [], false);

              const box = document.createElement('div');
              box.className = 'quiz-summary is-pass';
              const msg = document.createElement('strong');
              msg.textContent = t(state.uiLang, 'module.reinforcedBadge');
              box.appendChild(msg);
              if (parent) {
                const btnNext = document.createElement('button');
                btnNext.type = 'button';
                btnNext.className = 'btn btn-primary btn-sm';
                btnNext.textContent = t(state.uiLang, 'module.nextModule');
                btnNext.addEventListener('click', () => openModule(parent));
                box.appendChild(btnNext);
              }
              sumHost.replaceChildren(box);
              $('graph-live-region').textContent = t(state.uiLang, 'module.reinforcedBadge');
            } else {
              const box = document.createElement('div');
              box.className = 'quiz-summary is-remediate';
              const msg = document.createElement('strong');
              msg.textContent = t(state.uiLang, 'module.miniCheckFailed');
              const retryBtn = document.createElement('button');
              retryBtn.type = 'button';
              retryBtn.className = 'btn btn-primary btn-sm';
              retryBtn.textContent = t(state.uiLang, 'module.retryMiniCheck');
              retryBtn.addEventListener('click', () => renderMiniCheckBody());
              box.append(msg, retryBtn);
              sumHost.replaceChildren(box);
              $('graph-live-region').textContent = t(state.uiLang, 'module.miniCheckFailed');
            }
          }
        });
        opts.appendChild(btn);
      });
      qCard.append(qt, opts, fb);
      miniBox.appendChild(qCard);
    });

    miniBox.appendChild(sumHost);
  }

  renderMiniCheckBody();
}

async function persistQuizAttempt(moduleId, scorePct, answersMap, failedConcepts, remediationTriggered) {
  await saveLocalRoadmap(state.roadmap);
  if (state.isShareReadOnly) return;
  try {
    await apiPostJson(`/api/roadmaps/${state.roadmap.id}/quiz`, {
      moduleId,
      scorePct,
      answers: Array.from(answersMap.entries()),
      failedConcepts,
      remediationTriggered,
      updatedGraphJson: state.roadmap.graph,
      progressPct: state.roadmap.progressPct,
    });
  } catch {
    // Saved locally in IndexedDB even if offline
  }
}

function updateLabFocusLabel() {
  const lbl = $('lab-focus-label');
  const clearBtn = $('btn-lab-clear-focus');
  if (state.focusedNode) {
    lbl.textContent = `${t(state.uiLang, 'lab.focusPrefix')}: ${state.focusedNode}`;
    clearBtn.hidden = false;
  } else {
    lbl.textContent = t(state.uiLang, 'lab.subtitle');
    clearBtn.hidden = true;
  }
}

function renderLabEmptyState() {
  const host = $('lab-result');
  if (!host) return;
  for (const b of document.querySelectorAll('[data-probe]')) {
    b.classList.remove('is-active', 'lab-probe-btn');
  }
  const empty = document.createElement('div');
  empty.className = 'lab-empty-state';
  empty.textContent = t(state.uiLang, 'lab.emptyHint');
  host.replaceChildren(empty);
}

async function runConceptProbe(probeType) {
  if (!state.roadmap || !state.activeModuleId) return;
  const mod = state.roadmap.graph.modules.find((m) => m.id === state.activeModuleId);
  const modData = state.loadedModules.get(state.activeModuleId);
  const summary = modData?.summary || mod?.objective || mod?.title || '';
  if (!mod || !summary) return;

  const probeLabels = {
    analogy: t(state.uiLang, 'lab.analogy'),
    edge_case: t(state.uiLang, 'lab.edgeCase'),
    recall_challenge: t(state.uiLang, 'lab.recall'),
  };

  for (const b of document.querySelectorAll('[data-probe]')) {
    const active = b.getAttribute('data-probe') === probeType;
    b.classList.toggle('is-active', active);
    b.classList.toggle('lab-probe-btn', active);
    b.disabled = true;
  }

  const host = $('lab-result');
  renderLabLoadingState(host);

  try {
    const res = await apiPostJson('/api/concept/probe', {
      topic: state.roadmap.topic,
      moduleTitle: mod.title,
      moduleSummary: summary.slice(0, 1200),
      probeType,
      focusedNode: state.focusedNode || null,
      language: state.roadmap.language || state.activeLang,
      groundingEnabled: Boolean(state.roadmap.groundingEnabled),
      codeVerificationEnabled: Boolean(state.roadmap.codeVerificationEnabled),
    });
    recordPipelineEvent('/api/concept/probe', res);

    const card = document.createElement('div');
    card.className = 'lab-card';
    card.setAttribute('dir', state.isRtl ? 'rtl' : 'ltr');

    const meta = document.createElement('div');
    meta.className = 'lab-card-meta';
    const typePill = document.createElement('span');
    typePill.className = 'meta-pill';
    typePill.textContent = probeLabels[probeType] || probeType;
    meta.appendChild(typePill);
    if (state.focusedNode) {
      const nodePill = document.createElement('span');
      nodePill.className = 'meta-pill';
      nodePill.textContent = `${t(state.uiLang, 'lab.focusPrefix')}: ${state.focusedNode}`;
      meta.appendChild(nodePill);
    }

    const title = document.createElement('strong');
    title.textContent = res.title || '';
    const body = document.createElement('p');
    body.style.margin = '0.45rem 0';
    body.textContent = res.cardBody || '';
    card.append(meta, title, body);

    if (res.revealAnswer) {
      const ans = document.createElement('div');
      ans.className = 'quiz-feedback';
      ans.hidden = true;
      ans.textContent = res.revealAnswer;

      const revBtn = document.createElement('button');
      revBtn.type = 'button';
      revBtn.className = 'btn btn-secondary btn-xs';
      revBtn.textContent = t(state.uiLang, 'lab.reveal');
      revBtn.addEventListener('click', () => {
        ans.hidden = !ans.hidden;
        revBtn.textContent = ans.hidden ? t(state.uiLang, 'lab.reveal') : t(state.uiLang, 'lab.hide');
      });
      card.append(revBtn, ans);
    }

    host.replaceChildren(card);
  } catch (err) {
    const errCard = document.createElement('div');
    errCard.className = 'inline-retry-card';
    const errMsg = document.createElement('strong');
    errMsg.textContent = err.message || 'Unable to run probe.';
    const retryBtn = document.createElement('button');
    retryBtn.type = 'button';
    retryBtn.className = 'btn btn-primary btn-xs';
    retryBtn.textContent = t(state.uiLang, 'module.retryLoad');
    retryBtn.addEventListener('click', () => runConceptProbe(probeType));
    errCard.append(errMsg, retryBtn);
    host.replaceChildren(errCard);
  } finally {
    for (const b of document.querySelectorAll('[data-probe]')) {
      b.disabled = false;
    }
  }
}

async function resolveModuleForExport(mod) {
  const mem = state.loadedModules.get(mod.id);
  if (mem) return mem;
  const local = await getLocalModule(state.roadmap.id, mod.id);
  if (local) {
    state.loadedModules.set(mod.id, local);
    return local;
  }
  return null;
}

async function exportMarkdown() {
  if (!state.roadmap) return;
  const lines = [
    `# ${state.roadmap.title}`,
    '',
    `- **Topic**: ${state.roadmap.topic}`,
    `- **Language**: ${state.roadmap.language}`,
    `- **Progress**: ${state.roadmap.progressPct}%`,
    `- **Date**: ${new Date().toISOString().slice(0, 10)}`,
    '',
    '## Skill Graph',
    '',
  ];

  for (const mod of state.roadmap.graph.modules) {
    const deps = (mod.dependsOn || []).join(', ') || 'none';
    lines.push(`- **${mod.title}** (\`${mod.id}\`, status: ${mod.status}, prerequisites: ${deps})`);
  }

  for (const mod of state.roadmap.graph.modules) {
    if (mod.isRemediation && mod.remediationData) {
      const rem = mod.remediationData;
      lines.push('', `## ${mod.title} (Targeted Remediation)`, '', rem.explanation || '', '', `**New Analogy:** ${rem.newAnalogy || ''}`);
      if (Array.isArray(rem.miniCheck) && rem.miniCheck.length > 0) {
        lines.push('', '### Mini-Check', '');
        for (const q of rem.miniCheck) {
          lines.push(`- **Q:** ${q.question} — *Answer:* ${q.options?.[q.correctIndex] || ''} (${q.explanation})`);
        }
      }
      continue;
    }

    const data = await resolveModuleForExport(mod);
    if (!data) continue;
    lines.push('', `## ${mod.title}`, '', `**TL;DR:** ${data.summary}`, '', '### Steps', '');
    for (const s of data.explanationSteps || []) {
      lines.push(`1. **${s.title}**: ${s.body}`);
    }
    lines.push('', `**Analogy:** ${data.analogy}`, '', '### Key Takeaways', '');
    for (const k of data.keyTakeaways || []) {
      lines.push(`- ${k}`);
    }
    if (Array.isArray(data.sources) && data.sources.length > 0) {
      lines.push('', '### Sources', '');
      for (const src of data.sources) {
        if (src.url?.startsWith('https://')) lines.push(`- [${src.title}](${src.url})`);
      }
    }
    if (Array.isArray(data.quiz) && data.quiz.length > 0) {
      lines.push('', '### Quiz', '');
      for (const q of data.quiz) {
        lines.push(`- **Q:** ${q.question} — *Answer:* ${q.options?.[q.correctIndex] || ''} (${q.explanation})`);
      }
    }
  }

  triggerFileDownload(lines.join('\n'), `${slugify(state.roadmap.title)}.md`, 'text/markdown;charset=utf-8');
  showToast(t(state.uiLang, 'ws.exportedMd'), 'success');
}

function csvEscape(value) {
  const s = String(value ?? '').replace(/"/g, '""');
  return `"${s}"`;
}

async function exportAnkiCsv() {
  if (!state.roadmap) return;
  const topicSlug = slugify(state.roadmap.topic || state.roadmap.title);
  const rows = ['#separator:comma', '#html:false'];

  for (const mod of state.roadmap.graph.modules) {
    if (mod.isRemediation && mod.remediationData) {
      const rem = mod.remediationData;
      for (const q of rem.miniCheck || []) {
        const answer = q.options?.[q.correctIndex] || '';
        rows.push([
          csvEscape(q.question),
          csvEscape(`${answer} — ${q.explanation || ''}${rem.newAnalogy ? ' | Analogy: ' + rem.newAnalogy : ''}`),
          csvEscape(`icandiscover::${topicSlug}::remediation`),
        ].join(','));
      }
      continue;
    }

    const data = await resolveModuleForExport(mod);
    if (!data) continue;

    for (const tk of data.keyTakeaways || []) {
      rows.push([
        csvEscape(`${mod.title}: Key concept`),
        csvEscape(`${tk}${data.analogy ? ' | Analogy: ' + data.analogy : ''}`),
        csvEscape(`icandiscover::${topicSlug}::${slugify(mod.id)}`),
      ].join(','));
    }

    for (const q of data.quiz || []) {
      const answer = q.options?.[q.correctIndex] || '';
      rows.push([
        csvEscape(q.question),
        csvEscape(`${answer} — ${q.explanation || ''}${data.analogy ? ' | Analogy: ' + data.analogy : ''}`),
        csvEscape(`icandiscover::${topicSlug}::${q.conceptTag || 'quiz'}`),
      ].join(','));
    }
  }

  const bom = '\uFEFF';
  triggerFileDownload(bom + rows.join('\r\n'), `${topicSlug}-anki.csv`, 'text/csv;charset=utf-8');
  showToast(t(state.uiLang, 'ws.exportedAnki'), 'success');
}

function slugify(str) {
  return String(str || 'roadmap')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'roadmap';
}

function triggerFileDownload(content, filename, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function renderSkeleton(target) {
  target.replaceChildren();
  for (let i = 0; i < 3; i++) {
    const s = document.createElement('div');
    s.className = i === 1 ? 'skeleton skeleton-tall' : 'skeleton';
    target.appendChild(s);
  }
}

function renderStepperSkeleton(nav) {
  if (!nav) return;
  nav.replaceChildren();
  for (let i = 0; i < 4; i++) {
    const pill = document.createElement('div');
    pill.className = 'stepper-pill-skeleton';
    pill.setAttribute('aria-hidden', 'true');
    nav.appendChild(pill);
  }
}

function renderGraphLoadingState(target) {
  target.replaceChildren();
  const wrap = document.createElement('div');
  wrap.className = 'graph-loading-state';

  const card = document.createElement('div');
  card.className = 'graph-loading-card';
  card.setAttribute('role', 'status');
  card.setAttribute('aria-live', 'polite');

  const headerRow = document.createElement('div');
  headerRow.className = 'loading-header-row';
  const sp = document.createElement('span');
  sp.className = 'stream-spinner stream-spinner-lg';
  sp.setAttribute('aria-hidden', 'true');
  const title = document.createElement('span');
  title.textContent = t(state.uiLang, 'graph.generatingTitle');
  headerRow.append(sp, title);

  const desc = document.createElement('p');
  desc.className = 'loading-subtext';
  desc.textContent = t(state.uiLang, 'graph.generatingDesc');

  const bar = document.createElement('div');
  bar.className = 'loading-progress-bar';
  bar.setAttribute('aria-hidden', 'true');
  const barInner = document.createElement('div');
  barInner.className = 'loading-progress-indeterminate';
  bar.appendChild(barInner);

  const phasesWrap = document.createElement('div');
  phasesWrap.className = 'loading-phases';
  const phaseKeys = ['graph.generatingStep1', 'graph.generatingStep2', 'graph.generatingStep3'];
  const pills = phaseKeys.map((key) => {
    const pill = document.createElement('span');
    pill.className = 'loading-phase-pill';
    const dot = document.createElement('span');
    dot.className = 'loading-phase-dot';
    dot.setAttribute('aria-hidden', 'true');
    const lbl = document.createElement('span');
    lbl.textContent = t(state.uiLang, key);
    pill.append(dot, lbl);
    phasesWrap.appendChild(pill);
    return pill;
  });

  function setPhase(activeIdx) {
    pills.forEach((pill, idx) => {
      pill.classList.toggle('is-done', idx < activeIdx);
      pill.classList.toggle('is-active', idx === activeIdx);
    });
  }
  setPhase(0);

  card.append(headerRow, desc, bar, phasesWrap);
  wrap.appendChild(card);
  target.appendChild(wrap);
  return { setPhase };
}

function renderModuleLoadingState(target, mod = null) {
  target.replaceChildren();
  target.setAttribute('dir', state.isRtl ? 'rtl' : 'ltr');

  const wrap = document.createElement('div');
  wrap.className = 'module-loading-state';

  const banner = document.createElement('div');
  banner.className = 'module-loading-banner';
  banner.setAttribute('role', 'status');
  banner.setAttribute('aria-live', 'polite');

  const top = document.createElement('div');
  top.className = 'module-loading-top';
  const sp = document.createElement('span');
  sp.className = 'stream-spinner stream-spinner-lg';
  sp.setAttribute('aria-hidden', 'true');

  const titles = document.createElement('div');
  titles.className = 'module-loading-titles';
  const heading = document.createElement('p');
  heading.className = 'module-loading-heading';
  heading.textContent = mod
    ? t(state.uiLang, 'module.generatingTitle')
    : t(state.uiLang, 'module.generatingWaitingGraph');
  titles.appendChild(heading);

  if (mod?.title) {
    const modTitle = document.createElement('span');
    modTitle.className = 'module-loading-target';
    modTitle.textContent = mod.title;
    titles.appendChild(modTitle);
  }
  top.append(sp, titles);

  const desc = document.createElement('p');
  desc.className = 'module-loading-desc';
  desc.textContent = mod
    ? t(state.uiLang, 'module.generatingDesc')
    : t(state.uiLang, 'module.generatingWaitingGraphDesc');

  const bar = document.createElement('div');
  bar.className = 'loading-progress-bar';
  bar.setAttribute('aria-hidden', 'true');
  const barInner = document.createElement('div');
  barInner.className = 'loading-progress-indeterminate';
  bar.appendChild(barInner);

  banner.append(top, desc, bar);

  const skelWrap = document.createElement('div');
  skelWrap.className = 'module-loading-skeletons';
  skelWrap.setAttribute('aria-hidden', 'true');
  for (const cls of ['skeleton skeleton-w-45', 'skeleton skeleton-tall', 'skeleton skeleton-w-75', 'skeleton', 'skeleton skeleton-tall']) {
    const s = document.createElement('div');
    s.className = cls;
    skelWrap.appendChild(s);
  }

  wrap.append(banner, skelWrap);
  target.appendChild(wrap);
}

function renderLabLoadingState(target) {
  target.replaceChildren();
  const status = document.createElement('div');
  status.className = 'lab-loading-status';
  status.setAttribute('role', 'status');
  const sp = document.createElement('span');
  sp.className = 'stream-spinner';
  sp.setAttribute('aria-hidden', 'true');
  const lbl = document.createElement('span');
  lbl.textContent = t(state.uiLang, 'lab.generating');
  status.append(sp, lbl);
  target.appendChild(status);
  for (const cls of ['skeleton', 'skeleton skeleton-w-75']) {
    const s = document.createElement('div');
    s.className = cls;
    s.setAttribute('aria-hidden', 'true');
    target.appendChild(s);
  }
}

let recentStripReqId = 0;

async function refreshRecentRoadmapsStrip() {
  const strip = $('recent-roadmaps-strip');
  if (!strip) return;
  const reqId = ++recentStripReqId;
  try {
    const res = await apiGet('/api/history');
    if (reqId !== recentStripReqId) return;
    const items = (res.roadmaps || []).slice(0, 3);
    if (items.length === 0) {
      strip.hidden = true;
      strip.replaceChildren();
      return;
    }

    const previews = await Promise.all(
      items.map(async (r) => r.previewSvg || (await getLocalRoadmapPreviewSvg(r.id)))
    );
    if (reqId !== recentStripReqId) return;

    strip.replaceChildren();
    const hdr = document.createElement('div');
    hdr.className = 'recent-strip-header';
    const lbl = document.createElement('span');
    lbl.setAttribute('data-i18n', 'intake.recentHeading');
    lbl.textContent = t(state.uiLang, 'intake.recentHeading');
    hdr.appendChild(lbl);

    const list = document.createElement('div');
    list.className = 'recent-strip-list';
    items.forEach((r, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'recent-chip recent-card';

      const builtSvg = previews[idx]
        ? buildSanitizedVisualSvg(previews[idx], { decorative: true, adaptThemeColors: true })
        : null;
      if (builtSvg) {
        btn.classList.add('has-thumb');
        const thumb = document.createElement('div');
        thumb.className = 'recent-card-thumb';
        thumb.setAttribute('aria-hidden', 'true');
        thumb.appendChild(builtSvg.svg);
        btn.appendChild(thumb);
      }

      const body = document.createElement('div');
      body.className = 'recent-card-body';

      const titleSpan = document.createElement('span');
      titleSpan.className = 'recent-card-title';
      titleSpan.textContent = r.title;

      const metaRow = document.createElement('div');
      metaRow.className = 'recent-card-meta';

      const metaLeft = document.createElement('span');
      metaLeft.className = 'recent-card-meta-left';
      if (r.language) {
        const langSpan = document.createElement('span');
        langSpan.className = 'recent-card-lang';
        langSpan.textContent = String(r.language).toUpperCase();
        metaLeft.appendChild(langSpan);
      }
      const resumeSpan = document.createElement('span');
      resumeSpan.className = 'recent-card-resume';
      const resumeLabel = document.createElement('span');
      resumeLabel.setAttribute('data-i18n', 'intake.resumeCard');
      resumeLabel.textContent = t(state.uiLang, 'intake.resumeCard');
      resumeSpan.append(resumeLabel, createIcon('arrowRight', 13));
      metaLeft.appendChild(resumeSpan);

      const pctSpan = document.createElement('span');
      pctSpan.className = 'recent-chip-pct';
      pctSpan.textContent = `${r.progressPct}%`;

      metaRow.append(metaLeft, pctSpan);
      body.append(titleSpan, metaRow);
      btn.appendChild(body);
      btn.addEventListener('click', () => loadSavedRoadmap(r.id));
      list.appendChild(btn);
    });
    strip.append(hdr, list);
    strip.hidden = false;
  } catch {
    if (reqId === recentStripReqId) {
      strip.hidden = true;
    }
  }
}

async function openHistoryModal() {
  const modal = $('modal-history');
  const list = $('history-list');
  renderSkeleton(list);
  modal.showModal();

  try {
    const res = await apiGet('/api/history');
    const items = res.roadmaps || [];
    if (items.length === 0) {
      const p = document.createElement('p');
      p.textContent = t(state.uiLang, 'history.empty');
      list.replaceChildren(p);
      return;
    }

    list.replaceChildren();
    for (const r of items) {
      const row = document.createElement('div');
      row.className = 'history-item';

      const openBtn = document.createElement('button');
      openBtn.type = 'button';
      openBtn.className = 'btn btn-ghost history-open-btn';

      const titleEl = document.createElement('span');
      titleEl.className = 'history-item-title';
      titleEl.textContent = r.title;

      const metaEl = document.createElement('span');
      metaEl.className = 'history-item-meta';
      const pctBadge = document.createElement('span');
      pctBadge.className = 'recent-chip-pct';
      pctBadge.textContent = `${r.progressPct}%`;
      metaEl.appendChild(pctBadge);
      if (r.language) {
        const langSpan = document.createElement('span');
        langSpan.textContent = String(r.language).toUpperCase();
        metaEl.appendChild(langSpan);
      }
      if (r.updatedAt || r.createdAt) {
        const dt = new Date(r.updatedAt || r.createdAt);
        if (!Number.isNaN(dt.getTime())) {
          const dateSpan = document.createElement('span');
          dateSpan.textContent = dt.toLocaleDateString(state.uiLang === 'fr' ? 'fr-FR' : 'en-US', {
            month: 'short',
            day: 'numeric',
          });
          metaEl.appendChild(dateSpan);
        }
      }

      openBtn.append(titleEl, metaEl);
      openBtn.addEventListener('click', async () => {
        modal.close();
        await loadSavedRoadmap(r.id);
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn btn-ghost btn-xs';
      delBtn.appendChild(createIcon('trash', 15));
      delBtn.setAttribute('aria-label', t(state.uiLang, 'history.delete'));
      delBtn.addEventListener('click', async () => {
        await apiDelete(`/api/history/${r.id}`);
        row.remove();
        showToast(t(state.uiLang, 'history.deleted'));
        refreshRecentRoadmapsStrip();
        if (list.childElementCount === 0) {
          const p = document.createElement('p');
          p.textContent = t(state.uiLang, 'history.empty');
          list.replaceChildren(p);
        }
      });

      row.append(openBtn, delBtn);
      list.appendChild(row);
    }
  } catch (err) {
    list.replaceChildren(document.createTextNode(err.message || 'Unable to load history.'));
  }
}

async function loadSavedRoadmap(id) {
  let rm = null;
  const localRm = await getLocalRoadmap(id);
  try {
    rm = await apiGet(`/api/roadmaps/${id}`);
  } catch {
    rm = localRm;
  }
  if (!rm) return;

  if (localRm) {
    rm.youtubeUrl = rm.youtubeUrl || localRm.youtubeUrl || null;
    rm.videoTimestamps = rm.videoTimestamps || localRm.videoTimestamps || [];
    rm.groundingEnabled = rm.groundingEnabled ?? localRm.groundingEnabled ?? true;
    rm.codeVerificationEnabled = rm.codeVerificationEnabled ?? localRm.codeVerificationEnabled ?? false;
    rm.materialContext = rm.materialContext || localRm.materialContext || null;
    rm.materialContextSig = rm.materialContextSig || localRm.materialContextSig || null;
    rm.isRtl = rm.isRtl ?? localRm.isRtl ?? isRtlLanguage(rm.language);
  }

  state.isShareReadOnly = false;
  state.roadmap = rm;
  state.activeLang = rm.language || state.uiLang;
  state.isRtl = Boolean(rm.isRtl) || isRtlLanguage(state.activeLang);
  state.loadedModules.clear();
  $('share-banner').hidden = true;
  $('view-intake').hidden = true;
  $('view-workspace').hidden = false;
  $('mobile-tab-bar').hidden = false;

  renderWorkspace();
  const avail = rm.graph.modules.find((m) => m.status === 'in_progress' || m.status === 'available') || rm.graph.modules[0];
  if (avail) await openModule(avail);
}

function populateShareModal(shareUrl) {
  $('share-url-output').value = shareUrl;
  $('share-copy-status').textContent = '';

  const payload = buildSharePayload({
    title: state.roadmap?.title || '',
    topic: state.roadmap?.topic || '',
    url: shareUrl,
    lang: state.uiLang,
  });

  const nativeSupported = canUseWebShare(payload);
  $('share-native-row').hidden = !nativeSupported;

  const targets = buildShareTargets(payload);
  $('share-link-sms').setAttribute('href', targets.sms || '#');
  $('share-link-telegram').setAttribute('href', targets.telegram || '#');
  $('share-link-whatsapp').setAttribute('href', targets.whatsapp || '#');
  $('share-link-email').setAttribute('href', targets.email || '#');

  $('modal-share').showModal();
}

async function openShareModal() {
  if (!state.roadmap) return;
  const firstModId = state.roadmap.graph?.modules?.[0]?.id;
  if (state.isShareReadOnly && state.shareToken) {
    let shareUrl = `${window.location.origin}/share/${encodeURIComponent(state.shareToken)}`;
    if (state.activeModuleId && state.activeModuleId !== firstModId) {
      shareUrl += `?m=${encodeURIComponent(state.activeModuleId)}`;
    }
    populateShareModal(shareUrl);
    return;
  }
  try {
    const modulesPayload = {};
    for (const m of state.roadmap.graph?.modules || []) {
      if (!m || m.isRemediation || !m.id) continue;
      const cached = state.loadedModules.get(m.id) || (await getLocalModule(state.roadmap.id, m.id));
      if (cached && typeof cached === 'object' && cached.summary && cached.diagram) {
        modulesPayload[m.id] = cached;
      }
    }
    const res = await apiPostJson(`/api/roadmaps/${state.roadmap.id}/share`, {
      groundingEnabled: state.roadmap.groundingEnabled !== undefined ? Boolean(state.roadmap.groundingEnabled) : true,
      codeVerificationEnabled: Boolean(state.roadmap.codeVerificationEnabled),
      youtubeUrl: state.roadmap.youtubeUrl || null,
      videoTimestamps: Array.isArray(state.roadmap.videoTimestamps) ? state.roadmap.videoTimestamps : [],
      modules: modulesPayload,
    });
    let shareUrl = res.shareUrl;
    if (state.activeModuleId && state.activeModuleId !== firstModId) {
      shareUrl += `?m=${encodeURIComponent(state.activeModuleId)}`;
    }
    populateShareModal(shareUrl);
  } catch (err) {
    handleApiError(err);
  }
}

async function renderPipelineModalBody() {
  const body = $('pipeline-body');
  let health = null;
  try {
    health = await apiGet('/api/health');
  } catch {
    health = null;
  }
  renderPipelineInspector(body, {
    lang: state.uiLang,
    health,
    config: state.config,
    pipelineLog: state.pipelineLog,
    onRefresh: () => {
      renderPipelineModalBody();
    },
  });
}

async function openPipelineModal() {
  const body = $('pipeline-body');
  body.replaceChildren();
  renderPipelineInspector(body, {
    lang: state.uiLang,
    health: null,
    config: state.config,
    pipelineLog: state.pipelineLog,
  });
  $('modal-pipeline').showModal();
  await renderPipelineModalBody();
}

function setMobileTab(tab) {
  if (tab === 'history') {
    openHistoryModal();
    return;
  }
  const ws = $('view-workspace');
  ws.classList.remove('mobile-active-graph', 'mobile-active-module', 'mobile-active-lab');
  ws.classList.add(`mobile-active-${tab}`);
  for (const btn of document.querySelectorAll('.mobile-tab')) {
    btn.classList.toggle('is-active', btn.getAttribute('data-mobile-tab') === tab);
  }
}

async function checkPublicShareRoute() {
  const match = window.location.pathname.match(/^\/share\/([A-Za-z0-9]+)$/);
  if (!match) return false;
  const token = match[1];
  try {
    const data = await apiGet(`/api/share/${token}`);
    state.isShareReadOnly = true;
    state.shareToken = token;
    state.activeLang = data.language || state.uiLang;
    state.isRtl = isRtlLanguage(state.activeLang);
    state.loadedModules.clear();
    state.roadmap = {
      id: `share_${token}`,
      topic: data.topic,
      title: data.title,
      language: data.language,
      isRtl: state.isRtl,
      level: data.level,
      depthMode: data.depthMode,
      progressPct: data.progressPct,
      groundingEnabled: data.groundingEnabled !== undefined ? Boolean(data.groundingEnabled) : true,
      codeVerificationEnabled: Boolean(data.codeVerificationEnabled),
      youtubeUrl: data.youtubeUrl || null,
      videoTimestamps: Array.isArray(data.videoTimestamps) ? data.videoTimestamps : [],
      graph: data.graph,
    };
    if (data.cachedModules && typeof data.cachedModules === 'object') {
      for (const [modId, modPayload] of Object.entries(data.cachedModules)) {
        if (modPayload && typeof modPayload === 'object') {
          state.loadedModules.set(modId, modPayload);
        }
      }
    }
    $('share-banner').hidden = false;
    $('share-banner-title').textContent = data.title;
    $('view-intake').hidden = true;
    $('view-workspace').hidden = false;
    $('mobile-tab-bar').hidden = false;
    renderWorkspace();
    const targetModuleId = new URLSearchParams(window.location.search).get('m');
    const initialMod =
      (targetModuleId && data.graph.modules?.find((m) => m.id === targetModuleId)) ||
      data.graph.modules?.[0];
    if (initialMod) await openModule(initialMod);
    return true;
  } catch {
    return false;
  }
}

function returnToIntake() {
  clearTimeout(state.preloadTimer);
  voiceCtrl.stop();
  state.isShareReadOnly = false;
  state.shareToken = null;
  if (window.location.pathname.startsWith('/share/')) {
    history.replaceState({}, '', '/');
  }
  $('view-workspace').hidden = true;
  $('mobile-tab-bar').hidden = true;
  $('share-banner').hidden = true;
  $('lang-mismatch-banner').hidden = true;
  $('ws-stream-banner').hidden = true;
  $('graph-locked-notice').hidden = true;
  $('view-scoping').hidden = true;
  $('view-scoping').replaceChildren();
  showIntakeError('');
  $('view-intake').hidden = false;
  syncPageMeta();
  refreshRecentRoadmapsStrip();
}

async function handleSelectedFile(file) {
  if (!file) {
    state.compressedFile = null;
    $('file-status').textContent = '';
    $('btn-clear-file').hidden = true;
    updateMediaCountBadge();
    return;
  }
  const allowed = ['image/png', 'image/jpeg', 'image/webp', 'application/pdf'];
  if (!allowed.includes(file.type)) {
    showIntakeError(t(state.uiLang, 'intake.fileInvalidType'));
    $('file-input').value = '';
    return;
  }
  showIntakeError('');
  const processed = await compressImageIfNeeded(file);
  if (processed && processed.size > 4 * 1024 * 1024) {
    showIntakeError(t(state.uiLang, 'intake.fileTooLarge'));
    $('file-input').value = '';
    state.compressedFile = null;
    $('file-status').textContent = '';
    $('btn-clear-file').hidden = true;
    updateMediaCountBadge();
    return;
  }
  state.compressedFile = processed;
  const kb = Math.round((processed?.size || 0) / 1024);
  $('file-status').textContent = `${processed.name} (${kb} KB)`;
  $('btn-clear-file').hidden = false;
  updateMediaCountBadge();
}

function bindEvents() {
  $('brand-icon-slot').replaceChildren(createIcon('brand', 24));
  hydrateIcons();

  $('btn-home').addEventListener('click', returnToIntake);
  $('btn-ws-new')?.addEventListener('click', returnToIntake);

  $('btn-lang-en').addEventListener('click', () => setLanguage('en'));
  $('btn-lang-fr').addEventListener('click', () => setLanguage('fr'));
  $('btn-theme-toggle').addEventListener('click', () => setTheme(state.theme === 'dark' ? 'light' : 'dark'));

  $('btn-lang-switch-accept').addEventListener('click', () => {
    const detected = state.scopeData?.detectedLanguage;
    if (detected) {
      state.activeLang = detected;
      state.isRtl = Boolean(state.scopeData?.isRtl) || isRtlLanguage(detected);
      if (['en', 'fr'].includes(detected)) {
        setLanguage(detected);
      }
    }
    $('lang-mismatch-banner').hidden = true;
  });
  $('btn-lang-switch-keep').addEventListener('click', () => {
    state.activeLang = state.uiLang;
    state.isRtl = false;
    $('view-scoping').setAttribute('dir', 'ltr');
    $('lang-mismatch-banner').hidden = true;
  });

  $('btn-rate-dismiss').addEventListener('click', () => {
    $('rate-limit-banner').hidden = true;
  });
  $('btn-rate-demo-fallback').addEventListener('click', () => {
    $('rate-limit-banner').hidden = true;
    const demos = state.config?.demoTopics || [];
    if (demos[0]) startDemo(demos[0]);
  });

  // Debounced input validation & quick clear
  $('topic-input').addEventListener('input', () => {
    const raw = $('topic-input').value;
    $('btn-topic-clear').hidden = raw.length === 0;
    showIntakeError('');
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      const val = $('topic-input').value;
      if (val.length > 500) $('topic-input').value = val.slice(0, 500);
    }, 150);
  });
  $('btn-topic-clear').addEventListener('click', () => {
    $('topic-input').value = '';
    $('btn-topic-clear').hidden = true;
    showIntakeError('');
    $('topic-input').focus();
  });

  // Depth pills
  for (const btn of document.querySelectorAll('[data-depth]')) {
    btn.addEventListener('click', () => {
      state.depthMode = btn.getAttribute('data-depth');
      for (const sib of document.querySelectorAll('[data-depth]')) {
        const active = sib === btn;
        sib.classList.toggle('chip-active', active);
        sib.setAttribute('aria-pressed', String(active));
      }
    });
  }

  $('btn-toggle-media').addEventListener('click', () => {
    const panel = $('material-panel');
    const open = panel.hidden;
    panel.hidden = !open;
    $('btn-toggle-media').setAttribute('aria-expanded', String(open));
  });

  $('file-input').addEventListener('change', async (e) => {
    await handleSelectedFile(e.target.files?.[0] || null);
  });
  $('btn-clear-file').addEventListener('click', () => {
    $('file-input').value = '';
    handleSelectedFile(null);
  });
  const dropzone = $('file-dropzone');
  if (dropzone) {
    dropzone.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropzone.classList.add('is-dragover');
    });
    dropzone.addEventListener('dragleave', () => {
      dropzone.classList.remove('is-dragover');
    });
    dropzone.addEventListener('drop', async (e) => {
      e.preventDefault();
      dropzone.classList.remove('is-dragover');
      const f = e.dataTransfer?.files?.[0] || null;
      if (f) await handleSelectedFile(f);
    });
  }
  $('youtube-input').addEventListener('input', () => {
    showIntakeError('');
    updateMediaCountBadge();
  });
  $('source-url-input').addEventListener('input', () => {
    showIntakeError('');
    updateMediaCountBadge();
  });

  $('intake-form').addEventListener('submit', submitScope);

  // Graph zoom & controls
  $('btn-graph-zoom-in').addEventListener('click', () => graphRenderer.zoom(0.18));
  $('btn-graph-zoom-out').addEventListener('click', () => graphRenderer.zoom(-0.18));
  $('btn-graph-reset').addEventListener('click', () => graphRenderer.recenter());

  $('chk-free-explore').addEventListener('change', (e) => {
    state.freeExplore = e.target.checked;
    if (state.freeExplore) $('graph-locked-notice').hidden = true;
    renderModuleStepper();
    if (state.roadmap && state.activeModuleId) renderActiveModule();
  });

  $('btn-export-md').addEventListener('click', exportMarkdown);
  $('btn-export-anki').addEventListener('click', exportAnkiCsv);
  $('btn-share-roadmap').addEventListener('click', openShareModal);
  $('btn-history').addEventListener('click', openHistoryModal);
  $('btn-open-pipeline').addEventListener('click', openPipelineModal);

  $('btn-copy-share-url').addEventListener('click', async () => {
    await navigator.clipboard.writeText($('share-url-output').value);
    $('share-copy-status').textContent = t(state.uiLang, 'share.copied');
    showToast(t(state.uiLang, 'share.copied'), 'success');
  });

  $('btn-native-share').addEventListener('click', async () => {
    const shareUrl = $('share-url-output').value;
    const payload = buildSharePayload({
      title: state.roadmap?.title || '',
      topic: state.roadmap?.topic || '',
      url: shareUrl,
      lang: state.uiLang,
    });
    const res = await invokeWebShare(payload);
    if (res.status === 'shared') {
      $('share-copy-status').textContent = t(state.uiLang, 'share.shared');
      showToast(t(state.uiLang, 'share.shared'), 'success');
    } else if (res.status === 'unsupported' || res.status === 'error') {
      if (navigator.clipboard?.writeText && payload.url) {
        try {
          await navigator.clipboard.writeText(payload.url);
        } catch {
          // ignore clipboard fallback errors
        }
      }
      $('share-copy-status').textContent = t(state.uiLang, 'share.unavailable');
    }
  });

  $('btn-clone-shared').addEventListener('click', async () => {
    if (!state.shareToken) return;
    const sharedModules = Array.from(state.loadedModules.entries());
    const res = await apiPostJson(`/api/share/${state.shareToken}/clone`, {});
    for (const [modId, modData] of sharedModules) {
      await saveLocalModule(res.roadmapId, modId, modData);
    }
    history.replaceState({}, '', '/');
    await loadSavedRoadmap(res.roadmapId);
  });

  $('btn-graph-toggle').addEventListener('click', () => {
    state.graphCollapsed = !state.graphCollapsed;
    localStorage.setItem('icd_graph_collapsed', state.graphCollapsed ? '1' : '0');
    applyGraphCollapseState();
    if (!state.graphCollapsed && graphRenderer && state.roadmap) {
      graphRenderer.render(state.roadmap.graph.modules, state.activeModuleId);
    }
  });

  // Concept Lab probes
  for (const btn of document.querySelectorAll('[data-probe]')) {
    btn.addEventListener('click', () => runConceptProbe(btn.getAttribute('data-probe')));
  }
  $('btn-lab-clear-focus').addEventListener('click', () => {
    state.focusedNode = null;
    updateLabFocusLabel();
  });

  // Mobile tabs & virtual keyboard auto-hide
  for (const tabBtn of document.querySelectorAll('.mobile-tab')) {
    tabBtn.addEventListener('click', () => setMobileTab(tabBtn.getAttribute('data-mobile-tab')));
  }
  document.addEventListener('focusin', (e) => {
    if (e.target.matches('input, textarea')) {
      $('mobile-tab-bar').classList.add('is-keyboard-open');
    }
  });
  document.addEventListener('focusout', () => {
    setTimeout(() => {
      if (!document.activeElement?.matches('input, textarea')) {
        $('mobile-tab-bar').classList.remove('is-keyboard-open');
      }
    }, 100);
  });

  // Modal close buttons & backdrop click-to-close
  for (const closeBtn of document.querySelectorAll('[data-close-modal]')) {
    closeBtn.addEventListener('click', () => {
      $(closeBtn.getAttribute('data-close-modal')).close();
    });
  }
  for (const dlg of document.querySelectorAll('dialog.modal')) {
    dlg.addEventListener('click', (e) => {
      if (e.target === dlg) dlg.close();
    });
  }

  // Voice dictation button
  $('btn-voice-dictate').addEventListener('click', async () => {
    await voiceCtrl.dictateOnce(state.uiLang, (text) => {
      $('topic-input').value = text.slice(0, 500);
      $('btn-topic-clear').hidden = $('topic-input').value.length === 0;
    });
  });

  window.addEventListener('resize', () => {
    if (graphRenderer && state.roadmap) {
      graphRenderer.render(state.roadmap.graph.modules, state.activeModuleId);
    }
  });
}

async function init() {
  graphRenderer = new SkillGraphRenderer($('skill-graph-wrap'), {
    lang: state.uiLang,
    onSelectModule: (mod) => openModule(mod),
    onZoomChange: (pct) => {
      const lbl = $('graph-zoom-label');
      if (lbl) lbl.textContent = `${pct}%`;
    },
  });

  setTheme(state.theme);
  bindEvents();
  const urlLang = new URLSearchParams(window.location.search).get('lang');
  if (urlLang === 'fr' || urlLang === 'en') {
    state.uiLang = urlLang;
  }
  setLanguage(state.uiLang);

  try {
    state.config = await apiGet('/api/config');
    voiceCtrl = new VoiceController(state.config.voiceMode || 'false');
    $('btn-voice-dictate').hidden = !voiceCtrl.isEnabled();
    renderAuthSlot();
    renderDemoButtons();
  } catch {
    // App still initializes cleanly with default UI config
  }

  const isShare = await checkPublicShareRoute();
  if (!isShare) {
    refreshRecentRoadmapsStrip();
  }
}

init();
