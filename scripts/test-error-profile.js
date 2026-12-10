// test-error-profile.js — errorProfile counts what the page measured, not only
// what the grader found room to name.
//
//   node scripts/test-error-profile.js
//
// A diagnosis entry carries one `errorType`. On day 11 the grader spent all
// three on `needed-showing` — the mechanism, which `revealedCount` already
// stores — so `dropped_carry` never reached the profile, and the `only_halved`
// the page had computed from the question's own `slips` was discarded with it.
// Four sessions later the profile that was meant to drive the re-teach decision
// held one stale `calc-slip` and a count of `needed-showing`.
//
// The page's slip codes are deterministic: it matched the child's typed answer
// against `slips` at the moment they typed it. There was never a reason to
// trust them less than the agent's reading.
//
// Plain node, no framework, no database.

const { statsFromAttempts, mergeErrorProfile } = require('./save-grading.js');

let pass = 0, fails = 0;
function t(name, fn) {
  try { fn(); pass++; console.log('ok    ' + name); }
  catch (e) { fails++; console.log('FAIL  ' + name + '\n        ' + e.message); }
}
const eq = (a, b, msg) => {
  const A = JSON.stringify(a), B = JSON.stringify(b);
  if (A !== B) throw new Error(msg + '\n        got ' + A + '\n        want ' + B);
};
const has = (p, code, count, msg) => {
  if (!p[code]) throw new Error(msg + ' — ' + code + ' is absent; profile is ' + JSON.stringify(Object.keys(p)));
  if (p[code].count !== count) throw new Error(msg + ' — ' + code + ' counted ' + p[code].count + ', want ' + count);
};

const DAY = '10/12/2026', SID = 'day11-2026-12-07';
const merge = (prev, diagnosis, slipCodes) =>
  mergeErrorProfile(prev, diagnosis, slipCodes, DAY, SID);

/* ── the bug this exists for ──────────────────────────────────────────────── */

t('day 11: the page measured a slip the grader had no slot left to name', () => {
  // Verbatim from the real session: three revealed questions, and one slip the
  // page matched on w_1 ("29" for 58 x 5 — halved 58 instead of 580).
  const stats = statsFromAttempts({ attempts: [
    { questionId: 'w_1',  given: '29',   slipCode: 'only_halved' },
    { questionId: 'w_1',  given: '290',  correct: true },
    { questionId: 'p_5',  given: '123',  slipCode: null },
    { questionId: 'p_5',  given: '123',  slipCode: null, revealed: true },
    { questionId: 'p_8',  given: '2860', slipCode: null },
    { questionId: 'p_8',  given: '286',  slipCode: null, revealed: true },
    { questionId: 'p_10', given: '530',  slipCode: null, revealed: true },
  ]});
  const diagnosis = [
    { questionId: 'p_5',  errorType: 'needed-showing' },
    { questionId: 'p_8',  errorType: 'needed-showing' },
    { questionId: 'p_10', errorType: 'needed-showing' },
  ];
  const { errorProfile } = merge({}, diagnosis, stats.slipCodes);
  has(errorProfile, 'only_halved', 1, 'the measured slip is still discarded');
  has(errorProfile, 'needed-showing', 3, 'the grader-named mechanism stopped being counted');
});

t("a slip on a try the child later fixed is still recorded", () => {
  // w_1 above ended correct. Reading only the last try — which statsFromAttempts
  // does for its counters — would lose the mistake entirely.
  const stats = statsFromAttempts({ attempts: [
    { questionId: 'w_1', given: '29',  slipCode: 'only_halved' },
    { questionId: 'w_1', given: '290', correct: true },
  ]});
  eq(stats.slipCodes, [['w_1', 'only_halved']], 'a fixed mistake vanishes from the record');
});

/* ── counting ─────────────────────────────────────────────────────────────── */

t('the same mistake on two questions counts twice', () => {
  const { errorProfile } = merge({}, [], [['p_1', 'dropped_carry'], ['p_2', 'dropped_carry']]);
  has(errorProfile, 'dropped_carry', 2, 'two questions counted as one');
});

t('the same mistake twice on ONE question counts once', () => {
  const stats = statsFromAttempts({ attempts: [
    { questionId: 'p_1', given: '324', slipCode: 'dropped_carry' },
    { questionId: 'p_1', given: '334', slipCode: 'dropped_carry' },
  ]});
  const { errorProfile } = merge({}, [], stats.slipCodes);
  has(errorProfile, 'dropped_carry', 1, 'retrying the same mistake inflates the profile');
});

t('the grader and the page agreeing on one question counts once, not twice', () => {
  // The whole point is that naming the mechanism no longer costs the maths —
  // not that agreement should double-count.
  const { errorProfile } = merge({},
    [{ questionId: 'p_8', errorType: 'dropped_carry' }],
    [['p_8', 'dropped_carry']]);
  has(errorProfile, 'dropped_carry', 1, 'agreement is counted twice');
});

t('an earlier profile is added to, never replaced', () => {
  const prev = { 'calc-slip': { count: 1, lastSeen: '01/12/2026', lastSessionId: 'day6' } };
  const { errorProfile } = merge(prev, [], [['p_1', 'dropped_carry']]);
  has(errorProfile, 'calc-slip', 1, 'history was dropped');
  eq(errorProfile['calc-slip'].lastSessionId, 'day6', 'an untouched code had its session rewritten');
  eq(errorProfile['dropped_carry'].lastSessionId, SID, 'the new code did not record this session');
});

t('dominantErrors ranks by count, across both sources', () => {
  const { dominantErrors } = merge({},
    [{ questionId: 'p_1', errorType: 'needed-showing' }],
    [['p_2', 'dropped_carry'], ['p_3', 'dropped_carry'], ['p_4', 'dropped_carry']]);
  eq(dominantErrors, ['dropped_carry', 'needed-showing'], 'the dominant error is not the commonest one');
});

/* ── nothing to record ────────────────────────────────────────────────────── */

t('a clean session adds nothing', () => {
  const stats = statsFromAttempts({ attempts: [{ questionId: 'p_1', given: '8', correct: true }] });
  eq(stats.slipCodes, [], 'a correct answer produced a slip code');
  const { errorProfile, dominantErrors } = merge({}, [], stats.slipCodes);
  eq(errorProfile, {}, 'a clean session wrote to the profile');
  eq(dominantErrors, [], 'a clean session claimed a dominant error');
});

t('a missing attempts array and a missing diagnosis are both fine', () => {
  eq(statsFromAttempts({}).slipCodes, [], 'a session with no attempts threw');
  eq(merge(undefined, undefined, undefined).errorProfile, {}, 'absent inputs threw');
});

console.log('\n' + (fails ? fails + ' FAILED, ' : '') + pass + ' passed');
process.exitCode = fails ? 1 : 0;
