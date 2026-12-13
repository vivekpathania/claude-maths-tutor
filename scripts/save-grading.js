// save-grading.js — commit the grader agent's decision for one session.
//
//   node save-grading.js <grading-decision.json>
//
// Reads the grader agent's output (see grading/example.json) and does four
// writes, in order:
//   1. sessions/{sessionId}   — marks[] applied (full replace, must come first)
//   2. feedback/{sessionId}   — feedback items embedded; status → "graded"
//   3. topicStatus/{childId}  — the topic's verdict/stage/history/errorProfile merged
//   4. brief/{childId}        — the session brief for the next session, or null
//
// This script does NOT write the next session's question content — that is
// built separately by the teacher/author agent from the brief, verified, then
// queued with save-session.js. Grading and building are two different gates.
//
// Run on your real Mac.

const fs = require("fs");
const path = require("path");
const { getDoc, setDoc, assertReachable, close } = require("./db");
const { SESSION_MINUTES } = require("./session-minutes");

const VALID_VERDICTS = ["unassessed", "weak", "partial", "known", "mastered"];
const PHASES         = ["placement", "lesson", "practice", "check", "retest"];
const VALID_PHASES   = [...PHASES, "mastered"]; // topicStatus.stage can also be "mastered" (closed)

// Throws rather than exiting, so the rules below can be tested without spawning a
// process. The CLI entry at the bottom catches it and prints exactly what it always
// printed. `fail` still never returns, so every caller's control flow is unchanged.
class SaveRefused extends Error {}
function fail(msg) {
  throw new SaveRefused(msg);
}

const { countQuestions, orderedQuestions, normalizeTeach, isScored, questionMap, activities } = require("../public/session-shape.js");
const { validateFound, mergeProblems, stampRevisits } = require("./problems.js");

// A mark is either the string or a { id, mark } object — read it the same way
// everywhere. Comparing the raw entry to "correct" counted every keyed mark as wrong.
const markOf = (m) => (m && typeof m === "object") ? m.mark : m;
const countCorrect = (marks) => marks.filter((m) => markOf(m) === "correct").length;

// marks[] may arrive two ways:
//   keyed  — [{ id, mark }]   the contract. Order cannot drift from meaning.
//   legacy — ["correct", ...] positional, accepted only for decision files
//            written before keyed marks existed.
//
// The positional form is why this had to change: it joined marks[i] to
// orderedQuestions()[i], so a session carrying several guided questions
// shifted every later mark by one and mislabelled it "helped" — wrong
// cleanScore, wrong advance decision, no error anywhere.
function resolveMarks(g, session) {
  const rows = orderedQuestions(session);
  const ids = rows.map((r) => r.id);

  if (!Array.isArray(g.marks) || !g.marks.length)
    fail("marks is required and must be a non-empty array.");

  const keyed = typeof g.marks[0] === "object" && g.marks[0] !== null;
  if (!keyed) {
    if (g.marks.length !== rows.length)
      fail(`marks has ${g.marks.length} entries but the session has ${rows.length} questions.`);
    return rows.map((r, i) => ({ id: r.id, mark: g.marks[i], row: r }));
  }

  const byId = new Map();
  for (const m of g.marks) {
    if (!m || !m.id) fail("every keyed mark needs an \"id\".");
    if (!ids.includes(m.id))
      fail(`marks has id "${m.id}", which is not a question in this session.\n` +
           `  Session questions: ${ids.join(", ")}`);
    if (byId.has(m.id)) fail(`marks has id "${m.id}" twice.`);
    byId.set(m.id, m.mark);
  }
  const missing = ids.filter((id) => !byId.has(id));
  if (missing.length)
    fail(`marks is missing ${missing.length} question(s): ${missing.join(", ")}`);

  return rows.map((r) => ({ id: r.id, mark: byId.get(r.id), row: r }));
}

// "Clean" = right on the very first try with zero hints opened and no
// reveal/exhaust — i.e. genuinely unaided. A question answered correctly only
// after a wrong try, or after peeking a hint, is NOT clean (it's "helped").
// This is the mastery signal, computed deterministically from the page's own
// attempt record rather than trusted from the agent. hintsUsed on a first try
// can only be hints the child chose to open before answering (the ladder's
// auto-hint fires on the 2nd wrong try, never the 1st).
function cleanByQuestionId(session) {
  const firstTry = new Map(); // questionId -> its earliest recorded try
  for (const a of session.attempts || []) {
    if (!firstTry.has(a.questionId)) firstTry.set(a.questionId, a);
  }
  const clean = new Map();
  for (const [id, t] of firstTry) {
    clean.set(id, !!(t && t.correct && !t.hintsUsed && !t.revealed && !t.exhausted));
  }
  return clean;
}

// One record per teaching cycle: what was taught, and how it landed.
//
// Derived from the attempt record, never authored by the grader — the same
// discipline as quality[]. A guided question sits immediately after the
// explanation it tests, so its result IS the measurement of that explanation.
// The concept slug is what makes this readable months later: without it the
// history says "cycle 2 failed again", with it it says "digit-times-column
// needed a second angle three lessons running".
function buildCycleOutcomes(session, resolved) {
  const teach = normalizeTeach(session);
  if (!teach) return [];

  const triesById = new Map();
  for (const a of session.attempts || []) {
    if (!triesById.has(a.questionId)) triesById.set(a.questionId, []);
    triesById.get(a.questionId).push(a);
  }

  const out = [];
  teach.cycles.forEach((c, ci) => {
    if (!c.q) return;
    const row = resolved.find((r) => r.row.guided && r.row.cycleIndex === ci);
    const id = (row && row.id) || c.q.id;
    const tries = triesById.get(id) || [];
    const last = tries[tries.length - 1] || null;
    const first = tries[0] || null;

    const revealed = tries.some((a) => a.revealed);
    const exhausted = tries.some((a) => a.exhausted);
    const secondAngleShown = tries.some((a) => a.secondAngleShown);
    const hintsUsed = last ? (last.hintsUsed || 0) : 0;
    const firstTry = !!(first && first.correct && !first.hintsUsed && !revealed && !exhausted);
    const endedRight = (row && row.mark === "correct") || !!(last && last.correct);

    let outcome;
    if (revealed || exhausted || !endedRight) outcome = "not-landed";
    else if (secondAngleShown)                outcome = "needed-second-angle";
    else if (firstTry)                        outcome = "landed";
    else                                      outcome = "landed-after-hint";

    const beats = beatsOf(session, ci);
    out.push({
      cycleIndex: ci,
      concept: c.concept || null,
      conceptName: c.conceptName || null,
      questionId: id,
      firstTry, tries: last ? (last.tries || tries.length) : 0, hintsUsed,
      secondAngleShown, revealed, exhausted,
      slipCodes: tries.map((a) => a.slipCode).filter(Boolean),
      secTaken: tries.reduce((a, b) => a + (b.msTaken || 0), 0)
        ? Math.round(tries.reduce((a, b) => a + (b.msTaken || 0), 0) / 1000)
        : null,
      outcome,
      // what he did in the teaching itself, and the first place it went wrong —
      // `outcome` stays the guided question's, so every reader of it is unchanged
      ...(beats.length ? { beats, brokeAt: beats.find((b) => b.brokeAt)?.brokeAt || null } : {}),
    });
  });
  return out;
}

// One entry per activity in this cycle, from its rows (docs/activities.md).
// A part counts as right first time when its first row was not wrong; a commit
// choice (correct: null) is a view, never a mistake.
function beatsOf(session, ci) {
  return activities(session).filter((a) => a.cycleIndex === ci).map(({ spec }) => {
    const rows = (session.attempts || []).filter((a) => a.questionId === spec.id);
    const firstByPart = new Map();
    for (const r of rows) if (!firstByPart.has(r.part)) firstByPart.set(r.part, r);
    const slipped = [...firstByPart.values()].find((r) => r.correct === false);
    return {
      id: spec.id, type: spec.type, reached: rows.length > 0,
      firstTry: rows.length > 0 && !slipped,
      given: rows.length ? rows[0].given : null,
      brokeAt: slipped ? { id: spec.id, type: spec.type, part: slipped.part ?? null, given: slipped.given } : null,
    };
  });
}

// Today in THIS machine's time zone, not UTC. `toISOString()` is always UTC, so
// between midnight and 05:30 in India it still said yesterday — and that date went
// into lastDate, confirmedOn and every history entry.
const pad2 = (n) => String(n).padStart(2, "0");
function todayParts() { const d = new Date(); return [d.getFullYear(), pad2(d.getMonth() + 1), pad2(d.getDate())]; }
const todayDMY = () => { const [y, m, d] = todayParts(); return `${d}/${m}/${y}`; };   // 01/11/2026
const todayISO = () => todayParts().join("-");                                          // 2026-11-01

// Deterministic per-session stats, computed from the session's OWN attempts[]
// rather than trusted from the agent — removes a whole class of hand-counting
// mistakes. One row per questionId, taken from its LAST try.
//
// `skip` holds question ids that are not about this topic — the revisit checks
// slipped into the warm-up (scripts/problems.js). A reveal on a halving check in
// a fractions session must not land in the fractions revealedCount: the
// re-teach rule reads that number.
function statsFromAttempts(session, skip) {
  const out = skip || new Set();
  const attempts = (session.attempts || []).filter((a) => !out.has(a.questionId));
  const byQ = new Map();
  for (const a of attempts) byQ.set(a.questionId, a); // later tries overwrite earlier
  let hintsUsedTotal = 0, revealedCount = 0, exhaustedCount = 0;
  for (const a of byQ.values()) {
    hintsUsedTotal += a.hintsUsed || 0;
    if (a.revealed) revealedCount++;
    if (a.exhausted) exhaustedCount++;
  }
  // The page's own reading of WHICH mistake was made, matched against the
  // question's `slips`. It sits on the try that earned it — often an early try
  // the child later fixed — so scan every attempt, not just the last one.
  const slipCodes = [];
  const seenSlip = new Set();
  for (const a of attempts) {
    if (!a.slipCode) continue;
    const key = a.questionId + "\u0000" + a.slipCode;
    if (seenSlip.has(key)) continue;      // one mistake per question counts once
    seenSlip.add(key);
    slipCodes.push([a.questionId, a.slipCode]);
  }
  return { hintsUsedTotal, revealedCount, exhaustedCount, answered: byQ.size, slipCodes };
}

// errorProfile, from BOTH sources: what the grader named, and what the page
// measured. Pure, so it can be tested without a database.
//
// Only the grader's `diagnosis` used to reach here, and a diagnosis entry holds
// one errorType. On day 11 all three went to `needed-showing` — the mechanism,
// which `revealedCount` already records — so the one slot that could have said
// `dropped_carry` was spent on a number stored elsewhere, and the `only_halved`
// the page had already measured was thrown away. Both sources now count, once
// per question per code, so naming the mechanism no longer costs the maths.
function mergeErrorProfile(prevProfile, diagnosis, slipCodes, today, sessionId) {
  const errorProfile = { ...(prevProfile || {}) };
  const errorCounts = {};
  const seen = new Set();
  const bump = (questionId, code) => {
    if (!code) return;
    const key = (questionId || "") + "\u0000" + code;
    if (seen.has(key)) return;
    seen.add(key);
    errorCounts[code] = (errorCounts[code] || 0) + 1;
    const p = errorProfile[code] || { count: 0, lastSeen: null, lastSessionId: null };
    errorProfile[code] = { count: p.count + 1, lastSeen: today, lastSessionId: sessionId };
  };
  for (const d of (Array.isArray(diagnosis) ? diagnosis : [])) bump(d.questionId, d.errorType);
  for (const [questionId, code] of (slipCodes || [])) bump(questionId, code);
  const dominantErrors = Object.entries(errorCounts)
    .sort((a, b) => b[1] - a[1]).map(([code]) => code);
  return { errorProfile, dominantErrors };
}

// The teaching profile — how this child learns, so the teacher agent can
// adapt instead of writing every lesson the same way.
//
// The agent supplies judgment (the dimensions and the prose note). The script
// owns everything countable: `measured` and `concepts` are derived here from
// the attempt record, and an agent that tries to supply them is rejected
// rather than quietly trusted.
const PROFILE_DIMENSIONS = {
  cycleSize:          ["short", "medium", "long"],
  visualReliance:     ["high", "mixed", "low"],
  secondAngleNeed:    ["rare", "sometimes", "often"],
  pace:               ["fast", "steady", "deliberate"],
  persistence:        ["keeps-going", "mixed", "gives-up-fast"],
  wordProblemComfort: ["low", "mixed", "good"],
  entryStyle:         ["needs-definition-first", "learns-from-example", "mixed"],
};
const CYCLE_SHAPED = ["cycleSize", "visualReliance", "secondAngleNeed", "entryStyle"];

function validateTeachingProfile(p, sessionKind) {
  if (p === undefined || p === null) {
    if (sessionKind === "lesson")
      fail("teachingProfile is required after a lesson session — it is how the tutor\n" +
           "  learns this child. Include at least a \"note\".");
    return;
  }
  if (typeof p !== "object") fail("teachingProfile must be an object.");
  if (p.measured) fail("teachingProfile.measured is computed from the attempt record — do not author it.");
  if (p.concepts) fail("teachingProfile.concepts is computed from the cycle outcomes — do not author it.");

  const dims = p.dimensions || {};
  for (const [k, v] of Object.entries(dims)) {
    if (!PROFILE_DIMENSIONS[k])
      fail(`teachingProfile.dimensions."${k}" is not a known dimension.\n` +
           `  Known: ${Object.keys(PROFILE_DIMENSIONS).join(", ")}`);
    if (!PROFILE_DIMENSIONS[k].includes(v))
      fail(`teachingProfile.dimensions.${k} = "${v}" is not valid.\n` +
           `  Allowed: ${PROFILE_DIMENSIONS[k].join(" | ")}`);
    // Nothing observed cycle shape outside a lesson, so a value there would
    // be a guess dressed up as a measurement.
    if (sessionKind !== "lesson" && CYCLE_SHAPED.includes(k))
      fail(`teachingProfile.dimensions.${k} can only be set after a lesson session ` +
           `(this was a ${sessionKind || "non-lesson"}).`);
  }
  if (sessionKind === "lesson" && (!p.note || !String(p.note).trim()))
    fail("teachingProfile.note is required after a lesson session.");
  if (p.note && String(p.note).length > 600)
    fail(`teachingProfile.note is ${String(p.note).length} chars — keep it under 600.`);
}

// Merge the agent's judgment with the script's measurements. Only the keys
// the agent supplied are replaced; everything else carries forward.
function mergeTeachingProfile(prev, p, cycleOutcomes, session, sessionId, today) {
  const base = prev || {};
  const cyc = cycleOutcomes || [];

  const concepts = { ...(base.concepts || {}) };
  for (const c of cyc) {
    if (!c.concept) continue;          // legacy cycle — counted in the session, not the pattern
    const e = concepts[c.concept] || { taught: 0, landedFirstTry: 0, neededSecondAngle: 0 };
    concepts[c.concept] = {
      taught: e.taught + 1,
      landedFirstTry: e.landedFirstTry + (c.outcome === "landed" ? 1 : 0),
      neededSecondAngle: e.neededSecondAngle + (c.secondAngleShown ? 1 : 0),
      conceptName: c.conceptName || e.conceptName || null,
      lastSeen: today, lastOutcome: c.outcome,
    };
  }

  const secs = cyc.map((c) => c.secTaken).filter((n) => typeof n === "number");
  const median = (xs) => {
    if (!xs.length) return null;
    const s = [...xs].sort((a, b) => a - b);
    return s[Math.floor(s.length / 2)];
  };
  const measured = cyc.length ? {
    guidedFirstTryRate: Math.round((cyc.filter((c) => c.firstTry).length / cyc.length) * 100) / 100,
    secondAngleRate:    Math.round((cyc.filter((c) => c.secondAngleShown).length / cyc.length) * 100) / 100,
    medianTriesOnGuided: median(cyc.map((c) => c.tries || 0)),
    medianSecPerGuided:  median(secs),
  } : (base.measured || null);

  const note = p && p.note ? String(p.note) : (base.note || null);
  const history = p && p.note
    ? [...(base.history || []), { date: today, sessionId, note: String(p.note) }].slice(-5)
    : (base.history || []);

  return {
    updatedAt: today, updatedBySession: sessionId,
    lessonsObserved: (base.lessonsObserved || 0) + (cyc.length ? 1 : 0),
    dimensions: { ...(base.dimensions || {}), ...((p && p.dimensions) || {}) },
    measured, concepts, note, history,
  };
}

function validateBrief(b, topicId) {
  if (!b) return; // null brief is valid — e.g. all topics mastered
  if (!b.topicId || !b.topicName) fail("brief.topicId and brief.topicName are required.");
  if (!PHASES.includes(b.phase)) fail(`brief.phase must be one of: ${PHASES.join(", ")} (got "${b.phase}")`);
  if (b.phase === "practice" && typeof b.practiceLevel !== "number")
    fail("brief.practiceLevel is required (a number) when brief.phase is \"practice\".");
  const u = b.uiMode;
  if (!u) fail("brief.uiMode is required.");
  if (typeof u.hintsMax !== "number" || u.hintsMax < 0) fail("brief.uiMode.hintsMax must be a number >= 0.");
  if (typeof u.allowReveal !== "boolean") fail("brief.uiMode.allowReveal must be a boolean.");
  if (typeof u.showScore !== "boolean") fail("brief.uiMode.showScore must be a boolean.");
  if (!["multi", "oneShot"].includes(u.retryPolicy)) fail('brief.uiMode.retryPolicy must be "multi" or "oneShot".');
  if (!b.ageStageContext || typeof b.ageStageContext.age !== "number")
    fail("brief.ageStageContext.age is required.");
  // The grader's own session-size judgment call (see grader.md "Session
  // size") — required so it can never silently fall back to a hardcoded count.
  if (!Number.isInteger(b.questionCount) || b.questionCount <= 0)
    fail("brief.questionCount must be a positive whole number — the grader's session-size decision.");
  if (!SESSION_MINUTES.includes(b.sessionMinutes))
    fail(`brief.sessionMinutes must be one of ${SESSION_MINUTES.join(", ")} (got ${b.sessionMinutes}).`);
}

// Pure — no I/O, no writes. Called BEFORE any database write so a bad file
// fails closed instead of partially landing (marks/feedback already written,
// then rejected on the topicStatus step — that was the bug this guards).
// Which stage a history entry records. `sat` is the session's own stage, `next` is
// where the grader has decided to send the child — recording the second as the first
// is the bug this exists to name. Falls back to `next` only for entries written
// before sessions carried a stage.
function buildHistoryEntryStage(sat, next) {
  return {
    phase: sat ? sat.phase : (next ? next.phase : null),
    practiceLevel: sat ? (sat.practiceLevel ?? null) : null,
  };
}

function checkHardInvariants(prev, g, session) {
  let checkAttempts = prev.checkAttempts || 0;
  let backtrackTo = null;

  if (g.checkOutcome === "pass") {
    if (g.verdict !== "mastered") fail(`checkOutcome is "pass" — verdict must be "mastered" (got "${g.verdict}").`);
    // Mastered means the child can do the HARD end of this topic unaided. A check
    // sat at "easy" or "core" has not shown that, however clean the score: it closes
    // the topic on the half the child found comfortable. This is enforced here, not
    // left to the grader's prompt, for the same reason the pass/fail rule above is —
    // a prompt can be reasoned out of a rule and a script cannot.
    //
    // A retest is exempt: it confirms a `known` verdict earned on a placement, and
    // every placement carries three stretch questions of its own.
    const tier = session && typeof session.difficultyTier === "string" ? session.difficultyTier : null;
    if (session && session.kind === "check" && tier && tier !== "stretch")
      fail(`This check was built at "${tier}" tier, so passing it cannot mean "mastered" — ` +
           "the child has not answered a stretch question on this topic unaided.\n" +
           "  Do not mark it failed to get around this — the child did nothing wrong.\n" +
           "  Queue a stretch check instead, and grade this one once they have sat it.");
    checkAttempts = 0;
  } else if (g.checkOutcome === "fail") {
    if (g.verdict === "mastered") fail('checkOutcome is "fail" — verdict cannot be "mastered".');
    checkAttempts += 1;
    if (checkAttempts >= 2) {
      if (!g.backtrackTo) fail("checkAttempts has reached 2 — g.backtrackTo (the prerequisite topic id) is required.");
      backtrackTo = g.backtrackTo;
    }
  }
  return { checkAttempts, backtrackTo };
}

async function mergeTopicStatus(childId, sessionId, g, verdict, checkAttempts, backtrackTo) {
  const existing = (await getDoc(`topicStatus/${childId}`)) || {};
  const topics = existing.topics || {};
  const prev = topics[g.topicId] || { checkAttempts: 0, errorProfile: {}, sessionHistory: [] };
  const today = todayDMY();

  // ── Deterministic session stats + errorProfile merge ────────────────────
  const correct = countCorrect(g.marks);
  const total = g.marks.length;
  const stats = g._sessionStats || {}; // injected by main() after reading the session doc

  const { errorProfile, dominantErrors } =
    mergeErrorProfile(prev.errorProfile, g.diagnosis, stats.slipCodes, today, sessionId);

  // ── On known/mastered scored by a placement session specifically ────────
  const isPlacementGrade = g._sessionKind === "placement";
  const isCheckGrade = g._sessionKind === "check" || g._sessionKind === "retest";

  // Both numbers are over UNAIDED questions only, not just clean. A
  // completion/mastery pair that silently changed meaning between a lesson
  // and a practice session would be worse than either definition on its own.
  // Falls back to the whole session for grades with no guided split recorded.
  const histTotal = typeof g._unaidedTotal === "number" ? g._unaidedTotal : total;
  const histScore = typeof g._unaidedCorrect === "number" ? g._unaidedCorrect : correct;
  const cyc = g._cycleOutcomes || [];

  const historyEntry = {
    sessionId, date: today, kind: g._sessionKind || null,
    // The stage this session was SAT at, read from the session itself — not from
    // g.stage, which is where the grader has decided to send the child NEXT. Those
    // are different things, and recording the second as the first made the history
    // unreadable: a level-2 practice that earned a promotion to check was filed as
    // having been sat at no level at all, so "read the trend" had nothing to read.
    ...buildHistoryEntryStage(g._sessionStage, g.stage),
    // How hard it was. Stamped on the session by save-session.js from the brief;
    // null on anything queued before that existed.
    difficultyTier: g._sessionTier ?? null,
    score: histScore, total: histTotal,
    // Unaided first-try count — the mastery trend the grader reads across
    // sessions, distinct from `score` (eventual completion). Null on entries
    // written before this field existed.
    cleanScore: g._cleanCount ?? null,
    dominantErrors, hintsUsedTotal: stats.hintsUsedTotal || 0,
    revealedCount: stats.revealedCount || 0, exhaustedCount: stats.exhaustedCount || 0,
    verdictAtTime: verdict,
    // Null for sessions saved before this field existed, or if /finish never
    // got a msTaken (shouldn't happen, but never block a save over it).
    minutesTaken: g._sessionMinutesTaken ?? null,
    // The teaching signal, kept apart from the mastery numbers above. Null
    // when the session had no guided cycles, or predates this field.
    guided: cyc.length ? {
      asked: cyc.length,
      firstTryCorrect: cyc.filter((c) => c.firstTry).length,
      secondAngleShown: cyc.filter((c) => c.secondAngleShown).length,
      revealed: cyc.filter((c) => c.revealed || c.exhausted).length,
    } : null,
  };
  const history = [...(prev.sessionHistory || []), historyEntry];

  // Per-topic teaching record: did re-teaching this topic actually land the
  // second time? Sits beside sessionHistory rather than duplicating it.
  const teachingHistory = cyc.length
    ? [...(prev.teachingHistory || []), {
        sessionId, date: today,
        cycles: cyc.map((c) => ({ concept: c.concept, conceptName: c.conceptName,
                                  outcome: c.outcome, slipCodes: c.slipCodes })),
      }]
    : (prev.teachingHistory || []);

  topics[g.topicId] = {
    verdict,
    stage: g.stage || prev.stage || { phase: "unassessed", practiceLevel: null },
    placementScore: isPlacementGrade ? correct : (prev.placementScore ?? null),
    placementTotal: isPlacementGrade ? total   : (prev.placementTotal ?? null),
    checkScore:     isCheckGrade ? correct : (prev.checkScore ?? null),
    checkTotal:     isCheckGrade ? total   : (prev.checkTotal ?? null),
    checkAttempts,
    backtrackTo,
    confirmedOn: verdict === "mastered" ? today : (prev.confirmedOn ?? null),
    lastDate: today,
    sessionHistory: history,
    teachingHistory,
    errorProfile,
    // The parent dashboard's wording for this topic (grader.md Step 2c). A run that
    // supplies none keeps the last one rather than blanking the card.
    parentNote:  g.topicNote  ? g.topicNote.trim()  : (prev.parentNote  ?? null),
    parentWatch: g.topicWatch === "" ? null : g.topicWatch ? g.topicWatch.trim() : (prev.parentWatch ?? null),
    // A parent's "Re-teach" request is met once a lesson on this topic has been graded.
    reteach: (g._sessionKind === "lesson" ? null : (prev.reteach ?? null)),
  };

  await setDoc(`topicStatus/${childId}`, {
    childId, lastUpdated: todayISO(), topics,
  });
  return topics[g.topicId];
}

// The feedback card is written by the `feedback` agent AFTER grading is decided,
// into this same decision file. Saving before it runs commits an empty card and
// says nothing is wrong — and downstream no one can tell "no card was needed"
// from "the card never got written". A child then opens their page to silence on
// the one question that beat them. Enforced here rather than in grader.md because
// a prompt can be reasoned out of a rule; this cannot.
function checkFeedbackReady(g, items) {
  if (!g.needsFeedback || items.length) return;
  fail(
    `This decision sets needsFeedback: true but carries no feedback card.\n` +
    '  The card is written by the `feedback` agent, into this same file, BEFORE saving.\n' +
    '  Run it on this file, then save again.\n' +
    '  If the child genuinely needs no card, set needsFeedback to false and say why.'
  );
}

async function main() {
  const args = process.argv.slice(2);
  const resume = args.includes("--resume");
  const file = args.find((a) => !a.startsWith("--"));
  if (!file) fail("Usage: node save-grading.js <grading-decision.json> [--resume]");
  const full = path.resolve(file);
  if (!fs.existsSync(full)) fail(`File not found: ${full}`);

  let g;
  try { g = JSON.parse(fs.readFileSync(full, "utf8")); }
  catch (e) { fail(`Could not parse JSON: ${e.message}`); }

  // ── Validate core fields ─────────────────────────────────────────────────
  if (!g.sessionId) fail("sessionId is required.");
  if (!g.childId)   fail("childId is required.");
  if (!g.topicId)   fail("topicId is required.");
  // Two accepted shapes — keyed [{id, mark}] (the contract) and the legacy
  // positional ["correct", ...]. resolveMarks() does the real work; this only
  // checks the mark values themselves.
  if (!Array.isArray(g.marks)) fail("marks must be an array of {id, mark} objects, or legacy 'correct'/'wrong' strings.");
  // `.find()` then `!== undefined` could not see a mark with NO value ({ id } alone):
  // the value found is undefined, which reads as "nothing bad found".
  const badMarks = g.marks.map(markOf).filter((m) => m !== "correct" && m !== "wrong");
  if (badMarks.length) fail(`marks may only be 'correct' or 'wrong' (found: ${badMarks.map(String).join(", ")}).`);
  if (!VALID_VERDICTS.includes(g.verdict))
    fail(`verdict must be one of: ${VALID_VERDICTS.join(", ")} (got "${g.verdict}")`);
  if (g.checkOutcome !== undefined && g.checkOutcome !== null && !["pass", "fail"].includes(g.checkOutcome))
    fail('checkOutcome must be "pass", "fail", or omitted.');
  if (!g.stage || !VALID_PHASES.includes(g.stage.phase))
    fail(`stage.phase must be one of: ${VALID_PHASES.join(", ")}`);
  if (!g.parentSummary || typeof g.parentSummary !== "string" || !g.parentSummary.trim())
    fail("parentSummary is required — a 1-3 sentence plain-English note for the parent (see grader.md Step 2b).");
  for (const k of ["topicNote", "topicWatch"])
    if (g[k] !== undefined && g[k] !== null && (typeof g[k] !== "string" || g[k].length > 400))
      fail(`${k} must be a string of at most 400 characters (see grader.md Step 2c).`);
  validateBrief(g.brief, g.topicId);

  const feedback = Array.isArray(g.feedback) ? g.feedback : [];
  const items = feedback.map((f) => {
    if (!f.q || !f.title || !f.body) fail("each feedback item needs q, title, body.");
    const item = { q: f.q, title: f.title, body: f.body };
    // Optional, enrichment-only (docs/feedback-style.md) — a legacy item
    // with none of these still renders fine, body carries everything as it
    // always has. Whichever ARE given are shape-checked so a malformed one
    // doesn't reach a child silently.
    if (f.lastTry != null) {
      if (typeof f.lastTry !== "object" || f.lastTry.given == null || String(f.lastTry.given).trim() === "")
        fail(`feedback item "${f.title}": lastTry needs at least a "given" value.`);
      item.lastTry = { question: f.lastTry.question || null, given: String(f.lastTry.given) };
    }
    if (f.remember != null) {
      if (typeof f.remember !== "string" || !f.remember.trim())
        fail(`feedback item "${f.title}": remember must be a non-empty string.`);
      if (f.remember.length > 140)
        fail(`feedback item "${f.title}": remember is ${f.remember.length} chars — keep it under 140, it's a one-line callout.`);
      item.remember = f.remember;
    }
    if (f.visual != null) {
      if (typeof f.visual !== "object" || !f.visual.type)
        fail(`feedback item "${f.title}": visual needs a "type".`);
      item.visual = f.visual;
    }
    return item;
  });

  checkFeedbackReady(g, items);

  await assertReachable();

  const session = await getDoc(`sessions/${g.sessionId}`);
  if (!session) fail(`sessions/${g.sessionId} does not exist.`);
  const qCount = countQuestions(session);
  const resolved = resolveMarks(g, session);        // [{ id, mark, row }]

  // ── Validate hard invariants BEFORE any write — fail closed, not partway ──
  const existingStatus = (await getDoc(`topicStatus/${g.childId}`)) || {};
  const prevTopic = (existingStatus.topics || {})[g.topicId] || { checkAttempts: 0, errorProfile: {}, sessionHistory: [] };
  // Five writes in a row, no transaction. If one stopped partway, the natural
  // response is "run it again" — which would append this session to sessionHistory
  // a second time, double every error count and double the teaching record, and the
  // grader would read that as a child who keeps making the same mistake.
  const alreadyMerged = (prevTopic.sessionHistory || []).some((h) => h.sessionId === g.sessionId);
  if (alreadyMerged && !resume)
    fail(`${g.sessionId} is already in topicStatus.${g.topicId}'s history — an earlier run got that far.\n` +
         "  Grading it again would count it twice. To finish whatever is still missing without\n" +
         "  recounting, re-run with --resume.");
  const { checkAttempts, backtrackTo } = alreadyMerged
    ? { checkAttempts: prevTopic.checkAttempts || 0, backtrackTo: prevTopic.backtrackTo ?? null }
    : checkHardInvariants(prevTopic, g, session);
  validateTeachingProfile(g.teachingProfile, session.kind || null);

  // Problems the grader recorded — checked against what is already on record,
  // before anything is written. A revisit question is never evidence of a NEW
  // finding: its result is recorded against its own problem already, and filing
  // it twice would count one wrong answer as both a failed check and a relapse.
  const revisitIds = new Set(resolved.filter((r) => r.row.revisit).map((r) => r.id));
  const prevProblems = await getDoc(`problems/${g.childId}`);
  const problemErrs = validateFound(g.problems, resolved.map((r) => r.id),
                                    Object.keys((prevProblems && prevProblems.items) || {}));
  const revisitOf = new Map(resolved.filter((r) => r.row.revisit).map((r) => [r.id, r.row.revisit]));
  for (const p of Array.isArray(g.problems) ? g.problems : [])
    for (const qid of p.questionIds || [])
      if (revisitIds.has(qid))
        problemErrs.push(`${p.id}: "${qid}" is the revisit check on "${revisitOf.get(qid)}" — ` +
                         `its result is already recorded there, so it cannot also be evidence.`);
  if (problemErrs.length) fail("problems:\n  " + problemErrs.join("\n  "));

  // Deterministic cross-check: warn (do not block) if the agent's marks
  // disagree with what the page itself recorded as correct — the agent's
  // human-fairness judgment (clumsy-but-right wording) is allowed to differ,
  // but a silent landslide of disagreement usually means a mistake.
  const byQ = new Map();
  for (const a of session.attempts || []) if (!a.beat) byQ.set(a.questionId, a);   // activity rows are not questions
  const pageCorrect = [...byQ.values()].filter((a) => a.correct).length;
  const agentCorrect = resolved.filter((r) => r.mark === "correct").length;
  if (Math.abs(pageCorrect - agentCorrect) >= 2)
    console.warn(`⚠ marks disagree with the page's own record on ${Math.abs(pageCorrect - agentCorrect)} ` +
                 `question(s) (page says ${pageCorrect}/${qCount}, grading says ${agentCorrect}/${qCount}). ` +
                 `Proceeding — but double-check this was deliberate.`);

  const correct = agentCorrect;

  // Per-question quality: 'clean' (unaided first-try), 'helped' (right in the
  // end but needed a retry or a hint), or 'wrong' (the grader marked it wrong).
  // The grader's correctness verdict wins — a question it marked wrong is never
  // "clean" even if the page recorded a lucky first tap. This is what the
  // parent-facing "X done · Y clean" split and the grader's mastery thresholds
  // read, so completion no longer masquerades as mastery.
  const cleanMap = cleanByQuestionId(session);
  const quality = resolved.map((r) =>
    r.mark === "wrong" ? "wrong" : (cleanMap.get(r.id) ? "clean" : "helped"));

  // What the child answers in a lesson splits two ways, and conflating them
  // is the bug this guards: a GUIDED question sits immediately after the
  // explanation it tests, with the full hint ladder up. Getting it right
  // measures whether the teaching landed, not whether the topic is mastered.
  // cleanScore — the number the grader's advance thresholds read — therefore
  // counts unaided (non-guided) questions only. A revisit is out for a different
  // reason: it measures a problem from another day, often another topic.
  const questionIndex = resolved.map((r) => ({ id: r.id, section: r.row.section, guided: r.row.guided,
                                               revisit: r.row.revisit || null }));
  const unaided = resolved.filter((r) => isScored(r.row));
  const unaidedQuality = unaided.map((r) =>
    r.mark === "wrong" ? "wrong" : (cleanMap.get(r.id) ? "clean" : "helped"));
  const cleanCount = unaidedQuality.filter((q) => q === "clean").length;
  const unaidedCorrect = unaided.filter((r) => r.mark === "correct").length;
  g._cleanCount = cleanCount;
  g._unaidedCorrect = unaidedCorrect;
  g._unaidedTotal = unaided.length;

  const cycleOutcomes = buildCycleOutcomes(session, resolved);
  g._cycleOutcomes = cycleOutcomes;

  // Merged here, written last (Write 6): the brief needs to know what is due
  // AFTER this session's checks are counted, not before.
  const problemsAlready = !!prevProblems && prevProblems.updatedBySession === g.sessionId;
  const revisitResults = resolved
    .map((r, i) => ({ r, result: quality[i] }))
    .filter(({ r }) => r.row.revisit)
    .map(({ r, result }) => ({ questionId: r.id, problemId: r.row.revisit, result }));
  const problems = problemsAlready ? prevProblems : mergeProblems(prevProblems, {
    sessionId: g.sessionId, todayDMY: todayDMY(), todayISO: todayISO(),
    topicId: g.topicId, topicName: session.topicName || null,
    found: Array.isArray(g.problems) ? g.problems : [],
    questions: questionMap(session), attempts: session.attempts,
    cycleOutcomes, revisits: revisitResults,
  });

  // ── Write 1: session doc gets marks + quality + the parent-facing summary ──
  await setDoc(`sessions/${g.sessionId}`, {
    ...session,
    marks: resolved.map((r) => r.mark),       // positional, for the dashboard
    markedBy: resolved.map((r) => ({ id: r.id, mark: r.mark })),
    quality, questionIndex,
    cycleOutcomes: cycleOutcomes.length ? cycleOutcomes : undefined,
    parentSummary: g.parentSummary,
  });
  console.log(`✓ sessions/${g.sessionId} updated with marks (${correct}/${qCount} correct, ` +
              `${cleanCount}/${unaided.length} clean unaided)`);
  if (cycleOutcomes.length)
    cycleOutcomes.forEach((c) =>
      console.log(`    cycle ${c.cycleIndex + 1} ${c.concept ? `[${c.concept}] ` : ""}→ ${c.outcome}`));

  // ── Write 2: feedback embedded, status → graded ───────────────────────────
  await setDoc(`feedback/${g.sessionId}`, { items });
  console.log(`✓ feedback/${g.sessionId} — ${items.length} note${items.length === 1 ? "" : "s"} embedded, status → graded`);

  // ── Write 3: topicStatus merge ────────────────────────────────────────────
  // activity rows are teaching, not this topic's work: no hints, reveals or slip codes from them
  g._sessionStats = statsFromAttempts(session, new Set([...revisitIds, ...activities(session).map((a) => a.spec.id)]));
  // A revisit is diagnosed against its own problem, never against this topic.
  if (Array.isArray(g.diagnosis) && g.diagnosis.some((d) => revisitIds.has(d.questionId))) {
    console.log("• diagnosis named a revisit check — left out of this topic's errorProfile.");
    g.diagnosis = g.diagnosis.filter((d) => !revisitIds.has(d.questionId));
  }
  g._sessionKind = session.kind || null;
  // What this session actually was, for the history entry above.
  g._sessionStage = session.stage || null;
  g._sessionTier = typeof session.difficultyTier === "string" ? session.difficultyTier : null;
  // How long the child actually took, from the page's own /finish summary —
  // the grader's "Session size" rule needs this to tell whether a past
  // session finished comfortably inside its budget or ran close to it.
  const msTaken = session.summary && session.summary.msTaken;
  g._sessionMinutesTaken = typeof msTaken === "number" ? Math.round((msTaken / 60000) * 10) / 10 : null;
  if (alreadyMerged) console.log("• topicStatus already holds this session — not merged again (--resume).");
  const updated = alreadyMerged ? prevTopic
    : await mergeTopicStatus(g.childId, g.sessionId, g, g.verdict, checkAttempts, backtrackTo);
  console.log(`✓ topicStatus/${g.childId}.${g.topicId} — verdict:${updated.verdict} stage:${updated.stage.phase}` +
              (updated.stage.practiceLevel ? `(${updated.stage.practiceLevel})` : "") +
              (updated.backtrackTo ? ` ⚠ BACKTRACK → ${updated.backtrackTo}` : ""));

  // ── Write 4: the session brief for the next build step ───────────────────
  // Its checks are stamped from the problem record, not authored: date
  // arithmetic belongs in code.
  if (g.brief) stampRevisits(g.brief, problems, todayISO());
  await setDoc(`brief/${g.childId}`, g.brief ? { ...g.brief, generatedAt: new Date().toISOString(), generatedBySession: g.sessionId } : null);
  if (g.brief) console.log(`✓ brief/${g.childId} — next: ${g.brief.topicName} [${g.brief.phase}]` +
                          (g.brief.revisits.length ? ` · checking back on: ${g.brief.revisits.map((r) => r.problemId).join(", ")}` : ""));
  else console.log("• brief/" + g.childId + " cleared — no next session (all topics mastered, or parent review needed).");

  // ── Write 5: the teaching profile — how this child learns ────────────────
  if (g.teachingProfile || (g._cycleOutcomes || []).length) {
    const prevProfile = await getDoc(`teachingProfile/${g.childId}`);
    if (prevProfile && prevProfile.updatedBySession === g.sessionId) {
      console.log("• teachingProfile already holds this session — not merged again.");
    } else {
      const merged = mergeTeachingProfile(prevProfile, g.teachingProfile, g._cycleOutcomes,
                                          session, g.sessionId,
                                          todayDMY());
      await setDoc(`teachingProfile/${g.childId}`, merged);
      const hard = Object.entries(merged.concepts || {})
        .filter(([, v]) => v.neededSecondAngle >= 2)
        .map(([k]) => k);
      console.log(`✓ teachingProfile/${g.childId} — ${Object.keys(merged.concepts || {}).length} concept(s) tracked` +
                  (hard.length ? `, needing another angle: ${hard.join(", ")}` : ""));
    }
  }

  // ── Write 6: problems — what he found hard, and when to check back ───────
  if (problemsAlready) console.log("• problems already hold this session — not merged again.");
  else if (Object.keys(problems.items || {}).length) {
    await setDoc(`problems/${g.childId}`, problems);
    const before = (prevProblems && prevProblems.items) || {};
    for (const p of Object.values(problems.items)) {
      const was = before[p.id];
      if (!was) console.log(`✓ problems/${g.childId} — recorded: ${p.id} ("${p.name}")`);
      else if (was.status !== p.status || was.nextCheck !== p.nextCheck)
        console.log(`✓ problems/${g.childId} — ${p.id}: ${was.status} → ${p.status}` +
                    (p.nextCheck ? `, next check ${p.nextCheck}` : ""));
    }
  }

  console.log("\nDone. The child will see this feedback next time they open their page.");
}

if (require.main === module) {
  main()
    .catch((e) => {
      // A refusal is a rule doing its job: print it the way it has always read,
      // without a stack trace. Anything else is a genuine crash.
      if (e instanceof SaveRefused) console.error("✗ " + e.message);
      else console.error("✗ save-grading failed:", e.message);
      process.exitCode = 1;
    })
    .finally(() => close());
}
module.exports = { markOf, countCorrect, todayDMY, todayISO,
                   checkHardInvariants, buildHistoryEntryStage, checkFeedbackReady, SaveRefused,
                   statsFromAttempts, mergeErrorProfile, buildCycleOutcomes };
