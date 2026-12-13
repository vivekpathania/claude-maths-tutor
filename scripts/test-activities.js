// test-activities.js — the checks verify-session.js runs on every lesson `do`.
// Each failure here is a lesson that would have told a right answer it was wrong,
// asked for an answer that isn't a whole number, or could never be finished.
const A = require('../public/activities.js');

let pass = 0, fails = 0;
function t(name, fn) {
  try { fn(); pass++; console.log('ok    ' + name); }
  catch (e) { fails++; console.log('FAIL  ' + name + '\n        ' + e.message); }
}
const errs = (spec) => A.validate(spec).map((e) => e.msg);
const clean = (spec) => { const e = errs(spec); if (e.length) throw new Error(e.join(' | ')); };
const refused = (spec, re) => { const e = errs(spec); if (!e.some((m) => re.test(m))) throw new Error('not refused: ' + JSON.stringify(e)); };

// the halving part from the prototype the parent approved, as data
const OLLIE = { id: 'a1', type: 'choose', commit: true, prompt: 'Is Ollie right?', big: '438 ÷ 2 = 214',
  options: [{ label: 'Yes', reply: 'Let’s check.' }, { label: 'No', reply: 'Let’s find out.' }, { label: 'Not sure', reply: 'Check it.' }] };
const GUESS = { id: 'a2', type: 'choose', prompt: 'Half of 438 is…',
  options: [{ label: 'less than 200', reply: 'Half of 400 is 200…' }, { label: 'more than 200', right: true, reply: 'Yes.' }] };
const SHARE = { id: 'a3', type: 'share', amount: 438, groups: ['Sam', 'Ria'], prompt: 'Share £438 fairly' };
const SPLIT = { id: 'a4', type: 'split', number: 574, parts: [500, 70, 4], op: 'halve',
  replies: { 70: { 30: '30 + 30 is only 60 — that’s Ollie’s mistake!' } } };
const TYPE = { id: 'a5', type: 'type', prompt: 'Half of 756?', answer: 378, nudge: 'Split it: 700 + 50 + 6.',
  show: '350 + 25 + 3 = 378.', wrong: { 323: 'That’s halving each digit.' } };

t('the approved halving part passes, every type', () => { [OLLIE, GUESS, SHARE, SPLIT, TYPE].forEach(clean); });

t('a split whose parts do not add up is refused', () => refused({ ...SPLIT, parts: [500, 60, 4] }, /add to 564/));
t('a split part with a fractional result is refused', () => refused({ ...SPLIT, number: 575, parts: [500, 70, 5] }, /2\.5/));
t('a split reply keyed on the right answer is refused', () => refused({ ...SPLIT, replies: { 70: { 35: 'no' } } }, /equals the answer/));
t('a split reply naming a part that is not there is refused', () => refused({ ...SPLIT, replies: { 80: { 30: 'x' } } }, /not one of the parts/));
t('times/divide need a whole-number `by`', () => {
  refused({ ...SPLIT, op: 'times' }, /needs a whole-number `by`/);
  clean({ ...SPLIT, op: 'times', by: 5 });
});

t('a type reply keyed on the answer is refused', () => refused({ ...TYPE, wrong: { 378: 'no' } }, /equals the answer/));
t('a type with no worked answer is refused', () => { const x = { ...TYPE }; delete x.show; refused(x, /show/); });

t('two right options without commit are refused', () =>
  refused({ ...GUESS, options: GUESS.options.map((o) => ({ ...o, right: true })) }, /exactly one right/));
t('a commit choice cannot also mark an option right', () =>
  refused({ ...OLLIE, options: [{ ...OLLIE.options[0], right: true }, OLLIE.options[1]] }, /cannot also mark/));
t('every option needs a reply', () => refused({ ...GUESS, options: [{ label: 'a' }, { label: 'b', right: true, reply: 'x' }] }, /no reply/));

t('a share that cannot divide evenly needs remainder:true', () => {
  refused({ ...SHARE, amount: 437 }, /leaves 1 over/);
  clean({ ...SHARE, amount: 437, remainder: true });
});
t('a share too big to tap through is refused', () => refused({ ...SHARE, amount: 9998 }, /under 30/));
t('a share works out what each gets', () => {
  const r = A.shareResult(SHARE);
  if (r.each !== 219 || r.left !== 0) throw new Error(JSON.stringify(r));
  const q = A.shareResult({ ...SHARE, amount: 437, groups: ['a', 'b', 'c'] });
  if (q.each !== 145 || q.left !== 2) throw new Error(JSON.stringify(q));
});

t('ids must be short lowercase', () => refused({ ...TYPE, id: 'Step 1' }, /short lowercase id/));
t('an unknown type is refused', () => refused({ id: 'x', type: 'drag' }, /unknown activity type/));

/* ── grading: activities are teaching, never this topic's score ────────── */

const SS = require('../public/session-shape.js');
const { statsFromAttempts, buildCycleOutcomes } = require('./save-grading.js');
const lesson = (withActs) => ({
  kind: 'lesson', warmup: { items: [] },
  teach: { cycles: [{ concept: 'halve-with-carry', conceptName: 'x',
    steps: withActs ? [{ ollie: 'o', do: OLLIE }, { ollie: 'o', do: SHARE }, { big: 'b', ollie: 'o' }] : [{ big: 'b', ollie: 'o' }],
    q: { id: 'g1', ask: 'Half of 574?', answer: '287', hints: ['a', 'b'] } }] },
  practice: [{ id: 'p_1', ask: '58 × 5', answer: '290', hints: ['a', 'b'] }],
});
const beatRows = [
  { questionId: 'a1', beat: true, part: 'pick', given: 'Yes', correct: null },
  { questionId: 'a3', beat: true, part: 'exchange-10', given: 'Throw it away', correct: false, hintsUsed: 3, revealed: true },
  { questionId: 'a3', beat: true, part: 'exchange-10', given: 'Swap it for £1 coins', correct: true },
  { questionId: 'a3', beat: true, part: 'each', given: '219', correct: true },
];
const work = [{ questionId: 'g1', given: '287', correct: true }, { questionId: 'p_1', given: '290', correct: true }];

t('activities are not question rows: same count with or without them', () => {
  const a = SS.orderedQuestions(lesson(true)).length, b = SS.orderedQuestions(lesson(false)).length;
  if (a !== b) throw new Error(a + ' vs ' + b);
});

t('an activity reveal or hint never reaches the topic counters', () => {
  const s = lesson(true);
  const skip = new Set(SS.activities(s).map((x) => x.spec.id));
  const st = statsFromAttempts({ attempts: [...beatRows, ...work] }, skip);
  if (st.revealedCount !== 0 || st.hintsUsedTotal !== 0) throw new Error(JSON.stringify(st));
});

t('the cycle records each activity and the first place it broke', () => {
  const s = { ...lesson(true), attempts: [...beatRows, ...work] };
  const resolved = SS.orderedQuestions(s).map((r) => ({ row: r, id: r.id, mark: 'correct' }));
  const [c] = buildCycleOutcomes(s, resolved);
  if (c.outcome !== 'landed') throw new Error('guided outcome moved: ' + c.outcome);
  if (c.beats.length !== 2 || !c.beats[0].firstTry || c.beats[1].firstTry) throw new Error(JSON.stringify(c.beats));
  if (!c.brokeAt || c.brokeAt.part !== 'exchange-10' || c.brokeAt.given !== 'Throw it away') throw new Error(JSON.stringify(c.brokeAt));
});

t('a lesson with no activities records no beats at all', () => {
  const s = { ...lesson(false), attempts: work };
  const [c] = buildCycleOutcomes(s, SS.orderedQuestions(s).map((r) => ({ row: r, id: r.id, mark: 'correct' })));
  if ('beats' in c || 'brokeAt' in c) throw new Error('old lessons gained fields');
});

/* ── verify-session: what blocks a lesson from being queued ─────────────── */

const { verify } = require('./verify-session.js');
const actErrs = (sess) => verify(sess).errors.filter((e) => /\.do|activit|Activit/.test(e.where + e.msg));

t('a lesson with valid activities passes the session check', () => {
  const e = actErrs(lesson(true)); if (e.length) throw new Error(JSON.stringify(e));
});
t('an invalid activity blocks the session', () => {
  const s = lesson(true); s.teach.cycles[0].steps[1].do = { ...SPLIT, id: 'a3', parts: [500, 60, 4] };
  if (!actErrs(s).some((e) => /add to 564/.test(e.msg))) throw new Error('not blocked');
});
t('two activities with one id, or an activity sharing a question id, block it', () => {
  const s = lesson(true); s.teach.cycles[0].steps[1].do = { ...SHARE, id: 'a1' };
  if (!actErrs(s).some((e) => /Duplicate activity id/.test(e.msg))) throw new Error('duplicate not blocked');
  const s2 = lesson(true); s2.teach.cycles[0].steps[1].do = { ...SHARE, id: 'p_1' };
  if (!actErrs(s2).some((e) => /also a question id/.test(e.msg))) throw new Error('collision not blocked');
});
t('an activity inside a second angle blocks it', () => {
  const s = lesson(true); s.teach.cycles[0].secondAngle = { steps: [{ ollie: 'o', do: { ...TYPE, id: 'a9' } }] };
  if (!actErrs(s).some((e) => /secondAngle step cannot carry/.test(e.msg))) throw new Error('not blocked');
});
t('a part with nothing to do is a warning, not a block', () => {
  const w = verify(lesson(false)).warnings.filter((x) => /No activity in this part/.test(x.msg));
  if (w.length !== 1) throw new Error('warning missing');
});

console.log('\n' + (fails ? fails + ' FAILED, ' : '') + pass + ' passed');
process.exitCode = fails ? 1 : 0;
