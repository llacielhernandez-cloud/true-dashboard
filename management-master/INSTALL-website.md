# Management Master website: install steps

Everything goes into the **Management Master (production)** Apps Script project
(Extensions > Apps Script from the Master sheet).

## 1. Add or replace the files
In the editor, the **+** next to Files makes a new file. Pick "Script" for .gs and "HTML" for .html
(type the name without the extension).

| File | What to do |
|---|---|
| MM_Web.gs | **Replace** the whole file |
| MM_Training.gs | New script file |
| MM_Index.html | New HTML file |
| MM_Styles.html | New HTML file |
| MM_App.html | New HTML file |
| MM_Logo.html | New HTML file (the MAS logo; a long line of text, paste all of it) |
| MM_TrueCard.html | New HTML file (the T.R.U.E. card; same) |

MM_WebApp.html (the old page) is no longer used. Leave it as a backup or delete it.

## 2. Deploy
- **Already have a web app deployment for the Master?** Deploy > Manage deployments > pencil icon >
  Version: **New version** > Deploy. **The URL stays the same.**
- **First time:** Deploy > New deployment > type **Web app**.
  - Execute as: **Me**
  - Who has access: **Anyone within masllc.net** (same as the Mentor Training Dashboard)
  - Copy the Web app URL. That is the website.

The first time, Google asks you to approve access, because the page now also reads the Mentor
Tracking sheet. You need view access to Mentor Tracking (you have it).

## 3. Who sees revenue
- You (the account that deployed it) always see revenue.
- To add another manager, paste this one-line helper into any .gs file, put in their email,
  run `addMgr` once, then delete the helper (the Run button can't pass an email by itself):
  ```
  function addMgr() { mmWebAddManager('name@masllc.net'); }
  ```
- Everyone else sees sessions, KPI, the leaderboard and training only. The server leaves every
  dollar field out of what it sends them, so revenue never reaches their browser.
- Mentor session notes and target notes are also managers only.

## 4. How the mentor tracker "talks" to this page
Nothing to set up. When a mentor changes a status on the Mentor Training Dashboard (sign-off,
Focused Training, Working On It), it already writes a row to the **Status Change Log** tab in
Mentor Tracking. This page reads that tab, plus the roster, targets and session logs, and shows
them on each technician's page and on the Training Activity page. Changes appear within
2 minutes, or right away with **Refresh now**.
