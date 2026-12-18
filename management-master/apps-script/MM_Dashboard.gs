/**
 * MM_Dashboard.gs
 * Upgrades a technician's "OPUS Dashboard" tab to v2, and creates new
 * technician dashboards from the template.
 *
 * v6 (Nov 2026): A18:B18 "Avg Invoice per Work Day" = B17 / days with 1+ session in the period.
 * v2 fixes:
 *  - "Custom Range" works: type dates in D5 (start) and F5 (end).
 *    The dropdown value was "Custom Range   Copy options", so it could never match.
 *  - Metric formulas cover every row of OPUS Sessions. Some stopped at row 21,051.
 *  - Dates that Sheets turned into real dates are still counted. Before, only text dates were.
 *  - "Last Year" added to the dropdown.
 * Only the cells listed below are written. The chart, OPUS Trends and
 * OPUS Sessions are not touched.
 */
 
const MM_DASH = {
  // v3: KPI Breakdown A19:C28. v4: Vehicle Make Share A30:D47 + Team Comparison A49:D53. v5: Pre/Post/IVS in E30:G47
  // v6: Avg Invoice per Work Day in A18:B18
  VERSION: 'MM dashboard v6',
  // Every version this code may overwrite. A sheet with an older note is upgraded.
  KNOWN_VERSIONS: ['MM dashboard v2', 'MM dashboard v3', 'MM dashboard v4', 'MM dashboard v5', 'MM dashboard v6'],
  AVG_DAY_LABEL: 'Avg Invoice per Work Day',
  BREAKDOWN_LABELS: ['KPI Breakdown', 'ADAS (Levels 1-3)', 'Programming', 'SWS', 'SAS',
    'All Sensor Learn', 'Diagnostic Assist', 'Not Billable / Open Sessions', 'Vehicle Make Points', 'Total KPI'],
  TAB: 'OPUS Dashboard',
  PERIODS: ['Today', 'Yesterday', 'This Week', 'Last Week', 'This Month', 'Last Month',
    'This Year', 'Last Year', 'All Time', 'Custom Range'],
  // Expected labels in column A. The upgrade refuses to run if the layout differs.
  LABELS: { 3: 'Reporting Period', 7: 'Total Sessions', 8: 'Invoiced Sessions', 9: 'Not Billable Sessions',
    11: 'ADAS Level 1 Services', 12: 'ADAS Level 2 Services', 13: 'ADAS Level 3 Services',
    15: 'Total KPI', 16: 'Average KPI per Session', 17: 'Total Invoice List Price' }
};
 
function mmDashFormulas_() {
  const D = "d,'OPUS Sessions'!B2:B,dv,IFERROR(DATEVALUE(d),IF(ISNUMBER(d),d,0)),sel,(d<>\"\")*(dv>=$D$4)*(dv<=$F$4)";
  // ARRAYFORMULA is required: without it LET evaluates the ranges as single cells and returns 0.
  const L = body => '=ARRAYFORMULA(LET(' + D + ',' + body + '))';
  const sum = col => L("SUMPRODUCT(sel*IFERROR('OPUS Sessions'!" + col + '2:' + col + '*1,0))');
  return {
    D4: '=SWITCH(B3,"Today",TODAY(),"Yesterday",TODAY()-1,"This Week",TODAY()-WEEKDAY(TODAY(),2)+1,' +
        '"Last Week",TODAY()-WEEKDAY(TODAY(),2)-6,"This Month",EOMONTH(TODAY(),-1)+1,"Last Month",EOMONTH(TODAY(),-2)+1,' +
        '"This Year",DATE(YEAR(TODAY()),1,1),"Last Year",DATE(YEAR(TODAY())-1,1,1),"All Time",DATE(2025,1,1),' +
        '"Custom Range",IF(D5="",TODAY(),D5),TODAY())',
    F4: '=SWITCH(B3,"Today",TODAY(),"Yesterday",TODAY()-1,"This Week",TODAY()-WEEKDAY(TODAY(),2)+7,' +
        '"Last Week",TODAY()-WEEKDAY(TODAY(),2),"This Month",EOMONTH(TODAY(),0),"Last Month",EOMONTH(TODAY(),-1),' +
        '"This Year",DATE(YEAR(TODAY()),12,31),"Last Year",DATE(YEAR(TODAY())-1,12,31),"All Time",TODAY(),' +
        '"Custom Range",IF(F5="",TODAY(),F5),TODAY())',
    B7: L('SUMPRODUCT(sel)'),
    B8: L("SUMPRODUCT(sel*('OPUS Sessions'!V2:V=\"Invoiced\"))"),
    B9: L("SUMPRODUCT(sel*('OPUS Sessions'!V2:V=\"Not Billable\"))"),
    B11: sum('L'), B12: sum('M'), B13: sum('N'),
    B15: sum('O'),
    B16: L("k,'OPUS Sessions'!O2:O,IFERROR(AVERAGE(FILTER(k,sel,ISNUMBER(k))),0)"),
    B17: sum('S'),
    // Total Invoice List Price / days in the period on which the technician had at least one session.
    B18: L('days,IFERROR(ROWS(UNIQUE(FILTER(dv,sel))),0),IF(days=0,"",B17/days)')
  };
}
 
/**
 * KPI Breakdown block, A19:C28. Points use the same rules as the KPI:
 * a session earns make weight + ADAS/Programming + add-ons only when it is invoiced
 * and not "not billable"; otherwise it is a flat 0.50. Vehicle Make Points is the
 * rest of Total KPI, so the block always adds up to B15.
 */
function mmDashBreakdown_() {
  const K = MM.KPI;
  const D = "d,'OPUS Sessions'!B2:B,dv,IFERROR(DATEVALUE(d),IF(ISNUMBER(d),d,0)),sel,(d<>\"\")*(dv>=$D$4)*(dv<=$F$4)," +
    "bill,IFERROR('OPUS Sessions'!T2:T*1,0)*(IFERROR('OPUS Sessions'!U2:U*1,0)=0)";
  const L = body => '=ARRAYFORMULA(LET(' + D + ',' + body + '))';
  const n = col => "IFERROR('OPUS Sessions'!" + col + '2:' + col + '*1,0)';
  const billSum = expr => L('SUMPRODUCT(sel*bill*(' + expr + '))');
  const rows = [
    // [label, count formula, points formula]
    ['ADAS (Levels 1-3)', billSum(n('L') + '+' + n('M') + '+' + n('N')), '=B20*' + K.ADAS_POINTS],
    ['Programming', billSum(n('AC')), '=B21*' + K.ADAS_POINTS],
    ['SWS', billSum(n('Y')), '=B22*' + K.ADDON_POINTS],
    ['SAS', billSum(n('Z')), '=B23*' + K.ADDON_POINTS],
    ['All Sensor Learn', billSum(n('AA')), '=B24*' + K.ADDON_POINTS],
    ['Diagnostic Assist', billSum(n('AB')), '=B25*' + K.ADDON_POINTS],
    ['Not Billable / Open Sessions', L('SUMPRODUCT(sel*(1-bill))'), '=B26*' + K.NOT_BILLABLE],
    ['Vehicle Make Points', L('SUMPRODUCT(sel*bill)'), '=B15-SUM(C20:C26)'],
    ['Total KPI', '', '=B15']
  ];
  return { header: [['KPI Breakdown', 'Count', 'KPI Points']], rows: rows };
}
 
/**
 * Upgrades one technician sheet (or the template) to dashboard v2.
 * @return {{sheetId:string, status:string}}
 */
function mmDashboardUpgrade(sheetId, opts) {
  opts = opts || {};
  const dryRun = opts.dryRun !== false;
  const ss = SpreadsheetApp.openById(sheetId);
  const sh = ss.getSheetByName(MM_DASH.TAB);
  if (!sh) return { sheetId: sheetId, name: ss.getName(), status: 'SKIPPED: no ' + MM_DASH.TAB + ' tab' };
 
  const labels = sh.getRange('A1:A17').getDisplayValues().map(r => r[0].trim());
  const wrong = Object.keys(MM_DASH.LABELS).filter(r => labels[r - 1] !== MM_DASH.LABELS[r]);
  if (wrong.length) {
    return { sheetId: sheetId, name: ss.getName(), status: 'SKIPPED: layout differs at row(s) ' + wrong.join(', ') };
  }
  // The breakdown goes in A19:C28: only write there if it is empty or already ours.
  const block = sh.getRange('A19:C28').getDisplayValues();
  const ours = block.every((r, i) => r[0].trim() === '' || r[0].trim() === MM_DASH.BREAKDOWN_LABELS[i]);
  if (!ours || (MM_DASH.KNOWN_VERSIONS.indexOf(sh.getRange('A1').getNote()) === -1 &&
      block.some(r => r.some(c => c.trim() !== '')))) {
    return { sheetId: sheetId, name: ss.getName(), status: 'SKIPPED: A19:C28 is not empty' };
  }
  // The Vehicle Make Share block goes in A30:D47: same rule.
  if (!mmDashMakeShareFree_(sh)) {
    return { sheetId: sheetId, name: ss.getName(), status: 'SKIPPED: ' + mmDashMakeShare_().range + ' is not empty' };
  }
  if (!mmDashTeamFree_(sh)) {
    return { sheetId: sheetId, name: ss.getName(), status: 'SKIPPED: ' + mmDashTeam_().range + ' is not empty' };
  }
  // Avg Invoice per Work Day goes in A18:B18: only if empty or already ours.
  const avgRow = sh.getRange('A18:B18').getDisplayValues()[0].map(c => c.trim());
  if (avgRow[0] !== MM_DASH.AVG_DAY_LABEL && (avgRow[0] !== '' || avgRow[1] !== '')) {
    return { sheetId: sheetId, name: ss.getName(), status: 'SKIPPED: A18:B18 is not empty' };
  }
  const sessions = ss.getSheetByName(MM.HIVE.TAB);
  if (!sessions) return { sheetId: sheetId, name: ss.getName(), status: 'SKIPPED: no ' + MM.HIVE.TAB + ' tab' };
  const needsColumns = mmHiveEnsureColumns_(sessions, true);
 
  const already = sh.getRange('A1').getNote() === MM_DASH.VERSION;
  const totals = opts.makeTotals ? mmMakeTotalsWrite_(ss, opts.makeTotals, true) : 'not checked';
  if (dryRun) return { sheetId: sheetId, name: ss.getName(),
    status: (already ? 'already ' + MM_DASH.VERSION + ' (would re-apply)' : 'would upgrade') +
      (needsColumns ? ' + add KPI columns to OPUS Sessions' : '') + ' | Team Totals tab: ' + totals };
 
  // Team Totals first, so the share formulas never point at a missing tab.
  const totalsDone = mmMakeTotalsWrite_(ss, opts.makeTotals || mmMakeTotalsTable(), false);
 
  if (needsColumns) mmHiveEnsureColumns_(sessions, false);
 
  const f = mmDashFormulas_();
  sh.getRange('A18').setValue(MM_DASH.AVG_DAY_LABEL).setNote('Total Invoice List Price divided by the number of ' +
    'days in the Reporting Period on which you had at least one session.');
  Object.keys(f).forEach(a1 => sh.getRange(a1).setFormula(f[a1]));
  sh.getRange('B18').setNumberFormat('$#,##0.00').setHorizontalAlignment('right');
 
  // Reporting period dropdown, keeping the current choice if it is still valid.
  const current = sh.getRange('B3').getDisplayValue().trim();
  sh.getRange('B3').setDataValidation(SpreadsheetApp.newDataValidation()
    .requireValueInList(MM_DASH.PERIODS, true).setAllowInvalid(false).build());
  if (MM_DASH.PERIODS.indexOf(current) === -1) sh.getRange('B3').setValue('This Month');
 
  // Custom range inputs.
  sh.getRange('C5').setValue('Custom range:').setFontStyle('italic').setHorizontalAlignment('right');
  const dateRule = SpreadsheetApp.newDataValidation().requireDate().setAllowInvalid(false)
    .setHelpText('Type a date, e.g. 10/1/2026. Used when Reporting Period is "Custom Range".').build();
  sh.getRange('D5').setDataValidation(dateRule).setNumberFormat('M/d/yyyy').setBackground('#fff8e1');
  sh.getRange('F5').setDataValidation(dateRule).setNumberFormat('M/d/yyyy').setBackground('#fff8e1');
  // KPI Breakdown block.
  const b = mmDashBreakdown_();
  sh.getRange('A19:C19').setValues(b.header).setFontWeight('bold');
  b.rows.forEach((r, i) => {
    const row = 20 + i;
    sh.getRange(row, 1).setValue(r[0]);
    if (r[1]) sh.getRange(row, 2).setFormula(r[1]); else sh.getRange(row, 2).clearContent();
    sh.getRange(row, 3).setFormula(r[2]);
  });
  sh.getRange('B20:B27').setNumberFormat('0');
  sh.getRange('C20:C28').setNumberFormat('0.00');
  sh.getRange('B19:C28').setHorizontalAlignment('right');
  sh.getRange('A28:C28').setFontWeight('bold');
  // Vehicle Make Share block.
  mmDashWriteMakeShare_(sh);
  // Team Comparison block.
  mmDashWriteTeam_(sh);
 
  sh.getRange('A1').setNote(MM_DASH.VERSION);
  SpreadsheetApp.flush();
  return { sheetId: sheetId, name: ss.getName(), status: 'upgraded' + (needsColumns ? ' + KPI columns added' : '') +
    ' | Team Totals tab: ' + totalsDone };
}
 
/**
 * Upgrades the template and every active technician's dashboard.
 * In TEST, only the sheets allowed by MM_Config are touched.
 * Stops before the time limit; run again to continue (already-upgraded sheets are skipped).
 */
function mmDashboardRollout(opts) {
  opts = opts || {};
  const dryRun = opts.dryRun !== false;
  const started = Date.now();
  const out = [];
  const makeTotals = mmMakeTotalsTable();   // one read of Raw Data for every sheet
  out.push(Object.assign({ who: 'TEMPLATE' },
    mmDashboardUpgrade(mmEnv().hiveTemplateId, { dryRun: dryRun, makeTotals: makeTotals })));
  const dir = mmHiveDirectory_();
  for (const t of dir.active) {
    if (Date.now() - started > MM.HIVE.TIME_BUDGET_MS) { out.push({ who: '...', status: 'NOT FINISHED, run again' }); break; }
    const id = mmHiveSheetIdFor(t.key, t.sheetId);
    if (!id) { out.push({ who: t.key, status: 'SKIPPED (not allowed in ' + mmEnv().name + ')' }); continue; }
    try {
      if (!dryRun && SpreadsheetApp.openById(id).getSheetByName(MM_DASH.TAB).getRange('A1').getNote() === MM_DASH.VERSION) {
        out.push({ who: t.key, status: 'already ' + MM_DASH.VERSION }); continue;
      }
      out.push(Object.assign({ who: t.key }, mmDashboardUpgrade(id, { dryRun: dryRun, makeTotals: makeTotals })));
    } catch (e) {
      out.push({ who: t.key, status: 'FAILED: ' + e.message });
    }
  }
  return out;
}
 
/**
 * Folder new tech cards go in: the folder most existing cards live in
 * ("Hive – Technician Personal Sheets"), so the sync trigger's account can open
 * them. Falls back to the template's folder. Cached in script property
 * MM_HIVE_CARD_FOLDER_ID; delete that property to re-detect.
 */
function mmHiveCardFolder_(dir, template) {
  const props = PropertiesService.getScriptProperties();
  const cached = props.getProperty('MM_HIVE_CARD_FOLDER_ID');
  if (cached) {
    try { return DriveApp.getFolderById(cached); } catch (e) { props.deleteProperty('MM_HIVE_CARD_FOLDER_ID'); }
  }
  const rootId = DriveApp.getRootFolder().getId();
  const counts = {};
  let checked = 0;
  Object.keys(dir.byKey).some(k => {
    const id = dir.byKey[k].sheetId;
    if (!id) return false;
    try {
      const it = DriveApp.getFileById(id).getParents();
      if (it.hasNext()) {
        const f = it.next();
        if (f.getId() !== rootId) {
          const c = counts[f.getId()] || (counts[f.getId()] = { folder: f, n: 0 });
          c.n++;
        }
      }
    } catch (e) { /* card not reachable: skip */ }
    return ++checked >= 12;
  });
  const best = Object.keys(counts).map(id => counts[id]).sort((a, b) => b.n - a.n)[0];
  if (best && best.n >= 2) {
    props.setProperty('MM_HIVE_CARD_FOLDER_ID', best.folder.getId());
    return best.folder;
  }
  return template.getParents().hasNext() ? template.getParents().next() : DriveApp.getRootFolder();
}

/**
 * Creates a Hive dashboard for a Directory technician who has none, from the
 * template, then fills it with their sessions. Registers URL and ID in the Directory.
 */
function mmHiveCreateDashboard(username) {
  const key = String(username).trim().toLowerCase();
  const dir = mmHiveDirectory_();
  const t = dir.byKey[key];
  if (!t) throw new Error('Not in Technician Directory: ' + username);
  if (t.sheetId) throw new Error(t.name + ' already has a dashboard: ' + t.sheetId);
  if (mmIsTest()) throw new Error('Creating real technician dashboards is disabled in TEST.');
 
  const template = DriveApp.getFileById(mmEnv().hiveTemplateId);
  const folder = mmHiveCardFolder_(dir, template);
  const copy = template.makeCopy('Hive Performance - ' + (t.name || t.username), folder);
  const ss = SpreadsheetApp.openById(copy.getId());
 
  const sessions = ss.getSheetByName(MM.HIVE.TAB);
  if (sessions.getLastRow() > 1) {
    sessions.getRange(2, 1, sessions.getLastRow() - 1, MM.HIVE.HEADERS.length).clearContent();
  }
  ss.getSheetByName(MM_DASH.TAB).getRange('A1').setValue((t.name || t.username) + ' — Performance Dashboard');
  mmDashboardUpgrade(copy.getId(), { dryRun: false });
 
  const directory = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(MM.SHEETS.DIRECTORY);
  directory.getRange(t.row, 5, 1, 2).setValues([[ss.getUrl(), copy.getId()]]);
  SpreadsheetApp.flush();
  mmHiveSyncRun({ usernames: [key] });
  return copy.getId();
}
 