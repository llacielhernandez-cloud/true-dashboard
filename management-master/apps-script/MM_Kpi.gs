/**
 * MM_Kpi.gs
 * OPUS KPI formula, the same one OPUS uses on its daily report.
 *
 *   Not Billable session       -> 0.50 flat
 *   Open session (not closed)  -> 0.50 (flagged)
 *   Otherwise: make weight
 *            + 1.0 x (ADASLevel1 + ADASLevel2 + ADASLevel3)
 *            + 0.5 x each of SWS, SAS, All Sensor Learn, Diagfee that is set
 */
 
/**
 * @param {Object} s  session keyed by OPUS header name
 * @return {{kpi:number, status:string, makeKnown:boolean}}
 */
function mmComputeKpi(s) {
  const K = MM.KPI;
  if (mmFilled_(s['Closed_NotBillable'])) {
    return { kpi: K.NOT_BILLABLE, status: 'NOT_BILLABLE', makeKnown: true };
  }
  if (!mmFilled_(s['Closed_Invoiced'])) {
    return { kpi: K.OPEN_SESSION, status: 'OPEN', makeKnown: true };
  }
  const make = String(s['VehicleMake'] || '').trim().toUpperCase();
  const known = Object.prototype.hasOwnProperty.call(K.MAKE_WEIGHTS, make);
  let kpi = known ? K.MAKE_WEIGHTS[make] : K.UNKNOWN_MAKE_WEIGHT;
  const iso = mmKpiIsoDate_(s['Date']);
  (K.WEIGHT_CHANGES || []).forEach(ch => {
    if (iso && iso < ch.before && Object.prototype.hasOwnProperty.call(ch.weights, make)) kpi = ch.weights[make];
  });
  K.ADAS_FIELDS.forEach(f => { kpi += K.ADAS_POINTS * (Number(s[f]) || 0); });
  K.ADDON_FIELDS.forEach(f => { if (mmFilled_(s[f])) kpi += K.ADDON_POINTS; });
  return { kpi: Math.round(kpi * 100) / 100, status: 'CLOSED', makeKnown: known };
}
 
/**
 * KPI to store for a session: the KPI OPUS sent when present,
 * otherwise the computed one (2025 rows arrived without KPI).
 */
function mmResolveKpi(s) {
  const sent = String(s['KPI'] == null ? '' : s['KPI']).trim();
  const computed = mmComputeKpi(s);
  const iso = mmKpiIsoDate_(s['Date']);
  const estimated = iso && (MM.KPI.ESTIMATED_YEARS || []).indexOf(iso.slice(0, 4)) !== -1;
  if (!estimated && sent !== '' && !isNaN(Number(sent))) {
    return {
      kpi: Number(sent),
      source: 'OPUS',
      mismatch: Math.abs(Number(sent) - computed.kpi) > 0.011,
      computed: computed
    };
  }
  return { kpi: computed.kpi, source: 'COMPUTED', mismatch: false, computed: computed };
}
 
/** Builds a header-name -> value object from a row array. */
function mmRowToSession(row, headers) {
  const s = {};
  for (let i = 0; i < headers.length; i++) s[headers[i]] = row[i];
  return s;
}
 
function mmKpiIsoDate_(v) {
  const m = String(v || '').trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  return m ? m[3] + '-' + m[1].padStart(2, '0') + '-' + m[2].padStart(2, '0') : null;
}
 
function mmFilled_(v) {
  if (v === null || v === undefined) return false;
  const t = String(v).trim();
  return t !== '' && t !== '0';
}
 
/**
 * Phase 3: fills Raw Data KPI cells that are blank or not a number
 * (the 2025 rows hold "#REF!") using the OPUS formula, and re-fills
 * estimated-year (2025) cells if the formula has changed since. Only the KPI
 * column is written; every other cell is left alone. Afterwards run
 * mmArchiveReconcile so the archives pick up the same values.
 */
function mmBackfillRawKpi(opts) {
  opts = opts || {};
  const dryRun = opts.dryRun !== false;
  const raw = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(MM.SHEETS.RAW);
  const n = raw.getLastRow() - MM.RAW_FIRST_DATA_ROW + 1;
  const width = MM.MASTER_HEADERS.length;
  const kpiCol = MM.OPUS_HEADERS.indexOf('KPI') + 1;
  const out = { checked: 0, filled: 0, byYear: {}, mismatch: 0, dryRun: dryRun };
  const fills = [];
 
  for (let r = 0; r < n; r += 10000) {
    const rows = raw.getRange(MM.RAW_FIRST_DATA_ROW + r, 1, Math.min(10000, n - r), width).getDisplayValues();
    rows.forEach((row, i) => {
      if (!String(row[0]).trim()) return;
      out.checked++;
      const s = mmRowToSession(row, MM.MASTER_HEADERS);
      const k = mmResolveKpi(s);
      if (k.mismatch) out.mismatch++;
      if (k.source !== 'COMPUTED') return;
      if (String(s['KPI']).trim() === k.kpi.toFixed(2)) return;   // already filled with this value
      const y = mmYearOf_(s['Date']) || 'unknown';
      out.byYear[y] = (out.byYear[y] || 0) + 1;
      fills.push({ row: MM.RAW_FIRST_DATA_ROW + r + i, kpi: k.kpi.toFixed(2) });
    });
  }
  out.filled = fills.length;
  if (dryRun || !fills.length) return out;
 
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) throw new Error('Another script is running.');
  try {
    let p = 0;
    while (p < fills.length) {
      const g = [fills[p++]];
      while (p < fills.length && fills[p].row === g[g.length - 1].row + 1) g.push(fills[p++]);
      raw.getRange(g[0].row, kpiCol, g.length, 1).setNumberFormat('@').setValues(g.map(x => [x.kpi]));
    }
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }
  return out;
}
 