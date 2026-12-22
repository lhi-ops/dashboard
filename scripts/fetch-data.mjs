#!/usr/bin/env node
// LHI | Operations: nightly import from ActivityInfo (LHI 1.0) into docs/data.json. Read-only.
//
// data.json holds, for each of the page's sources, the answer in the shape the Claude dashboard's connector gives it
// (plain records for whole forms, grouped totals for pivots); the page's own loaders and calculations do the rest.
// The 53 sources are defined in scripts/queries.json (copied from the Claude dashboard's stored queries).
//
// Modes
//   node scripts/fetch-data.mjs                 live import (needs ACTIVITYINFO_TOKEN)
//   node scripts/fetch-data.mjs --seed DIR      build data.json from a folder of saved answers (one <source>.json each)
//   node scripts/fetch-data.mjs --selftest      check the grouping engine on made-up records
// Settings (environment): ACTIVITYINFO_TOKEN, AI_DATABASE (default LHI 1.0), AI_BASE, INCLUDE_NARRATIVES, INCLUDE_TEAM,
//   STRICT (default true: stop and keep the old data.json when a source does not have the expected columns)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, '..', 'docs', 'data.json');
const QUERIES = JSON.parse(fs.readFileSync(path.join(HERE, 'queries.json'), 'utf8'));
const SHAPE = JSON.parse(fs.readFileSync(path.join(HERE, 'expected-shape.json'), 'utf8'));
const TYPES = fs.existsSync(path.join(HERE, 'expected-types.json')) ? JSON.parse(fs.readFileSync(path.join(HERE, 'expected-types.json'), 'utf8')) : {};
const DB = process.env.AI_DATABASE || 'cbtzlpzmdro14ze1kl';
const BASE = (process.env.AI_BASE || 'https://www.activityinfo.org').replace(/\/$/, '');
const flag = (name, dflt) => { const v = process.env[name]; return v == null || v === '' ? dflt : !/^(false|0|no)$/i.test(v); };
const NARR = flag('INCLUDE_NARRATIVES', true); const TEAM = flag('INCLUDE_TEAM', true); const STRICT = flag('STRICT', true);
const log = (...a) => console.log(...a);

// ---------- privacy: what may leave the import ----------
// Whole-form sources: fields whose code or label looks personal are dropped; the two forms about households keep an allow-list.
const PERSONAL = /phone|e-?mail|address|contact|bank|iban|account|signature|photo|picture|attach|password|passport|birth/i;
const ALLOW = {
  survey: ['_id', 'project', 'date', 'grant_code', 'hh_name', 'survey_type', 'hh_livestock_type', 'MONTHS_SINCE_DIST', 'livestock_total', 'livestock_birth', 'livestock_death', 'livestock_sell', 'livestock_income', 'INCOME_SCORE', 'RETENTION_RATE', 'lesspref_7d', 'reduce_meals_7d', 'borrow_7d', 'livestock_milk_day', 'livestock_egg_day', 'initial_stock', 'income_cover', 'MAIN_INCOME_PROJECT_FLAG', 'life_today', 'SCHOOL_ATT_RATE', 'skills_income', 'income_main_sk', 'hh_saving', 'health_unmet', 'children_school_age', 'children_school_attend'],
  hh_visits: ['_id', 'project', 'hh', 'grant_code', 'c51fknametbv1tif', 'c4cdmysmgvz7tr52', 'c23fn2rmgx7j3jn6', 'crjdlemmgx7ihkl5', 'c8lhqdbmgx7hxct4', 'covnjnwmhbhupx63'],
};
const NARRATIVE = { grant_reports: ['progress', 'impact', 'challenges', 'next_steps', 'r_review_note'], mon_summary: null, hh_visits: ['c4cdmysmgvz7tr52'] };
const NAMES_OUT = { hh_story_people: 1, hh_visit_people: 1 }; // column position of the household name: only the first name and the first letter of the last name leave the import (Roman, Dec 21, 2026)
// the same rule as the dashboard's own nmShort: "Last, First" and an upper-case surname first are turned round; a number at the end stays, the name before it is still shortened ("Amina Khalil (2)" becomes "Amina K. (2)"); a single word of more than 14 letters is most likely two names typed together, so only its first letter leaves
function nmShort(s) { s = String(s == null ? '' : s).trim().replace(/\s+/g, ' '); if (!s) return ''; { const m = /^(.*\p{L}\S*)\s+(\(?\d+\)?)$/u.exec(s); if (m) return (/[ ,]/.test(m[1]) ? nmShort(m[1]) : m[1]) + ' ' + m[2]; } const cap = (x) => (x.length > 1 && x === x.toUpperCase() ? x.charAt(0) + x.slice(1).toLowerCase() : x); let first; let last;
  if (s.includes(',')) { const [a, b] = s.split(','); last = a.trim(); first = (b || '').trim().split(' ')[0]; } else { const w = s.split(' '); if (w.length === 1) return w[0].length > 14 ? w[0].charAt(0).toUpperCase() + '.' : cap(w[0]); while (w.length > 1 && !/^\p{L}/u.test(w[w.length - 1])) w.pop(); if (w.length === 1) return cap(w[0]); const up = (x) => x.length > 1 && x === x.toUpperCase() && /\p{Lu}/u.test(x); if (up(w[0]) && !up(w[w.length - 1])) { last = w[0]; first = w[1]; } else { first = w[0]; last = w[w.length - 1]; } }
  return first ? cap(first) + (last ? ' ' + last.charAt(0).toUpperCase() + '.' : '') : cap(last); }
const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi; const PHONE = /(?:\+|00)\d[\d\s().-]{7,}\d/g;
const scrub = (v) => (typeof v === 'string' ? v.replace(EMAIL, '[e-mail removed]').replace(PHONE, '[number removed]') : v);
function finalize(datasets) {
  const out = {};
  for (const [id, rows0] of Object.entries(datasets)) {
    let rows = Array.isArray(rows0) ? rows0 : [];
    if (QUERIES[id] && QUERIES[id].tool === 'getRecords') rows = rows.map((r) => { const o = {}; for (const [k, v] of Object.entries(r)) { if (ALLOW[id] ? !ALLOW[id].includes(k) : PERSONAL.test(k) && !/^(_id|@parent)$/.test(k)) continue; o[k] = scrub(v); } return o; });
    else rows = rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, scrub(v)])));
    if (NAMES_OUT[id] != null) rows = rows.map((r) => { const ks = Object.keys(r); const o = { ...r }; o[ks[NAMES_OUT[id]]] = nmShort(o[ks[NAMES_OUT[id]]]); return o; });
    if (id === 'mon_team' && !TEAM) rows = [];
    if (!NARR && id in NARRATIVE) rows = NARRATIVE[id] ? rows.map((r) => { const o = { ...r }; NARRATIVE[id].forEach((k) => { if (k in o) o[k] = ''; }); return o; }) : [];
    out[id] = rows;
  }
  // audit: no e-mail address may be left anywhere
  const bad = []; for (const [id, rows] of Object.entries(out)) for (const r of rows) for (const v of Object.values(r)) if (typeof v === 'string' && /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(v)) bad.push(id);
  if (bad.length) throw new Error('Privacy audit: e-mail addresses left in ' + [...new Set(bad)].join(', '));
  return out;
}
// every source must have the columns the page expects (taken from the Claude dashboard's answers on Dec 17, 2026)
function checkShape(datasets) {
  const problems = [];
  for (const id of Object.keys(QUERIES)) {
    const rows = datasets[id]; const want = SHAPE[id] || [];
    if (!rows) { problems.push(id + ': missing'); continue; }
    if (!rows.length) { if ((SHAPE._rows || {})[id] > 0) problems.push(id + ': no rows (the Claude dashboard had ' + SHAPE._rows[id] + ')'); continue; }
    const have = new Set(); rows.forEach((r) => Object.keys(r).forEach((k) => have.add(k)));
    if (QUERIES[id].tool === 'pivot') { const got = Object.keys(rows[0]); const nd = (QUERIES[id].rows || []).length; const ms = QUERIES[id].measures.map((m) => m.label); if (got.length !== nd + ms.length || got.slice(nd).join('|') !== ms.join('|')) problems.push(id + ': columns are [' + got.join(', ') + '], expected ' + nd + ' group columns and then [' + ms.join(', ') + ']'); }
    else { const miss = want.filter((k) => !have.has(k) && !(ALLOW[id] && !ALLOW[id].includes(k)) && !PERSONAL.test(k)); if (miss.length) problems.push(id + ': fields not returned: ' + miss.slice(0, 12).join(', ') + (miss.length > 12 ? ' …' : '')); }
  }
  // kinds of values: a number, a date or a text must sit where the Claude dashboard's answers have one
  const kind = (v) => (v == null || v === '' ? null : typeof v === 'number' ? 'n' : /^\d{4}(-\d{2}){0,2}$/.test(String(v)) ? 'd' : !Number.isNaN(Number(v)) && String(v).trim() !== '' ? 'n' : 's');
  for (const id of Object.keys(QUERIES)) { const rows = datasets[id] || []; if (!rows.length) continue; const what = (x) => ({ n: 'numbers', d: 'dates', s: 'texts' })[x];
    if (QUERIES[id].tool === 'pivot') { // totals must be numbers; a group field asked by day, month or year must be a date (group columns are not compared by position: their order and labels can differ)
      const ks = Object.keys(rows[0]); const dims = QUERIES[id].rows || []; const bad = new Set();
      rows.forEach((r) => { ks.forEach((k, i) => { const kd = kind(r[k]); if (!kd) return; if (i >= dims.length ? kd === 's' : dims[i].dateLevel && kd !== 'd') bad.add(k + ' holds ' + what(kd)); }); });
      bad.forEach((b) => problems.push(id + ': ' + b)); continue; }
    const want = TYPES[id]; if (!want) continue; const seen = {};
    rows.forEach((r) => { Object.keys(r).forEach((k) => { const kd = kind(r[k]); if (kd) (seen[k] = seen[k] || new Set()).add(kd); }); });
    Object.entries(want).forEach(([key, w]) => { const g = seen[key]; if (!g) return; const off = [...g].filter((x) => !w.includes(x) && !(x !== 's' && w.includes('s'))); if (off.length) problems.push(id + ': ' + key + ' holds ' + off.map(what).join(' and ') + ', expected ' + w.split('').map(what).join(' or ')); }); }
  return problems;
}
function write(datasets, note, saved) {
  const fin = finalize(datasets); const problems = saved && !process.env.CHECK_SAVED ? [] : checkShape(fin);
  if (problems.length) { log('\nSources that do not match what the page expects:'); problems.forEach((p) => log('  - ' + p)); if (STRICT) { log('\nStopped: docs/data.json was left as it is. Set STRICT=false to write anyway.'); process.exit(1); } }
  const doc = { generated: new Date().toISOString(), database: DB, narratives: NARR, note: note || '', datasets: fin };
  fs.writeFileSync(OUT, JSON.stringify(doc)); log('\nWrote ' + path.relative(process.cwd(), OUT) + ': ' + Object.keys(fin).length + ' sources, ' + Object.values(fin).reduce((s, r) => s + r.length, 0) + ' rows, ' + Math.round(fs.statSync(OUT).size / 1024) + ' KB');
}

// ---------- the grouping engine (what a pivot does) ----------
const fmtDate = (v, level) => { const s = String(v == null ? '' : v); if (!s) return ''; return level === 'YEAR' ? s.slice(0, 4) : level === 'MONTH' || level === 'MONTHYEAR' ? s.slice(0, 7) : level === 'DATE' ? s.slice(0, 10) : s; };
// base: { rows, dim(row, i) -> value, dimNames[], measures: [{label, aggregation, value(row)}] }
function group(base) {
  const m = new Map();
  for (const row of base.rows) {
    const vals = base.dimNames.map((_, i) => [].concat(base.dim(row, i)).filter((v) => v != null && v !== '')); if (vals.some((v) => !v.length)) continue; // a pivot leaves out records whose group value is empty
    const keys = vals.reduce((acc, v) => acc.flatMap((a) => v.map((x) => a.concat([x]))), [[]]);
    for (const key of keys) { const k = JSON.stringify(key); let g = m.get(k); if (!g) { g = { key, acc: base.measures.map((ms) => (ms.aggregation === 'COUNT_DISTINCT' ? new Set() : 0)), any: base.measures.map(() => false) }; m.set(k, g); }
    base.measures.forEach((ms, i) => { if (ms.aggregation === 'COUNT') { g.acc[i] += 1; g.any[i] = true; return; } const v = ms.value(row); if (v == null || v === '') return; g.any[i] = true; if (ms.aggregation === 'COUNT_DISTINCT') g.acc[i].add(String(v)); else { const n = Number(v); if (!Number.isNaN(n)) g.acc[i] += n; } }); }
  }
  return [...m.values()].filter((g) => g.any.some(Boolean)).map((g) => { const o = {}; base.dimNames.forEach((n, i) => { o[n] = g.key[i]; }); base.measures.forEach((ms, i) => { o[ms.label] = ms.aggregation === 'COUNT_DISTINCT' ? g.acc[i].size : g.acc[i]; }); return o; });
}

// ---------- ActivityInfo ----------
async function api(p, body) {
  const tok = process.env.ACTIVITYINFO_TOKEN; if (!tok) throw new Error('ACTIVITYINFO_TOKEN is not set');
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(BASE + p, { method: body ? 'POST' : 'GET', headers: { Authorization: 'Basic ' + Buffer.from('anything:' + tok).toString('base64'), Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    if (res.ok) return res.json();
    if ((res.status === 429 || res.status >= 500) && attempt < 4) { await new Promise((r) => setTimeout(r, 2000 * attempt)); continue; }
    const t = await res.text().catch(() => ''); const e = new Error(p + ': HTTP ' + res.status + ' ' + t.slice(0, 200)); e.status = res.status; throw e;
  }
}
const FIELD_SKIP = /^(section|subform|attachment|signature|barcode|geoarea)/i;
class Source {
  constructor() { this.forms = new Map(); this.schemas = new Map(); this.rowsCache = new Map(); }
  async init() { const tree = await api('/resources/databases/' + DB); const res = tree.resources || []; this.byId = new Map(res.map((r) => [r.id, r])); res.filter((r) => /FORM/i.test(r.type || '')).forEach((r) => { const k = r.label.trim(); if (!this.forms.has(k)) this.forms.set(k, []); this.forms.get(k).push(r); }); log('Database ' + (tree.label || DB) + ': ' + res.length + ' resources'); }
  formId(name) { const last = String(name).split('/').pop().trim(); const hits = this.forms.get(last) || []; if (!hits.length) throw new Error('Form not found: ' + name); if (hits.length === 1) return hits[0].id; const folder = String(name).includes('/') ? String(name).split('/').slice(-2, -1)[0].trim() : null; const pick = folder ? hits.find((h) => (this.byId.get(h.parentId) || {}).label === folder) : null; if (pick) return pick.id; throw new Error('Several forms are called "' + last + '": give the folder too'); }
  async schema(id) { if (!this.schemas.has(id)) { const s = await api('/resources/form/' + id + '/schema'); s.fields = (s.elements || []).filter((e) => !FIELD_SKIP.test(e.type || '')); s.parent = s.parentFormId || s.subFormOf || (this.byId.get(id) || {}).parentFormId || (/SUB/i.test((this.byId.get(id) || {}).type || '') ? (this.byId.get(id) || {}).parentId : null) || null; this.schemas.set(id, s); } return this.schemas.get(id); }
  // every record of a form: { _id, '@parent', <field id>: value }
  async rows(id) {
    if (this.rowsCache.has(id)) return this.rowsCache.get(id);
    const s = await this.schema(id); const cols = [{ id: '_id', expression: '_id' }, ...s.fields.map((f) => ({ id: f.id, expression: f.id }))];
    const ask = (extra) => api('/resources/query/rows', { rowSources: [{ rootFormId: id }], columns: cols.concat(extra), truncateStrings: false });
    let rows = null; if (s.parent) { for (const ex of ['@parent', 'parent._id', '_parent']) { try { rows = await ask([{ id: '@parent', expression: ex }]); if (rows.some((r) => r['@parent'])) break; rows = null; } catch (e) { if (e.status !== 400) throw e; } } if (!rows) log('  ! parent records of ' + s.label + ' could not be read'); }
    if (!rows) rows = await ask([]);
    const norm = (f, v) => { if (v == null || v === '') return null; const tp = f.type || ''; const P = f.typeParameters || {}; if (/reference/i.test(tp)) { const one = (x) => String(typeof x === 'object' ? x.recordId || x.id || '' : x).split(':').pop(); return Array.isArray(v) ? v.map(one).join(', ') : String(v).includes(',') && /multi/i.test(tp) ? String(v).split(',').map((x) => one(x.trim())).join(', ') : one(v); }
      if (/enum|select/i.test(tp)) { const lab = new Map((P.values || []).map((o) => [o.id, o.label])); let arr = Array.isArray(v) ? v : [v]; if (!Array.isArray(v) && typeof v === 'string' && v.includes(',') && !lab.has(v) && !(P.values || []).some((o) => o.label === v)) { const opts = (P.values || []).filter((o) => v.includes(o.label) || v.includes(o.id)); if (opts.length > 1) arr = opts.map((o) => o.label); } return arr.map((x) => lab.get(x) || x).join(', '); }
      return v; };
    const out = rows.map((r) => { const o = { _id: r._id }; if (r['@parent']) o['@parent'] = String(r['@parent']).split(':').pop(); s.fields.forEach((f) => { o[f.id] = norm(f, r[f.id]); }); return o; });
    log('  ' + s.label + ': ' + out.length + ' records'); this.rowsCache.set(id, out); return out;
  }
  field(s, name) { return s.fields.find((f) => f.code === name) || s.fields.find((f) => f.id === name) || s.fields.find((f) => f.label === name) || null; }
  // how to get from one form to another: over reference fields and the parent link, at most three steps
  async pathTo(fromId, toId) { if (fromId === toId) return []; const seen = new Set([fromId]); let frontier = [{ id: fromId, path: [] }]; for (let depth = 0; depth < 3; depth++) { const next = []; for (const n of frontier) { const s = await this.schema(n.id); const hops = s.fields.filter((f) => /reference/i.test(f.type || '')).map((f) => ({ via: f.id, to: (f.typeParameters || {}).range ? (f.typeParameters.range[0] || {}).formId : (f.typeParameters || {}).formId })).filter((h) => h.to); if (s.parent) hops.unshift({ via: '@parent', to: s.parent }); for (const h of hops) { if (seen.has(h.to)) continue; const p = n.path.concat([h]); if (h.to === toId) return p; seen.add(h.to); next.push({ id: h.to, path: p }); } } frontier = next; } return null; }
  async getRecords(def) { const id = this.formId(def.form); const s = await this.schema(id); const rows = await this.rows(id); return rows.map((r) => { const o = { _id: r._id }; if (r['@parent']) o['@parent'] = r['@parent']; s.fields.forEach((f) => { o[f.code || f.id] = r[f.id]; }); return o; }); }
  async pivot(def, name) {
    const baseForm = def.measures[0].form; const bid = this.formId(baseForm); const bs = await this.schema(bid); const rows = await this.rows(bid); const idx = new Map();
    const lookup = async (fid) => { if (!idx.has(fid)) idx.set(fid, new Map((await this.rows(fid)).map((r) => [r._id, r]))); return idx.get(fid); };
    const dims = []; for (const d of def.rows || []) { const fid = this.formId(d.form); const fs2 = await this.schema(fid); const f = this.field(fs2, d.field); if (!f) throw new Error(name + ': field ' + d.field + ' not found on ' + d.form); const p = await this.pathTo(bid, fid); if (!p) throw new Error(name + ': no link from ' + baseForm + ' to ' + d.form); const maps = []; for (const h of p) maps.push([h.via, await lookup(h.to)]); if (p.length) log('    ' + name + ': ' + d.form + ' reached through ' + p.map((h) => h.via).join(' > ')); dims.push({ label: f.label, level: d.dateLevel, get: (row) => { let cur = [row]; for (const [via, m] of maps) cur = cur.flatMap((r) => String(r[via] || '').split(', ').filter(Boolean).map((x) => m.get(x)).filter(Boolean)); return cur.map((r) => fmtDate(r[f.id], d.dateLevel)); } }); }
    const measures = def.measures.map((m) => { if (!m.field) return { label: m.label, aggregation: 'COUNT' }; const f = this.field(bs, m.field); if (!f) throw new Error(name + ': field ' + m.field + ' not found on ' + m.form); return { label: m.label, aggregation: m.aggregation, value: (row) => row[f.id] }; });
    return group({ rows, dimNames: dims.map((d) => d.label), dim: (row, i) => dims[i].get(row), measures });
  }
}

// ---------- run ----------
async function live() {
  const src = new Source(); await src.init(); const datasets = {}; const failed = [];
  for (const [id, def] of Object.entries(QUERIES)) { try { datasets[id] = def.tool === 'getRecords' ? await src.getRecords(def) : await src.pivot(def, id); log(id + ': ' + datasets[id].length + ' rows'); } catch (e) { failed.push(id + ': ' + e.message); log(id + ': FAILED ' + e.message); } }
  if (failed.length && STRICT) { log('\n' + failed.length + ' sources failed; docs/data.json was left as it is.'); process.exit(1); }
  write(datasets, 'Imported from ActivityInfo');
}
function seed(dir) { const datasets = {}; for (const id of Object.keys(QUERIES)) { const f = path.join(dir, id + '.json'); datasets[id] = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : []; } write(datasets, 'Saved answers of the Claude dashboard, ' + path.basename(dir), true); }
function selftest() {
  const rows = [{ d: '2026-03-04', c: 'A', n: 2, who: 'x' }, { d: '2026-03-20', c: 'A', n: 3, who: 'x' }, { d: '2026-04-01', c: 'B', n: 5, who: 'y' }, { d: '2026-04-02', c: '', n: 9, who: 'z' }];
  const got = group({ rows, dimNames: ['Month', 'Code'], dim: (r, i) => (i ? r.c : fmtDate(r.d, 'MONTH')), measures: [{ label: 'n', aggregation: 'SUM', value: (r) => r.n }, { label: 'records', aggregation: 'COUNT' }, { label: 'people', aggregation: 'COUNT_DISTINCT', value: (r) => r.who }] });
  const want = [{ Month: '2026-03', Code: 'A', n: 5, records: 2, people: 1 }, { Month: '2026-04', Code: 'B', n: 5, records: 1, people: 1 }];
  if (JSON.stringify(got) !== JSON.stringify(want)) { console.error('selftest failed', got); process.exit(1); }
  const nm = [['Amina Khalil', 'Amina K.'], ['KHALIL Amina', 'Amina K.'], ['Khalil, Amina Noor', 'Amina K.'], ['Amina K.', 'Amina K.'], ['amina', 'amina'], ['Aminakhalilhassan', 'A.'], ['Amina Khalil (2)', 'Amina K. (2)'], ['KHALIL, Amina 3', 'Amina K. 3'], ['Amina Khalil (mother)', 'Amina K.'], ['Amina Khalil -', 'Amina K.'], ['Household 12', 'Household 12'], ['', '']].filter(([i, w]) => nmShort(i) !== w);
  if (nm.length) { console.error('selftest (names) failed', nm); process.exit(1); }
  const fin = finalize({ hh_story_people: [{ hh: 'c1', 'Name (First + Last)': 'Amina Khalil', Gender: 'Female', n: 1 }] }).hh_story_people[0];
  if (fin['Name (First + Last)'] !== 'Amina K.') { console.error('selftest (name column) failed', fin); process.exit(1); }
  const multi = group({ rows: [{ t: ['Ann', 'Ben'], c: 'P1' }, { t: ['Ann'], c: 'P2' }], dimNames: ['Code', 'Name'], dim: (r, i) => (i ? r.t : r.c), measures: [{ label: 'n', aggregation: 'COUNT' }] });
  if (multi.length !== 3) { console.error('selftest (several values) failed', multi); process.exit(1); }
  const f = finalize({ hh_story_people: [{ a: 'id1', name: 'Jane Doe', g: 'Female' }], grant_reports: [{ _id: '1', impact: 'Write to jane@example.org or +256 700 123 456', contact_phone: '1' }] });
  if (f.hh_story_people[0].name !== 'Jane D.' || /@|\+256/.test(f.grant_reports[0].impact) || 'contact_phone' in f.grant_reports[0]) { console.error('privacy selftest failed', f); process.exit(1); }
  log('selftest ok');
}
const a = process.argv.slice(2);
if (a[0] === '--selftest') selftest(); else if (a[0] === '--seed') seed(a[1]); else live().catch((e) => { console.error('Import failed: ' + e.message); process.exit(1); });
