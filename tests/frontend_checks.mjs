import { computeDagLayout } from '../public/assets/js/graphRenderer.js';
import { parseSvgViewBox, sanitizeSvgAttrValue } from '../public/assets/js/diagramRenderer.js';
import { t } from '../public/assets/js/i18n.js';
import {
  buildModuleSpeechSegments,
  buildRemediationSpeechSegments,
  splitSpeechChunks,
  VoiceController,
} from '../public/assets/js/voice.js';
import {
  applyDocumentMeta,
  buildPageMeta,
  buildSharePayload,
  buildShareTargets,
  canUseWebShare,
  invokeWebShare,
  sanitizeShareUrl,
} from '../public/assets/js/share.js';
import {
  formatLatencyMs,
  formatToolLabel,
  summarizePipelineCalls,
} from '../public/assets/js/pipeline.js';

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
      'module.jumpToQuiz', 'module.prevModule', 'module.nextModuleBtn', 'module.tldr', 'module.copyCode',
      'module.listen', 'module.listenLoading', 'module.listenPause', 'module.listenResume', 'module.listenStop',
      'module.visualHint', 'module.visualParts',
      'module.quizProgress', 'module.retryLoad', 'module.retryRemediation', 'module.generatingTitle', 'module.generatingDesc', 'module.generatingWaitingGraph', 'module.generatingWaitingGraphDesc', 'history.deleted',
      'pipeline.title', 'pipeline.statusLive', 'pipeline.cacheRatio', 'pipeline.sessionCalls', 'pipeline.modelsTitle', 'pipeline.toolsTitle', 'pipeline.traceTitle', 'pipeline.emptyTrace', 'pipeline.badgeLive', 'pipeline.badgeCache', 'pipeline.rawJson',
      'share.nativeBtn', 'share.shared', 'share.quickHeading', 'share.sms', 'share.telegram', 'share.whatsapp', 'share.email', 'share.unavailable',
    ];
    for (const k of keys) {
      const en = t('en', k, { prereq: 'X', answered: 1, total: 3, title: 'Mod' });
      const fr = t('fr', k, { prereq: 'X', answered: 1, total: 3, title: 'Mod' });
      if (en === k || !en) throw new Error(`Missing EN translation for ${k}`);
      if (fr === k || !fr) throw new Error(`Missing FR translation for ${k}`);
    }
    if (t('en', 'module.tldr') !== 'The Essentials' || t('fr', 'module.tldr') !== "L'essentiel") {
      throw new Error(`Unexpected module.tldr labels: ${t('en', 'module.tldr')} / ${t('fr', 'module.tldr')}`);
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

  await (async () => {
    try {
      const states = [];
      const revoked = [];
      let playCount = 0;
      let pauseCount = 0;
      const audioStub = {
        ended: false,
        onplay: null,
        onpause: null,
        onended: null,
        onerror: null,
        async play() { playCount += 1; },
        pause() { pauseCount += 1; },
      };

      const vcAudio = new VoiceController('standard', {
        fetchTts: async () => ({ audioBlob: { size: 12 }, fallback: null }),
        createObjectUrl: () => 'blob:https://icandiscover.com/mock-audio',
        revokeObjectUrl: (url) => revoked.push(url),
        createAudio: () => audioStub,
        getSpeechSynthesis: () => null,
      });
      vcAudio.onStateChange((s) => states.push(s));

      const playPromise = vcAudio.togglePlayPause('Hello world', 'en');
      await new Promise((r) => setTimeout(r, 0));
      if (vcAudio.getPlaybackState() !== 'playing' || playCount !== 1) {
        throw new Error(`Expected playing state after speak, got ${vcAudio.getPlaybackState()}`);
      }

      await vcAudio.togglePlayPause('Hello world', 'en');
      if (vcAudio.getPlaybackState() !== 'paused' || pauseCount !== 1) {
        throw new Error(`Expected paused state after pause, got ${vcAudio.getPlaybackState()}`);
      }

      await vcAudio.togglePlayPause('Hello world', 'en');
      if (vcAudio.getPlaybackState() !== 'playing' || playCount !== 2) {
        throw new Error(`Expected resumed playing state, got ${vcAudio.getPlaybackState()}`);
      }

      vcAudio.stop();
      await playPromise;
      if (vcAudio.getPlaybackState() !== 'idle' || revoked.length !== 1) {
        throw new Error(`Expected idle + revoked blob URL on stop, got ${vcAudio.getPlaybackState()}`);
      }

      if (states.join(',') !== 'loading,playing,paused,playing,idle') {
        throw new Error(`Unexpected state transitions: ${states.join(',')}`);
      }

      // Verify full-module speech script includes all steps, diagram & takeaways in French
      const frSegments = buildModuleSpeechSegments(
        { title: 'Chiffrement symétrique', objective: 'Comprendre AES' },
        {
          summary: 'Une même clé chiffre et déchiffre.',
          explanationSteps: [
            { title: 'Clé secrète', body: 'Les deux parties partagent la clé avant l’échange.' },
            { title: 'Algorithme AES', body: 'AES utilise des blocs de 128 bits.' },
          ],
          analogy: 'Comme un cadenas dont deux amis ont le double.',
          diagram: {
            type: 'flowchart',
            title: 'Flux AES',
            caption: 'Du texte clair au texte chiffré.',
            nodes: [
              { id: 'n1', label: 'Texte clair', description: 'Message initial' },
              { id: 'n2', label: 'Texte chiffré', description: 'Données protégées' },
            ],
            edges: [{ from: 'n1', to: 'n2', label: 'chiffre' }],
            fallbackNodes: [],
          },
          keyTakeaways: ['Clé unique', 'Très rapide', 'Attention à l’échange de clé'],
        },
        'fr',
        320
      );
      const joinedFr = frSegments.join(' ');
      if (
        frSegments.length < 2
        || !frSegments.every((seg) => seg.length <= 320)
        || !joinedFr.includes('Algorithme AES')
        || !joinedFr.includes('128 bits')
        || !joinedFr.includes('cadenas')
        || !joinedFr.includes('Texte chiffré')
        || !joinedFr.includes('Attention à l’échange de clé')
        || joinedFr.includes('Step 1')
      ) {
        throw new Error(`Unexpected French module segments: ${JSON.stringify(frSegments)}`);
      }

      const remSegments = buildRemediationSpeechSegments(
        { title: 'Renfort AES' },
        { explanation: 'La clé reste secrète.', newAnalogy: 'Comme un coffre.' },
        'fr'
      );
      if (remSegments.length !== 1 || !remSegments[0].includes('Nouvelle analogie')) {
        throw new Error(`Unexpected remediation segments: ${JSON.stringify(remSegments)}`);
      }

      // Verify multi-segment sequential playback & prefetching
      const fetchedTexts = [];
      const createdAudios = [];
      const vcMulti = new VoiceController('standard', {
        fetchTts: async ({ text }) => {
          fetchedTexts.push(text);
          return { audioBlob: { size: text.length }, fallback: null };
        },
        createObjectUrl: (b) => `blob:https://icandiscover.com/${b.size}`,
        revokeObjectUrl: () => {},
        createAudio: () => {
          const stub = {
            ended: false,
            onplay: null,
            onpause: null,
            onended: null,
            onerror: null,
            async play() {},
            pause() {},
          };
          createdAudios.push(stub);
          return stub;
        },
        getSpeechSynthesis: () => null,
      });

      const segOne = 'Segment un détaillé. '.repeat(60).trim();
      const segTwo = 'Segment deux détaillé. '.repeat(60).trim();
      const multiPromise = vcMulti.speak([segOne, segTwo], 'fr');
      await new Promise((r) => setTimeout(r, 10));
      if (createdAudios.length !== 1 || fetchedTexts.length !== 2) {
        throw new Error(`Expected 1 playing audio + 1 prefetched segment, got audios=${createdAudios.length}, fetched=${fetchedTexts.length}`);
      }
      createdAudios[0].onended();
      await new Promise((r) => setTimeout(r, 10));
      if (createdAudios.length !== 2) {
        throw new Error(`Expected second segment to auto-advance, got audios=${createdAudios.length}`);
      }
      createdAudios[1].onended();
      await multiPromise;
      if (vcMulti.getPlaybackState() !== 'idle') {
        throw new Error(`Expected idle after all segments end, got ${vcMulti.getPlaybackState()}`);
      }

      if (splitSpeechChunks('A. B. C.', 5).length < 1) {
        throw new Error('splitSpeechChunks sanity check failed');
      }

      // Verify Web Speech fallback + pause/resume/cancel
      let synthSpoke = 0;
      let synthPaused = 0;
      let synthResumed = 0;
      let synthCancelled = 0;
      const synthStub = {
        speak() { synthSpoke += 1; },
        pause() { synthPaused += 1; },
        resume() { synthResumed += 1; },
        cancel() { synthCancelled += 1; },
      };
      const vcSpeech = new VoiceController('standard', {
        fetchTts: async () => { throw new Error('CSP or network error'); },
        getSpeechSynthesis: () => synthStub,
        createUtterance: (text) => ({ text, lang: '' }),
      });

      await vcSpeech.togglePlayPause('Bonjour module', 'fr');
      if (vcSpeech.getPlaybackState() !== 'playing' || synthSpoke !== 1) {
        throw new Error('Expected Web Speech fallback to start playing');
      }
      await vcSpeech.togglePlayPause('Bonjour module', 'fr');
      if (vcSpeech.getPlaybackState() !== 'paused' || synthPaused !== 1) {
        throw new Error('Expected Web Speech pause');
      }
      await vcSpeech.togglePlayPause('Bonjour module', 'fr');
      if (vcSpeech.getPlaybackState() !== 'playing' || synthResumed !== 1) {
        throw new Error('Expected Web Speech resume');
      }
      vcSpeech.stop();
      if (vcSpeech.getPlaybackState() !== 'idle' || synthCancelled < 2) {
        throw new Error('Expected Web Speech cancel & idle on stop');
      }

      // Verify AbortController cancels loading without falling back to Web Speech
      let fallbackTriggered = false;
      const vcAbort = new VoiceController('standard', {
        fetchTts: (_body, { signal }) => new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => {
            const err = new Error('Aborted');
            err.name = 'AbortError';
            reject(err);
          });
        }),
        getSpeechSynthesis: () => ({
          speak() { fallbackTriggered = true; },
          cancel() {},
        }),
        createUtterance: (text) => ({ text }),
      });

      const pendingSpeak = vcAbort.speak('Cancel me', 'en');
      vcAbort.stop();
      await pendingSpeak;
      if (vcAbort.getPlaybackState() !== 'idle' || fallbackTriggered) {
        throw new Error('Expected AbortError stop during loading not to trigger Web Speech fallback');
      }

      results.push({ name: 'VoiceController handles audio/speech play, pause, resume, stop & abort cancellation', pass: true });
    } catch (err) {
      results.push({ name: 'VoiceController handles audio/speech play, pause, resume, stop & abort cancellation', pass: false, error: err?.message || String(err) });
    }
  })();

  check('pipeline.js summarizes session telemetry, latency, and tool labels', () => {
    const summary = summarizePipelineCalls([
      {
        endpoint: '/api/scope',
        cacheHit: true,
        latencyMs: 12,
      },
      {
        endpoint: '/api/module',
        cacheHit: false,
        latencyMs: 1450,
        usage: { promptTokens: 800, cachedTokens: 200, outputTokens: 500, thoughtTokens: 120 },
      },
    ]);
    if (
      summary.totalCalls !== 2
      || summary.liveCalls !== 1
      || summary.cachedCalls !== 1
      || summary.avgLatencyMs !== 731
      || summary.totalPromptTokens !== 800
      || summary.totalThoughtTokens !== 120
      || summary.totalOutputTokens !== 500
    ) {
      throw new Error(`Unexpected pipeline summary: ${JSON.stringify(summary)}`);
    }
    if (formatLatencyMs(45) !== '45 ms' || formatLatencyMs(1450) !== '1.45 s') {
      throw new Error('Unexpected formatLatencyMs output');
    }
    if (formatToolLabel('google_search') !== 'Google Search' || formatToolLabel('code_execution') !== 'Code Execution') {
      throw new Error('Unexpected formatToolLabel output');
    }
  });

  return results;
}
