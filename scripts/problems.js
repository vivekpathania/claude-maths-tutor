// problems.js — the record of what a child has found hard, and when to check
// back on it.
//
//   children/{id}.problems  (virtual path problems/{id}, see db.js)
//
// A problem is a real, recurring misconception — the halving carry, not a
// one-off arithmetic slip. The grader names it and writes the analysis; this
// module owns everything countable: the wrong answers, the dates, the schedule,
// every check result. All pulled from the attempt record, never trusted from an
// agent — the same split as teachingProfile.
//
// Lifecycle:
//   found     the grader recorded it. Not checked: you do not test retention
//             of something never taught.
//   taught    a graded lesson cycle had concept === this id. First check in 3 days.
//   checking  cleared at least one check, still climbing the ladder.
//   secure    cleared the last rung. Checks stop.
//   slipped   a check, or ordinary work after teaching, came back not-clean.
//             Back to the bottom rung.
//
// Pure functions, no database — the caller does the read and the write.

const LADDER = [3, 7, 14, 30];          // days to the next check, per rung
const MAX_EVIDENCE = 8;                 // most recent wrong answers kept per problem
const ACTIVE = ['taught', 'checking', 'slipped'];
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

function addDays(iso, n) {
  // UTC midnight on both ends, so a clock change never shifts the date by one.
  return new Date(Date.parse(iso + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
}

// The child's distinct wrong answers on a question, in the order typed, plus
// whether the answer had to be shown. One row per try lives in attempts[].
function wrongTriesOf(attempts, questionId) {
  const tries = (attempts || []).filter((a) => a.questionId === questionId);
  const given = [];
  for (const a of tries) {
    if (a.correct || a.revealed || a.exhausted) continue;
    const g = a.given == null ? '' : String(a.given);
    if (!given.includes(g)) given.push(g);
  }
  return {
    given,
    revealed: tries.some((a) => a.revealed),
    exhausted: tries.some((a) => a.exhausted),
  };
}

// What the grader may supply, checked before anything is written.
// knownIds: every question id in the session. existingIds: problems already on record.
function validateFound(found, knownIds, existingIds) {
  const errs = [];
  if (found === undefined || found === null) return errs;
  if (!Array.isArray(found)) return ['problems must be an array.'];
  const seen = new Set();
  found.forEach((p, i) => {
    const at = `problems[${i}]`;
    if (!p || typeof p !== 'object') { errs.push(`${at} is not an object.`); return; }
    if (!SLUG.test(p.id || ''))
      errs.push(`${at}.id "${p.id}" must be a lowercase slug like "halve-with-carry" — ` +
                `it doubles as the lesson cycle's concept, so it has to be one.`);
    if (seen.has(p.id)) errs.push(`${at}.id "${p.id}" appears twice.`);
    seen.add(p.id);
    const isNew = !existingIds.includes(p.id);
    if (isNew && !String(p.name || '').trim())
      errs.push(`${at}.name is required for a new problem — it is what the parent reads.`);
    if (p.name && String(p.name).length > 90)
      errs.push(`${at}.name is ${String(p.name).length} chars — keep it under 90.`);
    if (isNew && !String(p.analysis || '').trim())
      errs.push(`${at}.analysis is required for a new problem — what goes wrong, and why.`);
    if (p.analysis && String(p.analysis).length > 600)
      errs.push(`${at}.analysis is ${String(p.analysis).length} chars — keep it under 600.`);
    if (!Array.isArray(p.questionIds) || !p.questionIds.length)
      errs.push(`${at}.questionIds must list the question(s) that show it.`);
    else for (const q of p.questionIds)
      if (!knownIds.includes(q)) errs.push(`${at}.questionIds has "${q}", which is not in this session.`);
  });
  return errs;
}

// Climb a rung, or drop to the bottom. Mutates the item it is given.
function applyResult(item, clean, todayISO) {
  if (clean) {
    item.step = (item.step || 0) + 1;
    item.slipsInARow = 0;
    if (item.step >= LADDER.length) { item.status = 'secure'; item.nextCheck = null; }
    else { item.status = 'checking'; item.nextCheck = addDays(todayISO, LADDER[item.step]); }
  } else {
    item.status = 'slipped';
    item.step = 0;
    item.slipsInARow = (item.slipsInARow || 0) + 1;
    item.nextCheck = addDays(todayISO, LADDER[0]);
  }
}

// ctx: { sessionId, todayDMY, todayISO, topicId, topicName,
//        found:         the grader's problems[] (already validated),
//        questions:     id -> question (SessionShape.questionMap),
//        attempts:      session.attempts,
//        cycleOutcomes: from buildCycleOutcomes,
//        revisits:      [{ questionId, problemId, result: clean|helped|wrong }] }
//
// Order matters: evidence, then teaching, then checks. A mistake made in the
// very lesson that teaches a problem is evidence, not a slip — so the lesson's
// own practice half must not count against it.
function mergeProblems(prev, ctx) {
  const base = prev || {};
  const items = {};
  for (const [k, v] of Object.entries(base.items || {}))
    items[k] = { ...v, evidence: [...(v.evidence || [])], taught: [...(v.taught || [])],
                 revisits: [...(v.revisits || [])] };
  const q = ctx.questions || {};

  // 1 — what the grader found in this session's ordinary work
  for (const f of ctx.found || []) {
    const wasTaught = items[f.id] && ACTIVE.concat('secure').includes(items[f.id].status);
    const item = items[f.id] || (items[f.id] = {
      id: f.id, name: null, analysis: null,
      topicId: ctx.topicId || null, topicName: ctx.topicName || null,
      firstSeen: ctx.todayDMY, status: 'found',
      evidence: [], taught: [], revisits: [], step: 0, nextCheck: null, slipsInARow: 0,
    });
    if (f.name) item.name = String(f.name).trim();
    if (f.analysis) item.analysis = String(f.analysis).trim();
    let added = false;
    for (const qid of f.questionIds || []) {
      if (item.evidence.some((e) => e.sessionId === ctx.sessionId && e.questionId === qid)) continue;
      const w = wrongTriesOf(ctx.attempts, qid);
      if (!w.given.length && !w.revealed && !w.exhausted) continue;   // he got it: not evidence
      item.evidence.push({
        sessionId: ctx.sessionId, date: ctx.todayDMY, questionId: qid,
        ask: (q[qid] && q[qid].ask) || qid,
        expected: q[qid] && q[qid].answer != null ? String(q[qid].answer) : null,
        given: w.given, revealed: w.revealed, exhausted: w.exhausted,
      });
      added = true;
    }
    item.evidence = item.evidence.slice(-MAX_EVIDENCE);
    // Back in ordinary work after it was taught: it did not stick.
    if (added && wasTaught) applyResult(item, false, ctx.todayISO);
  }

  // 2 — a lesson cycle that taught it
  for (const c of ctx.cycleOutcomes || []) {
    const item = c.concept && items[c.concept];
    if (!item || item.taught.some((t) => t.sessionId === ctx.sessionId)) continue;
    item.taught.push({ sessionId: ctx.sessionId, date: ctx.todayDMY, outcome: c.outcome || null });
    item.status = 'taught';
    item.step = 0;
    item.slipsInARow = 0;
    item.nextCheck = addDays(ctx.todayISO, LADDER[0]);
  }

  // 3 — the checks slipped into this session
  for (const r of ctx.revisits || []) {
    const item = items[r.problemId];
    if (!item || item.revisits.some((v) => v.sessionId === ctx.sessionId && v.questionId === r.questionId)) continue;
    const w = wrongTriesOf(ctx.attempts, r.questionId);
    item.revisits.push({
      sessionId: ctx.sessionId, date: ctx.todayDMY, questionId: r.questionId,
      ask: (q[r.questionId] && q[r.questionId].ask) || r.questionId,
      expected: q[r.questionId] && q[r.questionId].answer != null ? String(q[r.questionId].answer) : null,
      given: w.given, result: r.result,
    });
    // A check on something never taught is recorded but moves nothing.
    if (item.status !== 'found') applyResult(item, r.result === 'clean', ctx.todayISO);
  }

  return { ...base, items, updatedBySession: ctx.sessionId };
}

// Which problems the next session should check. Date arithmetic, so it lives
// here and not in a prompt: the topic-level retention that a prompt was meant
// to schedule never once fired.
function dueRevisits(problems, todayISO, max) {
  const cap = max == null ? 2 : max;
  return Object.values((problems && problems.items) || {})
    .filter((p) => ACTIVE.includes(p.status) && p.nextCheck && p.nextCheck <= todayISO)
    .sort((a, b) => (a.nextCheck < b.nextCheck ? -1 : a.nextCheck > b.nextCheck ? 1 : a.id < b.id ? -1 : 1))
    .slice(0, cap)
    .map((p) => ({
      problemId: p.id,
      name: p.name,
      analysis: p.analysis,
      // two of his real wrong answers, so the author can predict the slip
      examples: (p.evidence || []).slice(-2).map((e) => ({ ask: e.ask, given: e.given[0] || null, expected: e.expected })),
    }));
}

// The brief gets its checks stamped here — from save-grading.js and
// save-brief.js both, so neither path can forget. Two kinds of session carry
// none, and their problems simply stay due for the next one:
//   placement — ten fixed questions scored in absolute bands.
//   lesson    — when a problem slips twice it is re-taught, and at that moment
//               it is also due. A warm-up check in its own re-teach lesson is
//               graded after the merge marks it taught, so a pre-lesson wrong
//               answer would knock the fresh schedule straight back to slipped.
const NO_REVISITS = ['placement', 'lesson'];
function stampRevisits(brief, problems, todayISO) {
  if (!brief) return brief;
  brief.revisits = NO_REVISITS.includes(brief.phase) ? [] : dueRevisits(problems, todayISO);
  return brief;
}

// Does a built session carry the checks its brief scheduled, and only checks on
// problems that exist? Pure, so save-session.js's refusal can be tested.
//   missing — due in the brief, absent from the session (the author forgot)
//   unknown — in the session, not on record (it would be graded and filed nowhere)
function revisitCoverage(session, brief, problems) {
  const { orderedQuestions } = require('../public/session-shape.js');
  const carried = [...new Set(orderedQuestions(session).filter((r) => r.revisit).map((r) => r.revisit))];
  const due = brief && Array.isArray(brief.revisits) ? brief.revisits.map((r) => r.problemId) : [];
  const items = (problems && problems.items) || {};
  return {
    missing: due.filter((id) => !carried.includes(id)),
    unknown: carried.filter((id) => !items[id]),
  };
}

module.exports = { LADDER, addDays, wrongTriesOf, validateFound, mergeProblems, dueRevisits, stampRevisits,
                   revisitCoverage };
