// test-save-queue.js — does the child's work survive a bad connection?
//
//   node scripts/test-save-queue.js
//
// Plain node, no framework, no database, no browser. The send queue in
// public/index.html is the only thing standing between a dropped connection and
// a lost session, and it failed for real: a whole session's answers reached the
// server as nothing at all, the page looked normal the entire time, and the
// warning came only on the last screen — by which point the work existed nowhere
// but one tab's memory.
//
// So the queue is lifted out of the page and run here against a fake fetch:
//
//   1. It keeps a failed send at the FRONT, and everything behind it waits.
//      Order is not cosmetic — the grader reads a question's first recorded try
//      as the unaided one.
//   2. It says so the first time a send fails, not at the end.
//   3. It writes what is unsent to the device, so a reload is not a loss.
//   4. It does NOT wait for ever on a send that can never come good (404/409),
//      because that would wedge every answer behind a session that has gone.

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');

let pass = 0, fails = 0;
function t(name, fn) {
  const done = (e) => {
    if (e) { fails++; console.log('FAIL  ' + name + '\n        ' + e.message); }
    else { pass++; console.log('ok    ' + name); }
  };
  try { const r = fn(); return r && r.then ? r.then(() => done(), done) : done(); }
  catch (e) { done(e); }
}
const eq = (got, want, what) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) {
    throw new Error(`${what || 'value'}: expected ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);
  }
};
const truthy = (v, msg) => { if (!v) throw new Error(msg); };

/* ── lift the queue out of the page ─────────────────────────────────────────
 * Anchored on the first and last line of the block, and both are asserted, so
 * this fails loudly rather than testing an empty string if the page moves on. */
const FROM = "  var QUEUE_STORE = 'tutorSendQueue';";
const TILL = "window.addEventListener('pageshow', function(e){ if(e.persisted) checkSessionStillCurrent(); });";
const from = html.indexOf(FROM), till = html.indexOf(TILL);
if (from < 0 || till < 0) {
  console.log('FAIL  the send queue is no longer where this test looks for it');
  process.exitCode = 1;
  return;
}
const SOURCE = html.slice(from, till + TILL.length);

// One queue, with a fetch that answers however the test says. `calls` is every
// URL tried, in order — that is how "the front of the queue waits" is checked.
function makeQueue(reply, opts) {
  opts = opts || {};
  const store = {};
  const calls = [];
  const banner = { hidden: true };
  const stale = { hidden: true };
  const reload = { reloaded: false, addEventListener(_, fn) { reload.fire = fn; } };
  const listeners = {};
  const sandbox = {
    calls,
    localStorage: {
      getItem: (k) => (k in store ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); },
      removeItem: (k) => { delete store[k]; },
    },
    document: {
      hidden: false,
      addEventListener(name, fn) { if (name === 'visibilitychange') listeners.visible = fn; },
      getElementById: (id) => (id === 'save-banner' ? banner
                             : id === 'stale-banner' ? stale
                             : id === 'stale-reload' ? reload : null),
    },
    location: { reload() { reload.reloaded = true; } },
    window: { addEventListener(name, fn) { listeners[name] = fn; } },
    SESSION: opts.session === undefined ? { id: 'today', demo: false } : opts.session,
    PREVIEW: !!opts.preview,
    apiFetch: (url) => {
      calls.push(url);
      if (url === '/api/sessions/next') {
        return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(opts.serverHas) });
      }
      return Promise.resolve(reply(url, calls.length));
    },
    Promise, Date, Math, JSON, String,
  };
  vm.createContext(sandbox);
  vm.runInContext(SOURCE + '\n;this.flushQueue=flushQueue;this.enqueue=enqueue;' +
    'this.queue=function(){return sendQueue;};', sandbox);
  return {
    enqueue: sandbox.enqueue,
    flush: sandbox.flushQueue,
    queue: sandbox.queue,
    calls, store, banner, stale, reload, listeners,
    // the child coming back to the tab: unlocking the iPad, or switching to Safari
    comeBack() { return listeners.visible ? listeners.visible() : null; },
  };
}
const ok = () => ({ ok: true, status: 200 });
const code = (status) => ({ ok: false, status });

/* ── 1. a failed send holds the queue, in order ─────────────────────────── */

t('a send that fails keeps its place at the front, and nothing jumps it', () => {
  const q = makeQueue(() => code(500));
  q.enqueue('/api/sessions/d1/attempts', { questionId: 'p_1' });
  q.enqueue('/api/sessions/d1/attempts', { questionId: 'p_2' });
  return q.flush().then(() => {
    eq(q.calls.length, 1, 'tries made');
    eq(q.queue().length, 2, 'answers still waiting');
    eq(q.queue()[0].body.questionId, 'p_1', 'the answer at the front');
  });
});

t('when the connection comes back, everything goes in the order it happened', () => {
  let up = false;
  const q = makeQueue(() => (up ? ok() : code(500)));
  q.enqueue('/api/sessions/d1/attempts', { questionId: 'p_1' });
  q.enqueue('/api/sessions/d1/attempts', { questionId: 'p_2' });
  q.enqueue('/api/sessions/d1/finish', { total: 2 });
  return q.flush()
    .then(() => { up = true; return q.flush(); })
    .then(() => {
      eq(q.queue().length, 0, 'answers still waiting');
      eq(q.calls.slice(1), ['/api/sessions/d1/attempts', '/api/sessions/d1/attempts',
                            '/api/sessions/d1/finish'], 'the order they were sent in');
    });
});

/* ── 2. it says so at the first failure, not at the end ─────────────────── */

t('the warning goes up on the FIRST failed send', () => {
  const q = makeQueue(() => code(500));
  q.enqueue('/api/sessions/d1/attempts', { questionId: 'p_1' });
  return q.flush().then(() => truthy(q.banner.hidden === false,
    'a child can work a whole session with nothing saving and no sign of it'));
});

t('and comes down again once the work is in', () => {
  let up = false;
  const q = makeQueue(() => (up ? ok() : code(500)));
  q.enqueue('/api/sessions/d1/attempts', { questionId: 'p_1' });
  return q.flush()
    .then(() => { up = true; return q.flush(); })
    .then(() => truthy(q.banner.hidden === true, 'the warning stays up after a good save'));
});

t('a save that works never shows the warning at all', () => {
  const q = makeQueue(ok);
  q.enqueue('/api/sessions/d1/attempts', { questionId: 'p_1' });
  return q.flush().then(() => truthy(q.banner.hidden === true, 'warned on a session that saved fine'));
});

/* ── 3. unsent work is kept on the device ───────────────────────────────── */

t('what has not been sent is written to the device, not just held in memory', () => {
  const q = makeQueue(() => code(500));
  q.enqueue('/api/sessions/d1/attempts', { questionId: 'p_1' });
  return q.flush().then(() => {
    const kept = JSON.parse(q.store.tutorSendQueue || '[]');
    eq(kept.length, 1, 'answers kept on the device');
    eq(kept[0].body.questionId, 'p_1', 'the answer kept');
  });
});

t('it is cleared once the server has it, so a later session starts clean', () => {
  const q = makeQueue(ok);
  q.enqueue('/api/sessions/d1/attempts', { questionId: 'p_1' });
  return q.flush().then(() => truthy(!q.store.tutorSendQueue,
    'old answers are left on the device and sent again next time'));
});

/* ── 4. a send that can never come good must not wedge the rest ─────────── */

[404, 409].forEach((status) => {
  t(`a ${status} is dropped rather than retried for ever, and the rest still go`, () => {
    const q = makeQueue((url) => (url.indexOf('/d0/') > -1 ? code(status) : ok()));
    q.enqueue('/api/sessions/d0/attempts', { questionId: 'old' });   // yesterday's session
    q.enqueue('/api/sessions/d1/attempts', { questionId: 'p_1' });   // today's
    return q.flush().then(() => {
      eq(q.queue().length, 0, 'answers still waiting behind a dead session');
      truthy(q.calls.indexOf('/api/sessions/d1/attempts') > -1, "today's answer was never tried");
    });
  });
});

/* ── 5. the tab left open overnight ─────────────────────────────────────────
 * What actually happened: an iPad tab was never reloaded, so the page still held
 * YESTERDAY's session id. Every answer of a whole session was addressed to a
 * session already graded, the server refused each one with a 409, and the child
 * was told nothing until the last screen. */

t('a session the server has moved past is called out at once, not at the end', () => {
  const q = makeQueue(() => code(409));
  q.enqueue('/api/sessions/yesterday/attempts', { questionId: 'p_1' });
  return q.flush().then(() => {
    truthy(q.stale.hidden === false, 'a child can work a whole session into a dead one');
    truthy(q.banner.hidden === true,
      'both banners are up at once, and "keep this page open" is the wrong advice here');
  });
});

t('and the way out is one tap', () => {
  const q = makeQueue(() => code(409));
  q.enqueue('/api/sessions/yesterday/attempts', { questionId: 'p_1' });
  return q.flush().then(() => {
    truthy(typeof q.reload.fire === 'function', 'the button does nothing');
    q.reload.fire();
    truthy(q.reload.reloaded, 'tapping it does not fetch today\'s session');
  });
});

t('a plain failure still gets the ordinary warning, not the stale one', () => {
  const q = makeQueue(() => code(500));
  q.enqueue('/api/sessions/d1/attempts', { questionId: 'p_1' });
  return q.flush().then(() => {
    truthy(q.banner.hidden === false, 'no warning on a failed save');
    truthy(q.stale.hidden === true, 'a server error is blamed on a stale tab');
  });
});

/* ── 6. coming back to the tab asks the server again ────────────────────
 * The 409 banner catches a dead page one answer too late. This catches it before
 * the child types anything: unlocking the iPad re-asks which session is today's. */

const settle = () => new Promise((r) => setTimeout(r, 5));

t('coming back to a tab whose session the server has moved past reloads it', () => {
  const q = makeQueue(ok, { session: { id: 'yesterday' }, serverHas: { id: 'today' } });
  q.comeBack();
  return settle().then(() => truthy(q.reload.reloaded,
    "a stale page carries on, and every answer typed into it is refused"));
});

t('coming back mid-session does NOT reload — nothing is wrong', () => {
  const q = makeQueue(ok, { session: { id: 'today' }, serverHas: { id: 'today' } });
  q.comeBack();
  return settle().then(() => truthy(!q.reload.reloaded, 'the page reloads under a child mid-question'));
});

t('and neither does finishing — the well-done screen is not snatched away', () => {
  // The session has been submitted, so the server now offers nothing.
  const q = makeQueue(ok, { session: { id: 'today' }, serverHas: { nothingQueued: true } });
  q.comeBack();
  return settle().then(() => truthy(!q.reload.reloaded, 'the close screen is reloaded away'));
});

t('a glance away does not re-ask the server every time', () => {
  const q = makeQueue(ok, { session: { id: 'today' }, serverHas: { id: 'today' } });
  q.comeBack(); q.comeBack(); q.comeBack();
  return settle().then(() => eq(q.calls.filter((u) => u === '/api/sessions/next').length, 1,
    'requests made by switching back and forth'));
});

t('a parent preview is left alone too — it must not reload or touch the server', () => {
  const q = makeQueue(ok, { preview: true, serverHas: { id: 'tomorrow' } });
  q.comeBack();
  return settle().then(() => {
    truthy(!q.reload.reloaded, 'a preview reloaded itself');
    eq(q.calls.length, 0, 'requests made');
  });
});

t('the demo is left alone — it has no session of the server\'s to be stale against', () => {
  const q = makeQueue(ok, { session: { id: 'demo', demo: true }, serverHas: { id: 'today' } });
  q.comeBack();
  return settle().then(() => {
    truthy(!q.reload.reloaded, 'the demo reloads itself out from under a visitor');
    eq(q.calls.length, 0, 'requests made');
  });
});

t('offline, it fails quietly and leaves the 409 path to catch it', () => {
  const q = makeQueue(ok, { session: { id: 'yesterday' }, serverHas: null });
  q.comeBack();
  return settle().then(() => truthy(!q.reload.reloaded, 'a null reply reloads the page'));
});

/* ── 7. the page's own wiring ───────────────────────────────────────────── */

t('the retry button says what happened, rather than redrawing the same note', () => {
  const at = html.indexOf("again.addEventListener('click'");
  truthy(at > 0, 'cannot find the retry button');
  const click = html.slice(at, at + 1200);
  truthy(/Trying/.test(click), 'a tap gives no sign it is trying');
  truthy(/did not get through either/.test(click), 'a failed retry looks exactly like a dead button');
  truthy(/Saved\./.test(click), 'a retry that works never says so');
  truthy(!/note\.innerHTML/.test(click), 'the note is rebuilt, which grows a second button');
});

t('the banner tells the child to carry on, and never blocks the maths', () => {
  const at = html.indexOf('id="save-banner"');
  truthy(at > 0, 'no banner in the page');
  const el = html.slice(at - 400, at + 400);
  truthy(/hidden/.test(el), 'the banner shows on every session');
  truthy(/Carry on/.test(el), 'the banner does not tell the child the maths can continue');
});

const done = () => {
  console.log('\n' + (fails ? fails + ' FAILED, ' : '') + pass + ' passed');
  process.exitCode = fails ? 1 : 0;
};
setTimeout(done, 50);
