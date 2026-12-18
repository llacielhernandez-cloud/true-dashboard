/**
 * MM_Metrics.gs  (Nov 2026)
 * Tech Metrics: Workday hours, eliminated hours, estimated Net Sales, Q/A, and the
 * "per 8 hour" numbers from the Remote Technician Metrics sheet, shown on every
 * technician's existing Hive card (OPUS Dashboard, block A55:B65).
 *
 * How the numbers are made (checked against Remote Technician Metrics, Jul-Oct 2026)
 *  - Est. Net Sales      = Invoice Cost Price (Raw Data) x the month's Net Sales factor.
 *                          With the right monthly factor 40-44 of ~45 techs land within 5% of the
 *                          official Net Sales Month. Factors seen: Jul 1.093, Aug 1.164, Sep 1.082, Oct 1.075.
 *  - Net Sales per 8 hr  = Est. Net Sales / Workday Hours x 8   (gross Workday hours, like the sheet)
 *  - KPI per 8 hr        = Total KPI / Net Hours x 8             (Net Hours = Workday - eliminated hours)
 *  - Nonbillable %       = (Not Billable - 2017 & older Hyundai/Kia Not Billable)
 *                          / (Sessions - 2017 & older Hyundai/Kia Not Billable)
 *  - Q/A                 = "Avg Score (Last 10)" from the Remote Services Q/A workbook.
 *
 * Tabs in the Master (created by mmDeploy_13_MetricsSetup):
 *  - Hours Data          written by the Workday import only.
 *  - Hours Adjustments   typed by hand: mentor / trouble car / I-Car hours (and corrections).
 *  - Net Sales Factors   one row per month; set from the menu "Set Net Sales factor…".
 *  - Workday Names       optional: Workday name -> OPUS username, for names that don't match.
 * Each Hive sheet gets a hidden "Tech Metrics" tab with one row per day. Nothing else in the
 * Hive sheets is changed, and Raw Data / the archives are only read.
 */

const MM_MET = {
  VERSION: 'MM metrics v1',
  TABS: { HOURS: 'Hours Data', ADJ: 'Hours Adjustments', FACTORS: 'Net Sales Factors', NAMES: 'Workday Names' },
  HIVE_TAB: 'Tech Metrics',
  HOURS_HEADERS: ['Technician', 'Start Date', 'End Date', 'Type', 'Hours', 'Workday Name', 'Source File', 'Imported At'],
  ADJ_HEADERS: ['Technician (OPUS username)', 'Date', 'Type', 'Hours', 'Note'],
  FACTOR_HEADERS: ['Month (yyyy-mm)', 'Factor', 'How it was set'],
  NAMES_HEADERS: ['Workday Name', 'OPUS username'],
  HIVE_HEADERS: ['Date', 'Invoice Cost', 'Factor', 'Est. Net Sales', 'Workday Hours', 'Eliminated Hours'],
  DEFAULT_FACTOR: 1.08,             // used until a month has its own factor
  QA_SHEET_ID: '1VMy-NxiLv9aAKsfgZJHqe4OTjjCWbWE-FqAJOL6GGW8',   // Remote Services Q/A
  QA_TAB: 'Tech Scores',
  PROP_FOLDER: 'MM_WORKDAY_FOLDER_ID',
  PROP_PENDING: 'MM_METRICS_PENDING',
  // Workday column names we recognise (lower case, first match wins).
  COLUMNS: {
    name: ['worker', 'worker name', 'employee', 'employee name', 'name', 'full name', 'legal name'],
    date: ['date', 'work date', 'reported date', 'time entry date', 'calendar date', 'in date', 'time block date'],
    start: ['period start', 'start date', 'from', 'period start date'],
    end: ['period end', 'end date', 'to', 'period end date'],
    hours: ['reported hours', 'hours', 'total hours', 'quantity', 'units', 'calculated hours'],
    type: ['time type', 'time code', 'time entry code', 'type', 'pay code', 'calculation tag']
  },
  // Time types that are eliminated from Net Hours (matched on the Workday type text).
  ELIMINATED: [
    { name: 'Mentor', re: /mentor/i },
    { name: 'Trouble Car', re: /trouble/i },
    { name: 'I-Car Training', re: /i-?car|training/i }
  ],
  // Time types that are not worked at all, so they are left out of Workday Hours.
  NOT_WORKED: /\b(pto|holiday|sick|vacation|bereavement|jury|unpaid|leave|time off)\b/i,
  OLD_HK_YEAR: 2017,
  OLD_HK_MAKES: ['HYUNDAI', 'KIA'],
  BLOCK: { first: 55, last: 65 }
};

/* =====================================================================
 * Pure helpers (no spreadsheet calls; tested offline)
 * ===================================================================== */

/** "Plzak, Andrew J. (10234)" -> "andrew plzak"; also used for Directory names. */
function mmMetNormName_(v) {
  let t = String(v == null ? '' : v).replace(/\(.*?\)/g, ' ').trim();
  const comma = t.match(/^([^,]+),\s*(.+)$/);
  if (comma) t = comma[2] + ' ' + comma[1];
  const words = t.toLowerCase().replace(/[^a-z\s'-]/g, ' ').replace(/['-]/g, '').split(/\s+/).filter(Boolean)
    .filter(w => ['jr', 'sr', 'ii', 'iii', 'iv'].indexOf(w) === -1);
  return words.join(' ');
}

/** First + last word only ("andrew j plzak" -> "andrew plzak"). */
function mmMetShortName_(norm) {
  const w = norm.split(' ');
  return w.length > 2 ? w[0] + ' ' + w[w.length - 1] : norm;
}

/**
 * Builds Workday name -> technician resolver.
 * @param {Array<{key,username,name}>} techs  Directory technicians
 * @param {Object} overrides  normalised Workday name -> username key (Workday Names tab)
 */
function mmMetNameResolver_(techs, overrides) {
  // A name shared by two technicians (e.g. "Darnell Taylor" Sr and Jr) is never guessed:
  // it is reported as not matched, to be settled on the Workday Names tab.
  const full = {}, short = {}, dup = {};
  const put = (map, k, t) => { if (!k) return; if (map[k] && map[k] !== t) dup[k] = true; map[k] = t; };
  techs.forEach(t => {
    const n = mmMetNormName_(t.name);
    put(full, n, t);
    put(short, mmMetShortName_(n), t);
  });
  const byKey = {}; techs.forEach(t => { byKey[t.key] = t; });
  return raw => {
    const n = mmMetNormName_(raw);
    if (!n) return null;
    if (overrides && overrides[n] && byKey[overrides[n]]) return byKey[overrides[n]];
    const login = String(raw).trim().toLowerCase();
    if (byKey[login]) return byKey[login];
    if (full[n] && !dup[n]) return full[n];
    const s = mmMetShortName_(n);
    return short[s] && !dup[s] ? short[s] : null;
  };
}

/** Cell -> yyyy-mm-dd, or '' . Accepts Date, 10/3/2026, 10/3/26, 2026-10-03, sheet serials. */
function mmMetIso_(v) {
  if (Object.prototype.toString.call(v) === '[object Date]' && !isNaN(v)) {
    return v.getFullYear() + '-' + String(v.getMonth() + 1).padStart(2, '0') + '-' + String(v.getDate()).padStart(2, '0');
  }
  const t = String(v == null ? '' : v).trim();
  let m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return m[1] + '-' + m[2].padStart(2, '0') + '-' + m[3].padStart(2, '0');
  m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
  if (m) return (m[3].length === 2 ? '20' + m[3] : m[3]) + '-' + m[1].padStart(2, '0') + '-' + m[2].padStart(2, '0');
  if (/^\d{5}(\.\d+)?$/.test(t)) {
    const d = new Date(Math.round((Number(t) - 25569) * 86400000));
    return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0') + '-' + String(d.getUTCDate()).padStart(2, '0');
  }
  return '';
}

/** "8.5", "8:30", "1,234.5" -> number, or NaN. */
function mmMetHours_(v) {
  if (typeof v === 'number') return v;
  const t = String(v == null ? '' : v).trim().replace(/,/g, '');
  const hm = t.match(/^(\d+):(\d{2})$/);
  if (hm) return Number(hm[1]) + Number(hm[2]) / 60;
  return t === '' ? NaN : Number(t);
}

/** Workday type text -> 'Worked' | eliminated name | 'Not Worked'. Blank type = Worked. */
function mmMetType_(t) {
  const s = String(t == null ? '' : t).trim();
  if (!s) return 'Worked';
  for (const e of MM_MET.ELIMINATED) if (e.re.test(s)) return e.name;
  return MM_MET.NOT_WORKED.test(s) ? 'Not Worked' : 'Worked';
}

/** Finds the header row (first row with a name and an hours column) and maps the columns. */
function mmMetFindColumns_(table) {
  for (let r = 0; r < Math.min(table.length, 15); r++) {
    const head = table[r].map(h => String(h == null ? '' : h).trim().toLowerCase());
    const find = names => { for (const n of names) { const i = head.indexOf(n); if (i !== -1) return i; } return -1; };
    const c = {};
    Object.keys(MM_MET.COLUMNS).forEach(k => { c[k] = find(MM_MET.COLUMNS[k]); });
    if (c.name !== -1 && c.hours !== -1) { c.headerRow = r; c.headers = table[r]; return c; }
  }
  return null;
}

/**
 * Parses a Workday export (2-D array) into hour rows. Pure.
 * @param {Array<Array>} table
 * @param {function} resolve  Workday name -> technician or null
 * @param {{start:string,end:string}=} period  used when the export has no date columns
 * @return {{rows:Array, unmatched:Object, byType:Object, skipped:number, columns:Object, minDate, maxDate}}
 */
function mmMetParseWorkday_(table, resolve, period) {
  const c = mmMetFindColumns_(table);
  if (!c) throw new Error('Could not find a name column and an hours column in the first 15 rows. ' +
    'Columns looked for: ' + MM_MET.COLUMNS.name.join('/') + ' and ' + MM_MET.COLUMNS.hours.join('/'));
  const hasDate = c.date !== -1 || (c.start !== -1 && c.end !== -1);
  if (!hasDate && !(period && period.start && period.end)) {
    throw new Error('NEEDS_PERIOD: this export has no date column. Enter the period it covers.');
  }
  const rows = [], unmatched = {}, byType = {};
  let skipped = 0, minDate = '', maxDate = '';
  for (let r = c.headerRow + 1; r < table.length; r++) {
    const row = table[r];
    const who = String(row[c.name] == null ? '' : row[c.name]).trim();
    const hours = mmMetHours_(row[c.hours]);
    if (!who || isNaN(hours) || hours === 0) { skipped++; continue; }
    if (/^(total|grand total|sum)\b/i.test(who)) { skipped++; continue; }
    let start, end;
    if (c.date !== -1) { start = end = mmMetIso_(row[c.date]); }
    else if (hasDate) { start = mmMetIso_(row[c.start]); end = mmMetIso_(row[c.end]); }
    else { start = period.start; end = period.end; }
    if (!start || !end) { skipped++; continue; }
    const type = mmMetType_(c.type !== -1 ? row[c.type] : '');
    const tech = resolve(who);
    if (!tech) { unmatched[who] = (unmatched[who] || 0) + hours; continue; }
    byType[type] = (byType[type] || 0) + hours;
    rows.push([tech.key, start, end, type, Math.round(hours * 100) / 100, who]);
    if (!minDate || start < minDate) minDate = start;
    if (!maxDate || end > maxDate) maxDate = end;
  }
  return { rows: rows, unmatched: unmatched, byType: byType, skipped: skipped, columns: c, minDate: minDate, maxDate: maxDate };
}

/** Factor for a month: its own, else the latest earlier month, else the default. */
function mmMetFactorFor_(factors, month) {
  if (factors[month]) return factors[month];
  const earlier = Object.keys(factors).filter(m => m < month).sort();
  return earlier.length ? factors[earlier[earlier.length - 1]] : MM_MET.DEFAULT_FACTOR;
}

/**
 * Builds one technician's daily rows for the Hive "Tech Metrics" tab. Pure.
 * @param {Object} costByDay  iso -> invoice cost
 * @param {Array} hourRows    [key, start, end, type, hours] for this technician
 * @param {Object} factors    yyyy-mm -> factor
 * @return {Array<Array>} [date, cost, factor, estNet, workdayHours, eliminatedHours] sorted by date
 */
function mmMetDailyRows_(costByDay, hourRows, factors) {
  const day = {};
  const get = d => day[d] || (day[d] = { cost: 0, worked: 0, elim: 0 });
  Object.keys(costByDay).forEach(d => { get(d).cost += costByDay[d]; });
  hourRows.forEach(h => {
    const d = h[2];                         // multi-day rows are counted on their end date
    if (h[3] === 'Worked') get(d).worked += Number(h[4]) || 0;
    else if (h[3] !== 'Not Worked') get(d).elim += Number(h[4]) || 0;
  });
  const r2 = x => Math.round(x * 100) / 100;
  return Object.keys(day).sort().map(d => {
    const f = mmMetFactorFor_(factors, d.slice(0, 7));
    const v = day[d];
    return [d, r2(v.cost), f, r2(v.cost * f), r2(v.worked), r2(v.elim)];
  });
}

/* =====================================================================
 * Master tabs
 * ===================================================================== */

function mmMetSheet_(name, headers, create) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(name);
  if (!sh && create) {
    sh = ss.insertSheet(name);
    sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}

function mmMetReadTab_(name, width) {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  if (!sh || sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, width).getValues();
}

function mmMetFactors_() {
  const out = {};
  mmMetReadTab_(MM_MET.TABS.FACTORS, 2).forEach(r => {
    const m = Object.prototype.toString.call(r[0]) === '[object Date]' ? mmMetIso_(r[0]).slice(0, 7) : String(r[0]).trim();
    const f = Number(r[1]);
    if (/^\d{4}-\d{2}$/.test(m) && f > 0) out[m] = f;
  });
  return out;
}

function mmMetNameOverrides_() {
  const out = {};
  mmMetReadTab_(MM_MET.TABS.NAMES, 2).forEach(r => {
    const n = mmMetNormName_(r[0]), u = String(r[1]).trim().toLowerCase();
    if (n && u) out[n] = u;
  });
  return out;
}

/** All hour rows (Workday + hand-typed adjustments), grouped by technician key. */
function mmMetHoursByTech_() {
  const out = {};
  const add = (k, row) => { (out[k] = out[k] || []).push(row); };
  mmMetReadTab_(MM_MET.TABS.HOURS, 5).forEach(r => {
    const k = String(r[0]).trim().toLowerCase();
    if (k) add(k, [k, mmMetIso_(r[1]), mmMetIso_(r[2]), String(r[3]), Number(r[4]) || 0]);
  });
  mmMetReadTab_(MM_MET.TABS.ADJ, 4).forEach(r => {
    const k = String(r[0]).trim().toLowerCase(), d = mmMetIso_(r[1]);
    if (!k || !d) return;
    const typed = String(r[2]).trim();
    // Typed types: anything not "Worked" counts as eliminated unless it is a not-worked type.
    const type = /^worked$/i.test(typed) ? 'Worked' : MM_MET.NOT_WORKED.test(typed) ? 'Not Worked' : (typed || 'Eliminated');
    add(k, [k, d, d, type, Number(r[3]) || 0]);
  });
  return out;
}

/** Q/A last-10 average by technician key (from the Remote Services Q/A workbook). */
function mmMetQa_(resolve) {
  const out = {};
  try {
    const sh = SpreadsheetApp.openById(MM_MET.QA_SHEET_ID).getSheetByName(MM_MET.QA_TAB);
    if (!sh || sh.getLastRow() < 2) return out;
    sh.getRange(2, 1, sh.getLastRow() - 1, 2).getValues().forEach(r => {
      const t = resolve(r[0]);
      const v = Number(r[1]);
      if (t && r[1] !== '' && isFinite(v)) out[t.key] = Math.round(v * 100) / 100;
    });
  } catch (e) {
    Logger.log('Q/A workbook could not be read (%s). Q/A is left blank.', e.message);
  }
  return out;
}

/** Invoice Cost Price per technician per day, from Raw Data (one read). */
function mmMetCostByTechDay_(wantedKeys) {
  const sessions = mmHiveCollectSessions_(wantedKeys);
  const dateCol = MM.MASTER_HEADERS.indexOf('Date');
  const costCol = MM.MASTER_HEADERS.indexOf('Invoice Cost Price');
  const idCol = MM.MASTER_HEADERS.indexOf('SessionID');
  const out = {};
  sessions.forEach((rows, key) => {
    const seen = new Set(), byDay = {};
    rows.forEach(raw => {
      const id = String(raw[idCol]).trim();
      if (!id || seen.has(id)) return;
      seen.add(id);
      const d = mmMetIso_(raw[dateCol]);
      const c = Number(String(raw[costCol]).replace(/[$,]/g, ''));
      if (d && isFinite(c) && c) byDay[d] = (byDay[d] || 0) + c;
    });
    out[key] = byDay;
  });
  return out;
}

/* =====================================================================
 * Workday import
 * ===================================================================== */

/** Reads a CSV, Google Sheet or Excel file into a 2-D array. Excel needs the Drive advanced service. */
function mmMetReadFile_(fileId) {
  const file = DriveApp.getFileById(fileId);
  const mime = file.getMimeType();
  if (mime === MimeType.GOOGLE_SHEETS) return SpreadsheetApp.openById(fileId).getSheets()[0].getDataRange().getValues();
  if (/\.csv$/i.test(file.getName()) || mime === MimeType.CSV || mime === 'text/plain') {
    return Utilities.parseCsv(file.getBlob().getDataAsString('UTF-8').replace(/^﻿/, ''));
  }
  if (/\.xlsx?$/i.test(file.getName())) {
    if (typeof Drive === 'undefined') {
      throw new Error('To import Excel files, turn on the Drive API under Services in the Apps Script editor, ' +
        'or save the Workday export as CSV.');
    }
    const copy = Drive.Files.copy({ name: 'tmp ' + file.getName(), mimeType: MimeType.GOOGLE_SHEETS }, fileId);
    try { return SpreadsheetApp.openById(copy.id).getSheets()[0].getDataRange().getValues(); }
    finally { DriveApp.getFileById(copy.id).setTrashed(true); }
  }
  throw new Error(file.getName() + ' is not a CSV, Excel or Google Sheets file.');
}

/**
 * Imports one Workday export into Hours Data. For each technician in the file, rows from an
 * earlier Workday import inside the file's date range are replaced, so re-importing is safe.
 * Hours Adjustments are never touched.
 * @param {string} fileId
 * @param {{dryRun:boolean, period:{start,end}}} opts
 */
function mmMetricsImportWorkday(fileId, opts) {
  opts = opts || {};
  const dryRun = opts.dryRun !== false;
  mmEnv();
  const file = DriveApp.getFileById(fileId);
  const dir = mmHiveDirectory_();
  const techs = Object.keys(dir.byKey).map(k => dir.byKey[k]);
  const resolve = mmMetNameResolver_(techs, mmMetNameOverrides_());
  const p = mmMetParseWorkday_(mmMetReadFile_(fileId), resolve, opts.period);

  const techsIn = new Set(p.rows.map(r => r[0]));
  const sh = mmMetSheet_(MM_MET.TABS.HOURS, MM_MET.HOURS_HEADERS, !dryRun);
  const existing = sh && sh.getLastRow() > 1 ? sh.getRange(2, 1, sh.getLastRow() - 1, MM_MET.HOURS_HEADERS.length).getValues() : [];
  const keep = existing.filter(r => {
    const k = String(r[0]).trim().toLowerCase(), s = mmMetIso_(r[1]), e = mmMetIso_(r[2]);
    return !(techsIn.has(k) && s >= p.minDate && e <= p.maxDate);
  });
  const now = new Date();
  const result = {
    file: file.getName(), rows: p.rows.length, technicians: techsIn.size, from: p.minDate, to: p.maxDate,
    replaced: existing.length - keep.length, byType: p.byType, unmatched: p.unmatched, skipped: p.skipped, dryRun: dryRun
  };
  if (dryRun) return result;

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(60000)) throw new Error('Could not get the script lock (an import may be running).');
  try {
    const all = keep.concat(p.rows.map(r => r.concat([file.getName(), now])));
    all.sort((a, b) => String(mmMetIso_(a[1])).localeCompare(String(mmMetIso_(b[1]))) || String(a[0]).localeCompare(String(b[0])));
    if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, MM_MET.HOURS_HEADERS.length).clearContent();
    if (all.length) {
      sh.getRange(2, 2, all.length, 2).setNumberFormat('@');
      sh.getRange(2, 1, all.length, MM_MET.HOURS_HEADERS.length)
        .setValues(all.map(r => [r[0], mmMetIso_(r[1]), mmMetIso_(r[2]), r[3], r[4], r[5], r[6], r[7]]));
    }
    SpreadsheetApp.flush();
  } finally { lock.releaseLock(); }
  mmMetricsQueue([...techsIn]);
  return result;
}

function mmMetImportSummary_(r) {
  const types = Object.keys(r.byType).map(t => '  ' + t + ': ' + r.byType[t].toFixed(2) + ' h').join('\n');
  const un = Object.keys(r.unmatched);
  return r.file + '\n' + r.rows + ' hour rows for ' + r.technicians + ' technicians, ' + r.from + ' to ' + r.to + '\n' +
    (r.replaced ? r.replaced + ' earlier Workday rows in that range will be replaced\n' : '') +
    'Hours by type:\n' + (types || '  (none)') +
    (un.length ? '\n\nNOT MATCHED (' + un.length + ') - add them to the "' + MM_MET.TABS.NAMES + '" tab:\n' +
      un.slice(0, 20).map(n => '  ' + n + ' (' + r.unmatched[n].toFixed(1) + ' h)').join('\n') + (un.length > 20 ? '\n  ...' : '') : '') +
    (r.skipped ? '\n\n' + r.skipped + ' rows skipped (blank, zero hours or totals)' : '');
}

/* =====================================================================
 * Push to Hive cards
 * ===================================================================== */

/** True once mmDeploy_13_MetricsSetup has run in this Master. Until then nothing is queued or written. */
function mmMetricsReady_() {
  return !!SpreadsheetApp.getActiveSpreadsheet().getSheetByName(MM_MET.TABS.HOURS);
}

function mmMetricsQueue(keys) {
  if (!mmMetricsReady_()) return [];
  const props = PropertiesService.getScriptProperties();
  const q = new Set(JSON.parse(props.getProperty(MM_MET.PROP_PENDING) || '[]'));
  (keys === 'ALL' ? mmHiveDirectory_().active.map(t => t.key) : keys).forEach(k => q.add(String(k).toLowerCase()));
  props.setProperty(MM_MET.PROP_PENDING, JSON.stringify([...q]));
  return [...q];
}

/**
 * Writes the hidden Tech Metrics tab for queued (or given) technicians.
 * @param {{usernames:Array<string>, budgetMs:number, dryRun:boolean}} opts
 */
function mmMetricsPush(opts) {
  opts = opts || {};
  const started = Date.now();
  const budget = opts.budgetMs || MM.HIVE.TIME_BUDGET_MS;
  const props = PropertiesService.getScriptProperties();
  const queue = opts.usernames || JSON.parse(props.getProperty(MM_MET.PROP_PENDING) || '[]');
  const out = { done: [], skipped: [], failed: [], remaining: [], errors: {} };
  if (!queue.length || !mmMetricsReady_()) return out;

  const dir = mmHiveDirectory_();
  const wanted = new Set(queue);
  const cost = mmMetCostByTechDay_(wanted);
  const hours = mmMetHoursByTech_();
  const factors = mmMetFactors_();
  const qa = mmMetQa_(mmHiveResolver_());

  for (let i = 0; i < queue.length; i++) {
    if (Date.now() - started > budget) { out.remaining = queue.slice(i); break; }
    const key = queue[i], tech = dir.byKey[key];
    const sheetId = tech ? mmHiveSheetIdFor(key, tech.sheetId) : null;
    if (!sheetId) { out.skipped.push(key); continue; }
    try {
      const rows = mmMetDailyRows_(cost[key] || {}, hours[key] || [], factors);
      const lastHours = (hours[key] || []).reduce((m, h) => h[2] > m ? h[2] : m, '');
      if (!opts.dryRun) mmMetWriteHive_(sheetId, rows, qa[key], lastHours);
      out.done.push(key);
    } catch (e) {
      out.failed.push(key); out.errors[key] = e.message;
      Logger.log('Tech Metrics push FAILED for %s: %s', key, e.message);
    }
  }
  if (!opts.dryRun && !opts.usernames) {
    const latest = JSON.parse(props.getProperty(MM_MET.PROP_PENDING) || '[]');
    const done = new Set(out.done.concat(out.skipped));
    const left = latest.filter(k => !done.has(k) || queue.indexOf(k) === -1);
    if (left.length) props.setProperty(MM_MET.PROP_PENDING, JSON.stringify(left));
    else props.deleteProperty(MM_MET.PROP_PENDING);
  }
  return out;
}

function mmMetWriteHive_(sheetId, rows, qa, lastHours) {
  const ss = SpreadsheetApp.openById(sheetId);
  let sh = ss.getSheetByName(MM_MET.HIVE_TAB);
  if (!sh) { sh = ss.insertSheet(MM_MET.HIVE_TAB); sh.hideSheet(); }
  const need = rows.length + 1;
  if (sh.getMaxRows() < need) sh.insertRowsAfter(sh.getMaxRows(), need - sh.getMaxRows() + 50);
  sh.getRange(1, 1, sh.getMaxRows(), MM_MET.HIVE_HEADERS.length).clearContent();
  sh.getRange(1, 1, 1, MM_MET.HIVE_HEADERS.length).setValues([MM_MET.HIVE_HEADERS]).setFontWeight('bold');
  if (rows.length) {
    sh.getRange(2, 1, rows.length, 1).setNumberFormat('@');   // dates stay text, like OPUS Sessions
    sh.getRange(2, 1, rows.length, MM_MET.HIVE_HEADERS.length).setValues(rows);
  }
  sh.getRange('H1:H6').setValues([['Q/A (last 10)'], [qa == null ? '' : qa], ['Hours imported through'],
    [lastHours || ''], ['Updated'], [new Date()]]);
  sh.getRange('H4').setNumberFormat('@');
}

/* =====================================================================
 * The block on the OPUS Dashboard tab (A55:B65)
 * ===================================================================== */

function mmMetBlock_() {
  const t = "'" + MM_MET.HIVE_TAB + "'!";
  const T = 't,' + t + 'A2:A,tv,IFERROR(DATEVALUE(t),IF(ISNUMBER(t),t,0)),tsel,(t<>"")*(tv>=$D$4)*(tv<=$F$4)';
  const LT = body => '=ARRAYFORMULA(LET(' + T + ',' + body + '))';
  const tsum = col => LT('SUMPRODUCT(tsel*IFERROR(' + t + col + '2:' + col + '*1,0))');
  const S = "d,'OPUS Sessions'!B2:B,dv,IFERROR(DATEVALUE(d),IF(ISNUMBER(d),d,0)),sel,(d<>\"\")*(dv>=$D$4)*(dv<=$F$4)," +
    "nb,('OPUS Sessions'!V2:V=\"Not Billable\")*1,yr,IFERROR('OPUS Sessions'!F2:F*1,9999)," +
    "mk,UPPER(TRIM('OPUS Sessions'!G2:G)),old,(yr<=" + MM_MET.OLD_HK_YEAR + ")*(" +
    MM_MET.OLD_HK_MAKES.map(m => '(mk="' + m + '")').join('+') + ">0)," +
    'tot,SUMPRODUCT(sel),oldnb,SUMPRODUCT(sel*nb*old)';
  const nbPct = '=ARRAYFORMULA(LET(' + S + ',IF(tot-oldnb<=0,"",(SUMPRODUCT(sel*nb)-oldnb)/(tot-oldnb))))';
  return {
    rows: [
      ['Hours & Net Sales', 'You', null, 'Bold header'],
      ['Workday Hours', tsum('E'), '0.00', 'Hours from the Workday import in the selected period (paid time off is left out).'],
      ['Eliminated Hours', tsum('F'), '0.00', 'Mentor, Trouble Car and I-Car Training hours (Workday time types and the Hours Adjustments tab).'],
      ['Net Hours', '=IF(B56="","",B56-B57)', '0.00', 'Workday Hours minus Eliminated Hours.'],
      ['Est. Net Sales', tsum('D'), '$#,##0.00', 'Invoice cost price x the month\'s Net Sales factor. Usually within 5% of the official Net Sales.'],
      ['Net Sales per 8 hr', '=IF(N(B56)<=0,"",B59/B56*8)', '$#,##0.00', 'Est. Net Sales / Workday Hours x 8 (the same as the Remote Technician Metrics sheet).'],
      ['KPI per 8 hr', '=IF(N(B58)<=0,"",B15/B58*8)', '0.00', 'Total KPI / Net Hours x 8.'],
      ['KPI per Hour', '=IF(N(B58)<=0,"",B15/B58)', '0.00', 'Total KPI / Net Hours.'],
      ['Nonbillable %', nbPct, '0.0%', 'Not Billable sessions / sessions. 2017 and older Hyundai/Kia Not Billable sessions are left out of both.'],
      ['Q/A Score (last 10)', '=IFERROR(' + t + 'H2,"")', '0.00', 'Average of your last 10 Q/A reviews (Remote Services Q/A). Not tied to the Reporting Period.'],
      ['Hours imported through', '=IFERROR(' + t + 'H4,"")', '@', 'Latest Workday date imported. Per-8-hour numbers are only complete up to this date.']
    ],
    labels: null,
    range: 'A' + MM_MET.BLOCK.first + ':B' + MM_MET.BLOCK.last
  };
}

function mmMetBlockFree_(sh) {
  const b = mmMetBlock_();
  return sh.getRange(b.range).getDisplayValues().every((r, i) =>
    r.every(c => c.trim() === '') || r[0].trim() === b.rows[i][0]);
}

/** Installs (or re-applies) the block on one Hive sheet or the template. */
function mmMetInstallCard_(sheetId, dryRun) {
  const ss = SpreadsheetApp.openById(sheetId);
  const sh = ss.getSheetByName(MM_DASH.TAB);
  if (!sh) return 'SKIPPED: no ' + MM_DASH.TAB + ' tab';
  if (!mmMetBlockFree_(sh)) return 'SKIPPED: ' + mmMetBlock_().range + ' is not empty';
  const labels = sh.getRange('A15:A16').getDisplayValues().map(r => r[0].trim());
  if (labels[0] !== 'Total KPI') return 'SKIPPED: A15 is not "Total KPI" (run the dashboard upgrade first)';
  if (dryRun) return sh.getRange('A' + MM_MET.BLOCK.first).getDisplayValue() ? 'would re-apply' : 'would install';
  if (!ss.getSheetByName(MM_MET.HIVE_TAB)) mmMetWriteHive_(sheetId, [], '', '');
  const b = mmMetBlock_();
  b.rows.forEach((r, i) => {
    const row = MM_MET.BLOCK.first + i;
    sh.getRange(row, 1).setValue(r[0]);
    if (i === 0) { sh.getRange(row, 2).setValue(r[1]); sh.getRange(row, 1, 1, 2).setFontWeight('bold'); return; }
    sh.getRange(row, 2).setFormula(r[1]).setNumberFormat(r[2]).setHorizontalAlignment('right');
    sh.getRange(row, 1).setNote(r[3]);
  });
  sh.getRange('A' + MM_MET.BLOCK.first).setNote(MM_MET.VERSION);
  SpreadsheetApp.flush();
  return 'installed';
}

/** Template + every active technician (TEST: only the allowed sheets). */
function mmMetricsInstallCards(opts) {
  opts = opts || {};
  const dryRun = opts.dryRun !== false;
  const out = [{ who: 'TEMPLATE', status: mmMetInstallCard_(mmEnv().hiveTemplateId, dryRun) }];
  mmHiveDirectory_().active.forEach(t => {
    const id = mmHiveSheetIdFor(t.key, t.sheetId);
    if (!id) { out.push({ who: t.key, status: 'SKIPPED (not allowed in ' + mmEnv().name + ')' }); return; }
    try { out.push({ who: t.key, status: mmMetInstallCard_(id, dryRun) }); }
    catch (e) { out.push({ who: t.key, status: 'FAILED: ' + e.message }); }
  });
  return out;
}

/* =====================================================================
 * Net Sales factor
 * ===================================================================== */

/**
 * Sets a month's factor from the official total Net Sales of the Remote Technician Metrics sheet
 * (the Grand Total of "Net Sales Month"): factor = official total / invoice cost of the same techs.
 * @param {string} month yyyy-mm
 * @param {number} officialTotal
 * @param {Array<string>=} usernames  techs included in the official total (default: active Directory techs)
 */
function mmMetricsCalibrate(month, officialTotal, usernames) {
  if (!/^\d{4}-\d{2}$/.test(month)) throw new Error('Month must look like 2026-10.');
  const keys = usernames || mmHiveDirectory_().active.map(t => t.key);
  const cost = mmMetCostByTechDay_(new Set(keys));
  let total = 0;
  Object.keys(cost).forEach(k => Object.keys(cost[k]).forEach(d => { if (d.slice(0, 7) === month) total += cost[k][d]; }));
  if (!total) throw new Error('No invoice cost found for ' + month + '.');
  const factor = Math.round(officialTotal / total * 10000) / 10000;
  mmMetricsSetFactor(month, factor, 'Official ' + officialTotal.toFixed(2) + ' / cost ' + total.toFixed(2) +
    ' (' + keys.length + ' techs), ' + mmMetIso_(new Date()));
  return { month: month, factor: factor, cost: total, official: officialTotal };
}

function mmMetricsSetFactor(month, factor, note) {
  const sh = mmMetSheet_(MM_MET.TABS.FACTORS, MM_MET.FACTOR_HEADERS, true);
  const rows = sh.getLastRow() > 1 ? sh.getRange(2, 1, sh.getLastRow() - 1, 1).getDisplayValues() : [];
  const i = rows.findIndex(r => r[0].trim() === month);
  const row = i === -1 ? sh.getLastRow() + 1 : i + 2;
  sh.getRange(row, 1).setNumberFormat('@');
  sh.getRange(row, 1, 1, 3).setValues([[month, factor, note || 'Typed by hand']]);
  mmMetricsQueue('ALL');
}

/* =====================================================================
 * Menu
 * ===================================================================== */

function mmMetricsMenuImportWorkday() {
  const ui = SpreadsheetApp.getUi();
  const props = PropertiesService.getScriptProperties();
  let folderId = props.getProperty(MM_MET.PROP_FOLDER);
  if (!folderId) {
    const r = ui.prompt('Workday export folder', 'Paste the Google Drive folder link where you save Workday exports:', ui.ButtonSet.OK_CANCEL);
    if (r.getSelectedButton() !== ui.Button.OK) return;
    const m = r.getResponseText().match(/[-\w]{25,}/);
    if (!m) { ui.alert('That does not look like a Drive folder link.'); return; }
    folderId = m[0];
    props.setProperty(MM_MET.PROP_FOLDER, folderId);
  }
  const files = [];
  const it = DriveApp.getFolderById(folderId).getFiles();
  while (it.hasNext()) {
    const f = it.next();
    if (/\.(csv|xlsx?)$/i.test(f.getName()) || f.getMimeType() === MimeType.GOOGLE_SHEETS) {
      files.push({ id: f.getId(), name: f.getName(), t: f.getLastUpdated().getTime() });
    }
  }
  files.sort((a, b) => b.t - a.t);
  if (!files.length) { ui.alert('No CSV, Excel or Google Sheets files in the Workday folder.'); return; }
  const pick = ui.prompt('Import Workday hours', 'Enter the file number:\n\n' +
    files.slice(0, 15).map((f, i) => (i + 1) + '. ' + f.name).join('\n'), ui.ButtonSet.OK_CANCEL);
  if (pick.getSelectedButton() !== ui.Button.OK) return;
  const n = Number(pick.getResponseText().trim());
  if (!Number.isInteger(n) || n < 1 || n > Math.min(15, files.length)) { ui.alert('Invalid file number.'); return; }
  const file = files[n - 1];

  let period = null, preview;
  try { preview = mmMetricsImportWorkday(file.id, { dryRun: true }); }
  catch (e) {
    if (!/^NEEDS_PERIOD/.test(e.message)) throw e;
    const r = ui.prompt('Period', 'This export has no dates. Enter the period it covers, e.g. 2026-10-01 to 2026-10-31:', ui.ButtonSet.OK_CANCEL);
    if (r.getSelectedButton() !== ui.Button.OK) return;
    const d = r.getResponseText().match(/(\d{4}-\d{2}-\d{2}).*?(\d{4}-\d{2}-\d{2})/);
    if (!d) { ui.alert('Use the format 2026-10-01 to 2026-10-31.'); return; }
    period = { start: d[1], end: d[2] };
    preview = mmMetricsImportWorkday(file.id, { dryRun: true, period: period });
  }
  if (ui.alert('Confirm Workday import', mmMetImportSummary_(preview) + '\n\nImport now?', ui.ButtonSet.YES_NO) !== ui.Button.YES) return;
  const r = mmMetricsImportWorkday(file.id, { dryRun: false, period: period });
  ui.alert('Workday import complete', mmMetImportSummary_(r) +
    '\n\nThe tech cards update within 10 minutes (or use "Push metrics to tech cards now").', ui.ButtonSet.OK);
}

function mmMetricsMenuCalibrate() {
  const ui = SpreadsheetApp.getUi();
  const m = ui.prompt('Net Sales factor', 'Month (e.g. 2026-10):', ui.ButtonSet.OK_CANCEL);
  if (m.getSelectedButton() !== ui.Button.OK) return;
  const month = m.getResponseText().trim();
  const v = ui.prompt('Net Sales factor for ' + month,
    'Either the official TOTAL Net Sales for the month (Grand Total of "Net Sales Month" in Remote Technician Metrics),\n' +
    'or a factor such as 1.08:', ui.ButtonSet.OK_CANCEL);
  if (v.getSelectedButton() !== ui.Button.OK) return;
  const num = Number(v.getResponseText().replace(/[$,\s]/g, ''));
  if (!(num > 0)) { ui.alert('Enter a number.'); return; }
  if (num < 3) { mmMetricsSetFactor(month, num, 'Typed by hand ' + mmMetIso_(new Date())); ui.alert('Factor for ' + month + ' set to ' + num + '.'); return; }
  const r = mmMetricsCalibrate(month, num);
  ui.alert('Factor for ' + month + ' set to ' + r.factor + '\n(official ' + num.toFixed(2) + ' / invoice cost ' + r.cost.toFixed(2) + ').\n\n' +
    'Tip: the Grand Total includes only the techs on the metrics sheet. If it lists fewer techs than the Directory, ' +
    'the factor will be a little low.');
}

function mmMetricsMenuPush() {
  mmMetricsQueue('ALL');
  const r = mmMetricsPush();
  SpreadsheetApp.getUi().alert('Tech Metrics: ' + r.done.length + ' cards updated, ' + r.failed.length + ' failed' +
    (r.remaining.length ? ', ' + r.remaining.length + ' left (they finish on the 10-minute timer)' : '') + '.' +
    (r.failed.length ? '\n\n' + r.failed.map(k => k + ': ' + r.errors[k]).join('\n') : ''));
}

/* =====================================================================
 * Deploy steps (run from the Apps Script editor, TEST first)
 * ===================================================================== */

/** Creates the four Master tabs (if missing) and writes the factors measured so far. */
function mmDeploy_13_MetricsSetup() {
  mmEnv();
  mmMetSheet_(MM_MET.TABS.HOURS, MM_MET.HOURS_HEADERS, true);
  const adj = mmMetSheet_(MM_MET.TABS.ADJ, MM_MET.ADJ_HEADERS, true);
  adj.getRange('A1').setNote('One row per technician per day. Type: Mentor, Trouble Car, I-Car Training ' +
    '(eliminated from Net Hours), or Worked to add missing Workday hours.');
  mmMetSheet_(MM_MET.TABS.NAMES, MM_MET.NAMES_HEADERS, true);
  const f = mmMetFactors_();
  [['2026-07', 1.0925], ['2026-08', 1.1639], ['2026-09', 1.0822], ['2026-10', 1.0747]].forEach(x => {
    if (!f[x[0]]) mmMetricsSetFactor(x[0], x[1], 'Measured from Remote Technician Metrics (Nov 2026 analysis)');
  });
  Logger.log('Metrics tabs ready. Next: mmDeploy_13_CardsPreview, then mmDeploy_13_CardsApply.');
}
/**
 * Installs the block on ONE technician's card and fills it, so it can be checked before
 * every card gets it. Change the username below, then run.
 */
function mmDeploy_13_OneCard() {
  const username = 'andrew.plzak';
  const t = mmHiveDirectory_().byKey[username];
  if (!t) throw new Error(username + ' is not in the Technician Directory.');
  const id = mmHiveSheetIdFor(t.key, t.sheetId);
  if (!id) throw new Error(username + ' has no Hive sheet (or it is not allowed in ' + mmEnv().name + ').');
  Logger.log('Card: %s', mmMetInstallCard_(id, false));
  Logger.log(JSON.stringify(mmMetricsPush({ usernames: [t.key] })));
  Logger.log('Open: %s', SpreadsheetApp.openById(id).getUrl());
}
function mmDeploy_13_CardsPreview() { Logger.log(JSON.stringify(mmMetricsInstallCards({ dryRun: true }), null, 1)); }
function mmDeploy_13_CardsApply() {
  Logger.log(JSON.stringify(mmMetricsInstallCards({ dryRun: false }), null, 1));
  mmMetricsQueue('ALL');
  Logger.log(JSON.stringify(mmMetricsPush()));
}
