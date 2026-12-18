/**
 * MM_HiveSync.gs
 * Copies each technician's sessions from Raw Data to their Hive dashboard
 * ("Hive Performance - Name" > OPUS Sessions).
 *
 * What changed from HiveDashboardGenerator.gs:
 *  - Raw Data is read ONCE per run, not once per technician.
 *  - Sessions are matched through Username Aliases (approved rows) as well
 *    as the Technician Directory username, so renamed logins are not lost.
 *  - Start date and Source Archive come from the session's own date
 *    (no hard-coded 2026).
 *  - Blank KPI (2025) is filled with the OPUS formula.
 *  - Changed rows are rewritten in blocks instead of one cell at a time.
 *  - Only technicians whose sessions changed are queued after an import.
 *  - The script lock is held only while a sheet is being written, so an
 *    import is never blocked for minutes, and the sync never releases a
 *    lock it didn't take.
 *  - In TEST it can only write to the sheets listed in MM_Config.
 * Rows are never deleted from a Hive sheet. Columns after Source Archive are
 * never touched.
 */
 
/* ---------------- queue ---------------- */
 
/** Adds technicians (Directory usernames) to the sync queue. 'ALL' = everyone active. */
function mmHiveQueueAdd(usernames) {
  const props = PropertiesService.getScriptProperties();
  const dir = mmHiveDirectory_();
  const list = usernames === 'ALL'
    ? dir.active.map(t => t.key)
    : usernames.map(u => String(u).trim().toLowerCase()).filter(u => dir.byKey[u]);
  const queue = new Set(JSON.parse(props.getProperty(MM.PROPS.MM_HIVE_QUEUE) || '[]'));
  list.forEach(u => queue.add(u));
  props.setProperty(MM.PROPS.MM_HIVE_QUEUE, JSON.stringify([...queue]));
  return [...queue];
}
 
/** Queues the technicians who own these Raw Data rows. Called by the importer. */
function mmHiveQueueFromRows(rows) {
  const loginCol = MM.OPUS_HEADERS.indexOf('WindowsLogin');
  const resolve = mmHiveResolver_();
  const owners = new Set();
  rows.forEach(r => { const t = resolve(r[loginCol]); if (t) owners.add(t.key); });
  return owners.size ? mmHiveQueueAdd([...owners]) : [];
}
 
/**
 * Processes the queue until it is empty or the time budget runs out.
 * Safe to run from a time trigger every 10-15 minutes.
 */
function mmHiveSyncRun(opts) {
  opts = opts || {};
  const dryRun = !!opts.dryRun;
  const props = PropertiesService.getScriptProperties();
  const started = Date.now();
  let queue = opts.usernames ||
    JSON.parse(props.getProperty(MM.PROPS.MM_HIVE_QUEUE) || '[]');
  if (!queue.length) return { synced: [], skipped: [], failed: [], remaining: [], results: {} };
 
  const dir = mmHiveDirectory_();
  const wanted = new Set(queue);
  const sessions = mmHiveCollectSessions_(wanted);   // one read of Raw Data
 
  const out = { synced: [], skipped: [], failed: [], remaining: [], results: {} };
  const failures = new Set(JSON.parse(props.getProperty(MM.PROPS.MM_HIVE_FAILURES) || '[]'));
 
  for (let i = 0; i < queue.length; i++) {
    const key = queue[i];
    if (Date.now() - started > MM.HIVE.TIME_BUDGET_MS) { out.remaining = queue.slice(i); break; }
    const tech = dir.byKey[key];
    const sheetId = tech ? mmHiveSheetIdFor(key, tech.sheetId) : null;
    if (!sheetId) { out.skipped.push(key); continue; }
    try {
      const r = mmHiveSyncOne_(tech, sheetId, sessions.get(key) || [], dryRun);
      out.results[key] = r;
      out.synced.push(key);
      failures.delete(key);
      if (!dryRun) mmHiveStampLastSync_(tech);
    } catch (e) {
      out.failed.push(key);
      out.results[key] = { error: e.message };
      failures.add(key);
      Logger.log('Hive sync FAILED for %s: %s', key, e.message);
    }
  }
 
  if (!dryRun && !opts.usernames) {
    // Anything queued by an import while we were running is kept.
    const latest = JSON.parse(props.getProperty(MM.PROPS.MM_HIVE_QUEUE) || '[]');
    const done = new Set(out.synced.concat(out.skipped));
    // Keep: anything not processed, plus anything an import added after this run started.
    const startedWith = new Set(queue);
    const left = latest.filter(u => !done.has(u) || !startedWith.has(u));
    // Failed technicians are retried on the next run.
    out.failed.forEach(u => { if (left.indexOf(u) === -1) left.push(u); });
    if (left.length) props.setProperty(MM.PROPS.MM_HIVE_QUEUE, JSON.stringify(left));
    else props.deleteProperty(MM.PROPS.MM_HIVE_QUEUE);
    if (failures.size) props.setProperty(MM.PROPS.MM_HIVE_FAILURES, JSON.stringify([...failures]));
    else props.deleteProperty(MM.PROPS.MM_HIVE_FAILURES);
  }
  return out;
}
 
/* ---------------- one technician ---------------- */
 
function mmHiveSyncOne_(tech, sheetId, rawRows, dryRun) {
  const H = MM.HIVE.HEADERS;
  const width = H.length;
  const sheet = SpreadsheetApp.openById(sheetId).getSheetByName(MM.HIVE.TAB);
  if (!sheet) throw new Error('No "' + MM.HIVE.TAB + '" tab in ' + sheetId);
 
  const addColumns = mmHiveEnsureColumns_(sheet, dryRun);
  // In a preview the new columns don't exist yet, so read the old width and treat them as blank.
  const readWidth = addColumns && dryRun ? MM.HIVE.BASE_COLUMNS : width;
 
  const last = sheet.getLastRow();
  // Display values, so times like 0:16 and dates compare as text, not as Date objects.
  const existing = last > 1 ? sheet.getRange(2, 1, last - 1, readWidth).getDisplayValues()
    .map(r => r.concat(new Array(width - readWidth).fill(''))) : [];
  const index = new Map();
  existing.forEach((r, i) => {
    const id = String(r[0]).trim();
    if (!id) return;
    if (index.has(id)) throw new Error('Duplicate SessionID ' + id + ' in Hive sheet (rows ' + (index.get(id) + 2) + ' and ' + (i + 2) + ')');
    index.set(id, i);
  });
 
  const inserts = [];
  const updates = [];
  let unchanged = 0, kpiFilled = 0;
  const seen = new Set();
 
  rawRows.forEach(raw => {
    const row = mmHiveRowFromRaw_(raw);
    if (!row) return;
    const id = String(row[0]);
    if (seen.has(id)) return;
    seen.add(id);
    if (row.kpiComputed) kpiFilled++;
    const values = row.slice(0, width);
    if (!index.has(id)) { inserts.push(values); return; }
    const i = index.get(id);
    const prev = existing[i];
    if (values.some((v, c) => mmHiveNorm_(H[c], v) !== mmHiveNorm_(H[c], prev[c]))) {
      updates.push({ row: i + 2, values: values });
    } else unchanged++;
  });
 
  const result = { sheetRowsBefore: existing.length, added: inserts.length, updated: updates.length,
    unchanged: unchanged, kpiFilled: kpiFilled, kpiColumnsAdded: addColumns, dryRun: dryRun };
  if (dryRun) return result;
 
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(60000)) throw new Error('Could not get the script lock (an import may be running).');
  try {
    updates.sort((a, b) => a.row - b.row);
    let p = 0;
    while (p < updates.length) {
      const g = [updates[p++]];
      while (p < updates.length && updates[p].row === g[g.length - 1].row + 1) g.push(updates[p++]);
      mmHiveTextFormat_(sheet, g[0].row, g.length);
      sheet.getRange(g[0].row, 1, g.length, width).setValues(g.map(x => x.values));
    }
    if (inserts.length) {
      inserts.sort((a, b) => String(a[1]).localeCompare(String(b[1])) || Number(a[0]) - Number(b[0]));
      const start = Math.max(2, sheet.getLastRow() + 1);
      const short = start + inserts.length - 1 - sheet.getMaxRows();
      if (short > 0) sheet.insertRowsAfter(sheet.getMaxRows(), short + 200);
      mmHiveTextFormat_(sheet, start, inserts.length);
      sheet.getRange(start, 1, inserts.length, width).setValues(inserts);
    }
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }
  return result;
}
 
/** Converts one Raw Data row into the Hive columns, or null if out of range. */
function mmHiveRowFromRaw_(raw) {
  const s = mmRowToSession(raw, MM.MASTER_HEADERS);
  const m = String(s['Date'] || '').trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!m) return null;
  const date = new Date(Number(m[3]), Number(m[1]) - 1, Number(m[2]));
  const iso = mmIso_(date);
  if (iso < MM.HIVE.START_DATE) return null;
 
  const monday = new Date(date);
  monday.setDate(date.getDate() - ((date.getDay() + 6) % 7));   // weeks start Monday
 
  const k = mmResolveKpi(s);
  const inv = mmHiveFlag_(s['Closed_Invoiced']);
  const nb = mmHiveFlag_(s['Closed_NotBillable']);
  const num = v => { const t = String(v == null ? '' : v).trim(); return t !== '' && isFinite(Number(t)) ? Number(t) : ''; };
 
  const row = [
    String(s['SessionID']).trim(), iso, date.getFullYear(), iso.slice(0, 7), mmIso_(monday),
    s['VehicleYear'], s['VehicleMake'], s['VehicleModel'], s['PreOrPost'], s['AppointmentType'],
    s['Services'], num(s['ADASLevel1']), num(s['ADASLevel2']), num(s['ADASLevel3']), k.kpi,
    s['Total Time'], s['Response Time'], s['Service Time'], num(s['Invoice List Price']),
    inv, nb, inv ? 'Invoiced' : nb ? 'Not Billable' : '', s['WindowsLogin'], String(date.getFullYear()),
    // KPI breakdown columns, counted exactly the way mmComputeKpi counts them.
    (mmFilled_(s['SWS']) ? 1 : 0) + (mmFilled_(s['SWS_SAS']) ? 1 : 0),
    mmFilled_(s['SAS']) ? 1 : 0,
    mmFilled_(s['All Sensor Learn']) ? 1 : 0,
    mmFilled_(s['Diagfee']) ? 1 : 0,
    Number(s['Programming']) || 0
  ];
  row.kpiComputed = k.source === 'COMPUTED';
  return row;
}
 
/* ---------------- lookups ---------------- */
 
/** Reads Raw Data once and returns Map(directory username -> [raw rows]). */
function mmHiveCollectSessions_(wantedKeys) {
  const raw = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(MM.SHEETS.RAW);
  const n = raw.getLastRow() - MM.RAW_FIRST_DATA_ROW + 1;
  const out = new Map();
  if (n <= 0) return out;
  const loginCol = MM.OPUS_HEADERS.indexOf('WindowsLogin');
  const resolve = mmHiveResolver_();
  const width = MM.MASTER_HEADERS.length;
  const step = 10000;
  for (let r = 0; r < n; r += step) {
    const rows = raw.getRange(MM.RAW_FIRST_DATA_ROW + r, 1, Math.min(step, n - r), width).getDisplayValues();
    rows.forEach(row => {
      const t = resolve(row[loginCol]);
      if (!t || (wantedKeys && !wantedKeys.has(t.key))) return;
      if (!out.has(t.key)) out.set(t.key, []);
      out.get(t.key).push(row);
    });
  }
  return out;
}
 
/** Technician Directory: A username, B name, C location, D status, E URL, F sheet ID, G last sync. */
function mmHiveDirectory_() {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(MM.SHEETS.DIRECTORY);
  const n = sh.getLastRow() - 3;
  const rows = n > 0 ? sh.getRange(4, 1, n, 7).getDisplayValues() : [];
  const byKey = {}, byName = {}, active = [];
  rows.forEach((r, i) => {
    const key = r[0].trim().toLowerCase();
    if (!key) return;
    const t = { key: key, username: r[0].trim(), name: r[1].trim(), status: r[3].trim(),
      sheetId: r[5].trim(), row: i + 4 };
    byKey[key] = t;
    if (t.name) byName[t.name.toLowerCase()] = t;
    if (t.status.toLowerCase() === 'active' && t.sheetId) active.push(t);
  });
  return { byKey: byKey, byName: byName, active: active };
}
 
/** Returns login -> directory technician, using the Directory first, then approved aliases. */
function mmHiveResolver_() {
  const dir = mmHiveDirectory_();
  const alias = {};
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(MM.SHEETS.ALIASES);
  if (sh && sh.getLastRow() >= 5) {
    sh.getRange(5, 1, sh.getLastRow() - 4, 4).getDisplayValues().forEach(r => {
      const login = r[0].trim().toLowerCase();
      const name = r[1].trim().toLowerCase();
      if (login && name && r[3].trim() === 'Approved' && dir.byName[name]) alias[login] = dir.byName[name];
    });
  }
  return login => {
    const k = String(login || '').trim().toLowerCase();
    return k ? (dir.byKey[k] || alias[k] || null) : null;
  };
}
 
function mmHiveStampLastSync_(tech) {
  SpreadsheetApp.getActiveSpreadsheet().getSheetByName(MM.SHEETS.DIRECTORY)
    .getRange(tech.row, 7).setValue(new Date());
}
 
/* ---------------- value helpers ---------------- */
 
/** Date, Month and Week Start must stay text (yyyy-MM-dd); the dashboard formulas expect text. */
/**
 * Checks the Hive header row. Sheets from before Nov 2026 have only the first 24
 * columns; for those, 5 KPI-breakdown columns are inserted after column X (so the
 * helper formulas some sheets keep in Y:Z just move right). Returns true if the
 * columns are missing (and, unless dryRun, were added).
 */
function mmHiveEnsureColumns_(sheet, dryRun) {
  const H = MM.HIVE.HEADERS, base = MM.HIVE.BASE_COLUMNS, extra = H.length - base;
  const cols = Math.min(sheet.getMaxColumns(), H.length);
  const head = sheet.getRange(1, 1, 1, cols).getDisplayValues()[0].map(h => h.trim());
  for (let i = 0; i < base; i++) {
    if (head[i] !== H[i]) throw new Error('Hive column ' + (i + 1) + ' is "' + (head[i] || '') + '", expected "' + H[i] + '"');
  }
  const tail = head.slice(base);
  if (tail.length === extra && tail.every((h, i) => h === H[base + i])) return false;
  // If Y1 already says SWS but the rest differs, someone edited the headers: stop.
  // Anything else in Y onwards (blank, helper formulas) just moves right when we insert.
  if (tail[0] === H[base]) {
    throw new Error('Hive KPI breakdown columns are only partly present: ' + tail.join(', '));
  }
  if (dryRun) return true;
  sheet.insertColumnsAfter(base, extra);
  sheet.getRange(1, base + 1, 1, extra).setValues([H.slice(base)]).setFontWeight('bold');
  return true;
}
 
function mmHiveTextFormat_(sheet, row, n) {
  sheet.getRange(row, 2, n, 1).setNumberFormat('@');
  sheet.getRange(row, 4, n, 2).setNumberFormat('@');
}
 
function mmHiveFlag_(v) {
  const t = String(v == null ? '' : v).trim().toLowerCase();
  return t === '' || t === '0' || t === 'false' ? 0 : 1;
}
 
function mmIso_(d) {
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' +
    String(d.getDate()).padStart(2, '0');
}
 
/** Normalises a Hive value for comparison (dates, numbers, flags). */
function mmHiveNorm_(field, v) {
  if (v instanceof Date) return field === 'Month' ? mmIso_(v).slice(0, 7) : mmIso_(v);
  const t = String(v == null ? '' : v).trim();
  if (field === 'Closed_Invoiced' || field === 'Closed_NotBillable') {
    const n = Number(t);
    return t !== '' && isFinite(n) ? (n ? '1' : '0') : String(mmHiveFlag_(t));
  }
  const us = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (us) return us[3] + '-' + us[1].padStart(2, '0') + '-' + us[2].padStart(2, '0');
  return /^-?\d+(\.\d+)?$/.test(t) ? String(Number(t)) : t;
}
 