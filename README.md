# LHI dashboard (test)

A standalone copy of the LHI dashboard, published with GitHub Pages and refreshed every night from the ActivityInfo database **LHI 1.0** (read-only).

```
docs/index.html                     the dashboard page (HTML, CSS, JavaScript, D3)
docs/robots.txt                     asks search engines not to index the page
scripts/fetch-data.mjs              the nightly import: fetch, drop personal data, aggregate, audit
.github/workflows/update-data.yml   runs the import and publishes the page
status/last-run.json                written by each run: time and row counts only
```

`docs/data.json` is produced by the workflow and published with the page. It is never committed, so the repository keeps no history of the data.

## Set-up (about 15 minutes)

1. **Create the repository.** On GitHub: New repository, for example `lhi-dashboard`, under an LHI organisation account if there is one. Public is required for free GitHub Pages.
2. **Add these files.** "uploading an existing file" on the empty repository page, drag in the unzipped contents (keep the folder structure, including `.github`), and commit to `main`.
3. **Create a read-only ActivityInfo token.** In ActivityInfo: Profile settings → API tokens → add a token with **read-only** scope. Best practice is a dedicated reporting user that can only view LHI 1.0, rather than your own account.
4. **Store the token as a secret.** Repository → Settings → Secrets and variables → Actions → New repository secret. Name `ACTIVITYINFO_TOKEN`, value the token. It is never shown again and never appears in the page or the data file.
5. **Switch on Pages.** Settings → Pages → Build and deployment → Source: **GitHub Actions**.
6. **Run a field check first.** Actions → Update dashboard data → Run workflow → tick **inspect**. This lists each form's record count and field names in the run log and publishes nothing. If a form cannot be read, the log says which one.
7. **Run it for real.** Run workflow again without the tick. When it finishes, the page is at `https://<account>.github.io/<repository>/`.

From then on it refreshes every night at about 02:17 UTC. If a run fails, the previous version of the page stays online and GitHub e-mails the repository owner.

## What happens to personal data

The import is built so that personal data never leaves the import step:

- **Allow-list.** For each form the script names the fields it may read (see `FORMS` at the top of `scripts/fetch-data.mjs`). Everything else, including names, phone numbers, addresses, dates of birth, case notes and signatures, is dropped in memory as soon as a form is fetched.
- **Counts, not people.** Household Registry, Client, the MHPSS surveys and Household Visit leave only as counts and sums. Countries of origin with fewer than 5 client households are combined.
- **Pseudonyms.** Household Survey rows are kept (the outcome cards need them), with the household replaced by a random code that changes every night. Distribution codes of per-household projects (US housing, hub, maternal, family), which can be case numbers, are replaced the same way.
- **Free text.** Project and grant descriptions are kept, with e-mail addresses and phone numbers removed. Report narratives are **left out** by default because they can name people and that cannot be removed reliably by a script.
- **Audit.** Before anything is written, the output is scanned for forbidden field names, e-mail addresses and phone-like numbers. If anything is found, the run stops and nothing is published.

Things a script cannot judge, to decide before sharing the link:

- The page and `data.json` are public to anyone who has the address (they are not listed or indexed).
- The page includes management views: reporting gaps, grant budgets and monitoring status per project, and project locations.

## Options

- **Include report narratives:** Settings → Secrets and variables → Actions → Variables → add `INCLUDE_NARRATIVES` = `true`. Read a sample first; narratives can name individuals.
- **Per-household projects:** edit `CASE_LEVEL_PROJECTS` in the script.
- **Small-group threshold:** edit `SMALL_CELL` in the script.

## Changing the page

Edit `docs/index.html` and commit. The workflow runs on every change to the page or the script and republishes with fresh data.

## Embedding on the website

Once the page is live, one block on the Squarespace page is enough:

```html
<iframe src="https://<account>.github.io/<repository>/" title="LHI dashboard"
        style="width: 100%; height: 1400px; border: 0;" loading="lazy"></iframe>
```

## If something goes wrong

| Message in the run log | Meaning |
|---|---|
| `ACTIVITYINFO_TOKEN is not set` | The secret is missing or misnamed (step 4). |
| `could not read form "…": HTTP 401 / 403` | The token is wrong or expired, or its user cannot view that form. |
| `form "…" has no field "…"` | ActivityInfo returned different field names than expected. The log lists the names it saw; adjust the form's `keep` / `need` lists. |
| `privacy audit found: …` | Something that looks personal reached the output. Nothing was published; the log says where. |
| `dataset "…" came out empty` | A form returned no usable rows. Run with **inspect** to see what came back. |

GitHub pauses scheduled workflows in repositories with no activity for 60 days. Each run commits `status/last-run.json`, which keeps the schedule active.
