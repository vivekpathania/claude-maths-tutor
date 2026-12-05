// test-feedback-order.js — grading may not be saved before the card is written.
//
//   node scripts/test-feedback-order.js
//
// The `grader` agent decides whether a session needs a feedback card, but it does
// not write one: the `feedback` agent does, into the same decision file, as a later
// step. On day 8 the grader ran save-grading.js itself, at its own step, and the
// session was committed with `feedback: { items: [] }`. Nothing errored. The run
// reported success. The child would have opened their page to no note at all on the
// one question that beat them — and no one downstream could tell that apart from a
// session that legitimately needed no card.
//
// grader.md already said "do not write to MongoDB directly". The agent did not: it
// ran the sanctioned script, which the same paragraph names as the thing that
// commits its output. So the rule lives here instead, for the reason the pass/fail
// rule does (test-progression.js): a prompt can be reasoned out of a rule.
//
// Plain node, no framework, no database.

const { checkFeedbackReady } = require('./save-grading.js');

let pass = 0, fails = 0;
function t(name, fn) {
  try { fn(); pass++; console.log('ok    ' + name); }
  catch (e) { fails++; console.log('FAIL  ' + name + '\n        ' + e.message); }
}
const truthy = (v, msg) => { if (!v) throw new Error(msg); };
// fail() throws, so a refusal is a throw whose message we can read.
function refusal(fn) {
  try { fn(); return null; } catch (e) { return e.message || String(e); }
}
const card = { q: 'p_5', title: 'Times 5', body: 'Times 10, then halve.' };

/* ── the bug this exists for ──────────────────────────────────────────────── */

t('a decision needing a card cannot be saved without one', () => {
  const msg = refusal(() => checkFeedbackReady({ needsFeedback: true }, []));
  truthy(msg, 'day 8 saved again: an empty card, committed silently');
  truthy(/feedback/.test(msg), `the refusal does not say what is missing: ${msg}`);
});

t('the refusal says how to fix it, not just that it is wrong', () => {
  const msg = refusal(() => checkFeedbackReady({ needsFeedback: true }, []));
  truthy(/agent/.test(msg) && /before saving/i.test(msg),
    `a reader cannot tell what to do next: ${msg}`);
});

/* ── and the saves it must not block ──────────────────────────────────────── */

t('a card that IS written saves normally', () => {
  truthy(!refusal(() => checkFeedbackReady({ needsFeedback: true }, [card])),
    'the ordinary path is blocked');
});

t('a session that needs no card saves with none — placements, clean days', () => {
  // Day 7 was 12/12 and correctly got no card. Demanding one would be noise.
  truthy(!refusal(() => checkFeedbackReady({ needsFeedback: false }, [])),
    'a clean session is forced to invent a card');
});

t('an older decision with no needsFeedback field at all still saves', () => {
  truthy(!refusal(() => checkFeedbackReady({}, [])),
    're-saving a decision from before this flag existed is refused');
});

t('a card written anyway, with needsFeedback false, is not refused', () => {
  // The grader said no, the feedback agent wrote one regardless. Harmless: the
  // card is the child-facing thing, and it exists.
  truthy(!refusal(() => checkFeedbackReady({ needsFeedback: false }, [card])),
    'an extra card is treated as an error');
});

console.log('\n' + (fails ? fails + ' FAILED, ' : '') + pass + ' passed');
process.exitCode = fails ? 1 : 0;
