/* activities.js — teaching steps the child DOES, not reads.
 *
 * Loaded two ways, same file, same pattern as scene.js:
 *   browser — <script src="/activities.js"></script>  → window.Activities
 *   node    — require('../public/activities.js')      → module.exports
 *
 * A lesson step may carry `do` (docs/activities.md). The page renders it with
 * render(); verify-session.js checks it with validate(). One module, so a spec
 * that passes the check is exactly the one the child gets.
 *
 * Four types, from the halving prototype the parent judged against reading cards:
 *   choose — pick an option (is Ollie right? / guess / find the mistake)
 *   type   — one number he works out himself, with a reply aimed at each mistake
 *   split  — a number split into its real parts; do the same thing to each part
 *   share  — deal money or blocks out fairly; what won't split gets exchanged
 *
 * Every try is recorded through api.record({part, given, correct}), so the
 * grader sees where understanding broke. Nothing here is scored: a beat sits
 * inside the teaching, like a guided question, but is not even a question row.
 */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory();
  else root.Activities = factory();
})(typeof self !== 'undefined' ? self : this, function () {

  var ID_RE = /^[a-z][a-z0-9_]{0,23}$/;
  var OPS = {
    halve:  { fn: function (v) { return v / 2; },        word: 'Half of' },
    double: { fn: function (v) { return v * 2; },        word: 'Double' },
    times:  { fn: function (v, n) { return v * n; },     word: null },
    divide: { fn: function (v, n) { return v / n; },     word: null },
  };
  var DENOMS = [1000, 100, 10, 1];

  function num(s) {
    var t = String(s == null ? '' : s).replace(/[£,\s]/g, '');
    return t === '' || isNaN(+t) ? null : +t;
  }
  function opAsk(spec, part) {
    var o = OPS[spec.op];
    if (o.word) return o.word + ' ' + part + '?';
    return part + (spec.op === 'times' ? ' × ' : ' ÷ ') + spec.by + '?';
  }
  function opOf(spec, v) { return OPS[spec.op].fn(v, spec.by); }
  function isInt(v) { return typeof v === 'number' && isFinite(v) && Math.round(v) === v; }
  // the money/blocks a whole amount is made of, largest first
  function decompose(amount, denoms) {
    var out = [], left = amount;
    denoms.forEach(function (d) { while (left >= d) { out.push(d); left -= d; } });
    return out;
  }
  // the digit inside a part: 500 → 5, 70 → 7. The child's classic slip is doing the op to this.
  function leadDigit(v) { return +String(Math.abs(v))[0]; }

  /* ── validate: pure, recomputes every answer from the spec ─────────────── */

  function validate(spec) {
    var e = [];
    var err = function (m) { e.push({ msg: m }); };
    if (!spec || typeof spec !== 'object') return [{ msg: 'do must be an object' }];
    if (!ID_RE.test(spec.id || '')) err('do.id "' + spec.id + '" must be a short lowercase id (a1, halve_ten)');
    var replyKeys = function (map, answer, where) {
      Object.keys(map || {}).forEach(function (k) {
        if (num(k) === null) err(where + ': reply key "' + k + '" is not a number');
        else if (num(k) === num(answer)) err(where + ': reply key "' + k + '" equals the answer, so a right answer would be told it is wrong');
      });
    };
    switch (spec.type) {
      case 'choose': {
        var opts = spec.options || [];
        if (!spec.prompt) err('choose needs a prompt');
        if (opts.length < 2 || opts.length > 4) err('choose needs 2-4 options');
        opts.forEach(function (o, i) {
          if (!o || !o.label) err('option ' + (i + 1) + ' has no label');
          if (!o || !o.reply) err('option ' + (i + 1) + ' has no reply — every pick gets an answer from Ollie');
        });
        var rights = opts.filter(function (o) { return o && o.right; }).length;
        if (spec.commit && rights) err('a commit choice records his view; it cannot also mark an option right');
        if (!spec.commit && rights !== 1) err('choose needs exactly one right option (or commit:true)');
        break;
      }
      case 'type': {
        if (!spec.prompt) err('type needs a prompt');
        if (num(spec.answer) === null) err('type answer must be a number');
        if (!spec.nudge) err('type needs a nudge for the first wrong try');
        if (!spec.show) err('type needs `show` — the worked answer after the second wrong try');
        replyKeys(spec.wrong, spec.answer, 'type');
        break;
      }
      case 'split': {
        var parts = spec.parts || [];
        if (!isInt(spec.number)) err('split number must be a whole number');
        if (!OPS[spec.op]) err('split op must be one of ' + Object.keys(OPS).join(', '));
        if ((spec.op === 'times' || spec.op === 'divide') && !isInt(spec.by)) err('split op ' + spec.op + ' needs a whole-number `by`');
        if (parts.length < 2) err('split needs at least 2 parts');
        var sum = parts.reduce(function (a, b) { return a + b; }, 0);
        if (sum !== spec.number) err('split parts add to ' + sum + ', not ' + spec.number);
        if (OPS[spec.op]) parts.forEach(function (p) {
          var r = opOf(spec, p);
          if (!isInt(r)) err('split part ' + p + ' gives ' + r + ' — pick parts whose results are whole numbers');
        });
        Object.keys(spec.replies || {}).forEach(function (p) {
          if (parts.indexOf(+p) < 0) err('split replies name part ' + p + ', which is not one of the parts');
          else if (OPS[spec.op]) replyKeys(spec.replies[p], opOf(spec, +p), 'split part ' + p);
        });
        break;
      }
      case 'share': {
        var groups = spec.groups || [];
        if (!isInt(spec.amount) || spec.amount <= 0 || spec.amount > 9999) err('share amount must be a whole number 1-9999');
        if (groups.length < 2 || groups.length > 4) err('share needs 2-4 groups (names)');
        var pieces = decompose(spec.amount || 0, DENOMS);
        if (pieces.length > 30) err('share amount needs ' + pieces.length + ' notes/blocks to show — keep it under 30 so tapping stays quick');
        if (groups.length && spec.amount % groups.length && !spec.remainder)
          err('share ' + spec.amount + ' between ' + groups.length + ' leaves ' + (spec.amount % groups.length) + ' over — set remainder:true if that is the point');
        break;
      }
      default: err('unknown activity type "' + spec.type + '" (choose, type, split, share)');
    }
    return e;
  }

  /* ── what a share needs, worked out once for checking and for the page ──── */

  // How much each group ends with, and what is left that can't go round.
  function shareResult(spec) {
    var n = spec.groups.length;
    return { each: Math.floor(spec.amount / n), left: spec.amount % n };
  }

  /* ── render (browser only) ──────────────────────────────────────────────── */

  var CSS = '' +
    '.act{margin-top:14px}' +
    '.act-prompt{font-size:20px;font-weight:700;margin:0 0 10px}' +
    '.act-big{font-size:40px;font-weight:800;margin:4px 0 8px}' +
    '.act-choices{display:flex;flex-wrap:wrap;gap:10px}' +
    '.act-choices.stack{flex-direction:column;align-items:stretch}' +
    '.act-choice{font:inherit;font-size:18px;font-weight:700;cursor:pointer;text-align:left;padding:12px 18px;border-radius:14px;' +
      'border:2px solid var(--ol-color-line,#EADFD0);background:var(--ol-color-surface-raised,#fff);color:inherit}' +
    '.act-choice:hover:not(:disabled){border-color:var(--ol-color-sage-strong,#3E6B57)}' +
    '.act-choice:disabled{opacity:.5;cursor:default}' +
    '.act-choice[data-picked]{opacity:1;border-color:var(--ol-color-sage-strong,#3E6B57)}' +
    '.act-reply{margin-top:12px;padding:12px 16px;border-radius:14px;font-weight:600;background:var(--ol-color-sage-soft,#E3EEE8)}' +
    '.act-reply.nudge{background:var(--ol-color-amber-wash,#FBEBDD)}' +
    '.act-row{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-top:10px}' +
    '.act-in{font:inherit;font-size:24px;font-weight:800;width:140px;padding:8px 12px;text-align:center;border-radius:12px;' +
      'border:2px solid var(--ol-color-line,#EADFD0);background:var(--ol-color-surface-raised,#fff);color:inherit}' +
    '.act-go{font:inherit;font-weight:800;cursor:pointer;padding:10px 18px;border-radius:12px;border:none;' +
      'background:var(--ol-color-sage-strong,#3E6B57);color:#fff}' +
    '.act-go:disabled{opacity:.45;cursor:default}' +
    '.act-parts{display:flex;gap:8px;align-items:stretch;margin:6px 0 4px}' +
    '.act-part{flex:1;border:2px solid var(--ol-color-line,#EADFD0);border-radius:14px;padding:10px;text-align:center}' +
    '.act-part b{display:block;font-size:30px}' +
    '.act-part small{font-size:14px;font-weight:700;opacity:.7}' +
    '.act-part em{font-style:normal;font-size:24px;font-weight:800;color:var(--ol-color-amber,#B8691E)}' +
    '.act-part.now{border-color:var(--ol-color-sage-strong,#3E6B57);background:var(--ol-color-sage-soft,#E3EEE8)}' +
    '.act-plus{align-self:center;font-size:24px;font-weight:800}' +
    '.act-table{display:grid;gap:10px;margin-top:6px}' +
    '.act-pile{border:2px dashed var(--ol-color-line,#EADFD0);border-radius:14px;min-height:150px;padding:8px}' +
    '.act-pile.mid{border-style:solid}' +
    '.act-pile h4{margin:0 0 6px;text-align:center;font-size:15px}' +
    '.act-lane{display:flex;flex-wrap:wrap;gap:5px;min-height:30px;margin-bottom:4px}' +
    '.act-m{border:none;padding:0;font:inherit;font-weight:800;font-size:12px;color:#fff;border-radius:6px;display:inline-flex;align-items:center;justify-content:center}' +
    '.act-m.d1000{width:66px;height:34px;background:#6B5B8E}.act-m.d100{width:60px;height:32px;background:#4F7F5F}' +
    '.act-m.d10{width:48px;height:28px;background:#C9792E}.act-m.d1{width:28px;height:28px;border-radius:50%;background:#D9AE3B;color:#5A4410}' +
    '.act-pile.mid .act-m{cursor:pointer}' +
    '.act-shake{animation:actsh .4s}@keyframes actsh{25%{transform:translateX(-6px)}75%{transform:translateX(6px)}}';

  function ensureCss(doc) {
    if (doc.getElementById('activities-css')) return;
    var s = doc.createElement('style'); s.id = 'activities-css'; s.textContent = CSS; doc.head.appendChild(s);
  }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

  // api: { record({part, given, correct}), done(), say(text) }
  function render(spec, host, api) {
    var doc = host.ownerDocument; ensureCss(doc);
    var box = doc.createElement('div'); box.className = 'act'; host.appendChild(box);
    var say = api.say || function () {};
    function el(html) { var d = doc.createElement('div'); d.innerHTML = html.trim(); return d.firstElementChild; }
    function reply(where, text, nudge) {
      var old = where.querySelector(':scope > .act-reply'); if (old) old.remove();
      var r = el('<div class="act-reply' + (nudge ? ' nudge' : '') + '" role="status"></div>'); r.textContent = text;
      where.appendChild(r); say(text); return r;
    }

    // One typed number, two tries, then shown. Calls then() when it ends.
    function ask(where, o, then) {
      var row = el('<div class="act-row">' + (o.label ? '<span class="act-prompt" style="margin:0">' + esc(o.label) + '</span>' : '') +
        '<input class="act-in" inputmode="decimal" autocomplete="off" aria-label="Your answer"><button type="button" class="act-go">Check</button></div>');
      where.appendChild(row);
      var inp = row.querySelector('input'), go = row.querySelector('button'), tries = 0;
      setTimeout(function () { try { inp.focus(); } catch (e) {} }, 30);
      function check() {
        var v = num(inp.value); if (v === null) return;
        tries++;
        var right = v === num(o.answer);
        api.record({ part: o.part, given: inp.value.trim(), correct: right, tries: tries });
        if (right) { inp.disabled = go.disabled = true; reply(where, o.right || 'Yes!'); then(); return; }
        if (tries === 1) { reply(where, (o.wrong && o.wrong[String(v)]) || o.nudge || 'Not quite — have another look.', true); inp.select(); return; }
        inp.disabled = go.disabled = true; reply(where, o.show, true); then();
      }
      go.onclick = check; inp.onkeydown = function (e) { if (e.key === 'Enter') check(); };
    }

    if (spec.type === 'choose') {
      box.appendChild(el('<p class="act-prompt">' + esc(spec.prompt) + '</p>'));
      if (spec.big) box.appendChild(el('<div class="act-big">' + esc(spec.big) + '</div>'));
      var list = el('<div class="act-choices' + (spec.options.some(function (o) { return o.label.length > 24; }) ? ' stack' : '') + '"></div>');
      box.appendChild(list);
      var tries = 0;
      spec.options.forEach(function (o) {
        var b = el('<button type="button" class="act-choice"></button>'); b.textContent = o.label;
        b.onclick = function () {
          tries++;
          var ok = spec.commit || !!o.right;
          api.record({ part: 'pick', given: o.label, correct: spec.commit ? null : ok, tries: tries });
          reply(box, o.reply, !ok);
          if (ok) { list.querySelectorAll('button').forEach(function (x) { x.disabled = true; }); b.setAttribute('data-picked', ''); api.done(); }
          else b.disabled = true;
        };
        list.appendChild(b);
      });
    }

    else if (spec.type === 'type') {
      box.appendChild(el('<p class="act-prompt">' + esc(spec.prompt) + '</p>'));
      ask(box, { part: 'answer', answer: spec.answer, right: spec.right, wrong: spec.wrong, nudge: spec.nudge, show: spec.show }, api.done);
    }

    else if (spec.type === 'split') {
      if (spec.prompt) box.appendChild(el('<p class="act-prompt">' + esc(spec.prompt) + '</p>'));
      var partsEl = el('<div class="act-parts"></div>'); box.appendChild(partsEl);
      var q = el('<div></div>'); box.appendChild(q);
      var results = spec.parts.map(function () { return null; });
      var paint = function (now) {
        partsEl.innerHTML = spec.parts.map(function (p, i) {
          return '<div class="act-part' + (i === now ? ' now' : '') + '"><b>' + p + '</b><small>' + esc({ halve: 'half', double: 'double', times: '× ' + spec.by, divide: '÷ ' + spec.by }[spec.op]) +
            ': </small>' + (results[i] == null ? '<small>?</small>' : '<em>' + results[i] + '</em>') + '</div>';
        }).join('<div class="act-plus">+</div>');
      };
      var step = function (i) {
        q.innerHTML = '';
        if (i === spec.parts.length) {
          paint(-1);
          var total = results.reduce(function (a, b) { return a + b; }, 0);
          ask(q, { part: 'total', label: 'Now add them: ' + results.join(' + ') + ' =', answer: total,
                   right: spec.right || (total + '. So ' + opAsk(spec, spec.number).replace('?', '').replace(/^\w/, function (c) { return c.toLowerCase(); }) + ' is ' + total + '.'),
                   nudge: 'Add the first two, then the next.', show: results.join(' + ') + ' = ' + total + '.' }, api.done);
          return;
        }
        var p = spec.parts[i], ans = opOf(spec, p), d = leadDigit(p), wrong = {};
        // the slip this activity exists for: doing it to the digit, not the part
        if (p >= 10 && isInt(opOf(spec, d)) && opOf(spec, d) !== ans) wrong[String(opOf(spec, d))] = 'That’s the digit ' + d + '. This part is ' + p + '.';
        if (p >= 10 && spec.op === 'halve') wrong[String(Math.floor(d / 2))] = 'That’s half of the digit ' + d + '. This part is ' + p + '.';
        Object.keys((spec.replies && spec.replies[p]) || {}).forEach(function (k) { wrong[k] = spec.replies[p][k]; });
        delete wrong[String(ans)];
        paint(i);
        ask(q, { part: String(p), label: opAsk(spec, p), answer: ans, wrong: wrong,
                 right: ans + '.', nudge: spec.op === 'halve' ? 'What adds to itself to make ' + p + '?' : 'Work out ' + opAsk(spec, p).replace('?', '') + ' on its own.',
                 show: opAsk(spec, p).replace('?', '') + ' is ' + ans + '.' },
            function () { results[i] = ans; paint(-1); setTimeout(function () { step(i + 1); }, 900); });
      };
      step(0);
    }

    else if (spec.type === 'share') {
      var unit = spec.unit == null ? '£' : spec.unit;
      var label = function (d) { return unit + d; };
      var n = spec.groups.length, pool = decompose(spec.amount, DENOMS), held = spec.groups.map(function () { return []; });
      var count = function (list, d) { return list.filter(function (x) { return x === d; }).length; };
      if (spec.prompt) box.appendChild(el('<p class="act-prompt">' + esc(spec.prompt) + '</p>'));
      var table = el('<div class="act-table" style="grid-template-columns:repeat(' + (n + 1) + ',1fr)"></div>'); box.appendChild(table);
      var msg = el('<div></div>'); box.appendChild(msg);
      var stuckOn = null, firstStuck = true, finished = false;
      var lanes = function (list, tappable) {
        return DENOMS.filter(function (d) { return count(list, d); }).map(function (d) {
          return '<div class="act-lane">' + list.map(function (x, i) { return x === d ? '<button type="button" class="act-m d' + d + '" data-i="' + (tappable ? i : -1) + '"' + (tappable ? '' : ' tabindex="-1"') + ' aria-label="' + label(d) + '">' + label(d) + '</button>' : ''; }).join('') + '</div>';
        }).join('');
      };
      var paintShare = function () {
        var piles = held.map(function (hd, g) { return '<div class="act-pile"><h4>' + esc(spec.groups[g]) + '</h4>' + lanes(hd, false) + '</div>'; });
        piles.splice(Math.ceil(n / 2), 0, '<div class="act-pile mid"><h4>To share</h4>' + lanes(pool, true) + '</div>');
        table.innerHTML = piles.join('');
        table.querySelectorAll('.mid .act-m').forEach(function (b) { b.onclick = function () { tap(+b.getAttribute('data-i'), b); }; });
        if (!finished && (!pool.length || (spec.remainder && pool.every(function (d) { return d === 1; }) && pool.length < n && held.every(function (hd) { return count(hd, 1) === count(held[0], 1); })))) end();
      };
      var giveTo = function (d) { var best = 0; held.forEach(function (hd, g) { if (count(hd, d) < count(held[best], d)) best = g; }); return best; };
      var tap = function (i, b) {
        var d = pool[i];
        var level = held.every(function (hd) { return count(hd, d) === count(held[0], d); });
        if (level && count(pool, d) < n) {                 // what is left of this kind can't go round
          b.classList.add('act-shake'); setTimeout(function () { b.classList.remove('act-shake'); }, 400);
          if (d > 1 && stuckOn !== d) stuck(d);
          return;
        }
        held[giveTo(d)].push(d); pool.splice(i, 1); paintShare();
      };
      var stuck = function (d) {
        stuckOn = d;
        var small = DENOMS[DENOMS.indexOf(d) + 1], k = d / small, left = count(pool, d);
        msg.innerHTML = '';
        var names = spec.groups.slice(0, -1).join(', ') + ' and ' + spec.groups[n - 1];
        reply(msg, (left === 1 ? 'One ' + label(d) + ' left' : left + ' × ' + label(d) + ' left') + ', and it can’t go to ' + (n === 2 ? 'both ' : 'all of ') + names + '. What can we do?', true);
        var opts = el('<div class="act-choices stack" style="margin-top:10px"></div>'); msg.appendChild(opts);
        [['bin', 'Throw it away'], ['swap', 'Swap ' + (left === 1 ? 'it' : 'them') + ' for ' + label(small) + ' ' + (small === 1 && unit === '£' ? 'coins' : 'pieces')], ['keep', 'Give it to ' + spec.groups[0]]].forEach(function (c) {
          var b = el('<button type="button" class="act-choice"></button>'); b.textContent = c[1];
          b.onclick = function () {
            var ok = c[0] === 'swap';
            api.record({ part: 'exchange-' + d, given: c[1], correct: ok, tries: firstStuck ? 1 : 2 });
            firstStuck = false;
            if (!ok) { reply(msg, c[0] === 'bin' ? 'Then ' + label(d) + ' just vanishes. It doesn’t add up any more. Try again.' : 'Then ' + spec.groups[0] + ' gets more. Not fair! Try again.', true); return; }
            for (var j = pool.length - 1; j >= 0; j--) if (pool[j] === d) { pool.splice(j, 1); for (var m = 0; m < k; m++) pool.push(small); }
            pool.sort(function (a, b2) { return b2 - a; });
            msg.innerHTML = ''; reply(msg, 'Swap! One ' + label(d) + ' is the same as ' + k + ' × ' + label(small) + '. Keep sharing.');
            stuckOn = null; firstStuck = true; paintShare();
          };
          opts.appendChild(b);
        });
      };
      var end = function () {
        finished = true;
        var r = shareResult(spec);
        msg.innerHTML = '';
        ask(msg, { part: 'each', label: 'How much did ' + spec.groups[0] + ' get?', answer: r.each,
                   right: spec.right || (unit + r.each + ' each' + (r.left ? ', with ' + unit + r.left + ' left over that can’t be shared.' : '.')),
                   nudge: 'Count ' + spec.groups[0] + '’s pile: the biggest ones first.',
                   wrong: spec.wrong, show: spec.groups[0] + ' has ' + unit + r.each + '.' }, api.done);
      };
      paintShare();
    }
    return box;
  }

  return { validate: validate, render: render, shareResult: shareResult, TYPES: ['choose', 'type', 'split', 'share'] };
});
