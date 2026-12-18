/**
 * MM_Archive.gs
 * Keeps the yearly OPUS archives ("OPUS Archive - YYYY" > Sessions) in step
 * with Raw Data, and keeps Raw Data's grid small.
 *
 * What changed from OpusArchiveMigration / OpusArchiveSync:
 *  - Archives are updated as part of every import (new AND changed sessions),
 *    not only by a one-time append-only migration.
 *  - A new year's archive is created automatically on the first session of
 *    that year. No more hard-coded 2025 / 2026.
 *  - Values are compared after normalising numbers ("150" = "150.00"), so
 *    formatting differences are not reported as changes.
 *  - Reconcile catches up any sessions that were imported after the
 *    migration finished (about 4,000 at last count).
 */
 
const MM_ARCHIVE = {
  RECONCILE_KEY: 'MM_ARCHIVE_RECONCILE_NEXT_ROW',
  RECONCILE_BATCH: 5000,
  TIME_BUDGET_MS: 4.5 * 60 * 1000,
  RAW_SPARE_ROWS: 5000,
  ARCHIVE_SPARE_ROWS: 10000
};
 
/**
 * Adds or updates sessions in the right year's archive.
 * @param {Array<Array<string>>} rows  Raw Data rows (52 columns)
 * @param {{dryRun:boolean}} opts
 * @return {{added:number, updated:number, unchanged:number, byYear:Object, badDates:number}}
 */
function mmArchiveUpsert(rows, opts) {
  opts = opts || {};
  const dryRun = opts.dryRun !== false;
  const width = MM.MASTER_HEADERS.length;
  const dateCol = MM.OPUS_HEADERS.indexOf('Date');
  const out = { added: 0, updated: 0, unchanged: 0, byYear: {}, badDates: 0 };
 
  const groups = {};
  rows.forEach(r => {
    const year = mmYearOf_(r[dateCol]);
    if (!year) { out.badDates++; return; }
    (groups[year] = groups[year] || []).push(r);
  });
 
  const cache = opts.cache || {};
  Object.keys(groups).sort().forEach(year => {
    const stats = { added: 0, updated: 0, unchanged: 0 };
    out.byYear[year] = stats;
 
    // The archive's SessionID index is read once per run and reused across batches.
    let c = cache[year];
    if (!c) {
      const sh = mmArchiveSheet_(year, !dryRun);
      c = cache[year] = { sheet: sh, index: new Map(), last: 1 };
      if (sh) {
        mmCheckArchiveHeaders_(sh, year);
        c.last = sh.getLastRow();
        const ids = c.last > 1 ? sh.getRange(2, 1, c.last - 1, 1).getDisplayValues() : [];
        ids.forEach((r, i) => { const id = r[0].trim(); if (id && !c.index.has(id)) c.index.set(id, i + 2); });
      }
    }
    const sheet = c.sheet;
    const index = c.index;
    const last = c.last;
    if (!sheet) {
      groups[year].forEach(r => {
        const id = String(r[0]).trim();
        if (!index.has(id)) { index.set(id, -1); stats.added++; } else stats.unchanged++;
      });
      out.added += stats.added; out.unchanged += stats.unchanged; return;
    }
 
    let minRow = Infinity, maxRow = -1;
    groups[year].forEach(r => {
      const at = index.get(String(r[0]).trim());
      if (at > 0) { minRow = Math.min(minRow, at); maxRow = Math.max(maxRow, at); }
    });
    const block = maxRow > 0
      ? sheet.getRange(minRow, 1, maxRow - minRow + 1, width).getDisplayValues() : [];
 
    const additions = [];
    const changes = [];
    groups[year].forEach(r => {
      const at = index.get(String(r[0]).trim());
      if (at === -1) { stats.unchanged++; return; }      // already counted as added in this preview
      if (!at) { additions.push(r); return; }
      const prev = block[at - minRow];
      if (r.some((v, c) => mmNorm_(v) !== mmNorm_(prev[c]))) changes.push({ row: at, values: r });
      else stats.unchanged++;
    });
    stats.added = additions.length;
    stats.updated = changes.length;
 
    if (dryRun) {
      // Remember previewed additions so a later batch doesn't count them twice.
      additions.forEach(r => index.set(String(r[0]).trim(), -1));
    } else {
      if (additions.length) {
        const start = last + 1;
        const short = start + additions.length - 1 - sheet.getMaxRows();
        if (short > 0) sheet.insertRowsAfter(sheet.getMaxRows(), short + 1000);
        sheet.getRange(start, 1, additions.length, width).setNumberFormat('@').setValues(additions);
        additions.forEach((r, i) => index.set(String(r[0]).trim(), start + i));
        c.last = start + additions.length - 1;
      }
      changes.sort((a, b) => a.row - b.row);
      let p = 0;
      while (p < changes.length) {
        const g = [changes[p++]];
        while (p < changes.length && changes[p].row === g[g.length - 1].row + 1) g.push(changes[p++]);
        sheet.getRange(g[0].row, 1, g.length, width).setNumberFormat('@').setValues(g.map(x => x.values));
      }
    }
    out.added += stats.added;
    out.updated += stats.updated;
    out.unchanged += stats.unchanged;
  });
  return out;
}
 
/**
 * Walks Raw Data in batches and upserts every row into the archives.
 * Stops safely before the 6-minute limit; run it again to continue.
 */
function mmArchiveReconcile(opts) {
  opts = opts || {};
  const dryRun = opts.dryRun !== false;
  const props = PropertiesService.getScriptProperties();
  const key = MM_ARCHIVE.RECONCILE_KEY + (dryRun ? '_PREVIEW' : '');
  const raw = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(MM.SHEETS.RAW);
  const width = MM.MASTER_HEADERS.length;
  const lastRow = raw.getLastRow();
  const started = Date.now();
  let next = Number(props.getProperty(key) || MM.RAW_FIRST_DATA_ROW);
  // Totals carry over when a run stops at the time limit and is run again.
  const saved = props.getProperty(key + '_TOTALS');
  const total = saved ? JSON.parse(saved) : { added: 0, updated: 0, unchanged: 0, badDates: 0, byYear: {} };
  const cache = {};
 
  const lock = LockService.getScriptLock();
  if (!dryRun && !lock.tryLock(30000)) throw new Error('Another script is running.');
  try {
    while (next <= lastRow && Date.now() - started < MM_ARCHIVE.TIME_BUDGET_MS) {
      const n = Math.min(MM_ARCHIVE.RECONCILE_BATCH, lastRow - next + 1);
      const rows = raw.getRange(next, 1, n, width).getDisplayValues().filter(r => String(r[0]).trim());
      const r = mmArchiveUpsert(rows, { dryRun: dryRun, cache: cache });
      ['added', 'updated', 'unchanged', 'badDates'].forEach(k => total[k] += r[k]);
      Object.keys(r.byYear).forEach(y => {
        const t = total.byYear[y] = total.byYear[y] || { added: 0, updated: 0, unchanged: 0 };
        ['added', 'updated', 'unchanged'].forEach(k => t[k] += r.byYear[y][k]);
      });
      next += n;
      props.setProperty(key, String(next));
      props.setProperty(key + '_TOTALS', JSON.stringify(total));
    }
  } finally {
    if (!dryRun) lock.releaseLock();
  }
  const done = next > lastRow;
  if (done) { props.deleteProperty(key); props.deleteProperty(key + '_TOTALS'); }
  total.done = done;
  total.nextRow = done ? null : next;
  total.dryRun = dryRun;
  return total;
}
 
/** Starts a reconcile pass over from the first Raw Data row. */
function mmArchiveReconcileReset() {
  const props = PropertiesService.getScriptProperties();
  [MM_ARCHIVE.RECONCILE_KEY, MM_ARCHIVE.RECONCILE_KEY + '_PREVIEW'].forEach(k => {
    props.deleteProperty(k);
    props.deleteProperty(k + '_TOTALS');
  });
}
 
/**
 * Removes EMPTY rows below the data in Raw Data (keeps 5,000 spare) and in
 * each archive (keeps 10,000 spare). Never touches a row that has data.
 */
function mmTrimEmptyRows(opts) {
  opts = opts || {};
  const dryRun = opts.dryRun !== false;
  const report = [];
  const trim = (sheet, label, spare) => {
    const last = Math.max(sheet.getLastRow(), 1);
    const keep = last + spare;
    const max = sheet.getMaxRows();
    const remove = Math.max(0, max - keep);
    const cols = sheet.getMaxColumns();
    report.push({ sheet: label, lastDataRow: last, rowsBefore: max, rowsRemoved: remove,
      cellsFreed: remove * cols });
    if (!dryRun && remove > 0) sheet.deleteRows(keep + 1, remove);
  };
 
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  trim(ss.getSheetByName(MM.SHEETS.RAW), 'Raw Data', MM_ARCHIVE.RAW_SPARE_ROWS);
  Object.keys(mmEnv().archives).forEach(year => {
    const sh = mmArchiveSheet_(year, false);
    if (sh) trim(sh, 'Archive ' + year, MM_ARCHIVE.ARCHIVE_SPARE_ROWS);
  });
  const cells = ss.getSheets().reduce((s, sh) => s + sh.getMaxRows() * sh.getMaxColumns(), 0);
  return { dryRun: dryRun, sheets: report, masterCellsAfter: cells };
}
 
/* ---------------- helpers ---------------- */
 
/** Archive "Sessions" sheet for a year. Creates the archive when allowed. */
function mmArchiveSheet_(year, createIfMissing) {
  let id;
  try { id = mmArchiveId(year); } catch (e) {
    if (!createIfMissing) return null;
    id = mmCreateArchive_(year);
  }
  const sheet = SpreadsheetApp.openById(id).getSheetByName(MM.ARCHIVE_TAB);
  if (!sheet) throw new Error('Archive ' + year + ' has no "' + MM.ARCHIVE_TAB + '" tab.');
  return sheet;
}
 
/** Creates "OPUS Archive - YYYY" next to the newest existing archive. */
function mmCreateArchive_(year) {
  const env = mmEnv();
  const years = Object.keys(env.archives).sort();
  const sibling = DriveApp.getFileById(env.archives[years[years.length - 1]]);
  const folder = sibling.getParents().hasNext() ? sibling.getParents().next() : DriveApp.getRootFolder();
  const name = (env.name === 'TEST' ? 'TEST - ' : '') + 'OPUS Archive - ' + year;
 
  const ss = SpreadsheetApp.create(name, 1000, MM.MASTER_HEADERS.length);
  const sh = ss.getSheets()[0].setName(MM.ARCHIVE_TAB);
  sh.getRange(1, 1, 1, MM.MASTER_HEADERS.length).setValues([MM.MASTER_HEADERS]).setFontWeight('bold');
  sh.setFrozenRows(1);
  DriveApp.getFileById(ss.getId()).moveTo(folder);
 
  PropertiesService.getScriptProperties()
    .setProperty('MM_ARCHIVE_ID_' + env.name + '_' + year, ss.getId());
  Logger.log('Created archive %s (%s) in folder %s', name, ss.getId(), folder.getName());
  return ss.getId();
}
 
function mmCheckArchiveHeaders_(sheet, year) {
  const h = sheet.getRange(1, 1, 1, MM.MASTER_HEADERS.length).getDisplayValues()[0];
  const bad = h.findIndex((v, i) => String(v).trim() !== MM.MASTER_HEADERS[i]);
  if (bad !== -1) {
    throw new Error('Archive ' + year + ' column ' + (bad + 1) + ' header is "' + h[bad] +
      '", expected "' + MM.MASTER_HEADERS[bad] + '". Nothing written.');
  }
}
 
/** Year from "M/D/YYYY" or "YYYY-MM-DD" text. */
function mmYearOf_(v) {
  const t = String(v || '').trim();
  let m = t.match(/^\d{1,2}\/\d{1,2}\/(\d{4})$/);
  if (m) return m[1];
  m = t.match(/^(\d{4})-\d{1,2}-\d{1,2}/);
  return m ? m[1] : null;
}
 
/** Compare values ignoring number formatting: "150" = "150.00", "1.1" = "1.10". */
function mmNorm_(v) {
  const t = String(v == null ? '' : v).trim();
  return /^-?\d+(\.\d+)?$/.test(t) ? String(Number(t)) : t;
}
 