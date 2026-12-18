/**
 * MM_Deploy.gs
 * Step-by-step functions for moving the new system into PRODUCTION.
 * Follow production-deployment-guide.md. Every "Preview" step writes nothing.
 * Every "Apply" step changes data: run it only after its preview looked right.
 * They also work in TEST, where Hive writes stay limited to Andrew's test sheet.
 */
 
/* ---------- Step 1: check the environment and triggers (writes nothing) ---------- */
function mmDeploy_1_Check() {
  const env = mmEnv();
  Logger.log('Environment: %s | Master: %s', env.name, SpreadsheetApp.getActiveSpreadsheet().getName());
  Object.keys(env.archives).forEach(y => {
    const id = mmArchiveId(y);
    try { Logger.log('Archive %s opens: %s', y, SpreadsheetApp.openById(id).getName()); }
    catch (e) { Logger.log('Archive %s FAILED to open (%s): %s', y, id, e.message); }
  });
  try { Logger.log('Hive template opens: %s', SpreadsheetApp.openById(env.hiveTemplateId).getName()); }
  catch (e) { Logger.log('Hive template FAILED to open: %s', e.message); }
  const dir = mmHiveDirectory_();
  Logger.log('Technician Directory: %s active technicians', dir.active.length);
  mmTriggersPreview();
}
 
/* ---------- Step 2: archive catch-up and empty-row trim ---------- */
function mmDeploy_2_ArchivePreview() { mmPhase2_1_Preview(); }
 
/** CHANGES DATA: adds missing/changed sessions to the archives, then removes EMPTY rows only. */
function mmDeploy_2_ArchiveApply() {
  const t = Date.now();
  const a = mmArchiveReconcile({ dryRun: false });
  Logger.log('ARCHIVE CATCH-UP (%s s)%s\n%s', ((Date.now() - t) / 1000).toFixed(1),
    a.done ? '' : '  NOT FINISHED: run mmDeploy_2_ArchiveApply again to continue', mmArchiveReport_(a));
  if (!a.done) return;
  Logger.log('TRIMMED\n%s', mmTrimReport_(mmTrimEmptyRows({ dryRun: false })));
}
 
/* ---------- Step 3: KPI backfill ---------- */
function mmDeploy_3_KpiPreview() {
  const b = mmBackfillRawKpi({ dryRun: true });
  Logger.log('KPI PREVIEW: %s of %s sessions would get a KPI. By year: %s. OPUS KPI differs from formula: %s',
    b.filled, b.checked, JSON.stringify(b.byYear), b.mismatch);
}
 
/** CHANGES DATA: writes KPI into Raw Data where it is blank or unusable, then copies it to the archives. */
function mmDeploy_3_KpiApply() {
  const b = mmBackfillRawKpi({ dryRun: false });
  Logger.log('KPI filled in Raw Data: %s', b.filled);
  const a = mmArchiveReconcile({ dryRun: false });
  Logger.log('ARCHIVE UPDATE%s\n%s', a.done ? '' : '  NOT FINISHED: run mmDeploy_2_ArchiveApply to continue',
    mmArchiveReport_(a));
}
 
/* ---------- Step 4: Hive sheets ---------- */
 
/**
 * Checks every technician's Hive sheet without writing: headers, duplicates, and how
 * many sessions would be added or changed. Run again until it says DONE.
 */
function mmDeploy_4_HivePreview() {
  const props = PropertiesService.getScriptProperties();
  const KEY = 'MM_DEPLOY_HIVE_PREVIEW_CURSOR';
  const all = mmHiveDirectory_().active.map(t => t.key);
  const start = Number(props.getProperty(KEY) || 0);
  const r = mmHiveSyncRun({ dryRun: true, usernames: all.slice(start) });
  all.slice(start).forEach(k => {
    const x = r.results[k];
    if (x && x.error) Logger.log('PROBLEM  %s: %s', k, x.error);
    else if (x) Logger.log('ok       %s: %s new, %s changed, %s unchanged', k, x.added, x.updated, x.unchanged);
    else if (r.skipped.indexOf(k) !== -1) Logger.log('skipped  %s (no sheet)', k);
  });
  const next = start + r.synced.length + r.failed.length + r.skipped.length;
  if (r.remaining.length) {
    props.setProperty(KEY, String(next));
    Logger.log('Checked %s of %s. Run mmDeploy_4_HivePreview again to continue.', next, all.length);
  } else {
    props.deleteProperty(KEY);
    Logger.log('DONE: all %s technicians checked.', all.length);
  }
}
 
/** CHANGES DATA: syncs ONE technician's Hive sheet (default Andrew) as a pilot. */
function mmDeploy_4_HivePilot() {
  const who = 'andrew.plzak';
  const r = mmHiveSyncRun({ usernames: [who] });
  Logger.log('PILOT %s: %s', who, JSON.stringify(r.results[who] || r));
}
 
/* ---------- Step 5: dashboard v2 on template + every technician ---------- */
function mmDeploy_5_DashboardsPreview() {
  mmDashboardRollout({ dryRun: true }).forEach(r => Logger.log('%s | %s | %s', r.who, r.name || '', r.status));
}
 
/** CHANGES DATA: replaces the Reporting Period formulas on the Dashboard tab. Run again if NOT FINISHED. */
function mmDeploy_5_DashboardsApply() {
  mmDashboardRollout({ dryRun: false }).forEach(r => Logger.log('%s | %s | %s', r.who, r.name || '', r.status));
}
 
/* ---------- Step 6: triggers ---------- */
/** Removes the old Hive triggers and installs the menu + 10-minute Hive sync. */
function mmDeploy_6_InstallTriggers() { mmInstallTriggers(); }
 
/* ---------- Step 7: full Hive refresh ---------- */
/** CHANGES DATA: queues every active technician; the 10-minute timer works through them. */
function mmDeploy_7_FullHiveRefresh() {
  const q = mmHiveQueueAdd('ALL');
  Logger.log('Queued %s technicians. Check Management Master > Show Hive sync queue until it is empty.', q.length);
}
 
/* ---------- Step 8 (Nov 2026): KPI Breakdown on every dashboard ---------- */
function mmDeploy_8_BreakdownPreview() { mmDeploy_5_DashboardsPreview(); }
 
/**
 * CHANGES DATA: adds 5 columns (SWS, SAS, All Sensor Learn, Diagnostic Assist, Programming)
 * to each OPUS Sessions tab and the KPI Breakdown block (A19:C28) to each dashboard.
 * Run again if NOT FINISHED. Then queues a full Hive refresh to fill the new columns.
 */
function mmDeploy_8_BreakdownApply() {
  const out = mmDashboardRollout({ dryRun: false });
  out.forEach(r => Logger.log('%s | %s | %s', r.who, r.name || '', r.status));
  if (out.some(r => /NOT FINISHED/.test(r.status))) { Logger.log('Run mmDeploy_8_BreakdownApply again.'); return; }
  mmDeploy_7_FullHiveRefresh();
}
 
/* ---------- Step 9 (Nov 2026): Vehicle Make Share on every dashboard ---------- */
function mmDeploy_9_MakeSharePreview() { mmPhase9_1_Preview(); }
 
/**
 * CHANGES DATA: adds the hidden "Team Totals" tab to each Hive sheet and the
 * Vehicle Make Share block (A30:D47) to each dashboard. No OPUS Sessions data is touched.
 * Run again if NOT FINISHED.
 */
function mmDeploy_9_MakeShareApply() {
  const out = mmDashboardRollout({ dryRun: false });
  out.forEach(r => Logger.log('%s | %s | %s', r.who, r.name || '', r.status));
  if (out.some(r => /NOT FINISHED/.test(r.status))) Logger.log('Run mmDeploy_9_MakeShareApply again.');
}
 
/** Writes nothing. Checks one technician's make share against Raw Data. */
function mmDeploy_9_Verify() { mmMakeShareCheck('andrew.plzak'); }
 
/* ---------- Step 10 (Nov 2026): Pre / Post / IVS columns in the make share ---------- */
/** Writes nothing. Every dashboard should say "would upgrade" (v4 -> v5). */
function mmDeploy_10_PrePostPreview() { mmDeploy_5_DashboardsPreview(); }
 
/** CHANGES DATA: rewrites the dashboard formula blocks and adds Pre/Post/IVS in E30:G47. Run again if NOT FINISHED. */
function mmDeploy_10_PrePostApply() { mmDeploy_9_MakeShareApply(); }
 
/* ---------- Step 11 (Nov 2026): Avg Invoice per Work Day ---------- */
/** Writes nothing. Every dashboard should say "would upgrade" (v5 -> v6). */
function mmDeploy_11_AvgInvoicePreview() { mmDeploy_5_DashboardsPreview(); }
 
/** CHANGES DATA: adds "Avg Invoice per Work Day" in A18:B18 of each dashboard. Run again if NOT FINISHED. */
function mmDeploy_11_AvgInvoiceApply() { mmDeploy_9_MakeShareApply(); }
 