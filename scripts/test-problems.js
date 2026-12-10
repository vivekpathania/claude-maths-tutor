// test-problems.js — the record of what a child found hard, and the schedule
// for checking back on it.
//
//   node scripts/test-problems.js
//
// The halving carry was found because someone read four sessions of raw wrong
// answers by hand. Nothing recorded it, nothing linked it to the lesson that
// re-taught it, and nothing would ever have checked whether that lesson stuck.
//
// Plain node, no framework, no database.

const { LADDER, addDays, validateFound, mergeProblems, dueRevisits, stampRevisits } = require('./problems.js');

let pass = 0, fails = 0;
function t(name, fn) {
  try { fn(); pass++; console.log('ok    ' + name); }
  catch (e) { fails++; console.log('FAIL  ' + name + '\n        ' + e.message); }
}
const eq = (a, b, msg) => {
  const A = JSON.stringify(a), B = JSON.stringify(b);
  if (A !== B) throw new Error(msg + '\n        got  ' + A + '\n        want ' + B);
};
const truthy = (v, msg) => { if (!v) throw new Error(msg); };

const HWC = 'halve-with-carry';
const FOUND = { id: HWC, name: 'Halving when a digit is odd', analysis: 'Drops the leftover.', questionIds: ['p_5'] };

// Day 11, as it happened: 592 ÷ 4, typed 123, then asked to be shown.
const day11 = {
  sessionId: 'day11', todayDMY: '10/12/2026', todayISO: '2026-12-10',
  topicId: 'mental-strategies-mult', topicName: 'Mental multiplication',
  questions: { p_5: { ask: '592 ÷ 4', answer: '148' }, p_1: { ask: '372 × 5', answer: '1860' } },
  attempts: [
    { questionId: 'p_1', given: '1860', correct: true },
    { questionId: 'p_5', given: '123', correct: false },
    // worst case: a reveal row carrying the shown answer must never read as typed
    { questionId: 'p_5', given: '148', correct: false, revealed: true },
  ],
};
const found = () => mergeProblems(null, { ...day11, found: [FOUND] });

/* ── recording ────────────────────────────────────────────────────────────── */

t('a problem is recorded with his real wrong answer, from the attempt record', () => {
  const p = found().items[HWC];
  eq(p.status, 'found', 'a new problem is not "found"');
  eq(p.evidence.length, 1, 'evidence count');
  eq(p.evidence[0].ask, '592 ÷ 4', 'the question text came from the session');
  eq(p.evidence[0].given, ['123'], 'his answer came from the attempts');
  eq(p.evidence[0].expected, '148', 'the right answer came from the session');
  eq(p.evidence[0].revealed, true, 'the reveal was lost');
});

t('the reveal row does not count as a second wrong answer', () => {
  eq(found().items[HWC].evidence[0].given, ['123'], 'the shown answer was recorded as something he typed');
});

t('a question he got right is never evidence, whatever the grader listed', () => {
  const p = mergeProblems(null, { ...day11, found: [{ ...FOUND, questionIds: ['p_1', 'p_5'] }] }).items[HWC];
  eq(p.evidence.map((e) => e.questionId), ['p_5'], 'a right answer was filed as a mistake');
});

t('a found problem is not scheduled — retention of something never taught means nothing', () => {
  eq(found().items[HWC].nextCheck, null, 'an untaught problem got a check date');
  eq(dueRevisits(found(), '2027-06-01'), [], 'an untaught problem came up as due');
});

/* ── teaching ─────────────────────────────────────────────────────────────── */

const taught = () => mergeProblems(found(), {
  sessionId: 'day12', todayDMY: '13/12/2026', todayISO: '2026-12-13',
  cycleOutcomes: [{ concept: HWC, outcome: 'landed' }, { concept: 'times5-halve-carry', outcome: 'landed' }],
});

t('a lesson cycle whose concept is the problem id marks it taught, first check in 3 days', () => {
  const p = taught().items[HWC];
  eq(p.status, 'taught', 'status');
  eq(p.taught, [{ sessionId: 'day12', date: '13/12/2026', outcome: 'landed' }], 'taught record');
  eq(p.nextCheck, '2026-12-16', 'first check');
});

t('a cycle on a different concept touches nothing', () => {
  truthy(!taught().items['times5-halve-carry'], 'an unrecorded concept was invented as a problem');
});

t("a mistake in the teaching lesson's own practice is evidence, not a slip", () => {
  const p = mergeProblems(found(), {
    sessionId: 'day12', todayDMY: '13/12/2026', todayISO: '2026-12-13',
    found: [{ id: HWC, questionIds: ['p_3'] }],
    questions: { p_3: { ask: '3578 ÷ 2', answer: '1789' } },
    attempts: [{ questionId: 'p_3', given: '1234', correct: false }],
    cycleOutcomes: [{ concept: HWC, outcome: 'needed-second-angle' }],
  }).items[HWC];
  eq(p.status, 'taught', 'the lesson day counted against the lesson');
  eq(p.evidence.length, 2, 'the new evidence was dropped');
});

/* ── checking back ────────────────────────────────────────────────────────── */

const check = (prev, date, result) => mergeProblems(prev, {
  sessionId: 's-' + date, todayDMY: date, todayISO: date,
  questions: { w_9: { ask: '738 ÷ 2', answer: '369' } },
  attempts: [{ questionId: 'w_9', given: result === 'clean' ? '369' : '319', correct: result === 'clean' }],
  revisits: [{ questionId: 'w_9', problemId: HWC, result }],
});

t('clean checks climb 3 → 7 → 14 → 30 days, then secure', () => {
  let p = taught();
  const days = [];
  let d = '2026-12-16';
  for (let i = 0; i < LADDER.length; i++) {
    p = check(p, d, 'clean');
    days.push(p.items[HWC].nextCheck);
    d = p.items[HWC].nextCheck || d;
  }
  eq(days, ['2026-12-23', '2027-01-06', '2027-02-05', null], 'the ladder');
  eq(p.items[HWC].status, 'secure', 'four clean checks did not make it secure');
  eq(p.items[HWC].revisits.length, 4, 'a check went unrecorded');
});

t('a helped or wrong check slips back to the bottom rung', () => {
  for (const r of ['helped', 'wrong']) {
    const p = check(check(taught(), '2026-12-16', 'clean'), '2026-12-23', r).items[HWC];
    eq([p.status, p.step, p.nextCheck, p.slipsInARow], ['slipped', 0, '2026-12-26', 1], r + ' check');
  }
});

t('slipsInARow counts consecutive slips and resets on a clean one', () => {
  let p = check(check(taught(), '2026-12-16', 'wrong'), '2026-12-19', 'wrong');
  eq(p.items[HWC].slipsInARow, 2, 'two slips in a row');
  p = check(p, '2026-12-22', 'clean');
  eq(p.items[HWC].slipsInARow, 0, 'a clean check did not reset it');
});

t('the problem coming back in ordinary work after teaching is a slip', () => {
  const p = mergeProblems(check(taught(), '2026-12-16', 'clean'), {
    sessionId: 'day15', todayDMY: '20/12/2026', todayISO: '2026-12-20',
    found: [{ id: HWC, questionIds: ['p_2'] }],
    questions: { p_2: { ask: '956 ÷ 2', answer: '478' } },
    attempts: [{ questionId: 'p_2', given: '428', correct: false }],
  }).items[HWC];
  eq([p.status, p.nextCheck], ['slipped', '2026-12-23'], 'a recurrence after teaching went unremarked');
});

t("the check's answer is kept, so the parent can see what he wrote", () => {
  const v = check(taught(), '2026-12-16', 'wrong').items[HWC].revisits[0];
  eq([v.ask, v.given, v.expected, v.result], ['738 ÷ 2', ['319'], '369', 'wrong'], 'revisit record');
});

/* ── what comes up next ───────────────────────────────────────────────────── */

t('only taught, checking and slipped problems come due, most overdue first, at most 2', () => {
  const mk = (id, status, nextCheck) => ({ id, name: id, status, nextCheck, evidence: [] });
  const P = { items: {
    a: mk('a', 'checking', '2026-12-09'), b: mk('b', 'slipped', '2026-12-01'),
    c: mk('c', 'taught', '2026-12-05'), d: mk('d', 'secure', null),
    e: mk('e', 'found', null), f: mk('f', 'checking', '2026-12-30'),
  }};
  eq(dueRevisits(P, '2026-12-10').map((r) => r.problemId), ['b', 'c'], 'due order');
  eq(dueRevisits(P, '2026-12-10', 9).map((r) => r.problemId), ['b', 'c', 'a'], 'cap removed');
});

t('a due problem carries two of his real wrong answers for the author', () => {
  const due = dueRevisits(taught(), '2026-12-16');
  eq(due[0].examples, [{ ask: '592 ÷ 4', given: '123', expected: '148' }], 'examples');
});

t('placement and lesson briefs get no checks — they stay due for the next session', () => {
  eq(stampRevisits({ phase: 'placement' }, taught(), '2026-12-20').revisits, [], 'placement got a check');
  eq(stampRevisits({ phase: 'lesson' }, taught(), '2026-12-20').revisits, [], 'a lesson got a check');
  for (const phase of ['practice', 'check', 'retest'])
    eq(stampRevisits({ phase }, taught(), '2026-12-20').revisits.length, 1, phase + ' got none');
});

/* ── safety ───────────────────────────────────────────────────────────────── */

t('the same session merged twice changes nothing', () => {
  const ctx = { ...day11, found: [FOUND] };
  eq(mergeProblems(mergeProblems(null, ctx), ctx).items, mergeProblems(null, ctx).items, 'double merge');
  const once = check(taught(), '2026-12-16', 'clean');
  eq(check(once, '2026-12-16', 'clean').items[HWC], once.items[HWC], 'double check merge');
});

t('the previous record is never mutated', () => {
  const before = taught(); const snap = JSON.stringify(before);
  check(before, '2026-12-16', 'wrong');
  eq(JSON.stringify(before), snap, 'mergeProblems mutated its input');
});

t('grader output is validated before anything is written', () => {
  const ids = ['p_1', 'p_5'];
  truthy(validateFound([FOUND], ids, []).length === 0, 'a valid entry was rejected');
  truthy(validateFound([{ ...FOUND, id: 'Halve Carry' }], ids, []).length, 'a non-slug id passed');
  truthy(validateFound([{ ...FOUND, analysis: '' }], ids, []).length, 'a new problem with no analysis passed');
  truthy(validateFound([{ id: HWC, questionIds: ['p_5'] }], ids, [HWC]).length === 0, 'an update was made to restate name and analysis');
  truthy(validateFound([{ ...FOUND, questionIds: ['p_99'] }], ids, []).length, 'an unknown question passed');
  truthy(validateFound([FOUND, FOUND], ids, []).length, 'a duplicate id passed');
});

t('addDays crosses month and year ends', () => {
  eq([addDays('2026-12-30', 3), addDays('2027-01-31', 30)], ['2027-01-02', '2027-03-02'], 'addDays');
});

/* ── a check never moves the topic it sits in ─────────────────────────────── */

const SS = require('../public/session-shape.js');
const { statsFromAttempts, mergeErrorProfile } = require('./save-grading.js');

// A fractions session with a halving check slipped into its warm-up.
const host = {
  warmup: { items: [
    { id: 'w_1', ask: '1/2 of 8', answer: '4' },
    { id: 'w_2', ask: '738 ÷ 2', answer: '369', revisit: HWC },
  ]},
  practice: [{ id: 'p_1', ask: '1/3 of 9', answer: '3' }],
  attempts: [
    { questionId: 'w_1', given: '4', correct: true },
    { questionId: 'w_2', given: '319', correct: false, slipCode: 'dropped_carry', hintsUsed: 1 },
    { questionId: 'w_2', given: '319', correct: false, revealed: true, hintsUsed: 2 },
    { questionId: 'p_1', given: '3', correct: true },
  ],
};
const withoutCheck = { ...host, warmup: { items: [host.warmup.items[0]] },
                       attempts: host.attempts.filter((a) => a.questionId !== 'w_2') };
const skip = new Set(SS.orderedQuestions(host).filter((r) => r.revisit).map((r) => r.id));

t('a revisit is not scored, but is still marked', () => {
  const rows = SS.orderedQuestions(host);
  eq(rows.map((r) => [r.id, r.section, SS.isScored(r)]),
     [['w_1', 'warmup', true], ['w_2', 'warmup', false], ['p_1', 'practice', true]],
     'scored rows');
  eq(SS.countQuestions(host), 3, 'marks[] must still cover the check');
});

t('it leaves the question budget exactly as it was', () => {
  eq(SS.countBudgetedQuestions(host), SS.countBudgetedQuestions(withoutCheck), 'budget moved');
});

t('its reveal, hints and slip stay out of the topic stats the re-teach rule reads', () => {
  const st = statsFromAttempts(host, skip), base = statsFromAttempts(withoutCheck);
  eq([st.revealedCount, st.hintsUsedTotal, st.slipCodes],
     [base.revealedCount, base.hintsUsedTotal, base.slipCodes], 'stats leaked');
  eq(mergeErrorProfile({}, [], st.slipCodes, 'd', 's').errorProfile, {}, 'dropped_carry reached the fractions profile');
});

t('without the skip it WOULD have leaked — so the test is measuring something', () => {
  const st = statsFromAttempts(host);
  eq([st.revealedCount, st.slipCodes.length], [1, 1], 'the fixture no longer exercises the leak');
});

/* ── a check that cannot be lost, or misplaced ──────────────────────────── */

const { verify } = require('./verify-session.js');
const { revisitCoverage } = require('./problems.js');
const revisitErrs = (sess) => verify(sess).errors.filter((e) => /revisit/i.test(e.msg));
const base = (over) => ({
  id: 'x', childId: 'c', kind: 'practice',
  uiMode: { hintsMax: 1, allowReveal: true, retryPolicy: 'multi', showScore: true },
  warmup: { from: 'x', items: [{ id: 'w_1', ask: '738 ÷ 2', answer: '369', hints: ['a', 'b'], revisit: HWC }] },
  practice: [{ id: 'p_1', ask: '15 × 4', answer: '60', hints: ['a', 'b'] }],
  close: { line: 'done', next: 'tomorrow' }, ...over,
});

t('a revisit in the warm-up of a practice session is fine', () => {
  eq(revisitErrs(base()), [], 'a correctly placed revisit was refused');
});

t('a revisit anywhere but the warm-up is refused', () => {
  const s = base({ warmup: { from: 'x', items: [{ id: 'w_1', ask: '2 × 3', answer: '6', hints: ['a', 'b'] }] },
                   practice: [{ id: 'p_1', ask: '738 ÷ 2', answer: '369', hints: ['a', 'b'], revisit: HWC }] });
  truthy(revisitErrs(s).length === 1, 'a practice-slot revisit passed');
});

t('a revisit in a placement or a lesson is refused', () => {
  truthy(revisitErrs(base({ kind: 'placement' })).length === 1, 'a placement carried a check');
  truthy(revisitErrs(base({ kind: 'lesson' })).length === 1, 'a lesson carried a check');
});

t('a revisit id that is not a slug is refused', () => {
  const s = base(); s.warmup.items[0].revisit = 'Halve Carry';
  truthy(revisitErrs(s).length === 1, 'a malformed revisit id passed');
});

t('a check the brief scheduled but the session forgot is caught', () => {
  const brief = { revisits: [{ problemId: HWC }, { problemId: 'remainder-dropped' }] };
  eq(revisitCoverage(base(), brief, taught()).missing, ['remainder-dropped'], 'missing');
});

t('a check on a problem nobody recorded is caught', () => {
  const s = base(); s.warmup.items[0].revisit = 'never-recorded';
  eq(revisitCoverage(s, null, taught()).unknown, ['never-recorded'], 'unknown');
  eq(revisitCoverage(base(), null, taught()).unknown, [], 'a known problem flagged as unknown');
});

console.log('\n' + (fails ? fails + ' FAILED, ' : '') + pass + ' passed');
process.exitCode = fails ? 1 : 0;
