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
