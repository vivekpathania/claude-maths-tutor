# Styling — where the child's page gets its CSS

Read this if you are changing `public/index.html` and adding Tailwind classes,
or wondering why there is a committed CSS file in a project with no build step.

## The short version

```bash
cd tools/css && npm run build      # after adding or changing a Tailwind class
```

That rewrites `public/tailwind.css`, which is **committed**. Forget it and the
page loses whatever class you added — `scripts/test-styles.js` fails and tells
you this command.

## What loads what

The child's page pulls four stylesheets, in this order:

| | |
|---|---|
| `design/ollie-theme/app.css` | the design system |
| `theme.css` | this app's own rules, and the colour variables |
| `ollie-kit/ollie/ollie.css` | Coach Ollie's dock |
| `tailwind.css` | the utilities, **last in `<head>` on purpose** |

**The order matters.** Tailwind used to arrive as a CDN script that compiled the
CSS in the browser and injected a `<style>` at run time — which landed after
every stylesheet *and* after the inline `<style>` block, so utilities won every
tie. The committed file sits last in `<head>` to keep exactly that. Move it
earlier and you hand those ties to the other rules, restyling the page in ways
nothing will warn you about.

Both dashboards are plain CSS and use no Tailwind at all.

## Why it is committed rather than built on deploy

The same reason Ollie's voice bank is: a deploy that has to build something is a
deploy that can fail, and a failed deploy means a child opens a blank page on a
school morning. Netlify publishes `public/` as it stands, with no build command,
and this keeps it that way. Cloning the repo and running `node server.js` gives
you a working page with nothing to install.

The cost is that a committed artifact can go stale, which is what
`test-styles.js` is for.

## Why not the CDN

It was `<script src="https://cdn.tailwindcss.com?plugins=forms">` in the `<head>`:

- **408 KB** of JavaScript (123 KB gzipped) against **17 KB** of CSS now
- render-blocking, so nothing painted until it had downloaded *and* run
- it compiled the CSS in the browser on every visit, on an iPad, every day
- a third party in the critical path: slow or unreachable meant a **blank** page,
  not a merely unstyled one

Tailwind's own documentation says the CDN build is not for production.

## Gotchas

- **Write classes out in full.** Tailwind scans `public/index.html` as raw text,
  so a class inside a JS string literal is found, but one assembled at run time
  (`'ol-digit--' + tone`) never can be. Project classes may be built that way;
  Tailwind utilities may not.
- **The palette lives in `theme.css`.** `tools/css/tailwind.config.js` reads the
  same `--rgb-*` variables, so `bg-app-sage` and a hand-written rule cannot
  drift apart. Adding a colour means adding it in both places.
- **`tools/css` has its own `package.json`**, like `tools/voice`. It is not in
  the app's dependencies because Netlify installs those for the serverless
  function on every deploy, and none of this is needed at run time.
