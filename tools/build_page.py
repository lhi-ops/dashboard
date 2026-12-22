#!/usr/bin/env python3
"""Turn the dashboard page (readable source, or as stored in the Claude dashboard) into the standalone docs/index.html.
   python3 tools/build_page.py page.html docs/index.html"""
import re, sys
src = open(sys.argv[1]).read(); out = sys.argv[2]
css = re.search(r'<style>([\s\S]*?)</style>', src).group(1)
script = re.search(r'<script>([\s\S]*)</script>', src).group(1)
body = src[src.index('</style>') + 8: src.index('<script>')].strip()
# wording that only fits the Claude dashboard
def swap(s, a, b):
    assert s.count(a) == 1, (s.count(a), a)
    return s.replace(a, b)
script = swap(script, 'Names show only to people with access to the registry in ActivityInfo.', 'Names are shortened to the first name and the first letter of the last name.')
script = swap(script, 'In Claude, choose <b>Share</b> above the dashboard, <b>Export</b>, then <b>PDF</b>; in a browser, press', 'Press')
body = swap(body, 'Names show only to people who can see the registry in ActivityInfo.', 'Names are shortened to the first name and the first letter of the last name.')
assert body.startswith('<div class="lhi" id="top">') and body.endswith('</div>')

LIGHT = """--color-fg: rgba(0,0,0,.9); --color-fg-muted: rgba(0,0,0,.47); --color-bg: #f9f9f9; --color-panel: #fff; --color-border-line: rgba(0,0,0,.08); --color-ok: #006c10; --color-warn: #895902; --color-bad: #a42528;
  --cds-chart-muted: #c2c2c2; --cds-chart-grid: rgba(11,11,11,.1); --cds-chart-axis: #c2c2c2; --cds-chart-status-critical: #dc3c3d; --cds-surface-popover: #fff; --cds-border: rgba(0,0,0,.08); --cds-text-secondary: rgba(0,0,0,.6); --cds-shadow-popover: 0 8px 24px rgba(0,0,0,.12), 0 2px 6px rgba(0,0,0,.08);
  --cds-chart-categorical-1: #257de0; --cds-chart-categorical-2: #f47230; --cds-chart-categorical-3: #00b894; --cds-chart-categorical-4: #f2a600; --cds-chart-categorical-5: #ee7fac; --cds-chart-categorical-6: #008a17; --cds-chart-categorical-7: #6a4ce2; --cds-chart-categorical-8: #ec4647; color-scheme: light;"""
DARK = """--color-fg: rgba(255,255,255,.93); --color-fg-muted: rgba(255,255,255,.4); --color-bg: #0b0b0b; --color-panel: #1f1f1f; --color-border-line: rgba(255,255,255,.04); --color-ok: #53c556; --color-warn: #e49c06; --color-bad: #fa8080;
  --cds-chart-muted: #5e5e5e; --cds-chart-grid: rgba(255,255,255,.1); --cds-chart-axis: #383838; --cds-chart-status-critical: #dc3c3d; --cds-surface-popover: #303030; --cds-border: rgba(255,255,255,.04); --cds-text-secondary: rgba(255,255,255,.57); --cds-shadow-popover: 0 8px 24px rgba(0,0,0,.32), 0 2px 6px rgba(0,0,0,.2);
  --cds-chart-categorical-1: #338ced; --cds-chart-categorical-2: #e76624; --cds-chart-categorical-3: #00a888; --cds-chart-categorical-4: #d28e05; --cds-chart-categorical-5: #e24d8b; --cds-chart-categorical-6: #0aac23; --cds-chart-categorical-7: #9887ef; --cds-chart-categorical-8: #eb6263; color-scheme: dark;"""
BASE = """
  /* The look of the dashboard: sizes, spacing and colors, in a light and a dark set. */
  :root { --font-anthropic-sans: ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif; --font-anthropic-serif: ui-serif, Georgia, "Iowan Old Style", "Times New Roman", serif;
  --cds-font-size-caption: .75rem; --cds-font-size-body: .875rem; --cds-font-size-heading: .9375rem; --cds-font-size-title: 1.375rem; --cds-font-weight-medium: 500;
  --cds-gap-xs: .5rem; --cds-gap-sm: .75rem; --cds-gap-md: 1rem; --cds-gap-lg: 1.75rem; --cds-gap-xl: 2.5rem; --cds-pad-xs: .375rem; --cds-pad-sm: .5rem; --cds-pad-md: .75rem; --cds-pad-lg: 1rem; --cds-radius: .5rem; --cds-dur-slow: .45s;
  LIGHT }
  /* Dark: when the system or browser asks for it, or when the reader switched to it with the button. */
  @media (prefers-color-scheme: dark) { :root:not([data-mode]) { DARK } }
  :root[data-mode=dark] { DARK }
  html { line-height: 1.5; -webkit-text-size-adjust: 100%; }
  html, body { margin: 0; background: var(--color-bg); color: var(--color-fg); }
  body { font-family: var(--font-anthropic-sans); font-size: var(--cds-font-size-body); }
  .wrap { max-width: 78rem; margin: 0 auto; padding: 1.25rem clamp(1rem, 4vw, 3rem) 3rem; box-sizing: border-box; }
  /* Plain starting point for everything inside the dashboard (no specificity, so the page's own rules always win). */
  :where(.lhi), :where(.lhi) :where(*, ::before, ::after) { box-sizing: border-box; margin: 0; padding: 0; border: 0 solid; }
  :where(.lhi) :where(h1, h2, h3, h4, h5, h6) { font-size: inherit; font-weight: inherit; }
  :where(.lhi) :where(b, strong) { font-weight: bolder; }
  :where(.lhi) :where(button, input, select, textarea) { font: inherit; letter-spacing: inherit; color: inherit; background-color: transparent; border-radius: 0; }
  :where(.lhi) :where(ol, ul) { list-style: none; }
  :where(.lhi) :where(svg, img) { display: block; vertical-align: middle; }
  :where(.lhi) :where(table) { border-collapse: collapse; text-indent: 0; border-color: inherit; }
  :where(.lhi) :where(summary) { display: list-item; }
  :where(.lhi) :where(small) { font-size: 80%; }
  .lhi [hidden] { display: none !important; }
  .dash-skeleton { background: linear-gradient(90deg, var(--color-border-line) 25%, var(--color-panel) 50%, var(--color-border-line) 75%); background-size: 200% 100%; animation: lhi-shimmer 1.4s linear infinite; border-radius: var(--cds-radius); color: transparent !important; min-height: 1.2em; }
  .dash-skeleton > * { visibility: hidden; }
  @keyframes lhi-shimmer { to { background-position: -200% 0; } }
  @media (prefers-reduced-motion: reduce) { .dash-skeleton { animation: none; } }
  #stamp { font-size: var(--cds-font-size-caption); color: var(--color-fg-muted); margin: 2rem 0 0; line-height: 1.5; }
  @media print { #stamp { display: none; } }
""".replace('LIGHT', LIGHT).replace('DARK', DARK)

MODE = "(function(){var h=document.documentElement;function s(){var t=h.getAttribute('data-theme');if(t==='light'||t==='dark'){h.setAttribute('data-mode',t)}else{h.removeAttribute('data-mode')}}s();if(typeof MutationObserver==='function'){new MutationObserver(s).observe(h,{attributes:true,attributeFilter:['data-theme']})}})();"

SHIM = r"""
// A small stand-in for the dashboard runtime: it serves the answers saved in data.json, passes each through the page's
// own loader, and runs the page's calculations in the browser.
(() => {
  const loaders = {}; const calcs = {}; const cache = {}; const listeners = []; let DATA = null; let failed = null;
  window.dash = {
    colors: [1, 2, 3, 4, 5, 6, 7, 8].map((i) => 'var(--cds-chart-categorical-' + i + ')'),
    loader(id, o) { loaders[id] = o; },
    calc(id, o) { calcs[id] = o; },
    onData(fn) { listeners.push(fn); if (DATA || failed) fn(); },
    setLink(hash) { try { history.replaceState(null, '', '#' + hash); } catch (e) { /* framed pages may not allow it */ } },
    data(id) {
      if (failed) return { status: 'error', message: failed };
      if (!DATA) return { status: 'loading' };
      if (cache[id]) return cache[id];
      try {
        if (DATA.datasets[id]) { const rows = DATA.datasets[id]; return (cache[id] = { status: 'ok', data: loaders[id] && loaders[id].fn ? loaders[id].fn({ answer: JSON.stringify(rows) }) : rows }); }
        if (calcs[id]) { const inputs = calcs[id].inputs.map((i) => { const d = window.dash.data(i); if (d.status !== 'ok') throw new Error('needs ' + i); return d.data; }); return (cache[id] = { status: 'ok', data: calcs[id].fn(...inputs) }); }
        if (loaders[id]) return (cache[id] = { status: 'ok', data: loaders[id].fn({ answer: '[]' }) }); // a source an older data file does not have yet
        return (cache[id] = { status: 'missing' });
      } catch (e) { console.error(id, e); return (cache[id] = { status: 'error', message: String(e.message || e) }); }
    },
  };
  const run = () => listeners.forEach((fn) => { try { fn(); } catch (e) { console.error(e); } });
  fetch('data.json', { cache: 'no-cache' }).then((r) => { if (!r.ok) throw new Error('data.json: HTTP ' + r.status); return r.json(); }).then((json) => {
    if (!json.generated || !json.datasets || !Object.keys(json.datasets).length) throw new Error('data.json has no data yet. Run the "Update dashboard data" workflow once.');
    DATA = json;
    document.getElementById('stamp').textContent = 'Data from ActivityInfo (LHI 1.0), updated ' + new Date(json.generated).toLocaleString('en-US', { dateStyle: 'long', timeStyle: 'short' }) + '. Reports and visit summaries are shown as written. Household names are shortened (first name and first letter of the last name); phone numbers and e-mail addresses are not part of this page or its data file.';
    run();
  }).catch((e) => { failed = String(e.message || e); document.getElementById('stamp').textContent = 'The dashboard could not load its data: ' + failed; run(); });
})();
"""
html = ('<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">\n<meta name="robots" content="noindex, nofollow">\n'
        '<title>LHI | Operations</title>\n<link rel="icon" type="image/png" href="favicon.png">\n<link rel="apple-touch-icon" href="apple-touch-icon.png">\n<script>' + MODE + '</script>\n<style>' + BASE + '</style>\n<style>' + css + '</style>\n</head>\n<body>\n<div class="wrap">\n' + body + '\n<p id="stamp">Loading data…</p>\n</div>\n'
        '<script src="d3.min.js"></script>\n<script>' + SHIM + '</script>\n<script>' + script + '</script>\n</body>\n</html>\n')
open(out, 'w').write(html); print(out, len(html.encode()))
