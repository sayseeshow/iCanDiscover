import { computeDagLayout } from '../public/assets/js/graphRenderer.js';
import { parseSvgViewBox, sanitizeSvgAttrValue } from '../public/assets/js/diagramRenderer.js';
import { t } from '../public/assets/js/i18n.js';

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
      'intake.emptyError', 'intake.fileTooLarge', 'intake.fileInvalidType', 'intake.recentHeading',
      'how.step1Title', 'how.step2Title', 'how.step3Title',
      'ws.newTopic', 'ws.showGraph', 'ws.hideGraph', 'ws.moduleStepper', 'ws.streamingInit', 'ws.streamingGraph', 'ws.streamingGraphDrafting', 'ws.streamingModule', 'ws.completedTitle', 'ws.exportedMd', 'ws.exportedAnki',
      'graph.generatingTitle', 'graph.generatingDesc', 'graph.generatingStep1', 'graph.generatingStep2', 'graph.generatingStep3', 'graph.lockedReason', 'graph.jumpPrereq', 'lab.emptyHint', 'lab.generating', 'lab.focusPrefix', 'lab.hide',
      'module.jumpToQuiz', 'module.prevModule', 'module.nextModuleBtn', 'module.copyCode',
      'module.visualHint', 'module.visualParts',
      'module.quizProgress', 'module.retryLoad', 'module.retryRemediation', 'module.generatingTitle', 'module.generatingDesc', 'module.generatingWaitingGraph', 'module.generatingWaitingGraphDesc', 'history.deleted',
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

  return results;
}
