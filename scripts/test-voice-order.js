// test-voice-order.js — Ollie's clips must arrive before she needs them.
//
//   node scripts/test-voice-order.js
//
// Ollie went quiet on the deployed app: bubbles appeared, mostly without her
// voice, and it never reproduced locally. Every recording existed and every key
// matched. The clips were simply arriving too late to be used.
//
// Three things caused it, and each is pinned here:
//
//   1. render.js ended with `[...stored].sort()`. Clip keys are hashes, so that
//      scrambled the list — and ollie-voice.js gates the child's start on the
//      first chunk of it, in the documented belief that it is the opening of the
//      session. It was waiting for an arbitrary twelve clips.
//   2. The remaining chunks were chained with `.reduce()`, so on a serverless host
//      each paid its own cold start in turn.
//   3. prefetchBank pulled all 157 bank clips, one request each, when a practice
//      session can only ever speak 69 of them — 88 downloads competing for the
//      connection with the session's own clips, which are the ones that go silent.
//
// A line whose clip has not landed waits 4 s and then plays nothing, because a
// session clip has no streamable fallback the way a bank line does.
//
// Plain node, no framework, no database.

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const Speech = require('../public/speech.js');
const { BANK } = require('../public/ollie-lines.js');
const manifest = require('../public/audio/manifest.json');

let pass = 0, fails = 0;
function t(name, fn) {
  try { fn(); pass++; console.log('ok    ' + name); }
  catch (e) { fails++; console.log('FAIL  ' + name + '\n        ' + e.message); }
}
const truthy = (v, msg) => { if (!v) throw new Error(msg); };
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

/* ── 1. the renderer keeps the order the page depends on ──────────────────── */

const render = fs.readFileSync(path.join(ROOT, 'tools', 'voice', 'render.js'), 'utf8');

t('render.js does NOT sort the clip list — the keys are hashes, so sorting randomises it', () => {
  truthy(!/\[\.\.\.stored\]\.sort\(\)/.test(render),
    'the sort is back: every session ships its clips in hash order again');
});

t('render.js links clips in the order they are said', () => {
  truthy(/const linked = keys\.filter\(/.test(render),
    'linked is no longer derived from `keys`, which is the only thing holding say-order');
});

t('the name lines are rendered FIRST — the greeting is one, and it is said first', () => {
  truthy(/keyed\(personal\.concat\(texts\)\)/.test(render),
    'authored lines come first again, so the greeting lands in the last chunk fetched');
});

/* ── 2. the page fetches the rest in parallel, not one after another ──────── */

const ov = fs.readFileSync(path.join(ROOT, 'public', 'ollie-voice.js'), 'utf8');

t('the chunks after the first are fetched all at once', () => {
  truthy(!/chunks\.slice\(1\)\.reduce\(/.test(ov),
    'the batches are chained again — three cold starts in a row before the last clip lands');
  truthy(/chunks\.slice\(1\)\.forEach\(/.test(ov), 'the remaining chunks are no longer fetched at all');
});

t('the opening chunk is still what the child waits on, and still capped', () => {
  truthy(/opening = chunks\.length \? fetchBatch\(chunks\[0\]\)/.test(ov), 'the opening gate is gone');
  truthy(/openingReady/.test(ov) && /4000/.test(ov), 'the cap on that wait is gone — the maths must never wait on the voice');
});

/* ── 3. the bank prefetch pulls only what this register can say ───────────── */

// What a practice session could ever reach, worked out independently of the page.
function reachable(reg) {
  const out = new Set();
  for (const moment of Object.keys(BANK[reg] || {}))
    for (const line of BANK[reg][moment]) {
      const k = Speech.clipKey(String(line).replace(/\{name\}/g, 'Sam'), manifest.voice);
      if (k && has(manifest.clips, k)) out.add(k);
    }
  return out;
}

function runPrefetch() {
  const asked = [];
  const sandbox = {
    console,
    setTimeout, clearTimeout,
    Promise,
    URL: { createObjectURL: () => 'blob:x', revokeObjectURL() {} },
    Blob: function () {},
    document: { addEventListener() {} },
    fetch: (url) => {
      if (String(url).indexOf('manifest.json') >= 0)
        return Promise.resolve({ ok: true, json: () => Promise.resolve(manifest) });
      asked.push(String(url));
      return Promise.resolve({ ok: true, blob: () => Promise.resolve({}) });
    },
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'public', 'speech.js'), 'utf8'), sandbox);
  sandbox.Speech = sandbox.Speech || sandbox.self.Speech;
  sandbox.OllieLines = { BANK };
  vm.runInNewContext(ov, sandbox);
  return sandbox.window.OllieVoice.init()
    .then(() => { sandbox.window.OllieVoice.prefetchBank(); })
    // let the fetch chain drain
    .then(() => new Promise((r) => setTimeout(r, 120)))
    .then(() => asked.map((u) => u.replace('/audio/bank/', '').replace('.m4a', '')));
}

const want = reachable('practice');
const all = Object.keys(manifest.clips).length;

runPrefetch().then((got) => {
  t('the whole bank is no longer downloaded on every load', () => {
    truthy(got.length < all,
      `all ${all} bank clips are still fetched — ${all - want.size} of them cannot be spoken in a practice session`);
  });

  t('every clip it does fetch is one a practice session can actually say', () => {
    const stray = got.filter((k) => !want.has(k));
    truthy(stray.length === 0, `${stray.length} clip(s) fetched that this register can never speak`);
  });

  t('and it still fetches them — a silent Ollie is the bug, not the fix', () => {
    truthy(got.length > 0, 'nothing is prefetched at all now');
  });

  t('the lines she opens with come off the wire first', () => {
    // BANK declares each register's moments roughly in running order, so the first
    // moment is the greeting. Those clips are wanted within seconds; a reaction to a
    // wrong answer on question six is not.
    const firstMoment = Object.keys(BANK.practice)[0];
    const opening = new Set(BANK.practice[firstMoment]
      .map((l) => Speech.clipKey(String(l).replace(/\{name\}/g, 'Sam'), manifest.voice))
      .filter((k) => k && has(manifest.clips, k)));
    truthy(opening.size > 0, `no bank clip for the "${firstMoment}" moment to check against`);
    // Four fetches run in parallel, so the opening clips should be among the earliest.
    const head = got.slice(0, opening.size + 4);
    truthy([...opening].every((k) => head.indexOf(k) >= 0),
      `"${firstMoment}" clips are not at the front of the queue — she can still be talking before they land`);
  });

  console.log('\n  (' + got.length + ' fetched, ' + want.size + ' reachable, ' + all + ' in the bank)');
  console.log('\n' + (fails ? fails + ' FAILED, ' : '') + pass + ' passed');
  process.exitCode = fails ? 1 : 0;
});
