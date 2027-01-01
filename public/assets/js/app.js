import { apiDelete, apiGet, apiPostForm, apiPostJson, ApiError, streamRoadmap } from './api.js';
import { renderDiagram } from './diagramRenderer.js';
import { SkillGraphRenderer } from './graphRenderer.js';
import { applyDomTranslations, detectDefaultUiLanguage, t } from './i18n.js';
import { createIcon, hydrateIcons } from './icons.js';
import { getLocalModule, getLocalRoadmap, saveLocalModule, saveLocalRoadmap } from './storage.js';
import { VoiceController } from './voice.js';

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
  busy: false,
  pipelineLog: [],
  preloadTimer: null,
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

function setTheme(theme) {
  state.theme = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', state.theme);
  localStorage.setItem('icd_theme', state.theme);
  const iconSlot = $('btn-theme-toggle').querySelector('.btn-icon');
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
  renderDemoButtons();
  renderGraphLegend();
  if (graphRenderer) {
    graphRenderer.setLanguage(state.uiLang);
    if (state.roadmap) graphRenderer.render(state.roadmap.graph.modules, state.activeModuleId);
  }
  if (state.roadmap && state.activeModuleId) {
    renderActiveModule();
  }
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
    btn.className = 'btn btn-secondary btn-sm';
    const iconWrap = document.createElement('span');
    iconWrap.className = 'btn-icon';
    iconWrap.appendChild(createIcon(d.icon || 'sparkles', 16));
    const txt = document.createElement('span');
    txt.textContent = state.uiLang === 'fr' ? d.labelFr : d.labelEn;
    btn.append(iconWrap, txt);
    btn.addEventListener('click', () => startDemo(d));
    container.appendChild(btn);
  }
}

function renderGraphLegend() {
  const legend = $('graph-legend');
  if (!legend) return;
  const items = [
    ['available', 'var(--node-available-border)'],
    ['mastered', 'var(--node-mastered-border)'],
    ['needs_remediation', 'var(--node-needs-rem-border)'],
    ['remediation', 'var(--node-rem-border)'],
    ['locked', 'var(--node-locked-border)'],
  ];
  legend.replaceChildren();
  for (const [key, color] of items) {
    const item = document.createElement('span');
    item.className = 'legend-item';
    const dot = document.createElement('span');
    dot.className = 'legend-dot';
    dot.style.borderColor = color;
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

  if (!topic && !hasFile && !youtubeUrl && !sourceUrl) return;

  state.busy = true;
  $('btn-scope-submit').disabled = true;
  $('view-scoping').hidden = false;
  renderSkeleton($('view-scoping'));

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
  } catch (err) {
    handleApiError(err);
  } finally {
    state.busy = false;
    $('btn-scope-submit').disabled = false;
  }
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
  state.busy = true;
  state.isShareReadOnly = false;
  $('share-banner').hidden = true;
  $('view-intake').hidden = true;
  $('view-workspace').hidden = false;
  $('mobile-tab-bar').hidden = false;
  $('ws-title').textContent = payload.topic;
  renderSkeleton($('pane-module'));

  try {
    const res = await streamRoadmap(payload, {
      onStatus: (ev) => {
        if (ev.message) $('graph-live-region').textContent = ev.message;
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
      progressPct: 0,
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
        quizState: {},
      },
    };
    state.loadedModules.clear();
    await saveLocalRoadmap(state.roadmap);

    renderWorkspace();
    const first = state.roadmap.graph.modules.find((m) => m.status === 'available') || state.roadmap.graph.modules[0];
    if (first) await openModule(first);
  } catch (err) {
    $('view-workspace').hidden = true;
    $('mobile-tab-bar').hidden = true;
    $('view-intake').hidden = false;
    handleApiError(err);
  } finally {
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
}

function renderWorkspace() {
  if (!state.roadmap) return;
  $('ws-title').textContent = state.roadmap.title || state.roadmap.topic;
  updateProgressAndUnlock();
  renderGraphLegend();
  graphRenderer.render(state.roadmap.graph.modules, state.activeModuleId);
  if (window.innerWidth < 768) {
    setMobileTab('module');
  }
}

async function openModule(mod, forceLive = false) {
  if (!mod) return;
  if (mod.status === 'locked' && !state.freeExplore && !state.isShareReadOnly) {
    $('graph-live-region').textContent = `${mod.title}: ${t(state.uiLang, 'status.locked')}`;
    return;
  }

  state.activeModuleId = mod.id;
  state.focusedNode = null;
  updateLabFocusLabel();
  if (mod.status === 'available' && !state.isShareReadOnly) {
    mod.status = 'in_progress';
    saveLocalRoadmap(state.roadmap);
  }
  graphRenderer.render(state.roadmap.graph.modules, state.activeModuleId);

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

  if (state.isShareReadOnly) {
    const pane = $('pane-module');
    const card = document.createElement('div');
    const h = document.createElement('h3');
    h.textContent = mod.title;
    const p = document.createElement('p');
    p.textContent = mod.objective || '';
    card.append(h, p);
    pane.replaceChildren(card);
    return;
  }

  renderSkeleton($('pane-module'));
  try {
    const data = await apiPostJson('/api/module', {
      roadmapId: state.roadmap.id,
      topic: state.roadmap.topic,
      moduleId: mod.id,
      moduleTitle: mod.title,
      objective: mod.objective,
      level: state.roadmap.level || 'beginner',
      language: state.roadmap.language || state.activeLang,
      groundingEnabled: Boolean(state.roadmap.groundingEnabled),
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
    handleApiError(err);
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
  if (mod.reinforced) {
    const b = document.createElement('span');
    b.className = 'hero-badge';
    b.textContent = t(state.uiLang, 'module.reinforcedBadge');
    titleWrap.appendChild(b);
  }

  const actions = document.createElement('div');
  actions.className = 'module-actions';

  if (voiceCtrl.isEnabled()) {
    const ttsBtn = document.createElement('button');
    ttsBtn.type = 'button';
    ttsBtn.className = 'btn btn-ghost btn-xs';
    ttsBtn.append(createIcon('volume', 15), document.createTextNode(t(state.uiLang, 'module.listen')));
    ttsBtn.addEventListener('click', () => {
      voiceCtrl.speak(`${mod.title}. ${data.summary} ${data.analogy}`, state.roadmap.language || state.uiLang);
    });
    actions.appendChild(ttsBtn);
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
  for (const st of data.explanationSteps || []) {
    const li = document.createElement('li');
    li.className = 'step-item';
    const stTitle = document.createElement('strong');
    stTitle.textContent = st.title || '';
    const stBody = document.createElement('p');
    stBody.style.margin = '0.25rem 0 0';
    stBody.textContent = st.body || '';
    li.append(stTitle, stBody);
    stepOl.appendChild(li);
  }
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
    li.textContent = tk;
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
}

function renderQuiz(pane, mod, moduleData) {
  const quizBox = document.createElement('section');
  quizBox.className = 'quiz-box';
  const qH = document.createElement('h3');
  qH.textContent = t(state.uiLang, 'module.quizTitle');
  quizBox.appendChild(qH);

  const questions = moduleData.quiz;
  const userAnswers = new Map();
  const summaryHost = document.createElement('div');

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
      btn.textContent = optText;
      btn.addEventListener('click', () => {
        if (userAnswers.has(qIdx)) return;
        const isCorrect = optIdx === q.correctIndex;
        userAnswers.set(qIdx, { selected: optIdx, isCorrect, conceptTag: q.conceptTag });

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
    summaryHost.replaceChildren(summary);
    return;
  }

  // Score < 70%: Trigger Adaptive Remediation Loop!
  mod.status = 'needs_remediation';
  mod.scorePct = scorePct;
  const msg = document.createElement('strong');
  msg.textContent = `${scorePct}% — ${t(state.uiLang, 'module.quizFailed')}`;
  summary.appendChild(msg);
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

    const goBtn = document.createElement('button');
    goBtn.type = 'button';
    goBtn.className = 'btn btn-primary btn-sm';
    goBtn.textContent = t(state.uiLang, 'module.startRemediation');
    goBtn.addEventListener('click', () => openModule(remNode));
    summary.appendChild(goBtn);
  } catch (err) {
    handleApiError(err);
  }
}

function renderRemediationModule(remMod) {
  const pane = $('pane-module');
  pane.replaceChildren();
  pane.setAttribute('dir', state.isRtl ? 'rtl' : 'ltr');
  const rem = remMod.remediationData;

  const badge = document.createElement('span');
  badge.className = 'hero-badge';
  badge.textContent = t(state.uiLang, 'module.remediationBadge');

  const h2 = document.createElement('h2');
  h2.textContent = rem.title || remMod.title;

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

  pane.append(badge, h2, exp, ana);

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

      (q.options || []).forEach((opt, optIdx) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn quiz-opt-btn';
        btn.textContent = opt;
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
    lbl.textContent = `Node: ${state.focusedNode}`;
    clearBtn.hidden = false;
  } else {
    lbl.textContent = t(state.uiLang, 'lab.subtitle');
    clearBtn.hidden = true;
  }
}

async function runConceptProbe(probeType) {
  if (!state.roadmap || !state.activeModuleId) return;
  const mod = state.roadmap.graph.modules.find((m) => m.id === state.activeModuleId);
  const modData = state.loadedModules.get(state.activeModuleId);
  const summary = modData?.summary || mod?.objective || mod?.title || '';
  if (!mod || !summary) return;

  const host = $('lab-result');
  renderSkeleton(host);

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

    const title = document.createElement('strong');
    title.textContent = res.title || '';
    const body = document.createElement('p');
    body.style.margin = '0.4rem 0';
    body.textContent = res.cardBody || '';
    card.append(title, body);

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
      });
      card.append(revBtn, ans);
    }

    host.replaceChildren(card);
  } catch (err) {
    handleApiError(err);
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
      openBtn.textContent = `${r.title} (${r.progressPct}%)`;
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

async function openShareModal() {
  if (!state.roadmap || state.isShareReadOnly) return;
  try {
    const res = await apiPostJson(`/api/roadmaps/${state.roadmap.id}/share`, {});
    $('share-url-output').value = res.shareUrl;
    $('share-copy-status').textContent = '';
    $('modal-share').showModal();
  } catch (err) {
    handleApiError(err);
  }
}

async function openPipelineModal() {
  const body = $('pipeline-body');
  body.replaceChildren();
  try {
    const health = await apiGet('/api/health');
    const summary = document.createElement('pre');
    summary.style.whiteSpace = 'pre-wrap';
    summary.textContent = JSON.stringify({
      status: health.status,
      dbDriver: health.dbDriver,
      cacheHitRatio: health.cacheHitRatio,
      activeModels: health.activeModels,
      recentCalls: state.pipelineLog,
    }, null, 2);
    body.appendChild(summary);
  } catch {
    body.textContent = JSON.stringify({ recentCalls: state.pipelineLog }, null, 2);
  }
  $('modal-pipeline').showModal();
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
    state.roadmap = {
      id: `share_${token}`,
      topic: data.topic,
      title: data.title,
      language: data.language,
      level: data.level,
      depthMode: data.depthMode,
      progressPct: data.progressPct,
      graph: data.graph,
    };
    $('share-banner').hidden = false;
    $('share-banner-title').textContent = data.title;
    $('view-intake').hidden = true;
    $('view-workspace').hidden = false;
    $('mobile-tab-bar').hidden = false;
    renderWorkspace();
    const first = data.graph.modules?.[0];
    if (first) await openModule(first);
    return true;
  } catch {
    return false;
  }
}

function bindEvents() {
  $('brand-icon-slot').replaceChildren(createIcon('brand', 24));
  hydrateIcons();

  $('btn-home').addEventListener('click', () => {
    clearTimeout(state.preloadTimer);
    $('view-workspace').hidden = true;
    $('mobile-tab-bar').hidden = true;
    $('share-banner').hidden = true;
    $('lang-mismatch-banner').hidden = true;
    $('view-intake').hidden = false;
  });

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

  // Debounced input validation feedback
  $('topic-input').addEventListener('input', () => {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      const val = $('topic-input').value;
      if (val.length > 500) $('topic-input').value = val.slice(0, 500);
    }, 150);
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
    const file = e.target.files?.[0];
    if (!file) {
      state.compressedFile = null;
      $('file-status').textContent = '';
      return;
    }
    state.compressedFile = await compressImageIfNeeded(file);
    const kb = Math.round((state.compressedFile?.size || 0) / 1024);
    $('file-status').textContent = `${state.compressedFile.name} (${kb} KB)`;
  });

  $('intake-form').addEventListener('submit', submitScope);

  // Graph zoom & controls
  $('btn-graph-zoom-in').addEventListener('click', () => graphRenderer.zoom(0.18));
  $('btn-graph-zoom-out').addEventListener('click', () => graphRenderer.zoom(-0.18));
  $('btn-graph-reset').addEventListener('click', () => graphRenderer.recenter());

  $('chk-free-explore').addEventListener('change', (e) => {
    state.freeExplore = e.target.checked;
  });

  $('btn-export-md').addEventListener('click', exportMarkdown);
  $('btn-export-anki').addEventListener('click', exportAnkiCsv);
  $('btn-share-roadmap').addEventListener('click', openShareModal);
  $('btn-history').addEventListener('click', openHistoryModal);
  $('btn-open-pipeline').addEventListener('click', openPipelineModal);

  $('btn-copy-share-url').addEventListener('click', async () => {
    await navigator.clipboard.writeText($('share-url-output').value);
    $('share-copy-status').textContent = t(state.uiLang, 'share.copied');
  });

  $('btn-clone-shared').addEventListener('click', async () => {
    if (!state.shareToken) return;
    const res = await apiPostJson(`/api/share/${state.shareToken}/clone`, {});
    history.replaceState({}, '', '/');
    await loadSavedRoadmap(res.roadmapId);
  });

  $('btn-tablet-graph-toggle').addEventListener('click', () => {
    $('workspace-grid').classList.toggle('is-graph-collapsed');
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

  // Modal close buttons
  for (const closeBtn of document.querySelectorAll('[data-close-modal]')) {
    closeBtn.addEventListener('click', () => {
      $(closeBtn.getAttribute('data-close-modal')).close();
    });
  }

  // Voice dictation button
  $('btn-voice-dictate').addEventListener('click', async () => {
    await voiceCtrl.dictateOnce(state.uiLang, (text) => {
      $('topic-input').value = text.slice(0, 500);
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
  });

  setTheme(state.theme);
  bindEvents();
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

  await checkPublicShareRoute();
}

init();
