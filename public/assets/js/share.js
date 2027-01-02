const SAFE_HTTP_URL_RE = /^https?:\/\/[^\s]+$/i;

export function sanitizeShareUrl(rawUrl) {
  const url = String(rawUrl || '').trim();
  return SAFE_HTTP_URL_RE.test(url) ? url : '';
}

export function buildSharePayload({ title = '', topic = '', url = '', lang = 'en' } = {}) {
  const cleanUrl = sanitizeShareUrl(url);
  const label = String(title || topic || 'Skill Graph').trim();
  const isFr = String(lang || '').toLowerCase().startsWith('fr');
  const shareTitle = `${label} — iCanDiscover`;
  const shareText = isFr
    ? `Découvre ce Skill Graph sur iCanDiscover : ${label}`
    : `Check out this Skill Graph on iCanDiscover: ${label}`;

  return {
    title: shareTitle,
    text: shareText,
    url: cleanUrl,
  };
}

export function canUseWebShare(payload, nav = globalThis.navigator) {
  if (!nav || typeof nav.share !== 'function') return false;
  const cleanUrl = sanitizeShareUrl(payload?.url);
  if (!cleanUrl) return false;
  if (typeof nav.canShare === 'function') {
    try {
      return Boolean(nav.canShare({
        title: String(payload?.title || ''),
        text: String(payload?.text || ''),
        url: cleanUrl,
      }));
    } catch {
      return false;
    }
  }
  return true;
}

export async function invokeWebShare(payload, nav = globalThis.navigator) {
  const cleanUrl = sanitizeShareUrl(payload?.url);
  if (!canUseWebShare({ ...payload, url: cleanUrl }, nav)) {
    return { status: 'unsupported' };
  }
  try {
    await nav.share({
      title: String(payload?.title || 'iCanDiscover'),
      text: String(payload?.text || ''),
      url: cleanUrl,
    });
    return { status: 'shared' };
  } catch (err) {
    if (err && err.name === 'AbortError') {
      return { status: 'cancelled' };
    }
    return { status: 'error', error: err };
  }
}

export function buildShareTargets({ title = '', text = '', url = '' } = {}) {
  const cleanUrl = sanitizeShareUrl(url);
  if (!cleanUrl) {
    return { sms: '', telegram: '', whatsapp: '', email: '' };
  }
  const cleanText = String(text || title || '').trim();
  const combined = cleanText ? `${cleanText}\n${cleanUrl}` : cleanUrl;
  const subject = String(title || 'iCanDiscover Skill Graph').trim();

  return {
    sms: `sms:?body=${encodeURIComponent(combined)}`,
    telegram: `https://t.me/share/url?url=${encodeURIComponent(cleanUrl)}&text=${encodeURIComponent(cleanText)}`,
    whatsapp: `https://wa.me/?text=${encodeURIComponent(combined)}`,
    email: `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(combined)}`,
  };
}

function truncateMeta(text, maxLen) {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  if (s.length <= maxLen) return s;
  const slice = s.slice(0, Math.max(1, maxLen - 1)).trimEnd();
  const lastSpace = slice.lastIndexOf(' ');
  return `${lastSpace >= Math.floor(maxLen * 0.55) ? slice.slice(0, lastSpace) : slice}…`;
}

export function buildPageMeta({
  view = 'home',
  lang = 'en',
  origin = 'https://icandiscover.com',
  roadmapTitle = '',
  moduleTitle = '',
  moduleObjective = '',
  shareToken = '',
  moduleId = '',
  stepCount = 0,
  estimatedMinutes = 0,
  assetTag = 'v20270108b',
} = {}) {
  const cleanOrigin = sanitizeShareUrl(origin) ? String(origin).replace(/\/+$/, '') : 'https://icandiscover.com';
  const isFr = String(lang || '').toLowerCase().startsWith('fr');
  const locale = isFr ? 'fr_FR' : 'en_US';
  const image = `${cleanOrigin}/assets/${assetTag}/og-image.png`;

  if (view === 'home' || !roadmapTitle) {
    const title = isFr
      ? 'iCanDiscover — Moteur d’apprentissage visuel par Skill Graph'
      : 'iCanDiscover — Adaptive Skill Graph Learning Engine';
    const description = isFr
      ? 'Transformez n’importe quel sujet, photo, PDF, article ou vidéo en un Skill Graph illustré avec modules sourcés, schémas interactifs et quiz adaptatifs.'
      : 'Turn any topic, photo, PDF, article, or video into an illustrated Skill Graph with grounded modules, interactive diagrams, and adaptive quizzes.';
    const imageAlt = isFr
      ? 'Aperçu interactif du Skill Graph iCanDiscover : étapes d’apprentissage visuelles, schémas SVG cliquables et quiz adaptatifs.'
      : 'iCanDiscover interactive Skill Graph preview showing visual learning steps, clickable SVG diagrams, and adaptive quick checks.';
    return {
      title,
      description,
      url: `${cleanOrigin}/`,
      type: 'website',
      locale,
      image,
      imageAlt,
    };
  }

  const rm = truncateMeta(roadmapTitle, 80);
  const mod = truncateMeta(moduleTitle, 65);
  const obj = truncateMeta(moduleObjective, 125);
  const cleanToken = String(shareToken || '').replace(/[^A-Za-z0-9]/g, '');
  let pageUrl = cleanToken ? `${cleanOrigin}/share/${encodeURIComponent(cleanToken)}` : `${cleanOrigin}/`;
  if (cleanToken && moduleId) {
    pageUrl += `?m=${encodeURIComponent(moduleId)}`;
  }

  const timingEn = stepCount > 0
    ? (estimatedMinutes > 0 ? `${stepCount} visual steps (~${estimatedMinutes} min)` : `${stepCount} visual steps`)
    : 'interactive visual steps';
  const timingFr = stepCount > 0
    ? (estimatedMinutes > 0 ? `${stepCount} étapes visuelles (~${estimatedMinutes} min)` : `${stepCount} étapes visuelles`)
    : 'étapes visuelles interactives';

  if (mod) {
    const title = truncateMeta(`${mod} — ${rm} | iCanDiscover`, 96);
    const description = isFr
      ? truncateMeta(`${obj || `Module « ${mod} »`} · Parcours « ${rm} » sur iCanDiscover (${timingFr}).`, 190)
      : truncateMeta(`${obj || `Module "${mod}"`} · Step in "${rm}" on iCanDiscover (${timingEn}).`, 190);
    const imageAlt = isFr
      ? truncateMeta(`${mod} — Module interactif du parcours « ${rm} » sur iCanDiscover.`, 160)
      : truncateMeta(`${mod} — Interactive module from "${rm}" on iCanDiscover.`, 160);
    return {
      title,
      description,
      url: pageUrl,
      type: cleanToken ? 'article' : 'website',
      locale,
      image,
      imageAlt,
    };
  }

  const title = truncateMeta(`${rm} — iCanDiscover`, 90);
  const description = isFr
    ? truncateMeta(`Découvre le Skill Graph « ${rm} » sur iCanDiscover : ${timingFr} avec schémas SVG cliquables et quiz adaptatifs.`, 190)
    : truncateMeta(`Explore the "${rm}" Skill Graph on iCanDiscover: ${timingEn} with clickable SVG diagrams and adaptive quick checks.`, 190);
  const imageAlt = isFr
    ? truncateMeta(`Skill Graph iCanDiscover : ${rm} (${timingFr}).`, 160)
    : truncateMeta(`iCanDiscover Skill Graph for "${rm}" (${timingEn}).`, 160);

  return {
    title,
    description,
    url: pageUrl,
    type: cleanToken ? 'article' : 'website',
    locale,
    image,
    imageAlt,
  };
}

export function applyDocumentMeta(meta, doc = globalThis.document) {
  if (!doc || !meta) return;
  if (meta.title) doc.title = meta.title;

  const setMeta = (selector, attr, val) => {
    if (!val) return;
    const el = doc.querySelector(selector);
    if (el) el.setAttribute(attr, String(val));
  };

  setMeta('meta[name="description"]', 'content', meta.description);
  setMeta('meta[name="twitter:title"]', 'content', meta.title);
  setMeta('meta[name="twitter:description"]', 'content', meta.description);
  setMeta('meta[name="twitter:image"]', 'content', meta.image);
  setMeta('meta[name="twitter:image:alt"]', 'content', meta.imageAlt);

  setMeta('meta[property="og:type"]', 'content', meta.type);
  setMeta('meta[property="og:locale"]', 'content', meta.locale);
  setMeta('meta[property="og:url"]', 'content', meta.url);
  setMeta('meta[property="og:title"]', 'content', meta.title);
  setMeta('meta[property="og:description"]', 'content', meta.description);
  setMeta('meta[property="og:image"]', 'content', meta.image);
  setMeta('meta[property="og:image:secure_url"]', 'content', meta.image);
  setMeta('meta[property="og:image:alt"]', 'content', meta.imageAlt);

  setMeta('link[rel="canonical"]', 'href', meta.url);
}

