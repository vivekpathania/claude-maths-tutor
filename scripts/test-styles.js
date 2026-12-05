// test-styles.js — the committed Tailwind CSS must cover the page that uses it.
//
//   node scripts/test-styles.js
//
// The child's page used to load Tailwind from a CDN: 408 KB of JavaScript in the
// <head>, render-blocking, which compiled the CSS in the browser on every visit.
// Nothing painted until it had downloaded and run, and if cdn.tailwindcss.com was
// slow or unreachable the page was blank rather than merely unstyled.
//
// It is now built ahead of time from the classes the page actually uses
// (tools/css, `npm run build`) and committed as public/tailwind.css — 17 KB, the
// same arrangement as Ollie's voice bank, which is rendered on the parent's Mac
// and committed rather than generated at deploy time.
//
// The cost of a committed artifact is that it can go stale: add a utility to the
// page, forget to rebuild, and the styling silently breaks. That is what this
// checks. It is the same job test-voice.js does for a bank line that was never
// recorded.
//
// Plain node, no framework, no database, and no need for tailwind to be installed.

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
let pass = 0, fails = 0;
function t(name, fn) {
  try { fn(); pass++; console.log('ok    ' + name); }
  catch (e) { fails++; console.log('FAIL  ' + name + '\n        ' + e.message); }
}
const truthy = (v, msg) => { if (!v) throw new Error(msg); };

const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
const tw = fs.readFileSync(path.join(ROOT, 'public', 'tailwind.css'), 'utf8');

// Every stylesheet the page loads, plus its own <style> blocks. A class may be
// defined in any of them; this test only cares that it is defined SOMEWHERE.
function cssFiles(dir, acc) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, e.name);
    if (e.isDirectory()) cssFiles(f, acc);
    else if (e.name.endsWith('.css')) acc.push(f);
  }
  return acc;
}
let corpus = cssFiles(path.join(ROOT, 'public'), []).map((f) => fs.readFileSync(f, 'utf8')).join('\n');
(html.match(/<style>[\s\S]*?<\/style>/g) || []).forEach((b) => { corpus += b; });
// Tailwind escapes dots and brackets in selectors (.gap-1\.5, .text-\[10px\]).
corpus = corpus.replace(/\\/g, '');

// Classes written out in full in a class="..." attribute — including the ones in
// JS string literals, which are written the same way. A class ASSEMBLED at run
// time cannot be found by this, and cannot be found by Tailwind's own scanner
// either, which is the reason to keep writing them out in full.
const used = new Set();
let m; const re = /class="([^"]+)"/g;
while ((m = re.exec(html))) m[1].split(/\s+/).forEach((c) => used.add(c));
const CONCAT = /['"(){}+?:]|^\+$/;   // fragments of a JS expression, not a class

// Known-undefined project classes. Not Tailwind's business, and each was already
// undefined before the CDN was removed — listed so a NEW undefined class stands out
// instead of hiding among them.
const DEAD = new Set(['fb-body', 'lesson-body', 'ol-worked', 'ol-chart-host']);

const real = [...used].filter((c) => c && !CONCAT.test(c) && !DEAD.has(c));
const missing = real.filter((c) => corpus.indexOf('.' + c) < 0);

/* ── the thing that can go stale ──────────────────────────────────────────── */

t('every class the page uses is defined in some stylesheet it loads', () => {
  truthy(missing.length === 0,
    `${missing.length} class(es) have no rule anywhere — if these are Tailwind utilities, ` +
    `rebuild with: cd tools/css && npm run build\n        ` + missing.join(' '));
});

t('the committed CSS is not empty, and carries Preflight', () => {
  truthy(tw.length > 5000, `public/tailwind.css is only ${tw.length} bytes — did the build fail?`);
  truthy(/\*,\s*::before/.test(tw) || /::backdrop/.test(tw),
    'Preflight is missing — the CDN build included it, so every heading and form control would shift');
});

/* ── and the regression that started it ───────────────────────────────────── */

t('the page no longer loads Tailwind from a CDN', () => {
  truthy(!/cdn\.tailwindcss\.com/.test(html),
    'the CDN script is back: 408 KB of render-blocking JavaScript, and a blank page if it is unreachable');
  truthy(!/tailwind\.config\s*=/.test(html),
    'the runtime config block is back — the config belongs in tools/css/tailwind.config.js now');
});

t('it loads the committed stylesheet, LAST in head', () => {
  const link = html.indexOf('<link rel="stylesheet" href="/tailwind.css">');
  truthy(link >= 0, 'public/tailwind.css is never loaded');
  const head = html.indexOf('</head>');
  const lastOtherCss = html.lastIndexOf('<link rel="stylesheet"', link - 1);
  const lastStyle = html.lastIndexOf('</style>', head);
  truthy(link > lastOtherCss && link > lastStyle,
    'the CDN injected its styles at run time, after every other stylesheet AND the inline <style>. ' +
    'Loading it earlier hands those ties to the other rules and quietly restyles the page.');
});

console.log('\n' + (fails ? fails + ' FAILED, ' : '') + pass + ' passed');
process.exitCode = fails ? 1 : 0;
