// test-dashboard-breakdown.js — what the parent is told their child could not do.
//
//   node scripts/test-dashboard-breakdown.js
//
// The topic page lists, per session, the questions the child got wrong and the
// ones they only reached with help. It reads the FULL attempt record, not the
// final mark, because the interesting cases are the ones a later retry hides:
// a clue taken, an answer shown, three wrong goes before the right one. The
// classic dashboard had this list; the rebuilt one shipped without it, and a
// parent opening a topic could see a score and nothing about what went wrong.
//
// Two rules are easy to break and are what this guards:
//   * a guided question is inside the teaching and is left out of the score, so
//     counting one here contradicts the figure printed next to it;
//   * the mechanical error types ("needed-showing") are already spelled out in
//     the row's own words, so printing the code as well says it twice.
//
// It runs the dashboard's own script, so it tests the code the browser runs —
// the page's one IIFE is unwrapped to reach the functions inside it.

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const SessionShape = require('../public/session-shape.js');

const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'dashboard.html'), 'utf8');
const src = html.match(/<script>([\s\S]*)<\/script>/)[1]
  .replace(/^\s*\(function\s*\(\)\s*\{/, '')
  .replace(/\}\)\(\);\s*$/, '');

const ctx = {
  SessionShape, console,
  document: { addEventListener() {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [] },
  localStorage: { getItem: () => 'k', setItem() {} },
  location: { hash: '', pathname: '/dashboard.html' },
  fetch: () => new Promise(() => {}),
  addEventListener() {},
};
ctx.window = ctx;
vm.createContext(ctx);
vm.runInContext(src, ctx);
// The page sets this from the API; the pronoun helpers read it.
vm.runInContext('D = { child: { name: "Sam", pronouns: { subject:"he", object:"him", possessive:"his", plural:false } } };', ctx);
const { breakdown, slipText, qitem, viewProblems, problemStrip, isoDate, nextCheckText, happened } = ctx;

let pass = 0, fails = 0;
function t(name, fn) {
  try { fn(); pass++; console.log('ok    ' + name); }
  catch (e) { fails++; console.log('FAIL  ' + name + '\n        ' + e.message); }
}
const truthy = (v, msg) => { if (!v) throw new Error(msg); };

const lesson = (attempts) => ({
  kind: 'lesson',
  warmup: { items: [{ id: 'w1', ask: '2 + 2', answer: '4' }] },
  teach: { cycles: [{ concept: 'c1', conceptName: 'Columns', steps: [], q: { id: 'g1', ask: '3 × 10', answer: '30' } }] },
  practice: [{ id: 'p1', ask: '5 × 10', answer: '50' }, { id: 'p2', ask: '6 × 10', answer: '60' }],
  attempts,
});
const ok = (id, extra) => Object.assign({ questionId: id, given: 'x', correct: true, hintsUsed: 0 }, extra);
const no = (id, extra) => Object.assign({ questionId: id, given: 'x', correct: false, hintsUsed: 0 }, extra);

t('a wrong answer lands in "Could not do", with the right answer beside it', () => {
  const b = breakdown(lesson([ok('w1'), ok('g1'), ok('p1'), no('p2', { given: '66' })]));
  truthy(b.wrong.length === 1, 'expected one wrong, got ' + b.wrong.length);
  truthy(b.wrong[0].answer === '60', 'the right answer is missing from the row');
  truthy(b.wrong[0].showGiven, 'what the child actually typed should be shown');
});

t('a clue taken shows even when a retry fixed the mark', () => {
  const b = breakdown(lesson([ok('w1'), ok('g1'), ok('p1'), no('p2'), ok('p2', { hintsUsed: 1 })]));
  truthy(b.wrong.length === 0, 'it ended correct — it is not a "could not do"');
  truthy(b.nudged.length === 1, 'the help it needed has been lost');
});

t('an answer shown earlier is never buried by a later retry', () => {
  const b = breakdown(lesson([ok('w1'), ok('g1'), ok('p1'), no('p2', { revealed: true }), ok('p2')]));
  truthy(b.nudged.length === 1 && /shown/.test(b.nudged[0].how), 'a reveal must survive the retry: ' + JSON.stringify(b.nudged));
});

t('a guided question is never counted as a clean one — the score excludes it', () => {
  const b = breakdown(lesson([ok('w1'), ok('g1'), ok('p1'), ok('p2')]));
  truthy(b.clean === 3, 'expected 3 clean (w1, p1, p2), got ' + b.clean);
});

t('but a guided question they could not do is still shown, and marked as taught', () => {
  const b = breakdown(lesson([ok('w1'), no('g1'), ok('p1'), ok('p2')]));
  truthy(b.wrong.length === 1 && b.wrong[0].guided, 'a guided miss is a real thing a parent wants to see');
  truthy(/while Ollie was teaching/.test(qitem(b.wrong[0])), 'it must say the question was part of the teaching');
});

t('a mechanical error type is not printed twice', () => {
  truthy(slipText('needed-showing') === '', '"needed-showing" is already in the row wording');
  truthy(slipText(null) === '' && slipText(undefined) === '', 'a missing code must print nothing, never "null"');
});

t('a topic-specific slip code is still readable to a parent', () => {
  truthy(slipText('shift_wrong_way') === 'moved the digits the wrong way', 'known codes get real English');
  truthy(slipText('some_new_code') === 'some new code', 'an unknown code is tidied, not shown raw');
});

t('a clean session gives an empty list, so no row opens on nothing', () => {
  const b = breakdown(lesson([ok('w1'), ok('g1'), ok('p1'), ok('p2')]));
  truthy(!b.wrong.length && !b.nudged.length, 'a clean session has nothing to expand');
});

/* ── problems: a check belongs to its problem, never to the host topic ──── */

t('a revisit warm-up is never listed under this topic, wrong or right', () => {
  const s = {
    kind: 'practice',
    warmup: { items: [{ id: 'w1', ask: '1/2 of 8', answer: '4' },
                      { id: 'w2', ask: '738 ÷ 2', answer: '369', revisit: 'halve-with-carry' }] },
    practice: [{ id: 'p1', ask: '1/3 of 9', answer: '3' }],
    attempts: [ok('w1'), { questionId: 'w2', given: '319', correct: false }, { questionId: 'w2', given: '319', revealed: true }, ok('p1')],
  };
  const b = breakdown(s);
  truthy(!b.wrong.concat(b.nudged).some((r) => r.ask === '738 ÷ 2'), 'the halving check was filed under fractions');
  truthy(b.clean === 2, 'clean count includes the check: ' + b.clean);
});

const PROB = {
  id: 'halve-with-carry', name: 'Halving when a digit is odd', status: 'taught',
  topicName: 'Mental multiplication', firstSeen: '10/12/2026', analysis: 'He throws the odd one away.',
  evidence: [{ ask: '592 ÷ 4', given: ['123'], expected: '148', revealed: true, date: '10/12/2026' }],
  taught: [{ sessionId: 'day12', date: '13/12/2026', outcome: 'landed' }],
  revisits: [{ ask: '738 ÷ 2', given: ['319'], expected: '369', result: 'wrong', date: '16/12/2026' }],
  nextCheck: '2026-12-19',
};
const withProblems = (items) => vm.runInContext(
  'D.problems = ' + JSON.stringify(items) + '; D.problemsById = {};', ctx);

t('the problems page shows the analysis, what he wrote, the lesson and every check', () => {
  withProblems([PROB]);
  const h = viewProblems();
  for (const want of ['Halving when a digit is odd', 'He throws the odd one away.', '592 ÷ 4', '>123<', '>148<',
                      'Ollie showed him the answer', 'it landed first time', 'Checked since', '738 ÷ 2', '>319<'])
    truthy(h.includes(want), 'missing: ' + want);
});

t('slipped problems sort first, secure last', () => {
  withProblems([{ ...PROB, id: 'a', name: 'Secure one', status: 'secure', nextCheck: null },
                { ...PROB, id: 'b', name: 'Slipped one', status: 'slipped' },
                { ...PROB, id: 'c', name: 'Untaught one', status: 'found', nextCheck: null }]);
  const h = viewProblems();
  const at = (n) => h.indexOf(n);
  truthy(at('Slipped one') < at('Untaught one') && at('Untaught one') < at('Secure one'), 'order wrong');
});

t('no problems: an honest empty page, and no strip on the overview', () => {
  withProblems([]);
  truthy(viewProblems().includes('Nothing recorded yet'), 'empty state missing');
  truthy(problemStrip(new Date()) === '', 'an empty strip rendered on the overview');
});

t('the overview strip counts what is open and names the next check', () => {
  withProblems([PROB, { ...PROB, id: 'z', status: 'secure', nextCheck: null }]);
  const h = problemStrip(new Date(2026, 11, 16));
  truthy(h.includes('1 thing being watched') && h.includes('in 3 days') && h.includes('#/problems'), h);
});

t('a check date is read as a local day, not UTC midnight', () => {
  const d = isoDate('2026-12-19');
  truthy(d.getFullYear() === 2026 && d.getMonth() === 11 && d.getDate() === 19, 'isoDate shifted the day');
  truthy(nextCheckText({ ...PROB }, new Date(2026, 11, 19)).includes('due now'), 'due today is not due now');
});

t('a lesson that broke inside an activity says where, in words', () => {
  const s = { _stat: { clean: 7, total: 8, shown: 0, minutes: 12 },
    cycleOutcomes: [{ brokeAt: null }, { brokeAt: { id: 'a3', type: 'share', part: 'exchange-10', given: 'Throw it away' } }] };
  const h = happened(s);
  truthy(h.includes('first slipped when he chose “Throw it away” when a note wouldn’t split'), h);
  truthy(happened({ _stat: { clean: 8, total: 8, shown: 0 } }) === 'All right first time, no clues', 'plain sessions changed');
});

console.log('\n' + (fails ? fails + ' FAILED, ' : '') + pass + ' passed');
process.exitCode = fails ? 1 : 0;
