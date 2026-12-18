/**
 * MM_Overview.gs  (Nov 2026)
 * "Overview" tab in Management Master: pick a technician and a Reporting Period and see
 * their sessions, KPI, invoice totals, make share and session list, next to the average of
 * every technician who worked in the same period, plus a ranking of all technicians.
 *
 * How it works
 *  - A hidden "Overview Data" tab holds one compact row per session (since MM.HIVE.START_DATE),
 *    built from Raw Data with the SAME code the Hive sync uses (mmHiveRowFromRaw_, mmResolveKpi,
 *    mmHiveResolver_, mmMakeGrouper_), so the numbers match the technician dashboards.
 *  - The Overview tab is formulas only, so changing the technician or period recalculates at once.
 *  - The data tab is rebuilt by the 10-minute timer after each import (mmOverviewTick_), or from
 *    the menu: Management Master > Refresh Overview now.
 *
 * "Team" means the same technicians as the Hive dashboards' Team Comparison: active Technician
 * Directory technicians with a Hive sheet who had at least one session in the period.
 * Team Avg = team total / technicians active, except Average KPI per Session (team KPI / team
 * sessions) and Avg Invoice per Work Day (team invoice / technician work days).
 *
 * Only the "Overview" and "Overview Data" tabs are written. Raw Data, the archives and the Hive
 * sheets are only read.
 */
 
const MM_OV = {
  VERSION: 'MM overview v1',
  TAB: 'Overview',
  DATA: 'Overview Data',
  PROP_BUILT_AT: 'MM_OVERVIEW_BUILT_AT',
  PERIODS: ['Latest Imported Day', 'This Week', 'Last Week', 'This Month', 'Last Month',
    'This Year', 'Last Year', 'All Time', 'Custom Range'],
  DATA_HEADERS: ['Technician', 'Date', 'SessionID', 'Vehicle', 'Make Group', 'Scan',
    'ADASLevel1', 'ADASLevel2', 'ADASLevel3', 'Programming', 'SWS', 'SAS', 'All Sensor Learn',
    'Diagnostic Assist', 'KPI', 'Invoice List Price', 'Invoiced', 'Not Billable', 'Billable',
    'Directory', 'WindowsLogin'],
  LIST_COL: 23,               // column W of Overview Data: technician names for the dropdown
  WRITE_CHUNK: 20000,
  METRIC_FIRST: 10,           // metrics rows 10-28
  SHARE_HEADER: 31,           // make share header row 31, groups 32-47, All Makes 48
  LIST_HEADER: 51,            // session list title row 50, header 51, rows from 52
  RANK_HEADER: 10             // ranking J9 title, J10 header, rows from 11
};
 
/* ---------------- data tab ---------------- */
 
/** Display name used on the Overview for each active technician (name, or username if the name repeats). */
function mmOvTechNames_(active) {
  const count = {};
  active.forEach(t => { const n = (t.name || t.username).toLowerCase(); count[n] = (count[n] || 0) + 1; });
  const out = {};
  active.forEach(t => {
    const n = t.name || t.username;
    out[t.key] = count[n.toLowerCase()] > 1 ? n + ' (' + t.username + ')' : n;
  });
  return out;
}
 
function mmOvSerial_(iso) {
  const p = iso.split('-').map(Number);
  return Date.UTC(p[0], p[1] - 1, p[2]) / 86400000 + 25569;
}
 
/**
 * Turns Raw Data rows into Overview Data rows. Pure: no spreadsheet calls.
 * @param {Array<Array<string>>} rawRows  Raw Data display values (MM.MASTER_HEADERS order)
 * @param {function} resolve  login -> directory technician (mmHiveResolver_)
 * @param {Object} activeNames  directory key -> display name, for team technicians only
 * @return {{rows:Array<Array>, perTech:Object, duplicates:number, skipped:number}}
 */
function mmOvBuildRows_(rawRows, resolve, activeNames) {
  const groupNames = mmMakeGroupNames_();
  const groupOf = mmMakeGrouper_();
  const seen = new Set();
  const rows = [], perTech = {};
  let duplicates = 0, skipped = 0;
  rawRows.forEach(raw => {
    const id = String(raw[0] == null ? '' : raw[0]).trim();
    if (!id) return;
    if (seen.has(id)) { duplicates++; return; }
    seen.add(id);
    const h = mmHiveRowFromRaw_(raw);   // same conversion as the Hive sheets (null = no date / before START_DATE)
    if (!h) { skipped++; return; }
    const tech = resolve(h[22]);
    const name = tech && activeNames[tech.key] ? activeNames[tech.key] : '';
    if (name) perTech[name] = (perTech[name] || 0) + 1;
    const ivs = String(h[9] || '').trim().toUpperCase().slice(0, 3) === 'IVS';
    const pp = String(h[8] || '').trim().toUpperCase();
    const n = v => Number(v) || 0;
    const inv = h[19], nb = h[20];
    rows.push([
      name, mmOvSerial_(h[1]), id,
      [h[5], h[6], h[7]].map(v => String(v == null ? '' : v).trim()).filter(String).join(' '),
      groupNames[groupOf(h[6])],
      ivs ? 'IVS' : pp === 'PRE' ? 'Pre' : pp === 'POST' ? 'Post' : '',
      n(h[11]), n(h[12]), n(h[13]), n(h[28]), n(h[24]), n(h[25]), n(h[26]), n(h[27]),
      n(h[14]), n(h[18]),
      inv ? 1 : 0,                       // "Invoiced"      = Billing Status Invoiced on the Hive sheet
      !inv && nb ? 1 : 0,                // "Not Billable"  = Billing Status Not Billable
      inv && !nb ? 1 : 0,                // "Billable"      = earns make weight + services (KPI Breakdown rule)
      tech ? 1 : 0,                      // any Directory technician (for MAKE_SHARE.COUNT = 'DIRECTORY')
      String(h[22] == null ? '' : h[22]).trim()
    ]);
  });
  rows.sort((a, b) => a[1] - b[1] || String(a[2]).localeCompare(String(b[2])));
  return { rows: rows, perTech: perTech, duplicates: duplicates, skipped: skipped };
}
 
/** Reads Raw Data once and builds the Overview Data table. Writes nothing. */
function mmOverviewTable_() {
  const raw = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(MM.SHEETS.RAW);
  const n = raw.getLastRow() - MM.RAW_FIRST_DATA_ROW + 1;
  const width = MM.MASTER_HEADERS.length;
  let all = [];
  for (let r = 0; r < n; r += 10000) {
    all = all.concat(raw.getRange(MM.RAW_FIRST_DATA_ROW + r, 1, Math.min(10000, n - r), width).getDisplayValues());
  }
  const dir = mmHiveDirectory_();
  const names = mmOvTechNames_(dir.active);
  const built = mmOvBuildRows_(all, mmHiveResolver_(), names);
  built.techList = Object.keys(names).map(k => names[k]).sort((a, b) => a.localeCompare(b));
  return built;
}
 
/**
 * Rebuilds the hidden Overview Data tab from Raw Data.
 * opts.dryRun (default true): only report what would be written.
 */
function mmOverviewRefresh(opts) {
  opts = opts || {};
  const dryRun = opts.dryRun !== false;
  const started = Date.now();
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const t = mmOverviewTable_();
  const width = MM_OV.DATA_HEADERS.length;
  const out = { sessions: t.rows.length, technicians: t.techList.length, duplicates: t.duplicates,
    skippedNoDateOrBeforeStart: t.skipped, cells: (t.rows.length + 1) * MM_OV.LIST_COL, dryRun: dryRun,
    mostPerTech: Object.keys(t.perTech).reduce((m, k) => Math.max(m, t.perTech[k]), 0) };
  let sh = ss.getSheetByName(MM_OV.DATA);
  if (sh) {
    const a1 = sh.getRange('A1').getDisplayValue().trim();
    if (a1 !== '' && a1 !== MM_OV.DATA_HEADERS[0]) {
      throw new Error('"' + MM_OV.DATA + '" tab exists but is not ours (A1 = "' + a1 + '"). Nothing written.');
    }
  }
  if (dryRun) { out.status = sh ? 'would rewrite' : 'would create'; return out; }
 
  // Document lock, not the script lock: a rebuild must never block a CSV import.
  const lock = LockService.getDocumentLock();
  if (!lock.tryLock(60000)) throw new Error('Another Overview refresh is running.');
  try {
    if (!sh) sh = ss.insertSheet(MM_OV.DATA, ss.getSheets().length);
    sh.clearContents();
    const needRows = t.rows.length + 1 - sh.getMaxRows();
    if (needRows > 0) sh.insertRowsAfter(sh.getMaxRows(), needRows + 2000);
    const needCols = MM_OV.LIST_COL - sh.getMaxColumns();
    if (needCols > 0) sh.insertColumnsAfter(sh.getMaxColumns(), needCols);
    sh.getRange(1, 1, 1, width).setValues([MM_OV.DATA_HEADERS]).setFontWeight('bold');
    sh.getRange(1, MM_OV.LIST_COL).setValue('Technician List').setFontWeight('bold');
    sh.getRange('C:C').setNumberFormat('@');
    for (let p = 0; p < t.rows.length; p += MM_OV.WRITE_CHUNK) {
      const part = t.rows.slice(p, p + MM_OV.WRITE_CHUNK);
      sh.getRange(2 + p, 1, part.length, width).setValues(part);
    }
    sh.getRange('B:B').setNumberFormat('0');   // serial day numbers; the web page reads them as numbers
    if (t.techList.length) {
      sh.getRange(2, MM_OV.LIST_COL, t.techList.length, 1).setValues(t.techList.map(n => [n]));
    }
    sh.setFrozenRows(1);
    if (!sh.isSheetHidden()) sh.hideSheet();
 
    // The session list on the Overview spills downward: make sure it has room.
    mmOvEnsureRows_(ss.getSheetByName(MM_OV.TAB), out.mostPerTech);
    SpreadsheetApp.flush();
    PropertiesService.getScriptProperties().setProperty(MM_OV.PROP_BUILT_AT, String(started));
  } finally {
    lock.releaseLock();
  }
  out.status = 'written';
  out.seconds = Math.round((Date.now() - started) / 1000);
  return out;
}
 
/**
 * Called by mmHiveSyncTick: rebuilds Overview Data if an import (or a full refresh) has
 * queued Team Totals since the last build. Returns true if it ran.
 */
function mmOverviewTick_() {
  const props = PropertiesService.getScriptProperties();
  const queuedAt = Number(props.getProperty(MM.PROPS.MM_TOTALS_QUEUED_AT) || 0);
  const builtAt = Number(props.getProperty(MM_OV.PROP_BUILT_AT) || 0);
  if (!queuedAt || queuedAt <= builtAt) return false;
  // Not set up yet: neither the Overview tab nor the web dashboard has been installed.
  if (!SpreadsheetApp.getActiveSpreadsheet().getSheetByName(MM_OV.DATA)) return false;
  const r = mmOverviewRefresh({ dryRun: false });
  Logger.log('Overview Data rebuilt: %s sessions, %s technicians, %s s', r.sessions, r.technicians, r.seconds);
  return true;
}
 
/* ---------------- Overview tab formulas ---------------- */
 
/** Builds every formula and label on the Overview tab. Pure: no spreadsheet calls. */
function mmOverviewLayout_() {
  const Dq = "'" + MM_OV.DATA + "'!";
  const col = c => Dq + c + '2:' + c;
  const tech = ',' + col('A') + ',$B$3';
  const team = ',' + col('A') + ',"<>"';
  const per = ',' + col('B') + ',">="&$B$6,' + col('B') + ',"<="&$D$6';
  const bill = ',' + col('S') + ',1';
  const cells = {};          // A1 -> value or formula
  const fmt = {};            // A1 range -> number format
  const set = (a1, v) => { cells[a1] = v; };
 
  set('A1', 'Technician Overview');
  set('A3', 'Technician'); set('A4', 'Reporting Period');
  set('A5', 'Custom Range'); set('C5', 'to');
  set('A6', 'Period Shown'); set('C6', 'to');
  set('A7', 'Latest Data Available');
  set('B7', '=IF(COUNT(' + col('B') + ')=0,"",MAX(' + col('B') + '))');
  const sw = (latestEnd, ends) => '=LET(latest,IF($B$7="",TODAY(),$B$7),t,TODAY(),SWITCH($B$4,' +
    '"Latest Imported Day",latest,' + ends + ',"All Time",' + latestEnd + ',latest))';
  set('B6', sw('DATE(2025,1,1)', '"This Week",t-WEEKDAY(t,2)+1,"Last Week",t-WEEKDAY(t,2)-6,' +
    '"This Month",EOMONTH(t,-1)+1,"Last Month",EOMONTH(t,-2)+1,"This Year",DATE(YEAR(t),1,1),' +
    '"Last Year",DATE(YEAR(t)-1,1,1),"Custom Range",IF($B$5="",latest,INT($B$5))'));
  set('D6', sw('MAX(t,latest)', '"This Week",t-WEEKDAY(t,2)+7,"Last Week",t-WEEKDAY(t,2),' +
    '"This Month",EOMONTH(t,0),"Last Month",EOMONTH(t,-1),"This Year",DATE(YEAR(t),12,31),' +
    '"Last Year",DATE(YEAR(t)-1,12,31),"Custom Range",IF($D$5="",latest,INT($D$5))'));
  fmt['B5:B7'] = 'ddd M/d/yyyy'; fmt['D5:D6'] = 'ddd M/d/yyyy';
 
  // ---- metrics, rows 10-28 ----
  set('A9', 'Metric'); set('B9', 'Technician'); set('C9', 'Team Avg per Tech'); set('D9', 'Difference'); set('E9', 'vs Team');
  const r0 = MM_OV.METRIC_FIRST;
  const techsCell = '$C$' + (r0 + 18);
  const days = who => 'IFERROR(ROWS(UNIQUE(FILTER(' + col('A') + '&"|"&' + col('B') + ',' +
    (who === 'tech' ? col('A') + '=$B$3' : col('A') + '<>""') + ',' + col('B') + '>=$B$6,' + col('B') + '<=$D$6))),0)';
  const cnt = crit => 'COUNTIFS(' + col('B') + ',">0"' + crit + per + ')';
  const sum = (c, crit) => 'SUMIFS(' + col(c) + crit + per + ')';
  const perTech = expr => '=IF(' + techsCell + '=0,"",' + expr + '/' + techsCell + ')';
  // [label, technician formula, team formula, number format, higherIsBetter]
  const M = [
    ['Total Sessions', '=' + cnt(tech), perTech(cnt(team)), '0.0', true],
    ['Invoiced Sessions', '=' + sum('Q', tech), perTech(sum('Q', team)), '0.0', true],
    ['Not Billable Sessions', '=' + sum('R', tech), perTech(sum('R', team)), '0.0', false],
    ['Work Days (days with 1+ session)', '=' + days('tech'), perTech(days('team')), '0.0', true],
    ['ADAS Level 1 Services', '=' + sum('G', tech), perTech(sum('G', team)), '0.0', true],
    ['ADAS Level 2 Services', '=' + sum('H', tech), perTech(sum('H', team)), '0.0', true],
    ['ADAS Level 3 Services', '=' + sum('I', tech), perTech(sum('I', team)), '0.0', true],
    ['Programming', '=' + sum('J', tech + bill), perTech(sum('J', team + bill)), '0.0', true],
    ['SWS', '=' + sum('K', tech + bill), perTech(sum('K', team + bill)), '0.0', true],
    ['SAS', '=' + sum('L', tech + bill), perTech(sum('L', team + bill)), '0.0', true],
    ['All Sensor Learn', '=' + sum('M', tech + bill), perTech(sum('M', team + bill)), '0.0', true],
    ['Diagnostic Assist', '=' + sum('N', tech + bill), perTech(sum('N', team + bill)), '0.0', true]
  ];
  const r = i => r0 + i;   // sheet row of metric i
  M.push(['Additional Service KPI', '=(B' + r(8) + '+B' + r(9) + '+B' + r(10) + '+B' + r(11) + ')*' + MM.KPI.ADDON_POINTS,
    '=IF(C' + r(8) + '="","",(C' + r(8) + '+C' + r(9) + '+C' + r(10) + '+C' + r(11) + ')*' + MM.KPI.ADDON_POINTS + ')', '0.00', true]);
  M.push(['Total KPI', '=' + sum('O', tech), perTech(sum('O', team)), '0.00', true]);
  M.push(['Average KPI per Session', '=IF(B' + r(0) + '=0,"",B' + r(13) + '/B' + r(0) + ')',
    '=IFERROR(' + sum('O', team) + '/' + cnt(team) + ',"")', '0.00', true]);
  M.push(['Total Invoice List Price', '=' + sum('P', tech), perTech(sum('P', team)), '$#,##0.00', true]);
  M.push(['Avg Invoice per Work Day', '=IF(B' + r(3) + '=0,"",B' + r(15) + '/B' + r(3) + ')',
    '=IFERROR(' + sum('P', team) + '/' + days('team') + ',"")', '$#,##0.00', true]);
  M.push(['Avg Invoice per Session', '=IF(B' + r(0) + '=0,"",B' + r(15) + '/B' + r(0) + ')',
    '=IFERROR(' + sum('P', team) + '/' + cnt(team) + ',"")', '$#,##0.00', true]);
  M.push(['Technicians Active in Period', '', '=IFERROR(ROWS(UNIQUE(FILTER(' + col('A') + ',' + col('A') + '<>"",' +
    col('B') + '>=$B$6,' + col('B') + '<=$D$6))),0)', '0', null]);
  const better = [], worse = [];
  M.forEach((m, i) => {
    const row = r(i);
    set('A' + row, m[0]);
    if (m[1]) set('B' + row, m[1]);
    set('C' + row, m[2]);
    if (m[4] !== null) {
      set('D' + row, '=IF(OR(B' + row + '="",C' + row + '=""),"",B' + row + '-C' + row + ')');
      set('E' + row, '=IF(OR(B' + row + '="",C' + row + '="",N(C' + row + ')=0),"",B' + row + '/C' + row + ')');
      (m[4] ? better : worse).push(row);
    }
    fmt['B' + row + ':D' + row] = m[3];
  });
  fmt['E' + r0 + ':E' + r(M.length - 1)] = '0%';
 
  // ---- Vehicle Make Share, rows 31-48 ----
  const groups = mmMakeGroupNames_();
  const h = MM_OV.SHARE_HEADER, first = h + 1, last = h + groups.length, total = last + 1;
  const mode = MM.MAKE_SHARE.COUNT;
  const availCrit = mode === 'DIRECTORY' ? ',' + col('T') + ',1' : mode === 'INVOICED' ? bill : '';
  const mineCrit = mode === 'INVOICED' ? ',' + col('Q') + ',1' : '';
  ['Vehicle Make Share', mode === 'INVOICED' ? 'Tech Invoiced' : 'Tech Sessions', 'Available', 'Share %',
    'Pre', 'Post', 'IVS', 'Team Avg per Tech'].forEach((v, i) => set(String.fromCharCode(65 + i) + h, v));
  groups.forEach((g, i) => {
    const row = first + i;
    const grp = ',' + col('E') + ',$A' + row;
    set('A' + row, g);
    set('B' + row, '=' + cnt(tech + grp + mineCrit));
    set('C' + row, '=' + cnt(grp + availCrit));
    set('D' + row, '=IF(C' + row + '>0,B' + row + '/C' + row + ',"")');
    set('E' + row, '=' + cnt(tech + grp + ',' + col('F') + ',"Pre"'));
    set('F' + row, '=' + cnt(tech + grp + ',' + col('F') + ',"Post"'));
    set('G' + row, '=' + cnt(tech + grp + ',' + col('F') + ',"IVS"'));
    set('H' + row, perTech(cnt(team + grp + mineCrit)));
  });
  set('A' + total, 'All Makes');
  ['B', 'C', 'E', 'F', 'G', 'H'].forEach(c => set(c + total, '=IF(COUNT(' + c + first + ':' + c + last + ')=0,"",SUM(' +
    c + first + ':' + c + last + '))'));
  set('D' + total, '=IF(N(C' + total + ')>0,B' + total + '/C' + total + ',"")');
  fmt['B' + first + ':C' + total] = '0'; fmt['D' + first + ':D' + total] = '0.0%';
  fmt['E' + first + ':G' + total] = '0'; fmt['H' + first + ':H' + total] = '0.0';
 
  // ---- session list, A50 onwards ----
  const lh = MM_OV.LIST_HEADER;
  set('A' + (lh - 1), 'Sessions in Period (newest first)');
  ['Date', 'SessionID', 'Vehicle', 'Scan', 'ADAS', 'KPI', 'Invoice List Price', 'Status'].forEach((v, i) =>
    set(String.fromCharCode(65 + i) + lh, v));
  set('A' + (lh + 1), '=IFERROR(SORT(FILTER({' + [col('B'), col('C'), col('D'), col('F'),
    col('G') + '+' + col('H') + '+' + col('I'), col('O'), col('P'),
    'IF(' + col('Q') + '=1,"Invoiced",IF(' + col('R') + '=1,"Not Billable","Open"))'].join(',') + '},' +
    col('A') + '=$B$3,' + col('B') + '>=$B$6,' + col('B') + '<=$D$6),1,FALSE,2,FALSE),"No sessions for this technician in the period")');
  fmt['A' + (lh + 1) + ':A'] = 'M/d/yyyy'; fmt['F' + (lh + 1) + ':F'] = '0.00'; fmt['G' + (lh + 1) + ':G'] = '$#,##0.00';
 
  // ---- Technician ranking, J9 onwards ----
  const rh = MM_OV.RANK_HEADER, rf = rh + 1;
  set('J' + (rh - 1), 'Technician Ranking (by Total KPI, same period)');
  set('J' + rh, 'Rank');
  set('K' + rh, '=IFERROR(QUERY(' + Dq + 'A2:Q,"select A, count(C), sum(Q), sum(O), sum(P) where A <> \'\' and B >= "&$B$6&" and B <= "&$D$6&' +
    '" group by A order by sum(O) desc label A \'Technician\', count(C) \'Sessions\', sum(Q) \'Invoiced\', ' +
    'sum(O) \'Total KPI\', sum(P) \'Invoice List Price\'",0),' +
    '{"Technician","Sessions","Invoiced","Total KPI","Invoice List Price"})');
  set('P' + rh, 'Avg KPI / Session'); set('Q' + rh, 'Work Days'); set('R' + rh, 'Avg Invoice / Work Day');
  set('J' + rf, '=ARRAYFORMULA(IF(ISNUMBER(L' + rf + ':L),ROW(L' + rf + ':L)-' + rh + ',""))');
  set('P' + rf, '=ARRAYFORMULA(IF(ISNUMBER(L' + rf + ':L),IFERROR(N' + rf + ':N/L' + rf + ':L,""),""))');
  set('Q' + rf, '=MAP(K' + rf + ':K,L' + rf + ':L,LAMBDA(t,n,IF(ISNUMBER(n),COUNTUNIQUEIFS(' + col('B') + ',' + col('A') + ',t,' +
    col('B') + ',">="&$B$6,' + col('B') + ',"<="&$D$6),"")))');
  set('R' + rf, '=ARRAYFORMULA(IF(ISNUMBER(Q' + rf + ':Q),IF(Q' + rf + ':Q>0,O' + rf + ':O/Q' + rf + ':Q,""),""))');
  fmt['L' + rf + ':M'] = '0'; fmt['N' + rf + ':N'] = '0.00'; fmt['O' + rf + ':O'] = '$#,##0'; fmt['P' + rf + ':P'] = '0.00';
  fmt['Q' + rf + ':Q'] = '0'; fmt['R' + rf + ':R'] = '$#,##0';
 
  return { cells: cells, fmt: fmt, better: better, worse: worse, metricRows: [r0, r(M.length - 1)],
    share: [h, total], list: lh, rank: rh, labels: M.map(m => m[0]) };
}
 
/**
 * Creates (or re-applies) the Overview tab and builds Overview Data.
 * Refuses to touch an existing "Overview" tab that is not ours.
 * opts.dryRun (default true).
 */
function mmOverviewSetup(opts) {
  opts = opts || {};
  const dryRun = opts.dryRun !== false;
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(MM_OV.TAB);
  if (sh && sh.getRange('A1').getNote() !== MM_OV.VERSION && sh.getLastRow() + sh.getLastColumn() > 0) {
    throw new Error('A tab called "' + MM_OV.TAB + '" already exists and was not made by this script. ' +
      'Rename it (or change MM_OV.TAB) and run again. Nothing written.');
  }
  const data = mmOverviewRefresh({ dryRun: true });
  if (dryRun) {
    return 'PREVIEW (nothing written)\nOverview tab: ' + (sh ? 'would re-apply formulas' : 'would create') +
      '\nOverview Data: ' + data.status + ', ' + data.sessions + ' sessions, ' + data.technicians + ' technicians, ' +
      'about ' + data.cells.toLocaleString() + ' cells (Master now uses ' + mmOvCells_(ss).toLocaleString() + ' of 10,000,000)' +
      (data.duplicates ? '\nDuplicate SessionIDs in Raw Data (counted once): ' + data.duplicates : '');
  }
  // Data first, so the dropdown and formulas never point at a missing tab.
  const built = mmOverviewRefresh({ dryRun: false });
  if (!sh) sh = ss.insertSheet(MM_OV.TAB, 0);
  mmOvEnsureRows_(sh, built.mostPerTech);
  const L = mmOverviewLayout_();
  const keepTech = sh.getRange('B3').getDisplayValue().trim();
  const keepPeriod = sh.getRange('B4').getDisplayValue().trim();
  if (sh.getMaxColumns() < 18) sh.insertColumnsAfter(sh.getMaxColumns(), 18 - sh.getMaxColumns());
  sh.clearConditionalFormatRules();
  Object.keys(L.cells).forEach(a1 => {
    const v = L.cells[a1];
    if (typeof v === 'string' && v.charAt(0) === '=') sh.getRange(a1).setFormula(v); else sh.getRange(a1).setValue(v);
  });
  Object.keys(L.fmt).forEach(a1 => sh.getRange(a1).setNumberFormat(L.fmt[a1]));
 
  // Inputs: technician + period dropdowns, custom dates.
  const list = ss.getSheetByName(MM_OV.DATA).getRange(2, MM_OV.LIST_COL, 200, 1);
  sh.getRange('B3').setDataValidation(SpreadsheetApp.newDataValidation().requireValueInRange(list, true)
    .setAllowInvalid(false).build()).setBackground('#fff8e1').setFontWeight('bold');
  sh.getRange('B4').setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(MM_OV.PERIODS, true)
    .setAllowInvalid(false).build()).setBackground('#fff8e1').setFontWeight('bold');
  const dateRule = SpreadsheetApp.newDataValidation().requireDate().setAllowInvalid(false)
    .setHelpText('Type a date, e.g. 10/1/2026. Used when Reporting Period is "Custom Range". Both dates are included.').build();
  ['B5', 'D5'].forEach(a1 => sh.getRange(a1).setDataValidation(dateRule).setBackground('#fff8e1'));
  sh.getRange('B3').setValue(keepTech && built.technicians ? keepTech : (mmOverviewTable_First_(ss) || ''));
  sh.getRange('B4').setValue(MM_OV.PERIODS.indexOf(keepPeriod) !== -1 ? keepPeriod : 'This Month');
 
  // Look.
  sh.getRange('A1').setFontSize(16).setFontWeight('bold').setNote(MM_OV.VERSION);
  sh.getRange('A3:A7').setFontWeight('bold');
  sh.getRange('C5:C6').setHorizontalAlignment('center');
  ['A9:E9', 'A' + MM_OV.SHARE_HEADER + ':H' + MM_OV.SHARE_HEADER, 'A' + MM_OV.LIST_HEADER + ':H' + MM_OV.LIST_HEADER,
    'J' + MM_OV.RANK_HEADER + ':R' + MM_OV.RANK_HEADER].forEach(a1 => sh.getRange(a1).setFontWeight('bold').setBackground('#e8eaf6'));
  sh.getRange('A' + (MM_OV.LIST_HEADER - 1) + ':A' + (MM_OV.LIST_HEADER - 1)).setFontWeight('bold');
  sh.getRange('J' + (MM_OV.RANK_HEADER - 1)).setFontWeight('bold');
  sh.getRange('A' + L.share[1] + ':H' + L.share[1]).setFontWeight('bold');
  sh.getRange('A' + (L.metricRows[0] + 13) + ':E' + (L.metricRows[0] + 14)).setFontWeight('bold');   // Total KPI, Avg KPI
  sh.setColumnWidth(1, 240); sh.setColumnWidths(2, 7, 115); sh.setColumnWidth(3, 260);
  sh.setColumnWidth(9, 24); sh.setColumnWidth(10, 50); sh.setColumnWidth(11, 200); sh.setColumnWidths(12, 7, 110);
  sh.setFrozenRows(7);
  sh.getRange('C9').setNote('Average of the active Technician Directory technicians who had at least one session in the ' +
    'period. Average KPI per Session = team KPI / team sessions. Avg Invoice per Work Day = team invoice / ' +
    'technician work days. Same definitions as Team Comparison on the Hive dashboards.');
  sh.getRange('A' + (L.metricRows[0] + 7)).setNote('Programming, SWS, SAS, All Sensor Learn and Diagnostic Assist count ' +
    'invoiced (billable) sessions only, like the KPI Breakdown on the Hive dashboards.');
  sh.getRange('A' + (L.metricRows[0] + 12)).setNote('(SWS + SAS + All Sensor Learn + Diagnostic Assist) x ' + MM.KPI.ADDON_POINTS + '.');
  sh.getRange('C' + MM_OV.SHARE_HEADER).setNote('Sessions of this make group imported for the period, all technicians. ' +
    'Counting rule: ' + MM.MAKE_SHARE.COUNT + ' (MM_Config > MAKE_SHARE.COUNT).');
 
  // Green / red for above / below the team average.
  const rules = [];
  const add = (rows, good) => rows.forEach(row => {
    const rng = sh.getRange('D' + row + ':E' + row);
    rules.push(SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied('=AND(ISNUMBER($D' + row + '),$D' + row +
      (good ? '>0' : '<0') + ')').setFontColor('#1b7f3b').setRanges([rng]).build());
    rules.push(SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied('=AND(ISNUMBER($D' + row + '),$D' + row +
      (good ? '<0' : '>0') + ')').setFontColor('#c62828').setRanges([rng]).build());
  });
  add(L.better, true); add(L.worse, false);
  const rf = MM_OV.RANK_HEADER + 1;
  rules.push(SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied('=AND($K' + rf + '<>"",$K' + rf + '=$B$3)')
    .setBackground('#fff3c4').setBold(true).setRanges([sh.getRange('J' + rf + ':R' + (rf + MM.MAKE_SHARE.MAX_TECHS))]).build());
  sh.setConditionalFormatRules(rules);
  SpreadsheetApp.flush();
  return 'Overview tab ready. Overview Data: ' + built.sessions + ' sessions, ' + built.technicians + ' technicians (' +
    built.seconds + ' s).';
}
 
/** The session list spills down from row 52: give it room for the busiest technician's All Time list. */
function mmOvEnsureRows_(ov, most) {
  if (!ov) return;
  const want = MM_OV.LIST_HEADER + most + 50;
  if (ov.getMaxRows() < want) ov.insertRowsAfter(ov.getMaxRows(), want - ov.getMaxRows());
}
 
function mmOverviewTable_First_(ss) {
  return ss.getSheetByName(MM_OV.DATA).getRange(2, MM_OV.LIST_COL).getDisplayValue();
}
 
function mmOvCells_(ss) {
  return ss.getSheets().reduce((a, s) => a + s.getMaxRows() * s.getMaxColumns(), 0);
}
 
/* ---------------- validation (writes nothing) ---------------- */
 
/**
 * Recomputes the Overview for its current technician and period straight from Raw Data, the
 * same way the Hive sync and Team Totals do, and compares it with what the tab shows.
 */
function mmOverviewCheck() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = ss.getSheetByName(MM_OV.TAB);
  const L = mmOverviewLayout_();
  const name = sh.getRange('B3').getDisplayValue().trim();
  const from = mmIso_(new Date(sh.getRange('B6').getValue()));
  const to = mmIso_(new Date(sh.getRange('D6').getValue()));
  const dir = mmHiveDirectory_();
  const names = mmOvTechNames_(dir.active);
  const key = Object.keys(names).filter(k => names[k] === name)[0];
  if (!key) throw new Error('"' + name + '" is not an active technician with a Hive sheet.');
 
  // Technician side: the rows the Hive sync would write.
  const mine = (mmHiveCollectSessions_(new Set([key])).get(key) || []).map(mmHiveRowFromRaw_)
    .filter(r => r && r[1] >= from && r[1] <= to);
  const ids = new Set(), rows = mine.filter(r => !ids.has(r[0]) && ids.add(r[0]));
  const s = (i, billOnly) => rows.reduce((a, r) => a + (billOnly && !(r[19] && !r[20]) ? 0 : Number(r[i]) || 0), 0);
  const n = rows.length, kpi = s(14), inv = s(18), days = new Set(rows.map(r => r[1])).size;
  const exp = {
    'Total Sessions': n, 'Invoiced Sessions': rows.filter(r => r[21] === 'Invoiced').length,
    'Not Billable Sessions': rows.filter(r => r[21] === 'Not Billable').length, 'Work Days (days with 1+ session)': days,
    'ADAS Level 1 Services': s(11), 'ADAS Level 2 Services': s(12), 'ADAS Level 3 Services': s(13),
    'Programming': s(28, true), 'SWS': s(24, true), 'SAS': s(25, true), 'All Sensor Learn': s(26, true),
    'Diagnostic Assist': s(27, true), 'Total KPI': kpi, 'Average KPI per Session': n ? kpi / n : '',
    'Total Invoice List Price': inv, 'Avg Invoice per Work Day': days ? inv / days : '', 'Avg Invoice per Session': n ? inv / n : ''
  };
  exp['Additional Service KPI'] = (exp['SWS'] + exp['SAS'] + exp['All Sensor Learn'] + exp['Diagnostic Assist']) * MM.KPI.ADDON_POINTS;
 
  // Team side: the Team Totals table the Hive dashboards use.
  const table = mmMakeTotalsTable();
  const g = mmMakeGroupNames_().length;
  const inP = table.slice(1).filter(r => r[0] >= from && r[0] <= to);
  const tSess = inP.reduce((a, r) => a + r[g + 1], 0), tKpi = inP.reduce((a, r) => a + r[g + 2], 0);
  const techs = table[0].slice(g + 3).filter((k, j) => inP.some(r => r[g + 3 + j] > 0)).length;
  const teamExp = { 'Total Sessions': techs ? tSess / techs : '', 'Total KPI': techs ? tKpi / techs : '',
    'Average KPI per Session': tSess ? tKpi / tSess : '', 'Technicians Active in Period': techs };
 
  const shown = sh.getRange('A' + L.metricRows[0] + ':C' + L.metricRows[1]).getValues();
  let ok = true;
  const lines = [];
  const same = (a, b) => (a === '' || b === '') ? String(a) === String(b) : Math.abs(Number(a) - Number(b)) < 0.005;
  shown.forEach(r => {
    const label = r[0];
    if (label in exp) {
      const good = same(r[1], exp[label]); if (!good) ok = false;
      lines.push((good ? 'ok   ' : 'DIFF ') + label + ': overview ' + r[1] + ', expected ' + exp[label]);
    }
    if (label in teamExp) {
      const good = same(r[2], teamExp[label]); if (!good) ok = false;
      lines.push((good ? 'ok   ' : 'DIFF ') + label + ' (Team Avg): overview ' + r[2] + ', expected ' + teamExp[label]);
    }
  });
  // Make share "Available" from the same table.
  const avail = new Array(g).fill(0);
  inP.forEach(r => r.slice(1, 1 + g).forEach((v, i) => { avail[i] += v; }));
  sh.getRange('A' + (L.share[0] + 1) + ':C' + (L.share[1] - 1)).getValues().forEach((r, i) => {
    const good = Number(r[2]) === avail[i]; if (!good) ok = false;
    if (!good) lines.push('DIFF Available ' + r[0] + ': overview ' + r[2] + ', expected ' + avail[i]);
  });
  lines.push('Make share Available: ' + (lines.some(l => /^DIFF Available/.test(l)) ? 'see DIFF lines' : 'all ' + g + ' groups ok'));
  const msg = name + '  ' + from + ' to ' + to + '\n' + lines.join('\n') + '\n' + (ok ? 'PASS' : 'FAIL');
  Logger.log(msg);
  return ok;
}
 
/**
 * Compares the Overview with the technician's own Hive dashboard. Set both to the same
 * Reporting Period first (e.g. Last Month on both). Writes nothing.
 */
function mmOverviewCompareHive() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = ss.getSheetByName(MM_OV.TAB);
  const L = mmOverviewLayout_();
  const name = sh.getRange('B3').getDisplayValue().trim();
  const dir = mmHiveDirectory_();
  const names = mmOvTechNames_(dir.active);
  const key = Object.keys(names).filter(k => names[k] === name)[0];
  const id = key ? mmHiveSheetIdFor(key, dir.byKey[key].sheetId) : null;
  if (!id) throw new Error('No Hive sheet for "' + name + '" in ' + mmEnv().name + '.');
  const dash = SpreadsheetApp.openById(id).getSheetByName(MM_DASH.TAB);
  const p = [sh.getRange('B6').getValue(), sh.getRange('D6').getValue(), dash.getRange('D4').getValue(), dash.getRange('F4').getValue()]
    .map(d => mmIso_(new Date(d)));
  if (p[0] !== p[2] || p[1] !== p[3]) {
    Logger.log('Periods differ: Overview %s to %s, Hive dashboard %s to %s. Set both to the same period and run again.',
      p[0], p[1], p[2], p[3]);
    return false;
  }
  const ov = {};
  sh.getRange('A' + L.metricRows[0] + ':C' + L.metricRows[1]).getValues().forEach(r => { ov[r[0]] = r; });
  const pairs = [['Total Sessions', 'B7'], ['Invoiced Sessions', 'B8'], ['Not Billable Sessions', 'B9'],
    ['ADAS Level 1 Services', 'B11'], ['ADAS Level 2 Services', 'B12'], ['ADAS Level 3 Services', 'B13'],
    ['Total KPI', 'B15'], ['Average KPI per Session', 'B16'], ['Total Invoice List Price', 'B17'],
    ['Avg Invoice per Work Day', 'B18'], ['Programming', 'B21'], ['SWS', 'B22'], ['SAS', 'B23'],
    ['All Sensor Learn', 'B24'], ['Diagnostic Assist', 'B25']];
  const team = [['Total Sessions', 'C50'], ['Average KPI per Session', 'C51'], ['Total KPI', 'C52'], ['Technicians Active in Period', 'C53']];
  let ok = true;
  const lines = [];
  const cmp = (label, a, b) => {
    const good = (a === '' && (b === '' || b === 0)) || Math.abs(Number(a) - Number(b)) < 0.005;
    if (!good) ok = false;
    lines.push((good ? 'ok   ' : 'DIFF ') + label + ': overview ' + a + ', Hive ' + b);
  };
  pairs.forEach(x => cmp(x[0], ov[x[0]][1], dash.getRange(x[1]).getValue()));
  team.forEach(x => cmp(x[0] + ' (Team Avg)', ov[x[0]][2], dash.getRange(x[1]).getValue()));
  Logger.log('%s vs Hive dashboard, %s to %s\n%s\n%s', name, p[0], p[1], lines.join('\n'), ok ? 'PASS' : 'FAIL');
  return ok;
}
 
/* ---------------- menu + deploy steps ---------------- */
 
function mmMenuOverviewRefresh() {
  const r = mmOverviewRefresh({ dryRun: false });
  SpreadsheetApp.getUi().alert('Overview refreshed: ' + r.sessions + ' sessions, ' + r.technicians + ' technicians (' + r.seconds + ' s).');
}
 
/** Writes nothing. Shows what the Overview setup would create. */
function mmDeploy_12_OverviewPreview() { Logger.log(mmOverviewSetup({ dryRun: true })); }
 
/** CHANGES the Master: adds the "Overview" tab and the hidden "Overview Data" tab. No other tab is touched. */
function mmDeploy_12_OverviewApply() { Logger.log(mmOverviewSetup({ dryRun: false })); }
 
/** Writes nothing. Recomputes the Overview's current selection from Raw Data. */
function mmDeploy_12_Verify() { mmOverviewCheck(); }
 
/** Writes nothing. Compares the Overview with the selected technician's Hive dashboard (same period on both). */
function mmDeploy_12_CompareHive() { mmOverviewCompareHive(); }
 