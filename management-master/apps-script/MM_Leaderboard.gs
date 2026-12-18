/**
 * MM_Leaderboard.gs  (Nov 2026)
 * "Top 10" leaderboard on each technician's card (OPUS Dashboard, J3:M18).
 *
 *  - Ranked by Total KPI in the card's Reporting Period (ties: more sessions, then name).
 *  - Shows Rank | Technician | Sessions | KPI only. No revenue of any kind is copied to the cards.
 *  - The card owner's row is highlighted. If they are below 10th, a "…" row and their own row
 *    are added under the top 10, e.g. "14  Andrew Plzak  210  288.40".
 *  - Only active Technician Directory technicians with 1+ session in the period are ranked.
 *
 * Data: a hidden "Leaderboard Data" tab in each Hive sheet, one row per date:
 *   Date | sessions per technician (MAX_TECHS columns) | KPI per technician (MAX_TECHS columns) | Viewer
 * It is built in the same pass over Raw Data as Team Totals (mmMakeTotalsTable) and written by
 * the same 10-minute timer (mmMakeTotalsPush), so it refreshes after every import.
 */

const MM_LB = {
  VERSION: 'MM leaderboard v1',
  TAB: 'Leaderboard Data',
  TOP: 10,
  RANGE: 'J3:M18',       // title J3, header J4, rows J5:M16 (10 + "…" + you), summary J18
  FIRST_ROW: 5,
  LAST_ROW: 16
};

/* ---------------- columns of the data tab ---------------- */

function mmLbCols_() {
  const max = MM.MAKE_SHARE.MAX_TECHS;
  return {
    sessFirst: mmColLetter_(2), sessLast: mmColLetter_(1 + max),
    kpiFirst: mmColLetter_(2 + max), kpiLast: mmColLetter_(1 + 2 * max),
    viewer: mmColLetter_(2 + 2 * max), width: 2 + 2 * max
  };
}

/**
 * Turns the per-date counts collected by mmMakeTotalsTable into the data tab (without Viewer). Pure.
 * @param {{keys:Array<string>, names:Object, byDate:Object}} lb  byDate[iso] = {s:[...], k:[...]}
 */
function mmLbTable_(lb) {
  const max = MM.MAKE_SHARE.MAX_TECHS;
  const pad = a => a.concat(new Array(max - a.length).fill(''));
  const names = lb.keys.map(k => lb.names[k] || k);
  const head = ['Date'].concat(pad(names), pad(names));
  const rows = Object.keys(lb.byDate).sort().map(d => {
    const v = lb.byDate[d];
    return [d].concat(pad(v.s), pad(v.k.map(x => Math.round(x * 100) / 100)));
  });
  return [head].concat(rows);
}

/** Writes the data tab into one Hive spreadsheet, with the card owner's display name as Viewer. */
function mmLbWrite_(ss, table, viewerName) {
  const C = mmLbCols_();
  let sh = ss.getSheetByName(MM_LB.TAB);
  if (sh) {
    const a1 = sh.getRange('A1').getDisplayValue().trim();
    if (a1 !== '' && a1 !== 'Date') throw new Error('"' + MM_LB.TAB + '" tab exists but is not ours (A1 = "' + a1 + '")');
  } else {
    sh = ss.insertSheet(MM_LB.TAB, ss.getSheets().length);
  }
  const sig = Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5,
    JSON.stringify(table) + '|' + viewerName));
  if (sh.getMaxColumns() >= C.width && sh.getRange(C.viewer + '3').getDisplayValue() === sig) return 'unchanged';
  sh.clearContents();
  if (sh.getMaxColumns() < C.width) sh.insertColumnsAfter(sh.getMaxColumns(), C.width - sh.getMaxColumns());
  if (sh.getMaxRows() < table.length + 1) sh.insertRowsAfter(sh.getMaxRows(), table.length + 101 - sh.getMaxRows());
  sh.getRange(1, 1, table.length, 1).setNumberFormat('@');      // dates stay text
  sh.getRange(1, 1, table.length, table[0].length).setValues(table);
  sh.getRange(C.viewer + '1:' + C.viewer + '3').setValues([['Viewer'], [viewerName], [sig]]);
  sh.setFrozenRows(1);
  if (!sh.isSheetHidden()) sh.hideSheet();
  return 'written';
}

/* ---------------- the block on the card ---------------- */

/** Formulas for J5 (the list) and J18 (the summary). Pure. */
function mmLbFormulas_() {
  const C = mmLbCols_();
  const t = "'" + MM_LB.TAB + "'!";
  const L = 'd,' + t + 'A2:A,dv,IFERROR(DATEVALUE(d),IF(ISNUMBER(d),d,0)),sel,TRANSPOSE((d<>"")*(dv>=$D$4)*(dv<=$F$4)),' +
    'nm,TRANSPOSE(' + t + C.sessFirst + '1:' + C.sessLast + '1),' +
    'ss,TRANSPOSE(MMULT(sel,IFERROR(' + t + C.sessFirst + '2:' + C.sessLast + '*1,0))),' +
    'kp,TRANSPOSE(ROUND(MMULT(sel,IFERROR(' + t + C.kpiFirst + '2:' + C.kpiLast + '*1,0)),2)),' +
    'srt,SORT(FILTER({nm,ss,kp},nm<>"",ss>0),3,FALSE,2,FALSE,1,TRUE),' +
    'n,ROWS(srt),full,{SEQUENCE(n),srt},' +
    'me,' + t + C.viewer + '2,pos,IFERROR(MATCH(me,INDEX(srt,0,1),0),0)';
  const W = body => '=ARRAYFORMULA(IFERROR(LET(' + L + ',' + body + '),';
  return {
    list: W('IF(pos>' + MM_LB.TOP + ',VSTACK(ARRAY_CONSTRAIN(full,' + MM_LB.TOP + ',4),{"…","","",""},CHOOSEROWS(full,pos)),' +
      'ARRAY_CONSTRAIN(full,' + MM_LB.TOP + ',4))') + '"No sessions in this period"))',
    summary: W('IF(pos=0,"You have no sessions in this period ("&n&" technicians ranked)",' +
      '"You are #"&pos&" of "&n&" technicians")') + '""))',
    viewerRef: t + '$' + C.viewer + '$2'
  };
}

function mmLbBlockFree_(sh) {
  const v = sh.getRange(MM_LB.RANGE).getDisplayValues();
  const ours = String(v[0][0]).indexOf('Leaderboard') === 0;
  return ours || v.every(r => r.every(c => String(c).trim() === ''));
}

/** Installs (or re-applies) the leaderboard block on one card. */
function mmLbInstallCard_(sheetId, dryRun) {
  const ss = SpreadsheetApp.openById(sheetId);
  const sh = ss.getSheetByName(MM_DASH.TAB);
  if (!sh) return 'SKIPPED: no ' + MM_DASH.TAB + ' tab';
  if (!mmLbBlockFree_(sh)) return 'SKIPPED: ' + MM_LB.RANGE + ' is not empty';
  if (dryRun) return sh.getRange('J3').getDisplayValue() ? 'would re-apply' : 'would install';
  if (!ss.getSheetByName(MM_LB.TAB)) mmLbWrite_(ss, mmLbTable_({ keys: [], names: {}, byDate: {} }), '');
  const f = mmLbFormulas_();
  sh.getRange(MM_LB.RANGE).clearContent();
  sh.getRange('J3').setValue('Leaderboard: Top ' + MM_LB.TOP + ' by KPI').setFontWeight('bold').setFontSize(12)
    .setNote(MM_LB.VERSION + '\nUses the Reporting Period in B3. Ranked by Total KPI (ties: more sessions). ' +
      'Only active technicians with at least one session in the period are ranked. Sessions and KPI only.');
  sh.getRange('J4:M4').setValues([['Rank', 'Technician', 'Sessions', 'KPI']]).setFontWeight('bold')
    .setBackground('#e8eaf6');
  sh.getRange('J5').setFormula(f.list);
  sh.getRange('J18').setFormula(f.summary).setFontStyle('italic');
  sh.getRange('J5:J16').setHorizontalAlignment('center');
  sh.getRange('L5:L16').setNumberFormat('0').setHorizontalAlignment('right');
  sh.getRange('M5:M16').setNumberFormat('0.00').setHorizontalAlignment('right');
  sh.getRange('L4:M4').setHorizontalAlignment('right');
  if (sh.getColumnWidth(11) < 170) sh.setColumnWidth(11, 170);

  // Highlight the card owner's row (conditional formats can only reach other tabs through INDIRECT).
  const target = sh.getRange('J5:M16');
  const rules = sh.getConditionalFormatRules().filter(r =>
    !r.getRanges().some(g => g.getA1Notation() === target.getA1Notation()));
  rules.push(SpreadsheetApp.newConditionalFormatRule()
    .whenFormulaSatisfied('=AND($K5<>"",$K5=INDIRECT("' + f.viewerRef.replace(/"/g, '""') + '"))')
    .setBackground('#fff59d').setBold(true).setRanges([target]).build());
  sh.setConditionalFormatRules(rules);
  SpreadsheetApp.flush();
  return 'installed';
}

/* ---------------- data for one card (used by the deploy steps) ---------------- */

/** Builds the data table once (full Raw Data read) and writes it to the given technicians' cards. */
function mmLbFill_(keys, table) {
  table = table || mmMakeTotalsTable();
  const dir = mmHiveDirectory_();
  const out = {};
  keys.forEach(k => {
    const t = dir.byKey[k], id = t ? mmHiveSheetIdFor(k, t.sheetId) : null;
    if (!id) { out[k] = 'skipped'; return; }
    out[k] = mmLbWrite_(SpreadsheetApp.openById(id), mmLbTable_(table.lb), table.lb.names[k] || t.name || k);
  });
  return out;
}

/* ---------------- deploy steps (Apps Script editor) ---------------- */

/** Leaderboard on ONE card first. Change the username, then run. */
function mmDeploy_14_LeaderboardOneCard() {
  const username = 'andrew.plzak';
  const t = mmHiveDirectory_().byKey[username];
  if (!t) throw new Error(username + ' is not in the Technician Directory.');
  const id = mmHiveSheetIdFor(t.key, t.sheetId);
  if (!id) throw new Error(username + ' has no Hive sheet (or it is not allowed in ' + mmEnv().name + ').');
  Logger.log('Card: %s', mmLbInstallCard_(id, false));
  Logger.log('Data: %s', JSON.stringify(mmLbFill_([t.key])));
  Logger.log('Open: %s', SpreadsheetApp.openById(id).getUrl());
}

function mmDeploy_14_LeaderboardPreview() {
  const out = [{ who: 'TEMPLATE', status: mmLbInstallCard_(mmEnv().hiveTemplateId, true) }];
  mmHiveDirectory_().active.forEach(t => {
    const id = mmHiveSheetIdFor(t.key, t.sheetId);
    out.push({ who: t.key, status: id ? mmLbInstallCard_(id, true) : 'SKIPPED' });
  });
  Logger.log(JSON.stringify(out, null, 1));
}

/** Every active card + template, then queues the data for the 10-minute timer. Run again if it times out. */
function mmDeploy_14_LeaderboardApply() {
  const started = Date.now();
  const out = [{ who: 'TEMPLATE', status: mmLbInstallCard_(mmEnv().hiveTemplateId, false) }];
  for (const t of mmHiveDirectory_().active) {
    if (Date.now() - started > MM.HIVE.TIME_BUDGET_MS) { out.push({ who: '...', status: 'NOT FINISHED, run again' }); break; }
    const id = mmHiveSheetIdFor(t.key, t.sheetId);
    if (!id) { out.push({ who: t.key, status: 'SKIPPED' }); continue; }
    try { out.push({ who: t.key, status: mmLbInstallCard_(id, false) }); }
    catch (e) { out.push({ who: t.key, status: 'FAILED: ' + e.message }); }
  }
  mmMakeTotalsQueueAll();   // the timer writes Team Totals + Leaderboard Data to every card
  Logger.log(JSON.stringify(out, null, 1));
}
