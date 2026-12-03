#!/usr/bin/env node
// LHI dashboard data import
// -------------------------------------------------------------------------------------------
// Reads forms from the ActivityInfo database "LHI 1.0" (read-only), keeps only the fields listed
// in FORMS below, aggregates them, and writes docs/data.json for the dashboard page.
//
// Privacy rules built into this script:
//   1. Allow-list. Each form names the fields that may be read. Every other field (names, phone
//      numbers, addresses, dates of birth, case notes, signatures ...) is dropped in memory the
//      moment a form is fetched. Nothing fetched is ever written to disk except the final file.
//   2. Person-level forms (Household Registry, Client, surveys, visits) leave only as counts and
//      sums, except Household Survey rows, where the household is replaced by a random pseudonym.
//   3. Case-level distribution codes (one household per record, e.g. resettlement case numbers)
//      are replaced by a pseudonym.
//   4. Free text that is kept (project and grant descriptions, LHI's sector and type definitions)
//      has e-mail addresses and phone numbers removed. Text that staff and partners write about
//      their work can name people, and a script cannot remove names reliably. It is published only
//      when switched on, with e-mail addresses and phone numbers removed: the written parts of
//      reports (INCLUDE_NARRATIVES=true) and the summaries of monitoring visits, which follow the
//      same switch unless INCLUDE_VISIT_SUMMARIES is set.
//   5. Audit. Before writing, the output is scanned for forbidden field names, e-mail addresses
//      and phone-like numbers. If anything is found the script stops and writes nothing.
//
// Usage:   ACTIVITYINFO_TOKEN=... node scripts/fetch-data.mjs
// Options: INSPECT=true   only list each form's record count and field names (no values), write nothing
//          INCLUDE_NARRATIVES=true        include the written parts of reports and the visit summaries (they name people)
//          INCLUDE_VISIT_SUMMARIES=true|false   set the visit summaries separately from the report texts
//          AI_FIXTURES=dir   read <form key>.json from a folder instead of the network (tests)
//          OUT=path          output file (default docs/data.json)

import { writeFile, readFile, mkdir } from 'node:fs/promises';
import { createHash, randomBytes } from 'node:crypto';
import { dirname } from 'node:path';

const TOKEN = process.env.ACTIVITYINFO_TOKEN || '';
const BASE = (process.env.ACTIVITYINFO_URL || 'https://www.activityinfo.org').replace(/\/$/, '');
const FIXTURES = process.env.AI_FIXTURES || '';
const INSPECT = process.env.INSPECT === 'true';
const INCLUDE_NARRATIVES = process.env.INCLUDE_NARRATIVES === 'true';
// visit summaries follow the report texts unless they have a setting of their own
// Team members of monitoring visits (staff names). On unless INCLUDE_TEAM=false.
const INCLUDE_TEAM = process.env.INCLUDE_TEAM !== 'false';
const DATABASE_ID = 'cbtzlpzmdro14ze1kl'; // LHI 1.0
const INCLUDE_VISIT_SUMMARIES = process.env.INCLUDE_VISIT_SUMMARIES ? process.env.INCLUDE_VISIT_SUMMARIES === 'true' : INCLUDE_NARRATIVES;
const OUT = process.env.OUT || 'docs/data.json';

// Projects whose distributions are recorded per household (the code can be a case number).
const CASE_LEVEL_PROJECTS = ['LHI_US_AmericanFork_Housing', 'LHI_US_AmericanFork_Hub', 'LHI_US_AmericanFork_Maternal', 'LHI_US_AmericanFork_Family'];
// Countries of origin with fewer client households than this are grouped as "Other countries".
const SMALL_CELL = 5;

// ---- the allow-list: form id, and the only fields that may be read from it ----------------
const FORMS = {
  project: { id: 'c7t6x28mdro14ze1kt', name: 'Project', keep: ['_id', 'project_code', 'project_status', 'project_org', 'project_country', 'project_sector', 'project_name', 'project_web_program', 'project_tier', 'project_start', 'project_end', 'project_budget', 'project_location', 'project_description'], need: ['project_code', 'project_status'] },
  org: { id: 'cboe6bmmdro14ze1l8', name: 'Organization', keep: ['_id', 'org_abbr', 'org_name'], need: ['org_abbr'] },
  country: { id: 'ci48dgymdro14ze1li', name: 'Country', keep: ['_id', 'country_name'], need: ['country_name'] },
  location: { id: 'c7eyaa8mdro14ze1lb', name: 'Location', keep: ['_id', 'location_name', 'location_gps', 'location_gps.latitude', 'location_gps.longitude'], need: ['location_name'] },
  response: { id: 'c2p1fgomdx5q3da1y', name: 'Response', keep: ['_id', 'response_name'], need: ['response_name'] },
  item: { id: 'ciqgnvcmdro14ze1l9', name: 'Item', keep: ['_id', 'item_name'], need: ['item_name'] },
  sector: { id: 'cqahtpamdx5irmgs', name: 'Sector', keep: ['_id', 'sector_name', 'sector_definition'], need: ['sector_name'] },
  type: { id: 'cq0e2ocmssou1iv1f', name: 'Type', keep: ['_id', 'type_name', 'type_definition'], need: ['type_name'] },
  grant: { id: 'crny6rvmftlj9f0e', name: 'Grant', keep: ['_id', 'grant_code', 'grant_start', 'grant_end', 'grant_budget', 'grant_description'], need: ['grant_code', 'grant_start'] },
  report: { id: 'c3gddpxme5h2rcua', name: 'Report', keep: ['_id', 'date', 'report_date', 'report_type', 'project_code_calc', 'mhpss_total_part_hrs', 'mhpss_total_act_hrs', 'pss_unq_part_month', 'mh_unq_part_month', 'med_total_treatments', 'med_total_severe', 'med_uniq_minor', 'med_uniq_adult', 'volunteer_total_hrs', 'ed_adult_activity_hrs', 'ed_uniq_part_adult_total', 'shelter_minors', 'shelter_adults', ...(INCLUDE_NARRATIVES ? ['progress', 'impact', 'challenges', 'next_steps'] : [])], need: ['date', 'project_code_calc', 'report_type'] },
  inkind: { id: 'chkrlrdmdro14ze1lh', name: 'In-Kind Assistance', keep: ['_id', 'date', 'dist_code', 'project_code_calc', 'dist_country', 'dist_location', 'dist_response', 'dist_item_label', 'dist_item_count', 'dist_hh', 'dist_indv', 'dist_indv_adult', 'dist_indv_minor', 'dist_fmv', 'dist_weight_kg', 'dist_revolve_group'], need: ['date', 'dist_code', 'project_code_calc', 'dist_fmv'] },
  itemline: { id: 'cflrslrmdro14ze1kp', name: 'Item Selection', keep: ['_id', 'Parent', '@parent', 'item_ref', 'item_category', 'item_source', 'item_count', 'item_fmv', 'item_weight_kg'], need: ['item_ref', 'item_fmv'] },
  grReport: { id: 'cr8k3rcmdro14ze1kr', name: 'LHI_GR Report', keep: ['_id', 'date', 'project_code_calc', 'mhpss_total_part_hrs', 'mhpss_total_act_hrs', 'volunteer_total_hrs', 'ed_adult_activity_hrs', 'volunteer_poc_nr'], need: ['date', 'project_code_calc'] },
  grVol: { id: 'c6odk42mfrc80izx', name: 'Serres Volunteer Hours', keep: ['_id', 'date', 'volunteer_total_hrs', 'volunteer_coord_hrs', 'volunteer_nonpoc_hrs', 'volunteer_coord_nr', 'volunteer_nonpoc_nr'], need: ['date'] },
  camp: { id: 'cd26kb8mfr86xvx8', name: 'Serres Camp Population', keep: ['_id', 'date', 'population_camp', 'total_camps_population', 'pss_unq_part_month'], need: ['date'] },
  visit: { id: 'crq2ehzmm7wbums4x', name: 'Household Visit', keep: ['_id', 'date', 'visit_hrs', 'indv_count', 'volunteer_total_hrs'], need: ['date'] },
  client: { id: 'cw6tvm6mm7w6f993k', name: 'Client', keep: ['_id', 'hh_country', 'hh_members', 'hh_adult', 'hh_minor'], need: ['hh_country'] },
  registry: { id: 'cmjhhe6mdro14ze1lj', name: 'Household Registry', keep: ['_id', 'project', 'registry_gender', 'registry_status', 'registry_country', 'registry_adult_count', 'registry_minor_count'], need: ['project'] },
  survey: { id: 'cm2c1yhme7bwuyltm', name: 'Household Survey', keep: ['_id', 'hh_name', 'project', 'date', 'survey_type', 'hh_livestock_type', 'MONTHS_SINCE_DIST', 'livestock_total', 'livestock_birth', 'livestock_death', 'livestock_sell', 'livestock_income', 'INCOME_SCORE', 'RETENTION_RATE', 'lesspref_7d', 'reduce_meals_7d', 'borrow_7d', 'livestock_milk_day'], need: ['hh_name', 'project', 'MONTHS_SINCE_DIST'] },
  mhpssUa: { id: 'c8h29f0mj2wtogs2', name: 'OP_UA MHPSS Survey', keep: ['_id', 'date', 'attendance_safe_num', 'attendance_connect_num', 'attendance_learn_num', 'attendance_relevance_num', 'attendance_impact_num'], need: ['date'] },
  mhpssCamp: { id: 'c5hldsbmnt54y8zvj', name: 'Camp Survey', keep: ['_id', 'date', 'attendance', 'attendance_safe_num', 'attendance_connect_num', 'attendance_learn_num', 'attendance_relevance_num', 'attendance_impact_num'], need: ['date'] },
  // The monitoring form's fields have no codes, so the API names them by label or by id.
  monitoring: { id: 'civth8xmh26i4jo2', name: 'Monitoring - Project Visit', keep: ['date', 'start', 'status', 'project', 'summary', 'team'], need: [],
    // reduce each visit straight away to its last day, first day, status, the project it points to and, only when
    // switched on, its summary; the other notes of a visit (takeaways, next steps, team members) are never read
    transform: (r) => ({ date: r['Last Day'] ?? r.Date ?? r.cqt1af4mh26iou84 ?? null, start: r['Start Day'] ?? r.cmohsvomx55ppwx4 ?? null, status: r.Status ?? r.cwzodltmh4irtaqk ?? null, project: Object.values(r).map(refId).find((v) => typeof v === 'string' && PROJECT_IDS.has(v)) || null, summary: INCLUDE_VISIT_SUMMARIES ? r.Summary ?? r.csnp301mx55se3s8 ?? null : null, team: INCLUDE_TEAM ? r['Team Member'] ?? r.cmr3uihmioosnh38fy ?? null : null }) },
};

// ---- small helpers -------------------------------------------------------------------------
const log = (...a) => console.log(...a);
const fail = (msg) => { console.error('\nSTOPPED: ' + msg + '\nNothing was written.'); process.exit(1); };
const num = (v) => (v === null || v === undefined || v === '' || isNaN(Number(v)) ? null : Number(v));
const n0 = (v) => num(v) ?? 0;
const round = (v, d = 2) => (v === null || v === undefined ? v : Math.round(v * 10 ** d) / 10 ** d);
const day = (v) => { if (v === null || v === undefined || v === '') return null; if (typeof v === 'number') return new Date(v).toISOString().slice(0, 10); const s = String(v); return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : /^\d{4}-\d{2}$/.test(s) ? s + '-01' : null; };
const month = (v) => { if (v === null || v === undefined || v === '') return null; if (typeof v === 'number') return new Date(v).toISOString().slice(0, 7); const s = String(v); return /^\d{4}-\d{2}/.test(s) ? s.slice(0, 7) : null; };
const refId = (v) => (v && typeof v === 'object' ? v.id || v._id || null : v || null);
const PROJECT_IDS = new Set();
const SALT = randomBytes(16).toString('hex');
const pseudonym = (prefix, id) => prefix + createHash('sha256').update(SALT + String(id)).digest('hex').slice(0, 8);
// remove e-mail addresses and phone-like numbers (9 or more digits) from free text
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const PHONE = /(?:\+|00)?\d[\d\s().\-/]{7,}\d/g;
const phoneLike = (m) => m.replace(/\D/g, '').length >= 9;
const cleanText = (t) => (t === null || t === undefined ? '' : String(t).replace(EMAIL, '[removed]').replace(PHONE, (m) => (phoneLike(m) ? '[removed]' : m)));
const groupBy = (rows, keyFn, init, add) => { const m = new Map(); for (const r of rows) { const k = keyFn(r); if (k === null) continue; const ks = JSON.stringify(k); if (!m.has(ks)) m.set(ks, init(k)); add(m.get(ks), r); } return [...m.values()]; };

async function fetchForm(key) {
  const f = FORMS[key]; let rows;
  if (FIXTURES) { try { rows = JSON.parse(await readFile(`${FIXTURES}/${key}.json`, 'utf8')); } catch { rows = []; } } else {
    const urls = [`${BASE}/resources/query/v43/form/${f.id}`, `${BASE}/resources/form/${f.id}/query`]; let lastErr = '';
    for (const url of urls) {
      const res = await fetch(url, { headers: { Authorization: `Bearer ${TOKEN}`, Accept: 'application/json' } });
      if (res.ok) { const body = await res.json(); rows = Array.isArray(body) ? body : body.rows || body.records || body.data; if (Array.isArray(rows)) break; lastErr = 'unexpected answer shape'; rows = undefined; } else { lastErr = `HTTP ${res.status}`; if (res.status === 401 || res.status === 403) break; }
    }
    if (!Array.isArray(rows)) fail(`could not read form "${f.name}" (${f.id}): ${lastErr}. Check the token and that its user can view this form.`);
  }
  const fields = new Set(); for (const r of rows) Object.keys(r).forEach((k) => fields.add(k));
  if (INSPECT) { log(`${f.name}: ${rows.length} records\n  fields: ${[...fields].sort().join(', ')}\n`); return []; }
  const missing = f.need.filter((k) => rows.length && !fields.has(k));
  if (missing.length) fail(`form "${f.name}" has no field ${missing.map((m) => '"' + m + '"').join(', ')}. Fields seen: ${[...fields].sort().join(', ')}`);
  // allow-list: copy only the permitted fields, then let the full records go
  const kept = f.transform ? rows.map(f.transform) : rows.map((r) => { const o = {}; for (const k of f.keep) if (k in r) o[k] = r[k]; return o; });
  if (key === 'project') kept.forEach((p) => PROJECT_IDS.add(p._id));
  log(`${f.name}: ${kept.length} records, ${f.transform ? f.keep.length : f.keep.filter((k) => fields.has(k)).length} of ${fields.size} fields kept`);
  return kept;
}

// ---- main ------------------------------------------------------------------------------------
if (!TOKEN && !FIXTURES) fail('ACTIVITYINFO_TOKEN is not set. Add it as a repository secret (Settings → Secrets and variables → Actions).');
const F = {}; for (const key of Object.keys(FORMS)) F[key] = await fetchForm(key);
if (INSPECT) { log('Inspect only: nothing written.'); process.exit(0); }

const projectById = new Map(F.project.map((p) => [p._id, p]));
const countryById = new Map(F.country.map((c) => [c._id, c.country_name]));
const locationById = new Map(F.location.map((l) => [l._id, l.location_name]));
const responseById = new Map(F.response.map((r) => [r._id, r.response_name]));
const itemById = new Map(F.item.map((i) => [i._id, i.item_name]));
const codeOfProject = (id) => (projectById.get(refId(id)) || {}).project_code || null;

const D = {};

// organizations and locations (reference lists)
D.orgs = F.org.map((o) => ({ _id: o._id, org_abbr: o.org_abbr, org_name: o.org_name || o.org_abbr }));
D.locations = F.location.map((l) => { const g = l.location_gps; const lat = num(l['location_gps.latitude'] ?? (g && typeof g === 'object' ? g.latitude : null)); const lon = num(l['location_gps.longitude'] ?? (g && typeof g === 'object' ? g.longitude : null)); return { _id: l._id, location_name: l.location_name, location_gps: lat !== null && lon !== null ? `${round(lat, 3)}, ${round(lon, 3)}` : typeof g === 'string' ? g : '' }; });

// LHI's own definitions of its sectors and project types
D.sectors = F.sector.map((x) => ({ sector_name: x.sector_name, sector_definition: cleanText(x.sector_definition) })).filter((x) => x.sector_name);
D.types = F.type.map((x) => ({ type_name: x.type_name, type_definition: cleanText(x.type_definition) })).filter((x) => x.type_name);

// reports: submissions, monthly figures and (optionally) narratives
const reports = F.report.map((r) => ({ ...r, month: month(r.date), submitted: day(r.report_date) })).filter((r) => r.month && r.project_code_calc);
D.reports = groupBy(reports.filter((r) => r.submitted), (r) => [r.submitted, r.project_code_calc, r.report_type, r.month], (k) => ({ 'Submission Date': k[0], 'Project Code CALC': k[1], 'Report Type': k[2], 'Report Month': k[3], reports: 0 }), (o) => { o.reports += 1; });
const RM = { mhpss_part_hrs: 'mhpss_total_part_hrs', mhpss_act_hrs: 'mhpss_total_act_hrs', pss_unique: 'pss_unq_part_month', mh_unique: 'mh_unq_part_month', med_treatments: 'med_total_treatments', med_severe: 'med_total_severe', med_children: 'med_uniq_minor', med_adults: 'med_uniq_adult', volunteer_hrs: 'volunteer_total_hrs', voc_training_hrs: 'ed_adult_activity_hrs', shelter_minors: 'shelter_minors', shelter_adults: 'shelter_adults' };
D.report_measures = groupBy(reports, (r) => [r.month, r.project_code_calc], (k) => ({ month: k[0], code: k[1], ...Object.fromEntries(Object.keys(RM).map((m) => [m, 0])), voc_people_cum: 0, reports: 0 }), (o, r) => { for (const [m, f] of Object.entries(RM)) o[m] += n0(r[f]); o.voc_people_cum = Math.max(o.voc_people_cum, n0(r.ed_uniq_part_adult_total)); o.reports += 1; });
const narrative = (f) => (INCLUDE_NARRATIVES ? reports.filter((r) => r[f]).map((r) => ({ month: r.month, code: r.project_code_calc, text: cleanText(r[f]), n: 1 })) : []);
D.report_progress = narrative('progress'); D.report_impact = narrative('impact'); D.report_challenges = narrative('challenges'); D.report_next = narrative('next_steps');
const latestReport = new Map(); for (const r of reports) if (r.submitted && (!latestReport.has(r.project_code_calc) || latestReport.get(r.project_code_calc) < r.submitted)) latestReport.set(r.project_code_calc, r.submitted);

// projects and grants
D.projects = F.project.map((p) => ({ _id: p._id, project_code: p.project_code, project_status: p.project_status, project_org: refId(p.project_org), project_country: p.project_country, project_sector: p.project_sector, project_name: p.project_name, project_web_program: p.project_web_program, project_tier: p.project_tier, project_start: day(p.project_start), project_end: day(p.project_end), project_budget: n0(p.project_budget), project_location: refId(p.project_location), project_description: cleanText(p.project_description), c2i2tszmg13ja3nf5: latestReport.get(p.project_code) || null }));
D.grants = F.grant.map((g) => ({ grant_code: g.grant_code, grant_start: day(g.grant_start), grant_end: day(g.grant_end), grant_budget: n0(g.grant_budget), grant_description: cleanText(g.grant_description) })).filter((g) => g.grant_code && g.grant_start);

// distributions
const caseLevel = new Set(CASE_LEVEL_PROJECTS);
const dist = F.inkind.map((d) => ({ ...d, date: day(d.date) })).filter((d) => d.date && d.dist_code);
const publicCode = new Map(dist.map((d) => [d._id, caseLevel.has(d.project_code_calc) ? pseudonym('HH-', d._id) : String(d.dist_code)]));
D.distributions = dist.map((d) => ({ Date: d.date, 'Distribution Code': publicCode.get(d._id), 'Project Code CALC': d.project_code_calc, Country: d.dist_country || '', 'Item Label': d.dist_item_label || '', households: n0(d.dist_hh), people: n0(d.dist_indv), items: n0(d.dist_item_count), value_usd: round(n0(d.dist_fmv)) }));
D.dist_loc = dist.map((d) => ({ dist_code: publicCode.get(d._id), location: locationById.get(refId(d.dist_location)) || '', weight_kg: round(n0(d.dist_weight_kg)), minors: n0(d.dist_indv_minor), adults: n0(d.dist_indv_adult) }));
D.dist_resp = dist.map((d) => ({ dist_code: publicCode.get(d._id), response: responseById.get(refId(d.dist_response)) || '', n: 1 }));

// livestock distributions: whether the animals went to primary or secondary (pass-on) recipients
const RECIPIENT = { csc9qp1mn6b326l4: 'Primary', cepasoimn6b4q6j6: 'Secondary' };
D.dist_recipient = dist.map((d) => { const v = refId(d.dist_revolve_group); const recipient = RECIPIENT[v] || (v === 'Primary' || v === 'Secondary' ? v : null); return recipient ? { dist_code: publicCode.get(d._id), recipient } : null; }).filter(Boolean);

// item lines, summed by year, country, category, source, item and project
const distById = new Map(dist.map((d) => [d._id, d]));
D.items = groupBy(F.itemline, (l) => { const p = distById.get(refId(l.Parent ?? l['@parent'])); return p ? [p.date.slice(0, 4), p.dist_country || '', l.item_category || '', l.item_source || '', itemById.get(refId(l.item_ref)) || '', p.project_code_calc || ''] : null; }, (k) => ({ year: k[0], country: k[1], category: k[2], source: k[3], item: k[4], code: k[5], value_usd: 0, items: 0, weight_kg: 0 }), (o, l) => { o.value_usd += n0(l.item_fmv); o.items += n0(l.item_count); o.weight_kg += n0(l.item_weight_kg); }).map((o) => ({ ...o, value_usd: round(o.value_usd), weight_kg: round(o.weight_kg) }));

// Greece programme, volunteers, camp, family visits
D.gr_measures = groupBy(F.grReport.filter((r) => month(r.date) && r.project_code_calc), (r) => [month(r.date), r.project_code_calc], (k) => ({ month: k[0], code: k[1], mhpss_part_hrs: 0, mhpss_act_hrs: 0, volunteer_hrs: 0, voc_training_hrs: 0, poc_nr: 0, reports: 0 }), (o, r) => { o.mhpss_part_hrs += n0(r.mhpss_total_part_hrs); o.mhpss_act_hrs += n0(r.mhpss_total_act_hrs); o.volunteer_hrs += n0(r.volunteer_total_hrs); o.voc_training_hrs += n0(r.ed_adult_activity_hrs); o.poc_nr = Math.max(o.poc_nr, n0(r.volunteer_poc_nr)); o.reports += 1; });
D.gr_vol = groupBy(F.grVol.filter((r) => month(r.date)), (r) => [month(r.date)], (k) => ({ month: k[0], volunteer_hrs: 0, coord_hrs: 0, nonpoc_hrs: 0, coord_nr: 0, nonpoc_nr: 0 }), (o, r) => { o.volunteer_hrs += n0(r.volunteer_total_hrs); o.coord_hrs += n0(r.volunteer_coord_hrs); o.nonpoc_hrs += n0(r.volunteer_nonpoc_hrs); o.coord_nr += n0(r.volunteer_coord_nr); o.nonpoc_nr += n0(r.volunteer_nonpoc_nr); });
D.camp = groupBy(F.camp.filter((r) => month(r.date)), (r) => [month(r.date)], (k) => ({ month: k[0], camp_population: 0, all_camps_population: 0, pss_unique: 0 }), (o, r) => { o.camp_population += n0(r.population_camp); o.all_camps_population += n0(r.total_camps_population); o.pss_unique += n0(r.pss_unq_part_month); });
D.visits = groupBy(F.visit.filter((r) => day(r.date)), (r) => [day(r.date)], (k) => ({ date: k[0], visit_hrs: 0, people: 0, volunteer_hrs: 0, visits: 0 }), (o, r) => { o.visit_hrs += n0(r.visit_hrs); o.people += n0(r.indv_count); o.volunteer_hrs += n0(r.volunteer_total_hrs); o.visits += 1; });

// MHPSS surveys: counts answering yes, never individual answers
const Q = { safe: 'attendance_safe_num', connect: 'attendance_connect_num', learn: 'attendance_learn_num', relevance: 'attendance_relevance_num', impact: 'attendance_impact_num' };
const scoreInit = (extra) => ({ ...extra, safe: 0, connect: 0, learn: 0, relevance: 0, impact: 0, surveys: 0 });
const scoreAdd = (o, r) => { for (const [k, f] of Object.entries(Q)) o[k] += n0(r[f]); o.surveys += 1; };
D.mhpss_ua = groupBy(F.mhpssUa.filter((r) => day(r.date)), (r) => [day(r.date).slice(0, 4)], (k) => scoreInit({ year: k[0] }), scoreAdd);
D.mhpss_camp = groupBy(F.mhpssCamp.filter((r) => day(r.date)), (r) => [day(r.date).slice(0, 4), r.attendance || ''], (k) => scoreInit({ year: k[0], attendance: k[1] }), scoreAdd);

// resettlement clients: counts by country of origin, small groups combined
const clients = groupBy(F.client, (c) => [countryById.get(refId(c.hh_country)) || 'Not recorded'], (k) => ({ country: k[0], clients: 0, members: 0, adults: 0, minors: 0 }), (o, c) => { o.clients += 1; o.members += n0(c.hh_members); o.adults += n0(c.hh_adult); o.minors += n0(c.hh_minor); });
const smallClients = clients.filter((c) => c.clients < SMALL_CELL);
D.clients = [...clients.filter((c) => c.clients >= SMALL_CELL), ...(smallClients.length ? [smallClients.reduce((o, c) => ({ country: 'Other countries', clients: o.clients + c.clients, members: o.members + c.members, adults: o.adults + c.adults, minors: o.minors + c.minors }), { country: 'Other countries', clients: 0, members: 0, adults: 0, minors: 0 })] : [])];

// household registry: counts only
const reg = F.registry.map((r) => ({ code: codeOfProject(r.project), gender: r.registry_gender || '', status: r.registry_status || '', origin: countryById.get(refId(r.registry_country)) || '', adults: n0(r.registry_adult_count), minors: n0(r.registry_minor_count) })).filter((r) => r.code);
const regInit = (extra) => ({ ...extra, households: 0, adults: 0, minors: 0 }); const regAdd = (o, r) => { o.households += 1; o.adults += r.adults; o.minors += r.minors; };
D.reg_total = groupBy(reg, (r) => [r.code], (k) => regInit({ code: k[0] }), regAdd);
D.reg_demo = groupBy(reg.filter((r) => r.gender && r.status), (r) => [r.code, r.gender, r.status], (k) => regInit({ code: k[0], gender: k[1], status: k[2] }), regAdd);
D.reg_origin = groupBy(reg.filter((r) => r.origin), (r) => [r.code, r.origin], (k) => ({ code: k[0], origin: k[1], households: 0 }), (o) => { o.households += 1; });

// household surveys: rows, with the household replaced by a pseudonym that changes every run
D.survey = F.survey.filter((s) => s.hh_name && num(s.MONTHS_SINCE_DIST) !== null).map((s) => ({ hh_name: pseudonym('h', refId(s.hh_name)), project: refId(s.project), date: day(s.date), survey_type: s.survey_type || '', hh_livestock_type: s.hh_livestock_type || '', MONTHS_SINCE_DIST: num(s.MONTHS_SINCE_DIST), livestock_total: num(s.livestock_total), livestock_birth: num(s.livestock_birth), livestock_death: num(s.livestock_death), livestock_sell: num(s.livestock_sell), livestock_income: s.livestock_income === null || s.livestock_income === undefined || s.livestock_income === '' ? null : 1, INCOME_SCORE: num(s.INCOME_SCORE), RETENTION_RATE: round(num(s.RETENTION_RATE), 4), lesspref_7d: num(s.lesspref_7d), reduce_meals_7d: num(s.reduce_meals_7d), borrow_7d: num(s.borrow_7d), livestock_milk_day: num(s.livestock_milk_day) }));

// monitoring visits: first and last day, project, status; the summary only when switched on
const visits = F.monitoring.map((v) => { const date = day(v.date); const code = codeOfProject(v.project); return date && v.status && code ? { date, start: day(v.start) || date, code, status: String(v.status), summary: v.summary, team: v.team } : null; }).filter(Boolean);
D.mon_visits = visits.map((v) => ({ date: v.date, start: v.start, code: v.code, status: v.status, visits: 1 }));
D.mon_summary = visits.filter((v) => v.summary && String(v.summary).trim()).map((v) => ({ date: v.date, code: v.code, text: cleanText(v.summary) }));
// how many different items each distribution holds (the page writes "N items of K kinds")
{ const kinds = new Map(); for (const l of F.itemline) { const id = refId(l.Parent ?? l['@parent']); const it = refId(l.item_ref); if (!id || !it || !publicCode.has(id)) continue; if (!kinds.has(id)) kinds.set(id, new Set()); kinds.get(id).add(it); }
  D.dist_kinds = [...kinds].map(([id, set]) => ({ dist_code: publicCode.get(id), kinds: set.size })); }
// team members of monitoring visits: the visit holds references to Contact records; only the contact's name is read.
// The Contact form is found by its label in the database tree. If that fails, the run goes on and trips show without names.
D.mon_team = [];
if (INCLUDE_TEAM) {
  try {
    let contacts = null;
    if (FIXTURES) { try { contacts = JSON.parse(await readFile(`${FIXTURES}/contact.json`, 'utf8')); } catch { contacts = null; } } else {
      const tree = await fetch(`${BASE}/resources/databases/${DATABASE_ID}`, { headers: { Authorization: `Bearer ${TOKEN}`, Accept: 'application/json' } });
      if (tree.ok) { const body = await tree.json(); const form = (body.resources || []).find((x) => String(x.label || x.name || '').trim() === 'Contact' && /FORM/i.test(String(x.type || '')));
        if (form) { for (const url of [`${BASE}/resources/query/v43/form/${form.id}`, `${BASE}/resources/form/${form.id}/query`]) { const res = await fetch(url, { headers: { Authorization: `Bearer ${TOKEN}`, Accept: 'application/json' } }); if (res.ok) { const b = await res.json(); const rows = Array.isArray(b) ? b : b.rows || b.records || b.data; if (Array.isArray(rows)) { contacts = rows; break; } } } } }
    }
    if (contacts) {
      const nameById = new Map(contacts.map((c) => [String(c._id ?? c['@id'] ?? c.id), c.contact_name ?? c.Name ?? null]).filter(([, n]) => n));
      const idsOf = (v) => (v == null ? [] : Array.isArray(v) ? v.flatMap(idsOf) : typeof v === 'object' ? idsOf(v.id ?? v._id ?? Object.values(v)) : String(v).split(/[\s,;|]+/).filter(Boolean));
      const seen = new Set();
      for (const v of visits) for (const id of idsOf(v.team)) { const name = nameById.get(String(id)); const k = v.date + '|' + v.code + '|' + name; if (name && !seen.has(k)) { seen.add(k); D.mon_team.push({ date: v.date, code: v.code, name: String(name) }); } }
      log(`Monitoring team members: ${D.mon_team.length} names on ${new Set(D.mon_team.map((x) => x.date + x.code)).size} visits`);
    } else log('Monitoring team members: the Contact form could not be read; trips are shown without names.');
  } catch (e) { D.mon_team = []; log('Monitoring team members: skipped (' + (e.message || e) + ')'); }
}

// ---- audit: stop if anything personal slipped through -----------------------------------------
const ALLOWED_NAME_KEYS = new Set(['org_name', 'location_name', 'project_name', 'sector_name', 'type_name', 'hh_name']); // hh_name holds the pseudonym
const problems = [];
for (const [id, rows] of Object.entries(D)) for (const r of rows) for (const [k, v] of Object.entries(r)) {
  if (/(^|_)(name|phone|tel|mobile|address|dob|birth(day|date)?|email|contact|signature|notes?)$/i.test(k) && !ALLOWED_NAME_KEYS.has(k) && k !== 'livestock_birth' && !(id === 'mon_team' && k === 'name')) problems.push(`${id}: field "${k}" is not allowed in the output`);
  if (typeof v === 'string') { if (EMAIL.test(v)) problems.push(`${id}.${k}: contains an e-mail address`); EMAIL.lastIndex = 0; const ph = (v.match(PHONE) || []).filter(phoneLike); if (ph.length) problems.push(`${id}.${k}: contains a phone-like number`); }
  if (problems.length > 20) break;
}
const survIds = new Set(F.survey.map((s) => String(refId(s.hh_name)))); if (D.survey.some((s) => survIds.has(s.hh_name))) problems.push('survey: a household id was not replaced');
if (problems.length) fail('privacy audit found:\n  - ' + [...new Set(problems)].slice(0, 20).join('\n  - '));

// ---- sanity: stop rather than publish an empty dashboard -----------------------------------------
for (const id of ['projects', 'distributions', 'items', 'reports', 'sectors']) if (!D[id].length) fail(`dataset "${id}" came out empty; the page would be blank. Run with INSPECT=true to see the field names ActivityInfo returns.`);

const out = { generated: new Date().toISOString(), source: 'ActivityInfo database LHI 1.0', narratives: INCLUDE_NARRATIVES, visit_summaries: INCLUDE_VISIT_SUMMARIES, datasets: D };
await mkdir(dirname(OUT), { recursive: true });
await writeFile(OUT, JSON.stringify(out));
if (process.env.STATUS_OUT) { await mkdir(dirname(process.env.STATUS_OUT), { recursive: true }); await writeFile(process.env.STATUS_OUT, JSON.stringify({ generated: out.generated, narratives: INCLUDE_NARRATIVES, visit_summaries: INCLUDE_VISIT_SUMMARIES, rows: Object.fromEntries(Object.entries(D).map(([k, v]) => [k, v.length])) }, null, 2) + '\n'); }
log(`\nWrote ${OUT}: ` + Object.entries(D).map(([k, v]) => `${k} ${v.length}`).join(', '));
