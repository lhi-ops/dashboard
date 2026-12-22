# LHI | Operations on GitHub Pages

The GitHub copy of the Claude dashboard "LHI | Operations" (dashboard version 216, Dec 22, 2026). It reads LHI 1.0 and changes nothing there.

## What is in here

| File | What it is |
|---|---|
| `docs/index.html` | The dashboard page, with a small stand-in for the Claude dashboard runtime. It reads `docs/data.json`. |
| `docs/data.json` | The data. This package ships a reading of the evening of Dec 22, 2026, with the 2026 item prices of that day, so the page works at once (Household Survey and household visits: morning of Dec 22). The nightly import replaces it. |
| `docs/d3.min.js`, `docs/favicon.png`, `docs/apple-touch-icon.png` | The chart library (d3 7.9, ISC license) and the tab icons. |
| `scripts/fetch-data.mjs` | The nightly import from ActivityInfo. |
| `scripts/queries.json` | The page's 53 sources, copied from the Claude dashboard's stored queries. |
| `scripts/expected-shape.json` | The columns each source must have; the import checks itself against it. |
| `.github/workflows/update-data.yml` | Runs the import every night and on every change, and publishes `docs/`. |
| `tools/build_page.py` | Makes `docs/index.html` from the dashboard page source. |

## Putting it into the repository

1. In the repository: Add file → Upload files. Drag the folders `docs`, `scripts`, `tools` and the file `README.md` in, and commit. Replace existing files.
2. The workflow file sits in a hidden folder (`.github/workflows/update-data.yml`). Open the existing one in the repository, choose Edit, paste the new content, commit.
3. Settings → Pages → Source: "GitHub Actions". Settings → Actions → General → Workflow permissions: "Read and write" (the workflow saves each night's data file).
4. The secret `ACTIVITYINFO_TOKEN` (Settings → Secrets and variables → Actions) stays as it is: a read-only API token of a user who can read LHI 1.0.

The page shows the shipped data straight away. The upload starts the import by itself (Actions → Update dashboard data); read the next section if that run fails.

## When an import run fails

The import has run nightly against LHI 1.0 since Dec 17, 2026, last checked on Dec 22 (51 sources). This package reads 53: new are `items_ship` (goods by shipment kind) and `visit_families` (families visited per project), and `items` also reads the making hours. The two new ones and that column have not run against the live API yet. A run may stop, by design:

- Before writing anything, the import compares every source with the columns the page expects. If one differs, or a source fails, it lists them in the log and stops. `docs/data.json` stays as it was and the page keeps working on the last good data. The run shows as failed.
- Send the log of the step "Import from ActivityInfo" to the dashboard chat. The usual causes are small: how the API names a field, how it returns a reference or a multiple choice, or which path the import took between two forms (it logs each path it takes, e.g. "Grant reached through …").
- Repository variable `STRICT=false` writes the data file even with mismatches. Use it only to look at what comes out.

## Settings (Settings → Secrets and variables → Actions → Variables)

| Variable | Default | What it does |
|---|---|---|
| `AI_DATABASE` | LHI 1.0 (`cbtzlpzmdro14ze1kl`) | The database to read. |
| `INCLUDE_NARRATIVES` | `true` | Report texts and visit summaries. `false` leaves them out. |
| `INCLUDE_TEAM` | `true` | Team members of monitoring visits. |
| `STRICT` | `true` | Stop when a source does not look as expected. |

## What leaves ActivityInfo

- Household names leave the import only as first name and first letter of the last name ("Amina K."), the same form the Claude dashboard shows (Roman, Dec 21, 2026). The full name is never written to the data file. Until Dec 22 a name with a number after it ("… (2)") passed through unshortened; the script now shortens it too. A name typed as one word of more than 14 letters is most likely two names run together; only its first letter leaves the import. The "Open in the registry" link still works for people with access.
- Household Survey and household monitoring visits keep an allow-list of fields. Whole-form sources (Project, Grant, Report, Organization, Location, Sector, Type) drop any field whose code looks personal (phone, e-mail, address, contact, bank, signature, photo).
- E-mail addresses and phone numbers are removed from all texts. Names inside report texts and visit summaries stay, as decided on Dec 2, 2026. Team members of monitoring visits stay, as decided on Dec 3.
- Case management comes as counts only (clients by country and household size), as in the Claude dashboard.
- The page is unlisted, not access-protected: anyone with the link can open it and its data file.

## Updating the page later

1. Get the page source (`page.vNNN.readable.html` from the dashboard kit, or the stored page).
2. `python3 tools/build_page.py page.vNNN.readable.html docs/index.html`
3. If the dashboard gained or changed a source: update `scripts/queries.json` and `scripts/expected-shape.json` from the dashboard's stored queries.
4. Upload `docs/index.html` (and the two script files if they changed) in one commit.

## Checks you can run on a computer with Node 20

    node scripts/fetch-data.mjs --selftest          # grouping and privacy steps on made-up records
    cd docs && python3 -m http.server 8000           # then open http://localhost:8000
