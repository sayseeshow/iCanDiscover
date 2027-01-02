import { computeDagLayout } from '../public/assets/js/graphRenderer.js';
import { parseSvgViewBox, sanitizeSvgAttrValue } from '../public/assets/js/diagramRenderer.js';
import { t } from '../public/assets/js/i18n.js';
import {
  applyDocumentMeta,
  buildPageMeta,
  buildSharePayload,
  buildShareTargets,
  canUseWebShare,
  invokeWebShare,
  sanitizeShareUrl,
} from '../public/assets/js/share.js';

export async function runTests() {
  const results = [];

  function check(name, fn) {
    try {
      fn();
      results.push({ name, pass: true });
    } catch (err) {
      results.push({ name, pass: false, error: err?.message || String(err) });
    }
  }

  check('computeDagLayout handles desktop branching & remediation sub-layer', () => {
    const mods = [
      { id: 'm1', title: 'Intro', dependsOn: [], status: 'mastered' },
      { id: 'm2', title: 'Core', dependsOn: ['m1'], status: 'needs_remediation' },
      { id: 'rem_1', title: 'Reinforce Core', dependsOn: ['m1'], isRemediation: true, parentModuleId: 'm2', status: 'available' },
      { id: 'm3', title: 'Mastery', dependsOn: ['m2'], status: 'locked' },
    ];
    const layout = computeDagLayout(mods, false);
    if (layout.positions.size !== 4) throw new Error(`Expected 4 positions, got ${layout.positions.size}`);
    const pM1 = layout.positions.get('m1');
    const pRem = layout.positions.get('rem_1');
    const pM2 = layout.positions.get('m2');
    if (!(pM1.x < pRem.x && pRem.x < pM2.x)) {
      throw new Error(`Expected remediation column between m1 and m2: ${pM1.x}, ${pRem.x}, ${pM2.x}`);
    }
  });

  check('computeDagLayout switches to vertical layers on mobile', () => {
    const mods = [
      { id: 'm1', title: 'A', dependsOn: [] },
      { id: 'm2', title: 'B', dependsOn: ['m1'] },
    ];
    const layout = computeDagLayout(mods, true);
    const p1 = layout.positions.get('m1');
    const p2 = layout.positions.get('m2');
    if (!(p1.y < p2.y)) throw new Error('Expected vertical stacking on mobile');
  });

  check('i18n EN and FR resolve new UX keys without raw key fallback', () => {
    const keys = [
      'intake.emptyError', 'intake.fileTooLarge', 'intake.fileInvalidType', 'intake.recentHeading', 'intake.resumeCard',
      'how.step1Title', 'how.step2Title', 'how.step3Title',
      'ws.newTopic', 'ws.showGraph', 'ws.hideGraph', 'ws.moduleStepper', 'ws.streamingInit', 'ws.streamingGraph', 'ws.streamingGraphDrafting', 'ws.streamingModule', 'ws.completedTitle', 'ws.exportedMd', 'ws.exportedAnki',
      'graph.generatingTitle', 'graph.generatingDesc', 'graph.generatingStep1', 'graph.generatingStep2', 'graph.generatingStep3', 'graph.lockedReason', 'graph.jumpPrereq', 'lab.emptyHint', 'lab.generating', 'lab.focusPrefix', 'lab.hide',
      'module.jumpToQuiz', 'module.prevModule', 'module.nextModuleBtn', 'module.copyCode',
      'module.visualHint', 'module.visualParts',
      'module.quizProgress', 'module.retryLoad', 'module.retryRemediation', 'module.generatingTitle', 'module.generatingDesc', 'module.generatingWaitingGraph', 'module.generatingWaitingGraphDesc', 'history.deleted',
      'share.nativeBtn', 'share.shared', 'share.quickHeading', 'share.sms', 'share.telegram', 'share.whatsapp', 'share.email', 'share.unavailable',
    ];
    for (const k of keys) {
      const en = t('en', k, { prereq: 'X', answered: 1, total: 3, title: 'Mod' });
      const fr = t('fr', k, { prereq: 'X', answered: 1, total: 3, title: 'Mod' });
      if (en === k || !en) throw new Error(`Missing EN translation for ${k}`);
      if (fr === k || !fr) throw new Error(`Missing FR translation for ${k}`);
    }
  });

  check('parseSvgViewBox and sanitizeSvgAttrValue handle visual_svg security & theme colors', () => {
    const vb = parseSvgViewBox('0 0 720 420');
    if (vb.width !== 720 || vb.height !== 420) throw new Error('Unexpected viewBox dimensions');
    const fallbackVb = parseSvgViewBox('invalid');
    if (fallbackVb.width !== 720 || fallbackVb.height !== 420) throw new Error('Expected default viewBox fallback');

    if (sanitizeSvgAttrValue('fill', 'javascript:alert(1)', 'rect') !== null) {
      throw new Error('Expected javascript: attribute value to be rejected');
    }
    if (sanitizeSvgAttrValue('fill', 'url(https://evil.example/x.svg#a)', 'rect') !== null) {
      throw new Error('Expected external url(...) to be rejected');
    }
    const localUrl = sanitizeSvgAttrValue('marker-end', 'url(#arrow)', 'path', { idPrefix: 'vsvg-1-' });
    if (localUrl !== 'url(#vsvg-1-arrow)') {
      throw new Error(`Expected prefixed local url(#), got ${localUrl}`);
    }
    const adaptedStroke = sanitizeSvgAttrValue('stroke', '#000000', 'line', { adaptThemeColors: true });
    if (adaptedStroke !== 'var(--text-primary)') {
      throw new Error(`Expected dark stroke normalization, got ${adaptedStroke}`);
    }
  });

  await (async () => {
    try {
      if (sanitizeShareUrl('javascript:alert(1)') !== '') {
        throw new Error('Expected unsafe URL scheme to be rejected');
      }
      const payload = buildSharePayload({
        title: 'Quantum Mechanics',
        url: 'https://icandiscover.com/share/abc123?m=m2',
        lang: 'fr',
      });
      if (!payload.url.startsWith('https://icandiscover.com/share/abc123')) {
        throw new Error(`Unexpected share URL: ${payload.url}`);
      }
      if (!payload.text.includes('Quantum Mechanics')) {
        throw new Error('Expected share text to contain roadmap title');
      }
      const targets = buildShareTargets(payload);
      if (!targets.sms.startsWith('sms:?body=')) {
        throw new Error(`Unexpected sms target: ${targets.sms}`);
      }
      if (!targets.telegram.startsWith('https://t.me/share/url?url=')) {
        throw new Error(`Unexpected telegram target: ${targets.telegram}`);
      }
      if (!targets.whatsapp.startsWith('https://wa.me/?text=')) {
        throw new Error(`Unexpected whatsapp target: ${targets.whatsapp}`);
      }
      if (!targets.email.startsWith('mailto:?subject=')) {
        throw new Error(`Unexpected email target: ${targets.email}`);
      }
      if (canUseWebShare(payload, {}) !== false) {
        throw new Error('Expected canUseWebShare to return false without navigator.share');
      }
      let sharedCalled = false;
      const okNav = {
        canShare: () => true,
        share: async () => { sharedCalled = true; },
      };
      const okRes = await invokeWebShare(payload, okNav);
      if (!sharedCalled || okRes.status !== 'shared') {
        throw new Error(`Expected shared status, got ${okRes.status}`);
      }
      const cancelNav = {
        share: async () => {
          const err = new Error('User cancelled');
          err.name = 'AbortError';
          throw err;
        },
      };
      const cancelRes = await invokeWebShare(payload, cancelNav);
      if (cancelRes.status !== 'cancelled') {
        throw new Error(`Expected cancelled status on AbortError, got ${cancelRes.status}`);
      }

      const homeFrMeta = buildPageMeta({ view: 'home', lang: 'fr', origin: 'https://icandiscover.com' });
      if (homeFrMeta.locale !== 'fr_FR' || !homeFrMeta.image.endsWith('/og-image.png')) {
        throw new Error(`Unexpected homeFrMeta: ${JSON.stringify(homeFrMeta)}`);
      }
      const shareModMeta = buildPageMeta({
        view: 'share',
        lang: 'fr',
        origin: 'https://icandiscover.com',
        roadmapTitle: 'Physique Quantique',
        moduleTitle: 'Superposition',
        moduleObjective: 'Comprendre les états superposés',
        shareToken: 'abc123',
        moduleId: 'mod_2',
        stepCount: 4,
        estimatedMinutes: 30,
      });
      if (
        shareModMeta.type !== 'article'
        || !shareModMeta.title.includes('Superposition')
        || !shareModMeta.url.endsWith('/share/abc123?m=mod_2')
      ) {
        throw new Error(`Unexpected shareModMeta: ${JSON.stringify(shareModMeta)}`);
      }
      const attrs = new Map();
      const fakeDoc = {
        title: '',
        querySelector: (sel) => ({
          setAttribute: (k, v) => attrs.set(`${sel}:${k}`, v),
        }),
      };
      applyDocumentMeta(shareModMeta, fakeDoc);
      if (fakeDoc.title !== shareModMeta.title || attrs.get('meta[property="og:url"]:content') !== shareModMeta.url) {
        throw new Error('applyDocumentMeta failed to update fake document meta tags');
      }

      results.push({ name: 'share.js Web Share API wrapper, messaging targets & social meta builder work safely', pass: true });
    } catch (err) {
      results.push({ name: 'share.js Web Share API wrapper and messaging targets work safely', pass: false, error: err?.message || String(err) });
    }
  })();

  return results;
}
