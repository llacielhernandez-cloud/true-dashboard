/**
 * MM_Triggers.gs
 * One menu and one schedule, replacing:
 *   - processPendingHiveCsvSync (time trigger, set up twice in production)
 *   - vehicleMixOnOpen (the "Vehicle Mix" menu that runs the old importer)
 *
 * After mmInstallTriggers():
 *   - On open: the "Management Master" menu (mmOnOpen)
 *   - Every 10 minutes: mmHiveSyncTick. It does nothing unless an import has
 *     queued technicians, so idle runs cost about a second. After an import it
 *     also rebuilds the Overview tab's data (MM_Overview.gs).
 */
 
const MM_TRIGGERS = {
  REMOVE: ['processPendingHiveCsvSync', 'vehicleMixOnOpen', 'syncHiveAfterCsvImport',
    'startHiveSyncAfterImport', 'retryFailedHiveCsvSync', 'runOpusArchiveMigrationBatch'],
  KEEP: { mmOnOpen: 'open', mmHiveSyncTick: 'every 10 minutes' }
};
 
function mmOnOpen() {
  const env = mmEnv();
  SpreadsheetApp.getUi().createMenu('Management Master' + (env.name === 'TEST' ? ' (TEST)' : ''))
    .addItem('Import OPUS CSV…', 'mmImportLatestCsv')
    .addSeparator()
    .addItem('Sync Hive dashboards now', 'mmMenuHiveSyncNow')
    .addItem('Full Hive refresh (all technicians)', 'mmMenuHiveFullRefresh')
    .addItem('Show Hive sync queue', 'mmMenuHiveStatus')
    .addItem('Refresh Overview now', 'mmMenuOverviewRefresh')
    .addSeparator()
    .addItem('Import Workday hours…', 'mmMetricsMenuImportWorkday')
    .addItem('Set Net Sales factor…', 'mmMetricsMenuCalibrate')
    .addItem('Push metrics to tech cards now', 'mmMetricsMenuPush')
    .addSeparator()
    .addItem('Check archives against Raw Data', 'mmMenuArchiveCheck')
    .addItem('Show environment', 'mmShowEnvironment')
    .addToUi();
}
 
/** Time trigger. */
function mmHiveSyncTick() {
  const started = Date.now();
  const queue = JSON.parse(PropertiesService.getScriptProperties().getProperty(MM.PROPS.MM_HIVE_QUEUE) || '[]');
  if (queue.length) {
    const r = mmHiveSyncRun();
    Logger.log('Hive sync: %s synced, %s skipped, %s failed, %s left',
      r.synced.length, r.skipped.length, r.failed.length, r.remaining.length);
    // New sessions change Est. Net Sales, so those technicians' Tech Metrics are refreshed too.
    if (r.synced.length) mmMetricsQueue(r.synced);
  }
  // Rebuild the Overview tab's data after an import (about a minute), if there is time left.
  if (Date.now() - started < 2 * 60 * 1000) {
    try { mmOverviewTick_(); } catch (e) { Logger.log('Overview refresh FAILED: %s', e.message); }
  }
  // Then the all-technician Team Totals, with whatever time is left.
  const budget = MM.HIVE.TIME_BUDGET_MS - (Date.now() - started);
  if (mmMakeTotalsPending_().length && budget > 60000) {
    const t = mmMakeTotalsPush({ budgetMs: budget });
    Logger.log('Team Totals: %s sheets done, %s failed, %s left',
      Object.keys(t.results).length - t.failed.length, t.failed.length, t.remaining.length);
  }
  // Finally the Tech Metrics block (hours, Est. Net Sales, Q/A), with whatever time is left.
  const left = MM.HIVE.TIME_BUDGET_MS - (Date.now() - started);
  if (left > 60000 && PropertiesService.getScriptProperties().getProperty(MM_MET.PROP_PENDING)) {
    try {
      const m = mmMetricsPush({ budgetMs: left });
      Logger.log('Tech Metrics: %s cards done, %s failed, %s left', m.done.length, m.failed.length, m.remaining.length);
    } catch (e) { Logger.log('Tech Metrics push FAILED: %s', e.message); }
  }
}
 
/** Shows what mmInstallTriggers would change. Writes nothing. */
function mmTriggersPreview() {
  const lines = ScriptApp.getProjectTriggers().map(t => {
    const f = t.getHandlerFunction();
    const action = MM_TRIGGERS.REMOVE.indexOf(f) !== -1 ? 'REMOVE' :
      MM_TRIGGERS.KEEP[f] ? 'replace with new' : 'keep (not ours)';
    return '  ' + f + ' (' + t.getEventType() + '): ' + action;
  });
  const msg = 'Current triggers:\n' + (lines.join('\n') || '  none') +
    '\n\nAfter install:\n  mmOnOpen (on open)\n  mmHiveSyncTick (every 10 minutes)';
  Logger.log(msg);
  return msg;
}
 
/** Removes the old triggers and installs the new two. Safe to run more than once. */
function mmInstallTriggers() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  mmEnv();   // refuses to run in an unknown spreadsheet
  const removed = [];
  ScriptApp.getProjectTriggers().forEach(t => {
    const f = t.getHandlerFunction();
    if (MM_TRIGGERS.REMOVE.indexOf(f) !== -1 || MM_TRIGGERS.KEEP[f]) {
      ScriptApp.deleteTrigger(t);
      removed.push(f);
    }
  });
  ScriptApp.newTrigger('mmOnOpen').forSpreadsheet(ss).onOpen().create();
  ScriptApp.newTrigger('mmHiveSyncTick').timeBased().everyMinutes(10).create();
 
  // Old pending flags would make nothing happen now, but clear them so they don't confuse anyone.
  const props = PropertiesService.getScriptProperties();
  ['HIVE_SYNC_PENDING', 'HIVE_CSV_SYNC_CURSOR', 'HIVE_CSV_SYNC_RESTART', 'HIVE_CSV_SYNC_FAILURES']
    .forEach(k => props.deleteProperty(k));
 
  const msg = 'Removed: ' + (removed.join(', ') || 'none') +
    '\nInstalled: mmOnOpen (on open), mmHiveSyncTick (every 10 minutes)';
  Logger.log(msg);
  return msg;
}
 
/* ---------------- menu actions ---------------- */
 
function mmMenuHiveSyncNow() {
  const r = mmHiveSyncRun();
  SpreadsheetApp.getUi().alert('Hive sync',
    'Synced: ' + r.synced.length + '\nSkipped: ' + r.skipped.length +
    '\nFailed: ' + (r.failed.join(', ') || 'none') +
    (r.remaining.length ? '\nStill queued: ' + r.remaining.length + ' (the 10-minute timer will finish them)' : ''),
    SpreadsheetApp.getUi().ButtonSet.OK);
}
 
function mmMenuHiveFullRefresh() {
  const q = mmHiveQueueAdd('ALL');
  mmMakeTotalsQueueAll();
  SpreadsheetApp.getUi().alert('Queued ' + q.length + ' technicians. The 10-minute timer syncs them; ' +
    'or use "Sync Hive dashboards now".');
}
 
function mmMenuHiveStatus() {
  const p = PropertiesService.getScriptProperties();
  const q = JSON.parse(p.getProperty(MM.PROPS.MM_HIVE_QUEUE) || '[]');
  const f = JSON.parse(p.getProperty(MM.PROPS.MM_HIVE_FAILURES) || '[]');
  const m = mmMakeTotalsPending_();
  SpreadsheetApp.getUi().alert('Hive sync queue',
    'Waiting: ' + (q.join(', ') || 'none') + '\nLast failures: ' + (f.join(', ') || 'none') +
    '\nTeam Totals waiting: ' + (m.length ? m.length + ' sheets' : 'none'),
    SpreadsheetApp.getUi().ButtonSet.OK);
}
 
function mmMenuArchiveCheck() {
  const a = mmArchiveReconcile({ dryRun: true });
  SpreadsheetApp.getUi().alert('Archive check (nothing written)',
    (a.done ? '' : 'Partial check, run again to continue.\n') + mmArchiveReport_(a),
    SpreadsheetApp.getUi().ButtonSet.OK);
}
 