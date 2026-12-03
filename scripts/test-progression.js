// test-progression.js — the two rules that decide when a topic is finished.
//
//   node scripts/test-progression.js
//
// Both exist because the first topic to reach a check reached it having never
// shown the child a hard question. Two separate holes made that invisible:
//
//   1. The history recorded the stage the grader was sending the child to NEXT,
//      not the one the session was sat at. A level-2 practice that earned a
//      promotion was filed as sat at no level at all — and the grader is told to
//      decide from that history.
//   2. The tier was never written down anywhere that outlives the brief, so
//      "has this child ever answered a stretch question?" had no answer.
//
// The guard those two make possible: a check below `stretch` cannot produce
// `mastered`. It is enforced in code rather than in the grader's prompt for the
// same reason the pass/fail rule is — a prompt can be reasoned out of a rule.
//
// Plain node, no framework, no database.

const { checkHardInvariants, buildHistoryEntryStage } = require('./save-grading.js');

let pass = 0, fails = 0;
function t(name, fn) {
  try { fn(); pass++; console.log('ok    ' + name); }
  catch (e) { fails++; console.log('FAIL  ' + name + '\n        ' + e.message); }
}
const truthy = (v, msg) => { if (!v) throw new Error(msg); };
const eq = (got, want, what) => {
  if (got !== want) throw new Error(`${what}: expected ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);
};
// fail() throws, so a refusal is a throw whose message we can read.
function refusal(fn) {
  try { fn(); return null; } catch (e) { return e.message || String(e); }
}

const checkSession = (tier) => ({ kind: 'check', difficultyTier: tier,
                                  stage: { phase: 'check', practiceLevel: null } });

/* ── the guard: mastery needs a hard question ─────────────────────────────── */

t('a check at stretch may be passed, and the topic closes', () => {
  const r = checkHardInvariants({ checkAttempts: 0 },
    { checkOutcome: 'pass', verdict: 'mastered' }, checkSession('stretch'));
  eq(r.checkAttempts, 0, 'checkAttempts after a pass');
});

['easy', 'core'].forEach((tier) => {
  t(`a check at ${tier} cannot produce "mastered"`, () => {
    const msg = refusal(() => checkHardInvariants({ checkAttempts: 0 },
      { checkOutcome: 'pass', verdict: 'mastered' }, checkSession(tier)));
    truthy(msg, `a ${tier} check closed the topic — the child never met a hard question`);
    truthy(/stretch/.test(msg), `the refusal does not say what is wrong: ${msg}`);
  });
});

t('a retest is exempt — the placement behind it already carried stretch questions', () => {
  const r = checkHardInvariants({ checkAttempts: 0 },
    { checkOutcome: 'pass', verdict: 'mastered' },
    { kind: 'retest', difficultyTier: 'core', stage: { phase: 'retest', practiceLevel: null } });
  eq(r.checkAttempts, 0, 'a retest was blocked');
});

t('a session queued before tiers were recorded is not blocked', () => {
  // Nothing to judge: refusing here would strand every topic already in flight.
  const r = checkHardInvariants({ checkAttempts: 0 },
    { checkOutcome: 'pass', verdict: 'mastered' }, { kind: 'check', stage: {} });
  eq(r.checkAttempts, 0, 'a legacy check with no tier was blocked');
});

/* ── and the rules it must not disturb ────────────────────────────────────── */

t('a failed check still never produces "mastered", at any tier', () => {
  truthy(refusal(() => checkHardInvariants({ checkAttempts: 0 },
    { checkOutcome: 'fail', verdict: 'mastered' }, checkSession('stretch'))),
    'a failed check closed the topic');
});

t('a second consecutive fail still demands a backtrack', () => {
  const msg = refusal(() => checkHardInvariants({ checkAttempts: 1 },
    { checkOutcome: 'fail', verdict: 'partial' }, checkSession('stretch')));
  truthy(msg && /backtrackTo/.test(msg), 'the mandatory backtrack is gone');
});

t('a pass must still carry the "mastered" verdict', () => {
  truthy(refusal(() => checkHardInvariants({ checkAttempts: 0 },
    { checkOutcome: 'pass', verdict: 'partial' }, checkSession('stretch'))),
    'a passed check left the topic unmastered');
});

/* ── the history records the session, not the plan ────────────────────────── */

t('the level recorded is the one the session was SAT at', () => {
  // The real case: day 7 was a level-2 practice whose result sent him to a check.
  // It was filed as practiceLevel null, so the trend showed no level at all.
  const sat = { phase: 'practice', practiceLevel: 2 };
  const next = { phase: 'check', practiceLevel: null };
  const e = buildHistoryEntryStage(sat, next);
  eq(e.phase, 'practice', 'phase recorded');
  eq(e.practiceLevel, 2, 'level recorded');
});

t('with no session stage, it falls back to the grader\'s — older entries still work', () => {
  const e = buildHistoryEntryStage(null, { phase: 'practice', practiceLevel: 3 });
  eq(e.phase, 'practice', 'phase recorded');
});

console.log('\n' + (fails ? fails + ' FAILED, ' : '') + pass + ' passed');
process.exitCode = fails ? 1 : 0;
