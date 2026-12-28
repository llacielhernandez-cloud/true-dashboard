/**
 * MM_Import.gs
 * Imports an OPUS daily CSV ("MAS Report M-D-YY(Data).csv") into Raw Data.
 *
 * What changed from VehicleMixImporter.gs:
 *  - The core import (mmImportCsv) has no UI, so a trigger can run it later.
 *  - It reads only the SessionID column to build the index, then only the
 *    block of rows the CSV touches, instead of all ~72k rows x 52 columns.
 *  - It fills a blank KPI using the OPUS formula and counts any rows where
 *    OPUS's KPI disagrees with the formula.
 *  - The script lock is released BEFORE the Hive sync is queued, so the
 *    sync can no longer release the importer's lock part-way through.
 *  - It has a dry-run mode that reports what would change and writes nothing.
 *
 * Kept as before: de-duplicate by SessionID, update changed rows in place,
 * keep the legacy Flash / Initialization / SWS_SAS values when the CSV
 * doesn't carry them, store everything as text, and log every run.
 */
 
/** Menu entry: pick a CSV from the folder, preview it, then import. */
function mmImportLatestCsv() {
  const ui = SpreadsheetApp.getUi();
  const env = mmEnv();
  const files = mmListCsvFiles_();
  if (!files.length) { ui.alert('No CSV files found in the import folder.'); return; }
 
  const pick = ui.prompt(
    'Import OPUS CSV (' + env.name + ')',
    'Enter the file number:\n\n' +
      files.slice(0, 15).map((f, i) => (i + 1) + '. ' + f.name).join('\n'),
    ui.ButtonSet.OK_CANCEL
  );
  if (pick.getSelectedButton() !== ui.Button.OK) return;
  const n = Number(pick.getResponseText().trim());
  if (!Number.isInteger(n) || n < 1 || n > Math.min(15, files.length)) {
    ui.alert('Invalid file number.'); return;
  }
  const file = files[n - 1];
 
  const preview = mmImportCsv(file.id, { dryRun: true });
  const ok = ui.alert(
    'Confirm import',
    mmImportSummary_(preview) + '\n\nImport now?',
    ui.ButtonSet.YES_NO
  );
  if (ok !== ui.Button.YES) return;
 
  const result = mmImportCsv(file.id, { dryRun: false });
  ui.alert('Import complete', mmImportSummary_(result), ui.ButtonSet.OK);
}
 
/**
 * Core import. Safe to call from a trigger.
 * @param {string} fileId  Drive ID of the CSV
 * @param {{dryRun:boolean}} opts
 * @return {Object} result counts
 */
function mmImportCsv(fileId, opts) {
  opts = opts || {};
  const dryRun = opts.dryRun !== false;   // default is DRY RUN
  const env = mmEnv();
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const raw = ss.getSheetByName(MM.SHEETS.RAW);
  const log = ss.getSheetByName(MM.SHEETS.LOG);
  if (!raw || !log) throw new Error('Raw Data or Import Log tab is missing.');
 
  const file = DriveApp.getFileById(fileId);
  const parsed = mmParseOpusCsv_(file);
 
  const lock = LockService.getScriptLock();
  if (!dryRun && !lock.tryLock(30000)) {
    throw new Error('Another import or sync is running. Try again in a minute.');
  }
 
  let result;
  let archiveRowsForHive = [];
  try {
    mmCheckRawHeaders_(raw);
    const width = MM.MASTER_HEADERS.length;
    const lastRow = raw.getLastRow();
    const count = Math.max(0, lastRow - MM.RAW_FIRST_DATA_ROW + 1);
 
    // 1. Index existing SessionIDs from column A only.
    const ids = count
      ? raw.getRange(MM.RAW_FIRST_DATA_ROW, 1, count, 1).getDisplayValues()
      : [];
    const index = new Map();
    ids.forEach((r, i) => {
      const id = String(r[0]).trim();
      if (!id) return;
      if (index.has(id)) {
        throw new Error('Duplicate SessionID already in Raw Data: ' + id +
          ' (rows ' + (index.get(id) + MM.RAW_FIRST_DATA_ROW) + ' and ' +
          (i + MM.RAW_FIRST_DATA_ROW) + ')');
      }
      index.set(id, i);
    });
 
    // 2. Read only the block of existing rows this CSV touches.
    let minIdx = Infinity, maxIdx = -1;
    parsed.rows.forEach((row, id) => {
      if (index.has(id)) {
        const i = index.get(id);
        if (i < minIdx) minIdx = i;
        if (i > maxIdx) maxIdx = i;
      }
    });
    const block = maxIdx >= 0
      ? raw.getRange(MM.RAW_FIRST_DATA_ROW + minIdx, 1, maxIdx - minIdx + 1, width)
          .getDisplayValues()
      : [];
 
    // 3. Work out additions and changes.
    const additions = [];
    const changes = [];
    let kpiComputed = 0, kpiMismatch = 0, openSessions = 0, unknownMakes = {};
 
    parsed.rows.forEach((mapped, id) => {
      const s = mmRowToSession(mapped, MM.MASTER_HEADERS);
      const k = mmResolveKpi(s);
      if (k.source === 'COMPUTED') {
        mapped[MM.OPUS_HEADERS.indexOf('KPI')] = k.kpi.toFixed(2);
        kpiComputed++;
      }
      if (k.mismatch) kpiMismatch++;
      if (k.computed.status === 'OPEN') openSessions++;
      if (!k.computed.makeKnown) unknownMakes[String(s['VehicleMake']).toUpperCase()] = true;
 
      if (!index.has(id)) {
        additions.push(mapped);
        return;
      }
      const prev = block[index.get(id) - minIdx];
      const merged = prev.map((old, c) =>
        parsed.sourceIndexes[c] === -1 && !(c === MM.OPUS_HEADERS.indexOf('KPI') && k.source === 'COMPUTED')
          ? old : mapped[c]);
      if (merged.some((v, c) => String(v) !== String(prev[c]))) {
        changes.push({ row: index.get(id) + MM.RAW_FIRST_DATA_ROW, values: merged });
      }
    });
 
    result = {
      env: env.name,
      dryRun: dryRun,
      fileName: file.getName(),
      received: parsed.rows.size,
      added: additions.length,
      updated: changes.length,
      unchanged: parsed.rows.size - additions.length - changes.length,
      duplicateIdsInFile: parsed.duplicateIds,
      kpiComputed: kpiComputed,
      kpiMismatch: kpiMismatch,
      openSessions: openSessions,
      unknownMakes: Object.keys(unknownMakes),
      ignoredColumns: parsed.ignored,
      adasL1Fixed: parsed.adasL1Fixed,
      rawCellsUsed: raw.getMaxRows() * raw.getMaxColumns()
    };
 
    const archiveRows = additions.concat(changes.map(c => c.values));
    archiveRowsForHive = archiveRows;
    if (dryRun) {
      result.archive = archiveRows.length ? mmArchiveUpsert(archiveRows, { dryRun: true }) : null;
      return result;
    }
 
    // 4. Write. Extend columns only after every check passed.
    if (raw.getMaxColumns() < width) {
      raw.insertColumnsAfter(raw.getMaxColumns(), width - raw.getMaxColumns());
      raw.getRange(MM.RAW_HEADER_ROW, MM.OPUS_HEADERS.length + 1, 1, MM.LEGACY_HEADERS.length)
        .setValues([MM.LEGACY_HEADERS]);
    }
 
    if (additions.length) {
      const start = Math.max(MM.RAW_FIRST_DATA_ROW, lastRow + 1);
      const needed = start + additions.length - 1 - raw.getMaxRows();
      if (needed > 0) raw.insertRowsAfter(raw.getMaxRows(), needed);
      raw.getRange(start, 1, additions.length, width)
        .setNumberFormat('@')
        .setValues(additions);
    }
 
    changes.sort((a, b) => a.row - b.row);
    let p = 0;
    while (p < changes.length) {
      const group = [changes[p++]];
      while (p < changes.length && changes[p].row === group[group.length - 1].row + 1) {
        group.push(changes[p++]);
      }
      raw.getRange(group[0].row, 1, group.length, width)
        .setNumberFormat('@')
        .setValues(group.map(g => g.values));
    }
 
    // Keep the yearly archive in step. A failure here doesn't undo the Raw
    // Data import; it is logged, and mmArchiveReconcile() catches it up.
    if (archiveRows.length) {
      try {
        result.archive = mmArchiveUpsert(archiveRows, { dryRun: false });
      } catch (archiveErr) {
        result.archiveError = archiveErr.message;
      }
    }
 
    mmWriteImportLog_(log, result);
    SpreadsheetApp.flush();
  } catch (err) {
    if (!dryRun) {
      mmWriteImportLog_(log, {
        fileName: file.getName(), received: parsed.rows.size,
        added: 0, updated: 0, error: err.message
      });
    }
    throw err;
  } finally {
    if (!dryRun) lock.releaseLock();
  }
 
  // 5. Queue the Hive sync only after the lock is released.
  if (result.added || result.updated) result.hiveQueue = mmQueueHiveSync_(result, archiveRowsForHive);
  return result;
}
 
/* ---------------- helpers ---------------- */
 
function mmListCsvFiles_() {
  const props = PropertiesService.getScriptProperties();
  const folderId = props.getProperty(MM.PROPS.CSV_FOLDER) || mmEnv().csvFolderId;
  const it = DriveApp.getFolderById(folderId).getFiles();
  const out = [];
  while (it.hasNext()) {
    const f = it.next();
    if (f.getName().toLowerCase().endsWith('.csv')) {
      out.push({ id: f.getId(), name: f.getName(), modified: f.getLastUpdated().getTime() });
    }
  }
  return out.sort((a, b) => b.modified - a.modified);
}
 
function mmParseOpusCsv_(file) {
  const text = file.getBlob().getDataAsString('UTF-8').replace(/^﻿/, '');
  const parsed = Utilities.parseCsv(text);
  if (parsed.length < 2) throw new Error(file.getName() + ' has no session rows.');
 
  const headers = parsed[0].map(h => String(h).trim());
  if (new Set(headers).size !== headers.length) throw new Error('CSV has duplicate column names.');
  // Columns are matched by name, so new OPUS columns (e.g. State, Dec 2026) are skipped and
  // reported in the Import Log. Older exports lack some columns, so only these are required.
  const missing = MM.REQUIRED_CSV_HEADERS.filter(h => headers.indexOf(h) === -1);
  if (missing.length) throw new Error('CSV is missing required columns: ' + missing.join(', '));
  const ignored = headers.filter(h => h && MM.MASTER_HEADERS.indexOf(h) === -1);
 
  const sourceIndexes = MM.MASTER_HEADERS.map(h => headers.indexOf(h));
  const rows = new Map();
  let duplicateIds = 0, adasL1Fixed = 0;
  for (let i = 1; i < parsed.length; i++) {
    const row = parsed[i];
    if (row.length === 1 && !String(row[0]).trim()) continue;
    if (row.length !== headers.length) {
      throw new Error('Wrong number of columns on CSV row ' + (i + 1));
    }
    const mapped = sourceIndexes.map(ix => ix === -1 ? '' : String(row[ix]));
    if (mmFixAdasLevel1_(mapped)) adasL1Fixed++;
    const id = mapped[0].trim();
    if (!id) throw new Error('Missing SessionID on CSV row ' + (i + 1));
    if (rows.has(id)) duplicateIds++;
    rows.set(id, mapped);   // last occurrence wins
  }
  return { rows: rows, sourceIndexes: sourceIndexes, duplicateIds: duplicateIds, ignored: ignored,
    adasL1Fixed: adasL1Fixed };
}

/**
 * From the 12-23-26 report on, OPUS sends ADASLevel1 as "0:00" on every row, although its
 * KPI still includes the Level 1 points. When the cell is not a whole number, ADASLevel1 is
 * set to the number of "SVC-ADAS ... L1" services on the session (L1, L1 Euro, Add On 1 L1,
 * Add On 2 L1). Checked against the Dec 2026 report: this matched OPUS's KPI on 115 of 116
 * Level 1 sessions. Returns true when the cell was replaced.
 */
function mmFixAdasLevel1_(mapped) {
  const c = MM.MASTER_HEADERS.indexOf('ADASLevel1');
  const sv = MM.MASTER_HEADERS.indexOf('Services');
  if (c === -1 || sv === -1) return false;
  const v = String(mapped[c] == null ? '' : mapped[c]).trim();
  if (v === '' || /^\d+$/.test(v)) return false;
  mapped[c] = String(mmCountAdasL1_(mapped[sv]));
  return true;
}

function mmCountAdasL1_(services) {
  return String(services || '').split(',')
    .filter(t => /^SVC-ADAS\b.*\bL1\b/i.test(t.trim())).length;
}
 
function mmCheckRawHeaders_(raw) {
  const current = raw.getRange(MM.RAW_HEADER_ROW, 1, 1, MM.OPUS_HEADERS.length)
    .getDisplayValues()[0];
  const bad = current.findIndex((h, i) => h !== MM.OPUS_HEADERS[i]);
  if (bad !== -1) {
    throw new Error('Raw Data header in column ' + (bad + 1) + ' is "' + current[bad] +
      '", expected "' + MM.OPUS_HEADERS[bad] + '". Import stopped, nothing written.');
  }
}
 
function mmWriteImportLog_(log, r) {
  const notes = r.error ? 'FAILED: ' + r.error : [
    'Complete',
    r.duplicateIdsInFile ? 'duplicate IDs in CSV: ' + r.duplicateIdsInFile : '',
    r.ignoredColumns && r.ignoredColumns.length ? 'columns not imported: ' + r.ignoredColumns.join('/') : '',
    r.kpiComputed ? 'KPI filled: ' + r.kpiComputed : '',
    r.adasL1Fixed ? 'ADAS L1 from Services: ' + r.adasL1Fixed : '',
    r.kpiMismatch ? 'KPI differs from formula: ' + r.kpiMismatch : '',
    r.openSessions ? 'OPEN sessions: ' + r.openSessions : '',
    r.unknownMakes && r.unknownMakes.length ? 'unknown makes: ' + r.unknownMakes.join('/') : '',
    r.archive ? 'archive +' + r.archive.added + ' ~' + r.archive.updated : '',
    r.archiveError ? 'ARCHIVE NOT UPDATED: ' + r.archiveError : ''
  ].filter(String).join(' | ');
  const row = Math.max(4, log.getLastRow() + 1);
  if (row > log.getMaxRows()) log.insertRowsAfter(log.getMaxRows(), 50);
  log.getRange(row, 1, 1, 6).setValues([[
    new Date(), r.fileName, r.received, r.added, r.updated, notes
  ]]);
}
 
function mmImportSummary_(r) {
  return [
    (r.dryRun ? 'PREVIEW (nothing written)' : 'Written') + ' - ' + r.env,
    'File: ' + r.fileName,
    'Sessions in file: ' + r.received,
    'New: ' + r.added + '   Updated: ' + r.updated + '   Unchanged: ' + r.unchanged,
    r.ignoredColumns && r.ignoredColumns.length ? 'Columns not imported (not in Raw Data): ' + r.ignoredColumns.join(', ') : '',
    r.kpiComputed ? 'KPI filled by formula: ' + r.kpiComputed : '',
    r.adasL1Fixed ? 'ADAS L1 counted from Services (OPUS sent no number): ' + r.adasL1Fixed : '',
    r.kpiMismatch ? 'KPI differs from formula: ' + r.kpiMismatch : '',
    r.openSessions ? 'Open sessions (KPI 0.50): ' + r.openSessions : '',
    r.unknownMakes.length ? 'Makes with no weight (used 1.00): ' + r.unknownMakes.join(', ') : '',
    r.archive ? 'Archive: ' + r.archive.added + ' new, ' + r.archive.updated + ' updated' : '',
    r.archiveError ? 'ARCHIVE NOT UPDATED: ' + r.archiveError : '',
    'Raw Data cells allocated: ' + r.rawCellsUsed.toLocaleString()
  ].filter(String).join('\n');
}
 
/**
 * Queues a Hive sync for only the technicians whose sessions were added or
 * changed. mmHiveSyncRun (time trigger) does the writing. In TEST, MM_Config
 * limits writes to the test sheets.
 */
function mmQueueHiveSync_(result, rows) {
  const queued = mmHiveQueueFromRows(rows);
  Logger.log('Hive sync queued for %s technician(s): %s', queued.length, queued.join(', '));
  // New sessions change the all-technician make counts, so every dashboard's Team Totals is refreshed.
  if (rows && rows.length) mmMakeTotalsQueueAll();
  return queued;
}
 