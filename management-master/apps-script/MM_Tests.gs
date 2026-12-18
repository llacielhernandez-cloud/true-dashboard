/**
 * MM_Tests.gs
 * Run these from the Apps Script editor (pick the function, press Run),
 * then open View > Logs (or Execution log) to see the result.
 * Every test refuses to write anything outside the TEST environment.
 */
 
function mmTest_1_Environment() {
  const env = mmEnv();
  mmAssert_(env.name === 'TEST', 'Expected TEST environment, got ' + env.name);
  Logger.log('PASS 1: bound to the TEST Master. Archives: %s. Hive writes limited to: %s',
    JSON.stringify(env.archives), Object.keys(env.hiveSheetOverrides).join(', '));
}
 
/** Checks the KPI formula against the newest OPUS CSV. Read-only. */
function mmTest_2_KpiMatchesOpus() {
  const file = mmListCsvFiles_()[0];
  const parsed = mmParseOpusCsv_(DriveApp.getFileById(file.id));
  let ok = 0;
  const bad = [];
  parsed.rows.forEach((row, id) => {
    const s = mmRowToSession(row, MM.MASTER_HEADERS);
    const c = mmComputeKpi(s);
    if (Math.abs(c.kpi - Number(s['KPI'])) <= 0.011) ok++;
    else bad.push(id + ' ' + s['VehicleMake'] + ' OPUS=' + s['KPI'] + ' formula=' + c.kpi);
  });
  Logger.log('%s: %s of %s sessions match OPUS KPI in %s',
    bad.length ? 'CHECK 2' : 'PASS 2', ok, ok + bad.length, file.name);
  if (bad.length) Logger.log('Mismatches:\n' + bad.slice(0, 50).join('\n'));
}
 
/** Previews the newest CSV against TEST Raw Data. Writes nothing. */
function mmTest_3_ImportPreview() {
  const file = mmListCsvFiles_()[0];
  const t = Date.now();
  const r = mmImportCsv(file.id, { dryRun: true });
  Logger.log('PASS 3 (%s s):\n%s', ((Date.now() - t) / 1000).toFixed(1), mmImportSummary_(r));
}
 
/** Imports the newest CSV into TEST Raw Data, then imports it again. */
function mmTest_4_ImportTwiceIsSafe() {
  mmAssert_(mmIsTest(), 'Real-import test only runs in TEST.');
  const file = mmListCsvFiles_()[0];
  const t = Date.now();
  const first = mmImportCsv(file.id, { dryRun: false });
  const second = mmImportCsv(file.id, { dryRun: false });
  mmAssert_(second.added === 0 && second.updated === 0,
    'Second import should change nothing, but added ' + second.added + ' / updated ' + second.updated);
  Logger.log('PASS 4 (%s s): first run added %s, updated %s. Second run changed nothing.',
    ((Date.now() - t) / 1000).toFixed(1), first.added, first.updated);
}
 
/** Confirms Raw Data has no duplicate SessionIDs. Read-only. */
function mmTest_5_NoDuplicateSessions() {
  const raw = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(MM.SHEETS.RAW);
  const n = raw.getLastRow() - MM.RAW_FIRST_DATA_ROW + 1;
  const ids = raw.getRange(MM.RAW_FIRST_DATA_ROW, 1, n, 1).getDisplayValues();
  const seen = new Set();
  const dups = [];
  ids.forEach(r => { const id = r[0].trim(); if (!id) return; if (seen.has(id)) dups.push(id); seen.add(id); });
  mmAssert_(!dups.length, dups.length + ' duplicate SessionIDs, e.g. ' + dups.slice(0, 5).join(', '));
  Logger.log('PASS 5: %s sessions, no duplicates.', seen.size);
}
 
function mmRunAllTests() {
  mmTest_1_Environment();
  mmTest_2_KpiMatchesOpus();
  mmTest_3_ImportPreview();
  mmTest_4_ImportTwiceIsSafe();
  mmTest_5_NoDuplicateSessions();
}
 
function mmAssert_(cond, msg) {
  if (!cond) throw new Error('FAIL: ' + msg);
}
 
/* ======================= Phase 2: archive ======================= */
 
/** Step 1. Shows what the archive catch-up and the row trim WOULD do. Writes nothing. */
function mmPhase2_1_Preview() {
  // No reset here: if the last preview stopped part-way, this continues it.
  const t = Date.now();
  const a = mmArchiveReconcile({ dryRun: true });
  Logger.log('ARCHIVE PREVIEW (%s s)%s\n%s', ((Date.now() - t) / 1000).toFixed(1),
    a.done ? '' : '  NOT FINISHED: run mmPhase2_1_Preview again to continue',
    mmArchiveReport_(a));
  const trim = mmTrimEmptyRows({ dryRun: true });
  Logger.log('TRIM PREVIEW\n%s', mmTrimReport_(trim));
}
 
/** Step 2. TEST only: copies missing/changed sessions into the archives, then trims empty rows. */
function mmPhase2_2_Apply() {
  mmAssert_(mmIsTest(), 'Phase 2 apply only runs in TEST.');
  const t = Date.now();
  const a = mmArchiveReconcile({ dryRun: false });
  Logger.log('ARCHIVE CATCH-UP (%s s)%s\n%s', ((Date.now() - t) / 1000).toFixed(1),
    a.done ? '' : '  NOT FINISHED: run mmPhase2_2_Apply again to continue',
    mmArchiveReport_(a));
  if (!a.done) return;
  const trim = mmTrimEmptyRows({ dryRun: false });
  Logger.log('TRIMMED\n%s', mmTrimReport_(trim));
}
 
/** Step 3. Confirms every Raw Data session is now in its archive, unchanged. Writes nothing. */
function mmPhase2_3_Verify() {
  const a = mmArchiveReconcile({ dryRun: true });
  if (!a.done) { Logger.log('Not finished, run mmPhase2_3_Verify again to continue.'); return; }
  mmAssert_(a.added === 0 && a.updated === 0,
    'Archives still differ: ' + a.added + ' missing, ' + a.updated + ' different');
  mmAssert_(a.badDates === 0, a.badDates + ' Raw Data rows have an unreadable Date.');
  Logger.log('PASS: all %s Raw Data sessions are in their archive and identical.', a.unchanged);
  mmTest_4_ImportTwiceIsSafe();
}
 
function mmArchiveReport_(a) {
  return Object.keys(a.byYear).sort().map(y => '  ' + y + ': ' + a.byYear[y].added + ' missing from archive, ' +
      a.byYear[y].updated + ' different, ' + a.byYear[y].unchanged + ' already identical').join('\n') +
    (a.badDates ? '\n  Rows with an unreadable Date: ' + a.badDates : '');
}
 
function mmTrimReport_(t) {
  return t.sheets.map(s => '  ' + s.sheet + ': data ends at row ' + s.lastDataRow + ', ' +
      s.rowsBefore.toLocaleString() + ' rows allocated, ' + s.rowsRemoved.toLocaleString() +
      ' empty rows ' + (t.dryRun ? 'would be ' : '') + 'removed (' + s.cellsFreed.toLocaleString() + ' cells)')
    .join('\n') + '\n  Management Master total cells ' + (t.dryRun ? 'now' : 'after') + ': ' +
    t.masterCellsAfter.toLocaleString();
}
 
/* ================== Phase 3 + 4: KPI backfill and Hive sync ================== */
 
/** Step 1. Preview only: blank KPIs that would be filled, and what Andrew's TEST Hive sheet would get. */
function mmPhase34_1_Preview() {
  let t = Date.now();
  const b = mmBackfillRawKpi({ dryRun: true });
  Logger.log('KPI BACKFILL PREVIEW (%s s): %s of %s sessions have no usable KPI and would be filled. By year: %s. ' +
    'Sessions where OPUS KPI differs from the formula: %s',
    ((Date.now() - t) / 1000).toFixed(1), b.filled, b.checked, JSON.stringify(b.byYear), b.mismatch);
 
  t = Date.now();
  const h = mmHiveSyncRun({ dryRun: true, usernames: ['andrew.plzak'] });
  Logger.log('HIVE PREVIEW for Andrew (%s s): %s', ((Date.now() - t) / 1000).toFixed(1),
    JSON.stringify(h.results['andrew.plzak'] || h));
}
 
/** Step 2. TEST only: fills KPIs, copies them to the archives, then syncs Andrew's TEST Hive sheet. */
function mmPhase34_2_Apply() {
  mmAssert_(mmIsTest(), 'Phase 3/4 apply only runs in TEST.');
  let t = Date.now();
  const b = mmBackfillRawKpi({ dryRun: false });
  Logger.log('KPI filled in Raw Data: %s (%s s)', b.filled, ((Date.now() - t) / 1000).toFixed(1));
 
  t = Date.now();
  const a = mmArchiveReconcile({ dryRun: false });
  Logger.log('ARCHIVE UPDATE (%s s)%s\n%s', ((Date.now() - t) / 1000).toFixed(1),
    a.done ? '' : '  NOT FINISHED: run mmPhase34_2_Apply again to continue', mmArchiveReport_(a));
  if (!a.done) return;
 
  t = Date.now();
  const h = mmHiveSyncRun({ usernames: ['andrew.plzak'] });
  Logger.log('HIVE SYNC Andrew (%s s): %s', ((Date.now() - t) / 1000).toFixed(1),
    JSON.stringify(h.results['andrew.plzak'] || h));
}
 
/** Step 3. Confirms nothing is left to fill or sync, and the queue logic only touches TEST sheets. */
function mmPhase34_3_Verify() {
  const b = mmBackfillRawKpi({ dryRun: true });
  mmAssert_(b.filled === 0, b.filled + ' Raw Data sessions still have no KPI.');
  const h = mmHiveSyncRun({ dryRun: true, usernames: ['andrew.plzak'] });
  const r = h.results['andrew.plzak'];
  mmAssert_(r && !r.error, 'Andrew sync error: ' + JSON.stringify(h));
  mmAssert_(r.added === 0 && r.updated === 0, 'Andrew still has ' + r.added + ' new / ' + r.updated + ' changed sessions.');
  Logger.log('PASS: every Raw Data session has a KPI; Andrew\'s Hive sheet matches Raw Data (%s sessions).', r.unchanged);
 
  const all = mmHiveSyncRun({ dryRun: true, usernames: mmHiveDirectory_().active.map(x => x.key) });
  mmAssert_(all.synced.length === 1 && all.synced[0] === 'andrew.plzak',
    'In TEST only Andrew should be writable, got: ' + all.synced.join(', '));
  Logger.log('PASS: in TEST, %s technicians are skipped and only Andrew\'s test sheet can be written.', all.skipped.length);
}
 
/* ======================= Phase 5: dashboard v2 ======================= */
 
/** Step 1. Shows which sheets would be upgraded. Writes nothing. */
function mmPhase5_1_Preview() {
  mmDashboardRollout({ dryRun: true }).forEach(r => Logger.log('%s | %s | %s', r.who, r.name || '', r.status));
}
 
/** Step 2. TEST only: upgrades the TEST template and Andrew's TEST sheet. */
function mmPhase5_2_Apply() {
  mmAssert_(mmIsTest(), 'Phase 5 apply only runs in TEST.');
  mmDashboardRollout({ dryRun: false }).forEach(r => Logger.log('%s | %s | %s', r.who, r.name || '', r.status));
}
 
/* ======================= Phase 7: triggers ======================= */
 
/** Shows current triggers and what would change. Writes nothing. */
function mmPhase7_1_Preview() { mmTriggersPreview(); }
 
/** TEST only: installs the new menu + 10-minute timer on the TEST Master, then simulates an import queue. */
function mmPhase7_2_Apply() {
  mmAssert_(mmIsTest(), 'Run mmInstallTriggers directly in production, following the deployment guide.');
  mmInstallTriggers();
  mmHiveQueueAdd(['andrew.plzak']);
  Logger.log('Andrew queued. Within 10 minutes the timer should sync him and empty the queue. ' +
    'Check with Management Master (TEST) > Show Hive sync queue.');
}
 
/* ======================= Phase 8: KPI breakdown on dashboards ======================= */
 
/** Shows which dashboards would get the KPI Breakdown and the new OPUS Sessions columns. Writes nothing. */
function mmPhase8_1_Preview() {
  mmDashboardRollout({ dryRun: true }).forEach(r => Logger.log('%s | %s | %s', r.who, r.name || '', r.status));
  const h = mmHiveSyncRun({ dryRun: true, usernames: ['andrew.plzak'] });
  Logger.log('HIVE PREVIEW Andrew: %s', JSON.stringify(h.results['andrew.plzak'] || h));
}
 
/** TEST only: adds the columns + breakdown to the TEST template and Andrew's TEST sheet, then fills them. */
function mmPhase8_2_Apply() {
  mmAssert_(mmIsTest(), 'Phase 8 apply only runs in TEST.');
  mmDashboardRollout({ dryRun: false }).forEach(r => Logger.log('%s | %s | %s', r.who, r.name || '', r.status));
  const h = mmHiveSyncRun({ usernames: ['andrew.plzak'] });
  Logger.log('HIVE SYNC Andrew: %s', JSON.stringify(h.results['andrew.plzak'] || h));
  Logger.log('Now open Andrew\'s TEST sheet > OPUS Dashboard, rows 19-28.');
}
 
/* ======================= Phase 9: Vehicle Make Share on dashboards ======================= */
 
/** Writes nothing. Shows the make groups found in Raw Data, then what the rollout would do. */
function mmPhase9_1_Preview() {
  const t = mmMakeTotalsTable();
  const names = t[0].slice(1, 2 + MM.MAKE_SHARE.GROUPS.length);
  Logger.log('Team columns: %s technicians (%s)', t[0].length - 4 - MM.MAKE_SHARE.GROUPS.length,
    t[0].slice(4 + MM.MAKE_SHARE.GROUPS.length).join(', '));
  const sums = names.map((n, i) => t.slice(1).reduce((a, r) => a + r[i + 1], 0));
  Logger.log('Team Totals: %s dates (%s to %s), %s sessions, counting rule %s',
    t.length - 1, t[1] ? t[1][0] : '-', t[t.length - 1][0], sums.reduce((a, b) => a + b, 0), MM.MAKE_SHARE.COUNT);
  names.forEach((n, i) => Logger.log('  %s: %s', n, sums[i]));
  // Makes that land in "Other", so the groups can be adjusted in MM_Config.
  const raw = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(MM.SHEETS.RAW);
  const col = MM.OPUS_HEADERS.indexOf('VehicleMake') + 1;
  const n = raw.getLastRow() - MM.RAW_FIRST_DATA_ROW + 1;
  const groupOf = mmMakeGrouper_(), other = MM.MAKE_SHARE.GROUPS.length, counts = {};
  raw.getRange(MM.RAW_FIRST_DATA_ROW, col, n, 1).getDisplayValues().forEach(r => {
    if (groupOf(r[0]) === other) { const k = r[0].trim().toUpperCase() || '(blank)'; counts[k] = (counts[k] || 0) + 1; }
  });
  Logger.log('Makes counted as Other: %s', JSON.stringify(counts));
  mmDashboardRollout({ dryRun: true }).forEach(r => Logger.log('%s | %s | %s', r.who, r.name || '', r.status));
}
 
/** TEST only: adds Team Totals + the Vehicle Make Share block to the TEST template and Andrew's TEST sheet. */
function mmPhase9_2_Apply() {
  mmAssert_(mmIsTest(), 'Phase 9 apply only runs in TEST.');
  mmDashboardRollout({ dryRun: false }).forEach(r => Logger.log('%s | %s | %s', r.who, r.name || '', r.status));
  Logger.log('Now open Andrew\'s TEST sheet > OPUS Dashboard, rows 30-47, and try a few Reporting Periods.');
}
 
/** Writes nothing. Checks Andrew's dashboard numbers against Raw Data for the period it shows now. */
function mmPhase9_3_Verify() {
  mmAssert_(mmMakeShareCheck('andrew.plzak'), 'Make share for Andrew differs from Raw Data (see log).');
  Logger.log('PASS. Change the Reporting Period on the dashboard and run this again to check another period.');
}
 