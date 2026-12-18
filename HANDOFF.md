# Handoff: Management Master metrics, leaderboard and website (Dec 2026)

This file is for whoever picks this up next, a person or another Claude session, to merge this
work with other sessions. It covers what was built, what is live in production, what is waiting,
and the traps found along the way.

All code is in [`management-master/`](management-master/). The Apps Script copies there are the
**current versions**. Production was edited by hand-pasting, so if the two ever differ,
**production wins**: re-export it before merging.

---

## 1. The systems involved

| What | ID / location | Notes |
|---|---|---|
| Management Master, **production** | sheet `1_aeTsV8yyKC6e1xjzyWt5ukvm1nrL6gStenSW2sipq8` | Bound Apps Script project. **All work this session was installed here** (the user chose to work in production). |
| Management Master, TEST | sheet `15jZ9h16YtrQYb71BGlxKfPnwA1j8_2E9_zQa2QMDWGo` | Has the older script set. `mmEnv()` (MM_Config.gs) refuses to run in any other spreadsheet. |
| Script export folder (Drive) | `14SJmljpMICaxVc5VPbGuomMG4OAmj_WF` | Where the user exported the Master's scripts on Nov 24 (the starting point). |
| OPUS CSV folder (Drive) | `1hf41TkVG0rzLHgHLQE-VG0XB2s5kyTHQ` | Subfolder "Workday Hours Exports" `1rIuBwguSi-OfWp7giQCEoC9ElBeLDkvd`, still **empty**. |
| Mentor Tracking (training source) | sheet `1Ak1pJdMAyKHC3P_f6t0vfWART49acsejr6I0r_fq6do` | Fed by Monday.com. The Mentor Training Dashboard v3 (Apps Script web app) reads and writes it. The new website **only reads** it. |
| Training History mirror (public) | sheet `1jhNizhqfYXhNKebW-sBnfibtNo6Et0aL4OKR_2jGHIM` | Read by the GitHub Pages training-dashboard. Not used by this work. |
| Mentor Training Dashboard v3 source | Drive folder `1IiFAeL2oqxxRRfCeSwJnEiWujMEhuU-E` | The design reference. Its styles, logo and T.R.U.E. card were copied into this project. |
| Remote Services Q/A | sheet `1VMy-NxiLv9aAKsfgZJHqe4OTjjCWbWE-FqAJOL6GGW8`, tab "Tech Scores" | Q/A last-10 average per tech (read by MM_Metrics.gs). |
| Old Remote Technician Metrics sales source | sheet `1PF4Sa1wX-TFWIjnD7KrH0Wg3U8sJ0Z_CoVitMhvqGUQ` | The user has **no access**. That is why Net Sales is estimated (section 3). |
| Repos | `true-dashboard` (this one), `mentor-training-dashboard` (only a README) | `llacielhernandez-cloud/training-dashboard` is the GitHub Pages training site (read-only here). |

---

## 2. Status at handoff

| Piece | Files | Status |
|---|---|---|
| Metrics engine: Workday import, net-sales estimate, card block | `MM_Metrics.gs`, `MM_Triggers.gs` (modified) | **Installed in production.** `mmDeploy_13_MetricsSetup` was run (tabs Hours Data, Hours Adjustments, Net Sales Factors, Workday Names exist; Jul–Oct factors seeded, verified). **Waiting on the first Workday export.** The cards have *not* been rolled out (`mmDeploy_13_OneCard` / `CardsApply` not run). |
| Top 10 leaderboard on each tech card (J3:M18) | `MM_Leaderboard.gs`, `MM_MakeShare.gs` (modified) | Code delivered. **Whether the user installed or ran it is unknown**: ask. Rollout: `mmDeploy_14_LeaderboardOneCard`, then `..._Preview`, then `..._Apply`. |
| Website (the Master as a URL) | `MM_Web.gs` (modified), `MM_Training.gs`, `MM_Index.html`, `MM_Styles.html`, `MM_App.html`, `MM_Logo.html`, `MM_TrueCard.html` | **Installed, deployed and working** in production (user confirmed the main page and all menu pages load). Not yet checked: real-name matching against Mentor Tracking, and the non-manager view on a live account. |

`MM_WebApp.legacy.html` is the old single-page dashboard. The new `doGet` no longer serves it, and it
can be deleted from the project.

---

## 3. Key business logic (decided with the user)

- **Net Sales Per 8/hr** (old Remote Technician Metrics workbook) = Net Sales Month ÷ **gross** Workday hours × 8.
- **KPI per 8 hr** = Total KPI ÷ **Net Hours** × 8, where Net Hours = Workday hours − eliminated hours.
  - Eliminated hours are Workday time types matching Mentor, Trouble car, and I-CAR/training.
  - PTO, holiday and similar types are "Not Worked" and left out entirely.
- **Nonbillable %** = (NotBillable − 2017-and-older Hyundai/Kia NB) ÷ (Sessions − the same).
- **OPUS KPI** (MM_Kpi.gs) = make weight + 1.0 per ADAS level + 0.5 per SWS/SAS/ASL/Diag; Not Billable/Open sessions = 0.5.
- **Estimated Net Sales** = Raw Data column AV "Invoice Cost Price" × a monthly factor (tab "Net Sales Factors").
  - Factors: Jul 1.0925, Aug 1.1639, Sep 1.0822, Oct 1.0747; the default for months with no factor is 1.08.
  - This gets 40–44 of about 45 techs within 5% of the real Net Sales.
  - Invoice *list* price runs about 32% high, which is why the cards looked inflated.
  - Per-insurer factors overfit, so they were rejected.
  - Only Jul–Nov 2026 rows have cost data.
  - Recalibrate with `mmMetricsCalibrate` / `mmMetricsSetFactor` when real Net Sales numbers are available.
- **Duplicate names** (for example Darnell Taylor Sr/Jr) are **never guessed**, in the Workday name resolver or in the website's training matcher.

### Privacy rules (from the user, do not break)
- **Technicians must never see other technicians' revenue.** The tech-card leaderboard shows sessions and KPI only.
- On the website, revenue is shown **only to managers**: the deploying account, plus emails in script property `MM_WEB_MANAGERS` (added with `mmWebAddManager`).
  - For everyone else, `mmWebNoRevenue_` strips every dollar field on the **server**, so revenue never reaches their browser.
  - Mentor session notes and target notes are also managers only.
- Don't put the user's personal or work email into code, commits or external services.

---

## 4. How the website works

- **Hosting:** bound Apps Script web app in the production Master. Execute as **Me**, access **Anyone within masllc.net** (same as the Mentor Training Dashboard).
- **Server:**
  - `MM_Web.gs`:
    - `doGet` serves `MM_Index` as a template; `mmInclude(name)` inlines the page files.
    - `mmWebInit` returns the tech list, periods, viewer (email, manager) and `hoursReady`.
    - `mmWebReport(tech, period, from, to)` returns aggregates from the hidden "Overview Data" tab, plus `hours` (from Hours Data, same rules as the card block), plus `revenue`.
  - `MM_Training.gs`:
    - `mmWebTrainingAll(fresh)` and `mmWebTraining(tech, fresh)` read Mentor Tracking: the roster ("Monday Training Logs"), "Status Change Log", "Target Sign-Off Dates", and the session logs (Focused Training, Domestic, Asian, Consult 4, Audi/VW, SSM5, JLR, Volvo, BMW).
    - Results are cached 120 s in CacheService, split into chunks. The page's Refresh button passes `fresh=true`.
- **The "mentor tracker talks to this" link:** the Mentor Training Dashboard already logs every status change (sign-off, Focused Training and so on) to "Status Change Log". The website reads that tab, so it needs no changes to the mentor tracker.
- **Pages:**
  - Overview
  - Technicians
  - Leaderboard (sessions and KPI only)
  - Technician page:
    - stats against the team average, KPI trend, top-10 leaderboard with the viewer's own row, hours & KPI per 8 hr, make share, session list
    - **Training section:** 16-category status grid, target countdowns, status change log, mentor sessions
  - Training Activity
  - Sign-off Status grid
  - Sign-off targets
- **Design:** an exact copy of the Mentor Training Dashboard v3 look (`MM_Styles.html` = v3 Styles plus a small "Management Master additions" block).

### Website traps already hit
1. **White page on menu links.**
   - Apps Script pages run in an iframe with `<base target="_top">`, so `href="#/x"` loaded the iframe's inner `googleusercontent.com/userCodeAppPanel` address in the whole tab.
   - Fixed in `MM_App.html`: a click handler intercepts `a[href^="#"]` and routes inside the frame.
   - `google.script.history` and `google.script.url` keep Back and shared links working.
   - Keep this if you add links.
2. **Slow first load.** `mmWebInit` used to read the whole Overview Data date and name columns (12.8 s). It now reads only the last date cell and the top of column W.
3. **Blank screens hide errors.** `MM_App.html` now shows any server or page error on screen in a "Something went wrong" box. Ask the user for a screenshot of it.
4. After pasting code, the user must **Deploy, then Manage deployments, then New version**. Otherwise the URL keeps serving the frozen old version.
5. Opening the `googleusercontent.com/...` address directly always gives a white page. The real link ends in `/exec`.

---

## 5. Next steps (in order)

1. **Workday export** (the user expects it any day):
   - Run the import from the menu ("Import Workday hours…"). It is a dry run by default; get a screenshot of the preview.
   - Check names in the "Workday Names" tab, then import for real.
   - Then `mmDeploy_13_OneCard` (one card: andrew.plzak), `mmDeploy_13_CardsPreview`, and `mmDeploy_13_CardsApply`.
2. **Website "Net sales per 8 hr"** for managers: add invoice cost × factor from Raw Data (the same math as `mmMetWriteHive_`) to `mmWebReport`.
3. **Leaderboard on the tech cards:** confirm it is installed, then `mmDeploy_14_LeaderboardOneCard` → screenshot of J–M → Preview → Apply.
4. **Check the website on real data:**
   - Technicians shown as "not on the Mentor Tracking roster" mean the names differ between the two sheets. Add an alias map; v3 uses a script property `NAME_ALIASES` with the same idea.
   - Check the non-manager view with a non-manager account.
5. Optional: move the Master's Apps Script into git with `clasp`, so production and this repo stop drifting.

---

## 6. Running the tests and the preview

```bash
cd management-master/tests && node test_metrics.js && node test_lb.js && node test_web.js
```

```bash
cd management-master/preview && python3 build.py
```

`build.py` writes `preview.html`. Open it for the manager view, or `preview.html?tech` for the non-manager view. It uses sample data with fake names. Screenshots are in `management-master/screenshots/`.

What the tests cover:
- **test_metrics.js:** names, dates and hours, time types, daily and totals-only exports, factor fallback, card block layout.
- **test_lb.js:** column layout, formula balance, ranking (top 10 + own row, ties alphabetical).
- **test_web.js:**
  - the revenue strip removes every money field
  - the hours roll-up
  - Mentor Tracking parsing (real header rows)
  - name matching (suffixes, "(username)", never guessing between Sr/Jr)

---

## 7. File map (`management-master/apps-script/`)

| File | Changed this session? |
|---|---|
| MM_Metrics.gs | **New**: Workday import, net-sales factors, Tech Metrics tab, card block A55:B65 |
| MM_Leaderboard.gs | **New**: Leaderboard Data tab + J3:M18 formulas on each card |
| MM_Training.gs | **New**: Mentor Tracking reader for the website |
| MM_Index.html, MM_Styles.html, MM_App.html, MM_Logo.html, MM_TrueCard.html | **New**: website pages |
| MM_Web.gs | **Changed**: template `doGet`, `mmInclude`, viewer/manager check, revenue strip, hours, faster init |
| MM_Triggers.gs | **Changed**: 3 menu items; the 10-minute tick queues and pushes Tech Metrics |
| MM_MakeShare.gs | **Changed**: collects per-date sessions/KPI and writes Leaderboard Data |
| MM_Archive, Config, Dashboard, Deploy, HiveSync, Import, Kpi, Overview, Tests | Unchanged (Nov 24 export) |
| MM_WebApp.legacy.html | Old page, no longer served |

Website install steps for a fresh project: [`management-master/INSTALL-website.md`](management-master/INSTALL-website.md).
