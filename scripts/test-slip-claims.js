// test-slip-claims.js — a slip may point at another question ("that is the
// answer to the last one"). The maths can be right while the POINTER is wrong,
// and the child can disprove it on screen: a real session shipped a slip
// reading "the answer to the last question" that named an answer two questions
// back. These are those sessions, the broken one and the fixed one.
//
//   node scripts/test-slip-claims.js
//
// Plain node, no framework, no database.

const { verify } = require('./verify-session.js');

let pass = 0, fails = 0;
const failed = [];
function t(name, fn) {
  try { fn(); pass++; console.log('ok    ' + name); }
  catch (e) { fails++; failed.push(name); console.log('FAIL  ' + name + '\n        ' + e.message); }
}

// The shape is the thinnest thing verify() accepts: warmup + practice, staged.
function session(practice) {
  return {
    id: 'test-1', childId: 'test', kind: 'practice',
    uiMode: { hintsMax: 1, allowReveal: true, retryPolicy: 'multi', showScore: true },
    warmup: { from: 'x', items: [{ id: 'w_1', ask: '13 × 3', answer: '39', hints: [] }] },
    practice,
    close: { line: 'done', next: 'tomorrow' },
  };
}
const claims = (s) => verify(s).errors.filter((e) => /previous question|met this answer earlier|first question/.test(e.msg));
const q = (id, ask, answer, slips) => ({ id, ask, answer, hints: [], slips });

/* ── the bug this exists for ──────────────────────────────────────────────── */

t('the real bug: "the last question" naming an answer two questions back', () => {
  // p_1 = 96, p_2 = 13, p_3 claims 96 is "the last question" — it is p_1's.
  const errs = claims(session([
    q('p_1', '24 × 4', '96'),
    q('p_2', '52 ÷ 4', '13'),
    q('p_3', '28 × 4', '112', {
      '96': { code: 'carry_over', say: 'That is the answer to the last question. Check the numbers again.' },
    }),
  ]));
  if (!errs.length) throw new Error('a false "last question" claim was not caught');
  if (!/that answer is 13/.test(errs[0].msg)) throw new Error('the error should name the real previous answer: ' + errs[0].msg);
});

t('the shipped fix passes: 13 really is the previous answer', () => {
  const errs = claims(session([
    q('p_1', '24 × 4', '96'),
    q('p_2', '52 ÷ 4', '13'),
    q('p_3', '28 × 4', '112', {
      '13': { code: 'carry_over', say: 'That is the answer to the last question. Check the numbers in this one again.' },
      '96': { code: 'misread', say: 'That is 24 × 4 from earlier. Check the first number in this question.' },
    }),
  ]));
  if (errs.length) throw new Error('a true claim was rejected: ' + errs.map((e) => e.msg).join('; '));
});

/* ── the looser backward reference ────────────────────────────────────────── */

t('"from earlier" is fine when some earlier question really had that answer', () => {
  const errs = claims(session([
    q('p_1', '24 × 4', '96'),
    q('p_2', '52 ÷ 4', '13'),
    q('p_3', '28 × 4', '112', { '96': { code: 'misread', say: 'That is 24 × 4 from earlier.' } }),
  ]));
  if (errs.length) throw new Error('a true "earlier" claim was rejected: ' + errs.map((e) => e.msg).join('; '));
});

t('"from earlier" is caught when no earlier question had that answer', () => {
  const errs = claims(session([
    q('p_1', '24 × 4', '96'),
    q('p_2', '28 × 4', '112', { '77': { code: 'misread', say: 'You did that one earlier.' } }),
  ]));
  if (!errs.length) throw new Error('an invented "earlier" claim was not caught');
});

t('the warm-up counts as an earlier question — the child did it', () => {
  // w_1 is 39, so a practice slip of 39 claiming "earlier" is TRUE.
  const errs = claims(session([
    q('p_1', '24 × 4', '96', { '39': { code: 'carry_over', say: 'That is the warm-up answer from earlier.' } }),
  ]));
  if (errs.length) throw new Error('the warm-up should count as earlier: ' + errs.map((e) => e.msg).join('; '));
});

/* ── edges ────────────────────────────────────────────────────────────────── */

t('a backward claim on the very first question is always wrong', () => {
  const s = session([q('p_1', '24 × 4', '96')]);
  s.warmup.items = [{ id: 'w_1', ask: '13 × 3', answer: '39', hints: [],
    slips: { '36': { code: 'x', say: 'That is the answer to the last question.' } } }];
  if (!claims(s).length) throw new Error('a backward claim with nothing behind it was not caught');
});

t('a slip with no backward claim is left alone', () => {
  const errs = claims(session([
    q('p_1', '24 × 4', '96', { '84': { code: 'tens_slip', say: 'Your 4 × 4 = 16 is right. Now check 20 × 4.' } }),
  ]));
  if (errs.length) throw new Error('an ordinary slip was flagged: ' + errs.map((e) => e.msg).join('; '));
});

t('a bare-string slip message is not inspected (the shape allows it)', () => {
  const errs = claims(session([
    q('p_1', '24 × 4', '96'),
    q('p_2', '28 × 4', '112', { '77': 'You did that one earlier.' }),
  ]));
  if (errs.length) throw new Error('a bare-string slip should be left alone: ' + errs.map((e) => e.msg).join('; '));
});

t('£ and decimals normalise, so a true claim is not flagged on format', () => {
  const errs = claims(session([
    q('p_1', 'A box of 4 pens costs £26. What do 4 boxes cost?', '104'),
    q('p_2', '28 × 4', '112', { '104.0': { code: 'carry_over', say: 'That is the answer to the last question.' } }),
  ]));
  if (errs.length) throw new Error('104.0 should match 104: ' + errs.map((e) => e.msg).join('; '));
});

console.log(fails ? `\n${fails} FAILED: ${failed.join(', ')}` : `\n${pass} passed`);
process.exitCode = fails ? 1 : 0;
