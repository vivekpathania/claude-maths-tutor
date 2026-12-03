// test-check-slips.js — a check session's slips are silent on purpose.
//
//   node scripts/test-check-slips.js
//
// A check or retest offers no help: no clues, no reveal. Its slips still carry a
// `code`, so the attempt records WHICH mistake was made, but `say` is "" because a
// coaching line during an assessment teaches — and then the assessment is measuring
// the coaching.
//
// verify-session.js had no exception for that. It had never needed one: every
// session built in the system's first months was a lesson or a practice, and the
// first check ever generated was rejected on all 47 of its slips, hours before a
// child was due to sit it.
//
// The exception must stay narrow. Wherever help IS offered, a slip with no words is
// a slip that does nothing, and that rule is the one keeping coaching in the
// sessions that want it.
//
// Plain node, no framework, no database.

const { verify } = require('./verify-session.js');

let pass = 0, fails = 0;
function t(name, fn) {
  try { fn(); pass++; console.log('ok    ' + name); }
  catch (e) { fails++; console.log('FAIL  ' + name + '\n        ' + e.message); }
}
const truthy = (v, msg) => { if (!v) throw new Error(msg); };

// uiMode is what decides it, never `kind` — uiMode is what the child's page obeys.
const CHECK    = { hintsMax: 0, allowReveal: false, retryPolicy: 'multi', showScore: true };
const PRACTICE = { hintsMax: 1, allowReveal: true,  retryPolicy: 'multi', showScore: true };

function session(uiMode, slips) {
  return {
    id: 'test-1', childId: 'test', kind: uiMode === CHECK ? 'check' : 'practice',
    uiMode,
    warmup: { from: 'x', items: [{ id: 'w_1', ask: '15 × 4', answer: '60', hints: [] }] },
    practice: [{ id: 'p_1', ask: '74 × 4', answer: '296', hints: [], slips }],
    close: { line: 'done', next: 'tomorrow' },
  };
}
const noSay = (s) => verify(s).errors.filter((e) => /has no "say" text/.test(e.msg));
const coaching = (s) => verify(s).warnings.filter((e) => /would coach during a check/.test(e.msg));

/* ── the bug this exists for ──────────────────────────────────────────────── */

t('a check may carry silent slips — code kept, nothing shown', () => {
  const errs = noSay(session(CHECK, {
    '284': { code: 'carry_dropped', say: '' },
    '295': { code: 'off_by_one', say: '' },
  }));
  truthy(errs.length === 0,
    'the first check ever built is rejected on its own documented shape: ' +
    errs.map((e) => e.msg).join('; '));
});

/* ── and the rule it must not weaken ──────────────────────────────────────── */

t('a practice session still may NOT — a wordless slip there does nothing', () => {
  const errs = noSay(session(PRACTICE, { '284': { code: 'carry_dropped', say: '' } }));
  truthy(errs.length === 1, 'a practice slip with no words is now allowed through');
});

t('a code alone is not the exemption — every slip has a code', () => {
  // The first fix proposed was "allow it whenever the slip has a code", which would
  // have switched the rule off everywhere, this practice session included.
  const errs = noSay(session(PRACTICE, {
    '284': { code: 'carry_dropped', say: '' },
    '295': { code: 'off_by_one', say: '' },
  }));
  truthy(errs.length === 2, 'coded slips skip the check regardless of the session');
});

t('half a check is not a check: clues off but reveal on still needs words', () => {
  const half = { hintsMax: 0, allowReveal: true, retryPolicy: 'multi', showScore: true };
  truthy(noSay(session(half, { '284': { code: 'carry_dropped', say: '' } })).length === 1,
    'a session that still shows the answer is treated as offering no help');
});

/* ── the mirror: words during an assessment are coaching ──────────────────── */

t('a check whose slip DOES speak is flagged, as a warning not a block', () => {
  const s = session(CHECK, { '284': { code: 'carry_dropped', say: 'You dropped the carry.' } });
  truthy(coaching(s).length === 1, 'a check can coach the child mid-assessment, unremarked');
  truthy(noSay(s).length === 0, 'flagged twice over');
});

t('and the same words in a practice session are exactly right', () => {
  const s = session(PRACTICE, { '284': { code: 'carry_dropped', say: 'You dropped the carry.' } });
  truthy(coaching(s).length === 0, 'ordinary coaching is reported as a problem');
  truthy(noSay(s).length === 0, 'a slip with words is reported as having none');
});

console.log('\n' + (fails ? fails + ' FAILED, ' : '') + pass + ' passed');
process.exitCode = fails ? 1 : 0;
