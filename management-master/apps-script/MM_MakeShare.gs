/**
 * MM_MakeShare.gs  (Nov 2026)
 * "Vehicle Make Share" and "Team Comparison" on the technician dashboards: the technician's sessions per
 * parent-company make group, how many sessions of that group were available
 * (all technicians) in the same Reporting Period, and the technician's share %.
 *
 * Each Hive sheet only holds its own technician's sessions, so the all-technician
 * counts are copied into a hidden "Team Totals" tab in every Hive sheet:
 *   Date (yyyy-MM-dd) | one column per make group (+ Other)
 * one row per session date. The dashboard sums the rows inside D4:F4, so every
 * Reporting Period (including Custom Range) works.
 *
 * The tab is refreshed after every import (queued by mmQueueHiveSync_) by the
 * 10-minute timer. Only the Team Totals tab is written; it holds counts and KPI totals, no session rows.
 */
 
/** Group names in dashboard order, "Other" last. */
function mmMakeGroupNames_() {
  return MM.MAKE_SHARE.GROUPS.map(g => g.name).concat([MM.MAKE_SHARE.OTHER]);
}
 
/** Returns a function make -> group index (Other = last index). */
function mmMakeGrouper_() {
  const map = {};
  MM.MAKE_SHARE.GROUPS.forEach((g, i) => g.makes.forEach(m => { map[m] = i; }));
  const other = MM.MAKE_SHARE.GROUPS.length;
  return make => {
    const k = String(make || '').trim().toUpperCase();
    return Object.prototype.hasOwnProperty.call(map, k) ? map[k] : other;
  };
}
 
/**
 * Reads Raw Data once and returns the Team Totals table, one row per session date:
 *   Date | one column per make group (+ Other) | Team Sessions | Team KPI | one column per technician
 * - Make group columns count sessions by MM.MAKE_SHARE.COUNT (default: every imported session).
 * - Team Sessions / Team KPI count only sessions by Technician Directory technicians
 *   (KPI resolved exactly as on the Hive sheets).
 * - Technician columns hold each Directory technician's session count, so the dashboard can tell
 *   how many technicians worked in the selected period.
 * Sessions before MM.HIVE.START_DATE are left out, the same as the Hive sheets.
 */
function mmMakeTotalsTable() {
  const raw = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(MM.SHEETS.RAW);
  const H = MM.OPUS_HEADERS;
  const c = { make: H.indexOf('VehicleMake'), login: H.indexOf('WindowsLogin'), date: H.indexOf('Date'),
    inv: H.indexOf('Closed_Invoiced'), nb: H.indexOf('Closed_NotBillable'), id: H.indexOf('SessionID') };
  const width = MM.MASTER_HEADERS.length;   // KPI needs the service columns too
  const mode = MM.MAKE_SHARE.COUNT;
  const resolve = mmHiveResolver_();
  const groupOf = mmMakeGrouper_();
  const nGroups = MM.MAKE_SHARE.GROUPS.length + 1;
  const techs = mmHiveDirectory_().active.map(t => t.key).sort();
  if (techs.length > MM.MAKE_SHARE.MAX_TECHS) {
    throw new Error(techs.length + ' active technicians; raise MM.MAKE_SHARE.MAX_TECHS and the dashboard range.');
  }
  const techCol = {};
  techs.forEach((k, i) => { techCol[k] = nGroups + 2 + i; });
  const rowWidth = nGroups + 2 + techs.length;
  const byDate = {};
  // Leaderboard (MM_Leaderboard.gs): sessions and KPI per technician per date. No revenue.
  const lbDate = {};
  const seen = new Set();
  const n = raw.getLastRow() - MM.RAW_FIRST_DATA_ROW + 1;
  const step = 10000;
  for (let r = 0; r < n; r += step) {
    raw.getRange(MM.RAW_FIRST_DATA_ROW + r, 1, Math.min(step, n - r), width).getDisplayValues().forEach(row => {
      const id = String(row[c.id]).trim();
      if (!id || seen.has(id)) return;          // never count a SessionID twice
      seen.add(id);
      const iso = mmKpiIsoDate_(row[c.date]);
      if (!iso || iso < MM.HIVE.START_DATE) return;
      if (!byDate[iso]) byDate[iso] = new Array(rowWidth).fill(0);
      const day = byDate[iso];
      const tech = resolve(row[c.login]);
      // Make share "available"
      const invoiced = mmHiveFlag_(row[c.inv]) && !mmHiveFlag_(row[c.nb]);
      if (!(mode === 'DIRECTORY' && !tech) && !(mode === 'INVOICED' && !invoiced)) day[groupOf(row[c.make])]++;
      // Team comparison: active Directory technicians only
      if (tech && techCol[tech.key] !== undefined) {
        const kpi = mmResolveKpi(mmRowToSession(row, MM.MASTER_HEADERS)).kpi;
        day[nGroups]++;
        day[nGroups + 1] += kpi;
        day[techCol[tech.key]]++;
        const lb = lbDate[iso] || (lbDate[iso] = { s: new Array(techs.length).fill(0), k: new Array(techs.length).fill(0) });
        const ti = techCol[tech.key] - nGroups - 2;
        lb.s[ti]++;
        lb.k[ti] += kpi;
      }
    });
  }
  const rows = Object.keys(byDate).sort().map(d => {
    const v = byDate[d];
    v[nGroups + 1] = Math.round(v[nGroups + 1] * 100) / 100;
    return [d].concat(v);
  });
  const table = [['Date'].concat(mmMakeGroupNames_(), ['Team Sessions', 'Team KPI'], techs)].concat(rows);
  // Extra property (not a row): what the leaderboard needs, keyed the same way.
  table.lb = { keys: techs, names: mmOvTechNames_(mmHiveDirectory_().active), byDate: lbDate };
  return table;
}
 
/**
 * Writes the table into one Hive spreadsheet's hidden Team Totals tab.
 * Creates the tab if missing. Refuses to touch a tab with that name that isn't ours.
 * @return {string} 'unchanged' | 'written' | 'would write' | 'would create'
 */
function mmMakeTotalsWrite_(ss, table, dryRun) {
  const name = MM.MAKE_SHARE.TAB;
  let sh = ss.getSheetByName(name);
  if (sh) {
    const a1 = sh.getRange('A1').getDisplayValue().trim();
    if (a1 !== '' && a1 !== 'Date') throw new Error('"' + name + '" tab exists but is not a Team Totals tab (A1 = "' + a1 + '")');
    const last = sh.getLastRow(), cols = sh.getLastColumn();
    if (last === table.length && cols === table[0].length) {
      const cur = sh.getRange(1, 1, last, cols).getDisplayValues();
      const same = cur.every((r, i) => r.every((v, j) => String(v) === String(table[i][j])));
      if (same) return 'unchanged';
    }
    if (dryRun) return 'would write';
  } else {
    if (dryRun) return 'would create';
    sh = ss.insertSheet(name, ss.getSheets().length);
  }
  sh.clearContents();
  const need = table.length - sh.getMaxRows();
  if (need > 0) sh.insertRowsAfter(sh.getMaxRows(), need + 100);
  const needCols = Math.max(table[0].length, mmTeamLastCol_()) - sh.getMaxColumns();
  if (needCols > 0) sh.insertColumnsAfter(sh.getMaxColumns(), needCols);
  sh.getRange(1, 1, table.length, 1).setNumberFormat('@');   // dates stay text, like OPUS Sessions
  sh.getRange(1, 1, table.length, table[0].length).setValues(table);
  sh.getRange(1, 1, 1, table[0].length).setFontWeight('bold');
  sh.setFrozenRows(1);
  if (!sh.isSheetHidden()) sh.hideSheet();
  SpreadsheetApp.flush();
  return 'written';
}
 
/** Queues every active technician for a Team Totals refresh (called after an import). */
function mmMakeTotalsQueueAll() {
  const keys = mmHiveDirectory_().active.map(t => t.key);
  PropertiesService.getScriptProperties().setProperties({
    [MM.PROPS.MM_TOTALS_PENDING]: JSON.stringify(keys),
    [MM.PROPS.MM_TOTALS_QUEUED_AT]: String(Date.now())
  });
  return keys;
}
 
function mmMakeTotalsPending_() {
  return JSON.parse(PropertiesService.getScriptProperties().getProperty(MM.PROPS.MM_TOTALS_PENDING) || '[]');
}
 
/**
 * Writes Team Totals to the queued technicians' Hive sheets until done or out of time.
 * opts.usernames: only these (queue untouched). opts.dryRun: write nothing.
 * opts.budgetMs: time allowed (default MM.HIVE.TIME_BUDGET_MS).
 */
function mmMakeTotalsPush(opts) {
  opts = opts || {};
  const dryRun = !!opts.dryRun;
  const props = PropertiesService.getScriptProperties();
  const started = Date.now();
  const budget = opts.budgetMs || MM.HIVE.TIME_BUDGET_MS;
  const queue = opts.usernames || mmMakeTotalsPending_();
  const out = { results: {}, remaining: [], failed: [] };
  if (!queue.length) return out;
  const table = opts.table || mmMakeTotalsTable();
  const dir = mmHiveDirectory_();
  for (let i = 0; i < queue.length; i++) {
    if (Date.now() - started > budget) { out.remaining = queue.slice(i); break; }
    const key = queue[i], tech = dir.byKey[key];
    const id = tech ? mmHiveSheetIdFor(key, tech.sheetId) : null;
    if (!id) { out.results[key] = 'skipped (no sheet / not allowed in ' + mmEnv().name + ')'; continue; }
    try {
      const ss = SpreadsheetApp.openById(id);
      out.results[key] = mmMakeTotalsWrite_(ss, table, dryRun);
      // Leaderboard Data, only on cards that have the leaderboard block.
      if (!dryRun && table.lb && ss.getSheetByName(MM_LB.TAB)) {
        out.results[key] += ' | leaderboard ' + mmLbWrite_(ss, mmLbTable_(table.lb), table.lb.names[key] || tech.name || key);
      }
    } catch (e) {
      out.results[key] = 'FAILED: ' + e.message;
      out.failed.push(key);
    }
  }
  if (!dryRun && !opts.usernames) {
    // An import during this run re-queues everyone: the table we wrote may already be stale.
    const queuedAt = Number(props.getProperty(MM.PROPS.MM_TOTALS_QUEUED_AT) || 0);
    const keep = queuedAt > started ? mmMakeTotalsPending_()
      : [...new Set(out.remaining.concat(out.failed))];
    if (keep.length) props.setProperty(MM.PROPS.MM_TOTALS_PENDING, JSON.stringify(keep));
    else props.deleteProperty(MM.PROPS.MM_TOTALS_PENDING);
  }
  out.rows = table.length - 1;
  return out;
}
 
/* ---------------- dashboard block, A30:D47 ---------------- */
 
/**
 * Vehicle Make Share block: header row 30, one row per group (31-46), All Makes row 47.
 * B = technician's sessions in the group, C = available (all technicians, from Team Totals),
 * D = B / C. E/F/G = the technician's Pre, Post and IVS scans in the group:
 *   IVS  = AppointmentType starts with "IVS" (IVS360_SUPPORT_COLLISION)
 *   Pre  = PreOrPost "PRE" (and not IVS),  Post = PreOrPost "POST" (and not IVS)
 * Sessions with no Pre/Post (2025 DriveSafe rows, "NULL", "InProcess") are in B but not in E-G.
 */
function mmDashMakeShare_() {
  const groups = MM.MAKE_SHARE.GROUPS;
  const allMakes = [].concat.apply([], groups.map(g => g.makes));
  const lit = list => '{' + list.map(m => '"' + m.replace(/"/g, '""') + '"').join(',') + '}';
  const invoicedOnly = MM.MAKE_SHARE.COUNT === 'INVOICED';
  const D = "d,'OPUS Sessions'!B2:B,dv,IFERROR(DATEVALUE(d),IF(ISNUMBER(d),d,0))," +
    "sel,(d<>\"\")*(dv>=$D$4)*(dv<=$F$4)" + (invoicedOnly ? "*('OPUS Sessions'!V2:V=\"Invoiced\")" : '') +
    ",m,UPPER(TRIM('OPUS Sessions'!G2:G))" +
    ",ivs,LEFT(UPPER(TRIM('OPUS Sessions'!J2:J)),3)=\"IVS\",pp,UPPER(TRIM('OPUS Sessions'!I2:I))";
  const T = "t,'" + MM.MAKE_SHARE.TAB + "'!A2:A,tv,IFERROR(DATEVALUE(t),IF(ISNUMBER(t),t,0)),tsel,(t<>\"\")*(tv>=$D$4)*(tv<=$F$4)";
  const L = (defs, body) => '=ARRAYFORMULA(LET(' + defs + ',' + body + '))';
  const colLetter = i => String.fromCharCode(66 + i);   // group 0 -> column B of Team Totals
 
  const rows = [];
  const first = 31;
  mmMakeGroupNames_().forEach((name, i) => {
    const r = first + i;
    const isOther = i === groups.length;
    const inGroup = isOther ? '(1-ISNUMBER(MATCH(m,' + lit(allMakes) + ',0)))'
      : 'ISNUMBER(MATCH(m,' + lit(groups[i].makes) + ',0))';
    const mine = L(D, 'SUMPRODUCT(sel*' + inGroup + ')');
    const pre = L(D, 'SUMPRODUCT(sel*' + inGroup + '*(1-ivs)*(pp="PRE"))');
    const post = L(D, 'SUMPRODUCT(sel*' + inGroup + '*(1-ivs)*(pp="POST"))');
    const ivsN = L(D, 'SUMPRODUCT(sel*' + inGroup + '*ivs)');
    const avail = L(T, "SUMPRODUCT(tsel*IFERROR('" + MM.MAKE_SHARE.TAB + "'!" + colLetter(i) + '2:' + colLetter(i) + '*1,0))');
    rows.push([name, mine, avail, '=IF(C' + r + '>0,B' + r + '/C' + r + ',"")', pre, post, ivsN]);
  });
  const last = first + rows.length - 1;
  const totalRow = last + 1;
  rows.push(['All Makes', '=SUM(B' + first + ':B' + last + ')', '=SUM(C' + first + ':C' + last + ')',
    '=IF(C' + totalRow + '>0,B' + totalRow + '/C' + totalRow + ',"")'].concat(
    ['E', 'F', 'G'].map(c => '=SUM(' + c + first + ':' + c + last + ')')));
  return {
    header: [['Vehicle Make Share', invoicedOnly ? 'Your Invoiced' : 'Your Sessions', 'Available', 'Share %',
      'Pre', 'Post', 'IVS']],
    rows: rows,
    range: 'A30:G' + totalRow,
    labels: ['Vehicle Make Share'].concat(rows.map(r => r[0]))
  };
}
 
/** Writes the block. Caller has already checked the range is empty or ours. */
function mmDashWriteMakeShare_(sh) {
  const b = mmDashMakeShare_();
  const n = b.rows.length;
  sh.getRange('A30:G30').setValues(b.header).setFontWeight('bold');
  sh.getRange(31, 1, n, 1).setValues(b.rows.map(r => [r[0]]));
  sh.getRange(31, 2, n, 6).setFormulas(b.rows.map(r => r.slice(1)));
  sh.getRange(31, 2, n, 2).setNumberFormat('0');
  sh.getRange(31, 4, n, 1).setNumberFormat('0.0%');
  sh.getRange(31, 5, n, 3).setNumberFormat('0');
  sh.getRange(30, 2, n + 1, 6).setHorizontalAlignment('right');
  sh.getRange(30 + n, 1, 1, 7).setFontWeight('bold');
  sh.getRange('E30').setNote('Your Pre, Post and IVS scans for this make group. Pre/Post come from PreOrPost; ' +
    'IVS = IVS360 appointments. Sessions with no Pre/Post recorded are counted in Your Sessions only.');
  sh.getRange('C30').setNote('Sessions of this make group imported for the selected period, all technicians. ' +
    'Counting rule: ' + MM.MAKE_SHARE.COUNT + '.');
}
 
/** True if the block's range is empty or holds our labels. */
function mmDashMakeShareFree_(sh) {
  const b = mmDashMakeShare_();
  // Columns E:G were added in v5: on a v4 sheet they must still be empty (or already ours).
  const extra = sh.getRange('E30:G' + (29 + b.labels.length)).getDisplayValues();
  const extraOurs = extra[0].join('|') === b.header[0].slice(4).join('|');
  if (!extraOurs && extra.some(r => r.some(c => c.trim() !== ''))) return false;
  const cur = sh.getRange(b.range).getDisplayValues();
  // Rows may have been re-sorted on the sheet (seen on one production dashboard), so any of
  // our group labels is accepted on any make row. The header row must still be ours.
  const groupLabels = b.labels.slice(1);
  return cur.every((r, i) => r[0].trim() === '' && r.slice(1).every(c => c.trim() === '') ||
    (i === 0 ? r[0].trim() === b.labels[0] : groupLabels.indexOf(r[0].trim()) !== -1));
}
 
/* ---------------- validation ---------------- */
 
/**
 * Recomputes the share block for one technician straight from Raw Data for the dashboard's
 * current D4:F4, and compares it with what the dashboard shows. Writes nothing.
 */
function mmMakeShareCheck(username) {
  const key = String(username).trim().toLowerCase();
  const tech = mmHiveDirectory_().byKey[key];
  const id = tech ? mmHiveSheetIdFor(key, tech.sheetId) : null;
  if (!id) throw new Error('No writable Hive sheet for ' + username);
  const dash = SpreadsheetApp.openById(id).getSheetByName(MM_DASH.TAB);
  const from = mmIso_(new Date(dash.getRange('D4').getValue()));
  const to = mmIso_(new Date(dash.getRange('F4').getValue()));
  const shown = dash.getRange(mmDashMakeShare_().range).getValues().slice(1);
 
  const table = mmMakeTotalsTable();
  const groups = mmMakeGroupNames_();
  const avail = new Array(groups.length).fill(0);
  table.slice(1).forEach(r => { if (r[0] >= from && r[0] <= to) r.slice(1, 1 + groups.length).forEach((v, i) => { avail[i] += v; }); });
 
  const mine = new Array(groups.length).fill(0);
  const ppi = groups.map(() => [0, 0, 0]);   // Pre, Post, IVS
  const groupOf = mmMakeGrouper_();
  const invoicedOnly = MM.MAKE_SHARE.COUNT === 'INVOICED';
  (mmHiveCollectSessions_(new Set([key])).get(key) || []).forEach(raw => {
    const row = mmHiveRowFromRaw_(raw);
    if (!row || row[1] < from || row[1] > to) return;
    if (invoicedOnly && row[21] !== 'Invoiced') return;
    const gi = groupOf(row[6]);
    mine[gi]++;
    const ivs = String(row[9] || '').trim().toUpperCase().slice(0, 3) === 'IVS';
    const pp = String(row[8] || '').trim().toUpperCase();
    if (ivs) ppi[gi][2]++; else if (pp === 'PRE') ppi[gi][0]++; else if (pp === 'POST') ppi[gi][1]++;
  });
 
  let ok = true;
  const lines = groups.map((g, i) => {
    const s = shown[i];
    const good = Number(s[1]) === mine[i] && Number(s[2]) === avail[i] && mine[i] <= avail[i] &&
      Number(s[4]) === ppi[i][0] && Number(s[5]) === ppi[i][1] && Number(s[6]) === ppi[i][2];
    if (!good) ok = false;
    return (good ? 'ok   ' : 'DIFF ') + g + ': dashboard ' + s[1] + ' / ' + s[2] + ' pre/post/ivs ' + s.slice(4, 7).join('/') +
      ', expected ' + mine[i] + ' / ' + avail[i] + ' pre/post/ivs ' + ppi[i].join('/');
  });
  // Team Comparison, recomputed from the same table.
  const g = groups.length, inP = table.slice(1).filter(r => r[0] >= from && r[0] <= to);
  const sess = inP.reduce((a, r) => a + r[g + 1], 0);
  const kpi = inP.reduce((a, r) => a + r[g + 2], 0);
  const techs = table[0].slice(g + 3).filter((k, j) => inP.some(r => r[g + 3 + j] > 0)).length;
  const team = dash.getRange('C50:C53').getValues().map(r => r[0]);
  const want = [techs ? sess / techs : '', sess ? kpi / sess : '', techs ? kpi / techs : '', techs];
  ['Team sessions/tech', 'Team avg KPI/session', 'Team KPI/tech', 'Technicians active'].forEach((label, i) => {
    const good = want[i] === '' ? team[i] === '' : Math.abs(Number(team[i]) - want[i]) < 0.005;
    if (!good) ok = false;
    lines.push((good ? 'ok   ' : 'DIFF ') + label + ': dashboard ' + team[i] + ', expected ' + want[i]);
  });
  Logger.log('%s  %s to %s\n%s\n%s', username, from, to, lines.join('\n'), ok ? 'PASS' : 'FAIL');
  return ok;
}
 
/* ---------------- Team Comparison block, A49:D53 ---------------- */
 
/** Last Team Totals column the dashboard formulas read (Date + groups + 2 team columns + MAX_TECHS). */
function mmTeamLastCol_() {
  return 1 + MM.MAKE_SHARE.GROUPS.length + 1 + 2 + MM.MAKE_SHARE.MAX_TECHS;
}
 
function mmColLetter_(n) {
  let s = '';
  for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s;
  return s;
}
 
/**
 * Team Comparison for the selected Reporting Period: the technician vs the average
 * Directory technician who had at least one session in the period.
 *   Sessions                 You = B7   Team = team sessions / technicians active
 *   Average KPI per Session  You = B16  Team = team KPI / team sessions
 *   Total KPI                You = B15  Team = team KPI / technicians active
 *   Technicians active                  Team = technicians with 1+ session in the period
 */
function mmDashTeam_() {
  const tab = "'" + MM.MAKE_SHARE.TAB + "'!";
  const g = MM.MAKE_SHARE.GROUPS.length + 1;
  const sessCol = mmColLetter_(g + 2), kpiCol = mmColLetter_(g + 3);
  const firstTech = mmColLetter_(g + 4), lastTech = mmColLetter_(mmTeamLastCol_());
  const T = 't,' + tab + 'A2:A,tv,IFERROR(DATEVALUE(t),IF(ISNUMBER(t),t,0)),tsel,(t<>"")*(tv>=$D$4)*(tv<=$F$4),' +
    'techs,SUMPRODUCT((MMULT(TRANSPOSE(tsel),IFERROR(' + tab + firstTech + '2:' + lastTech + '*1,0))>0)*1),' +
    'sess,SUMPRODUCT(tsel*IFERROR(' + tab + sessCol + '2:' + sessCol + '*1,0)),' +
    'kpi,SUMPRODUCT(tsel*IFERROR(' + tab + kpiCol + '2:' + kpiCol + '*1,0))';
  const L = body => '=ARRAYFORMULA(LET(' + T + ',' + body + '))';
  const diff = r => '=IF(OR(B' + r + '="",C' + r + '=""),"",B' + r + '-C' + r + ')';
  return {
    header: [['Team Comparison', 'You', 'Team Avg', 'Difference']],
    rows: [
      ['Sessions', '=B7', L('IF(techs=0,"",sess/techs)'), diff(50)],
      ['Average KPI per Session', '=B16', L('IF(sess=0,"",kpi/sess)'), diff(51)],
      ['Total KPI', '=B15', L('IF(techs=0,"",kpi/techs)'), diff(52)],
      ['Technicians Active in Period', '', L('techs'), '']
    ],
    range: 'A49:D53',
    labels: ['Team Comparison', 'Sessions', 'Average KPI per Session', 'Total KPI', 'Technicians Active in Period']
  };
}
 
function mmDashWriteTeam_(sh) {
  const b = mmDashTeam_();
  sh.getRange('A49:D49').setValues(b.header).setFontWeight('bold');
  sh.getRange(50, 1, 4, 1).setValues(b.rows.map(r => [r[0]]));
  sh.getRange(50, 2, 4, 3).setFormulas(b.rows.map(r => r.slice(1)));
  sh.getRange('B50:C50').setNumberFormat('0.0');
  sh.getRange('B51:C52').setNumberFormat('0.00');
  sh.getRange('D50').setNumberFormat('+0.0;-0.0;0.0');
  sh.getRange('D51:D52').setNumberFormat('+0.00;-0.00;0.00');
  sh.getRange('C53').setNumberFormat('0');
  sh.getRange('B49:D53').setHorizontalAlignment('right');
  sh.getRange('C49').setNote('Average of the Technician Directory technicians who had at least one session in the selected period. ' +
    'Average KPI per Session is the whole team\'s KPI divided by the whole team\'s sessions.');
}
 
function mmDashTeamFree_(sh) {
  const b = mmDashTeam_();
  return sh.getRange(b.range).getDisplayValues().every((r, i) =>
    r.every(c => c.trim() === '') || r[0].trim() === b.labels[i]);
}
 