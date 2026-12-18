/**
 * MM_Web.gs  (Nov 2026)
 * "MAS Technician Overview" web page, hosted by Google (Apps Script web app).
 * Pick a technician and a Reporting Period; the page shows their sessions and KPI next to the
 * average of every technician who worked in the same period, make share, a daily trend,
 * the technician ranking and the session list.
 *
 * Data: the hidden "Overview Data" tab (MM_Overview.gs), which is built from Raw Data with the
 * same code as the Hive sync and is rebuilt by the 10-minute timer after each import. The page
 * only READS that tab. Nothing is ever written from the web page.
 *
 * Page files (same Apps Script project): MM_Index.html (frame), MM_Styles.html (the MAS look shared
 * with the Mentor Training Dashboard), MM_App.html (page logic), MM_Logo.html, MM_TrueCard.html.
 * Training data comes from MM_Training.gs (reads the Mentor Tracking spreadsheet).
 *
 * Who sees revenue: managers only. A manager is the account that deployed the web app, or any email
 * listed in the script property MM_WEB_MANAGERS (comma separated; run mmWebAddManager from the
 * editor). Everyone else gets sessions, KPI and training only: the server leaves every dollar
 * field out of what it sends, so revenue is never in their browser at all.
 *
 * Deploy: Deploy > New deployment > Web app, Execute as: Me, Who has access: Anyone within masllc.net.
 */
 
const MM_WEB = {
  TITLE: 'T.R.U.E. Technician Overview',
  PROP_SS: 'MM_WEB_SPREADSHEET_ID',
  PROP_MANAGERS: 'MM_WEB_MANAGERS',
  PERIODS: ['Latest Imported Day', 'This Week', 'Last Week', 'This Month', 'Last Month',
    'This Year', 'Last Year', 'All Time', 'Custom Range'],
  MAX_LIST: 3000
};
 
function doGet() {
  return HtmlService.createTemplateFromFile('MM_Index').evaluate()
    .setTitle(MM_WEB.TITLE)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT);
}
 
/** Lets MM_Index.html pull in the other page files: <?!= mmInclude('MM_Styles') ?> */
function mmInclude(name) {
  return HtmlService.createHtmlOutputFromFile(name).getContent();
}

/** Who is looking: their email and whether they may see revenue. */
function mmWebViewer_() {
  let email = '', owner = '';
  try { email = String(Session.getActiveUser().getEmail() || '').toLowerCase(); } catch (e) { email = ''; }
  try { owner = String(Session.getEffectiveUser().getEmail() || '').toLowerCase(); } catch (e) { owner = ''; }
  const list = String(PropertiesService.getScriptProperties().getProperty(MM_WEB.PROP_MANAGERS) || '')
    .toLowerCase().split(/[,;\s]+/).filter(Boolean);
  return { email: email, manager: !!email && (email === owner || list.indexOf(email) !== -1) };
}

/** Run from the editor: mmWebAddManager('name@masllc.net') lets that person see revenue on the page. */
function mmWebAddManager(email) {
  const p = PropertiesService.getScriptProperties();
  const list = String(p.getProperty(MM_WEB.PROP_MANAGERS) || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  const e = String(email || '').trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+$/.test(e)) throw new Error('Give an email address, e.g. mmWebAddManager("name@masllc.net")');
  if (list.indexOf(e) === -1) list.push(e);
  p.setProperty(MM_WEB.PROP_MANAGERS, list.join(','));
  Logger.log('Managers who see revenue (besides you): %s', list.join(', '));
}

/** Run from the editor to take someone off the manager list. */
function mmWebRemoveManager(email) {
  const p = PropertiesService.getScriptProperties();
  const e = String(email || '').trim().toLowerCase();
  const list = String(p.getProperty(MM_WEB.PROP_MANAGERS) || '').split(',').map(s => s.trim().toLowerCase()).filter(x => x && x !== e);
  p.setProperty(MM_WEB.PROP_MANAGERS, list.join(','));
  Logger.log('Managers who see revenue (besides you): %s', list.join(', ') || '(none)');
}

/** The Master spreadsheet. A bound web app normally has it as the active spreadsheet. */
function mmWebSs_() {
  let ss = null;
  try { ss = SpreadsheetApp.getActiveSpreadsheet(); } catch (e) { ss = null; }
  if (ss) return ss;
  const id = PropertiesService.getScriptProperties().getProperty(MM_WEB.PROP_SS);
  if (!id) throw new Error('Run mmWebSetup once from the Apps Script editor.');
  return SpreadsheetApp.openById(id);
}
 
/** Run once from the editor (writes one script property, and builds Overview Data if missing). */
function mmWebSetup() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  mmEnv();   // refuses to run anywhere but the TEST or PRODUCTION Master
  PropertiesService.getScriptProperties().setProperty(MM_WEB.PROP_SS, ss.getId());
  const has = !!ss.getSheetByName(MM_OV.DATA);
  const r = has ? null : mmOverviewRefresh({ dryRun: false });
  // The page reads the Date column as plain serial numbers (no time-zone conversion).
  ss.getSheetByName(MM_OV.DATA).getRange('B:B').setNumberFormat('0');
  Logger.log('Web dashboard ready for %s (%s).%s Now: Deploy > New deployment > Web app.', mmEnv().name, ss.getName(),
    r ? ' Overview Data built: ' + r.sessions + ' sessions, ' + r.technicians + ' technicians.' : ' Overview Data already exists.');
}
 
/* ---------------- calls from the page ---------------- */
 
/** Technician list, periods and the latest data date. */
function mmWebInit() {
  const sh = mmWebData_();
  const n = sh.getLastRow() - 1;
  // Only the cells needed: the technician list (top of column W) and the last date (data is sorted by date).
  const listRows = Math.max(1, Math.min(n, 300));
  const techs = sh.getRange(2, MM_OV.LIST_COL, listRows, 1).getDisplayValues().map(r => r[0]).filter(String);
  const latest = n > 0 ? mmWebSer_(sh.getRange(n + 1, 2).getValue()) : 0;
  const v = mmWebViewer_();
  return { techs: techs, periods: MM_WEB.PERIODS, latest: latest ? mmWebIso_(latest) : '',
    viewer: { email: v.email, manager: v.manager }, hoursReady: !!mmWebSs_().getSheetByName('Hours Data'),
    env: mmEnv().name, builtAt: Number(PropertiesService.getScriptProperties().getProperty(MM_OV.PROP_BUILT_AT) || 0) };
}
 
/**
 * Everything the page shows for one technician and period.
 * @param {string} tech  display name (from mmWebInit)
 * @param {string} period one of MM_WEB.PERIODS
 * @param {string} from, to  yyyy-mm-dd, used only for Custom Range (both included)
 */
function mmWebReport(tech, period, from, to) {
  const sh = mmWebData_();
  const n = sh.getLastRow() - 1;
  const dates = n > 0 ? sh.getRange(2, 2, n, 1).getValues().map(r => mmWebSer_(r[0])) : [];
  const latest = dates.length ? dates[dates.length - 1] : 0;
  const p = mmWebPeriod_(period, from, to, latest, Utilities.formatDate(new Date(), mmWebSs_().getSpreadsheetTimeZone(), 'yyyy-MM-dd'));
  // Overview Data is sorted by date, so only the rows inside the period are read.
  const lo = mmWebLowerBound_(dates, p.start), hi = mmWebLowerBound_(dates, p.end + 1);
  const rows = hi > lo ? sh.getRange(2 + lo, 1, hi - lo, MM_OV.DATA_HEADERS.length).getValues() : [];
  rows.forEach(r => { r[1] = mmWebSer_(r[1]); });
  const out = mmWebAggregate_(rows, tech, mmMakeGroupNames_(), MM.MAKE_SHARE.COUNT, MM.KPI.ADDON_POINTS);
  out.period = { name: period, start: mmWebIso_(p.start), end: mmWebIso_(p.end), latest: latest ? mmWebIso_(latest) : '' };
  out.tech = tech;
  out.hours = mmWebHours_(tech, p.start, p.end, out.me.kpi);
  out.revenue = mmWebViewer_().manager;
  return out.revenue ? out : mmWebNoRevenue_(out);
}

/** Leaves every dollar field out (for viewers who are not managers). Pure. */
function mmWebNoRevenue_(r) {
  const MONEY = ['price', 'avgPerDay', 'avgPerSession'];
  const strip = o => { if (o) MONEY.forEach(k => { delete o[k]; }); return o; };
  strip(r.me); strip(r.team);
  (r.ranking || []).forEach(strip);
  (r.sessions || []).forEach(strip);
  r.revenue = false;
  return r;
}

/**
 * Workday hours for one technician in the period, from Hours Data + Hours Adjustments
 * (same rules as the tech card block: Net Hours = Workday Hours - Eliminated, KPI per 8 hr = KPI / Net x 8).
 * Returns { ready:false } until the first Workday import.
 */
function mmWebHours_(tech, start, end, kpi) {
  if (!tech || !mmWebSs_().getSheetByName('Hours Data')) return { ready: false };
  try {
    const names = mmOvTechNames_(mmHiveDirectory_().active);
    const key = Object.keys(names).filter(k => names[k] === tech)[0];
    if (!key) return { ready: true, found: false };
    const rows = mmMetHoursByTech_()[String(key).toLowerCase()] || [];
    return mmWebHoursSum_(rows, mmWebIso_(start), mmWebIso_(end), kpi);
  } catch (e) {
    return { ready: false, error: e.message };
  }
}

/** Pure: rows are [key, start, end, type, hours]; a multi-day row counts on its end date (as on the card). */
function mmWebHoursSum_(rows, fromIso, toIso, kpi) {
  let worked = 0, elim = 0, n = 0, through = '';
  rows.forEach(h => {
    const d = h[2];
    if (!d || d < fromIso || d > toIso) return;
    n++;
    if (d > through) through = d;
    if (h[3] === 'Worked') worked += Number(h[4]) || 0;
    else if (h[3] !== 'Not Worked') elim += Number(h[4]) || 0;
  });
  const r2 = x => Math.round(x * 100) / 100;
  const net = worked - elim;
  return { ready: true, found: n > 0, workday: r2(worked), eliminated: r2(elim), net: r2(net),
    kpiPer8: net > 0 ? r2(kpi / net * 8) : null, kpiPerHour: net > 0 ? r2(kpi / net) : null, through: through };
}
 
/* ---------------- pure helpers (no spreadsheet calls, tested offline) ---------------- */
 
function mmWebData_() {
  const sh = mmWebSs_().getSheetByName(MM_OV.DATA);
  if (!sh) throw new Error('The "' + MM_OV.DATA + '" tab is missing. Run mmWebSetup from the Apps Script editor.');
  return sh;
}
 
/**
 * Sheet date cell -> serial day number. Overview Data's Date column is plain numbers (mmWebSetup
 * sets that), but a copy formatted as dates returns Date objects, so those are converted too.
 */
function mmWebSer_(v) {
  if (v instanceof Date) return Date.UTC(v.getFullYear(), v.getMonth(), v.getDate()) / 86400000 + 25569;
  return Number(v) || 0;
}
 
function mmWebIso_(serial) {
  const d = new Date((serial - 25569) * 86400000);
  return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0') + '-' + String(d.getUTCDate()).padStart(2, '0');
}
 
function mmWebLowerBound_(arr, x) {
  let lo = 0, hi = arr.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] < x) lo = m + 1; else hi = m; }
  return lo;
}
 
/** Same rules as the Overview tab and the Hive dashboards' Reporting Period. Weeks start Monday. */
function mmWebPeriod_(period, from, to, latest, todayIso) {
  const ser = iso => mmOvSerial_(iso);
  const t = ser(todayIso);
  const last = latest || t;
  const d = new Date((t - 25569) * 86400000);
  const y = d.getUTCFullYear(), m = d.getUTCMonth();
  const ymd = (yy, mm, dd) => Date.UTC(yy, mm, dd) / 86400000 + 25569;
  const mon = t - (t + 5) % 7;   // Monday of this week (serial 0 = Saturday)
  const valid = s => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
  switch (period) {
    case 'This Week': return { start: mon, end: mon + 6 };
    case 'Last Week': return { start: mon - 7, end: mon - 1 };
    case 'This Month': return { start: ymd(y, m, 1), end: ymd(y, m + 1, 0) };
    case 'Last Month': return { start: ymd(y, m - 1, 1), end: ymd(y, m, 0) };
    case 'This Year': return { start: ymd(y, 0, 1), end: ymd(y, 11, 31) };
    case 'Last Year': return { start: ymd(y - 1, 0, 1), end: ymd(y - 1, 11, 31) };
    case 'All Time': return { start: ser(MM.HIVE.START_DATE), end: Math.max(t, last) };
    case 'Custom Range': {
      let s = valid(from) ? ser(from) : last, e = valid(to) ? ser(to) : last;
      if (e < s) { const x = s; s = e; e = x; }
      return { start: s, end: e };
    }
    default: return { start: last, end: last };   // Latest Imported Day
  }
}
 
/**
 * Aggregates Overview Data rows (already limited to the period) for one technician and the team.
 * Column order is MM_OV.DATA_HEADERS. Team = rows with a Technician (active Directory technicians).
 */
function mmWebAggregate_(rows, tech, groups, countMode, addonPoints) {
  const C = { tech: 0, date: 1, id: 2, veh: 3, grp: 4, scan: 5, a1: 6, a2: 7, a3: 8, prog: 9, sws: 10, sas: 11,
    asl: 12, diag: 13, kpi: 14, price: 15, inv: 16, nb: 17, bill: 18, dir: 19 };
  const num = v => Number(v) || 0;
  const blank = () => ({ sessions: 0, invoiced: 0, notBillable: 0, adas1: 0, adas2: 0, adas3: 0, programming: 0,
    sws: 0, sas: 0, asl: 0, diag: 0, kpi: 0, price: 0, days: new Set() });
  const add = (a, r) => {
    const b = num(r[C.bill]);
    a.sessions++; a.invoiced += num(r[C.inv]); a.notBillable += num(r[C.nb]);
    a.adas1 += num(r[C.a1]); a.adas2 += num(r[C.a2]); a.adas3 += num(r[C.a3]);
    if (b) { a.programming += num(r[C.prog]); a.sws += num(r[C.sws]); a.sas += num(r[C.sas]); a.asl += num(r[C.asl]); a.diag += num(r[C.diag]); }
    a.kpi += num(r[C.kpi]); a.price += num(r[C.price]);
  };
  const me = blank(), team = blank(), per = {};
  const gi = {}; groups.forEach((g, i) => { gi[g] = i; });
  const share = groups.map(g => ({ group: g, mine: 0, available: 0, pre: 0, post: 0, ivs: 0, team: 0 }));
  const daily = {};
  const list = [];
  rows.forEach(r => {
    const who = String(r[C.tech] || '');
    const day = num(r[C.date]);
    const g = share[gi[r[C.grp]] !== undefined ? gi[r[C.grp]] : groups.length - 1];
    const availOk = countMode === 'DIRECTORY' ? num(r[C.dir]) : countMode === 'INVOICED' ? num(r[C.bill]) : 1;
    const mineOk = countMode === 'INVOICED' ? num(r[C.inv]) : 1;
    if (availOk) g.available++;
    if (!who) return;
    add(team, r); team.days.add(who + '|' + day);
    if (mineOk) g.team++;
    if (!per[who]) per[who] = blank();
    add(per[who], r); per[who].days.add(day);
    const dd = daily[day] || (daily[day] = { mine: 0, mineN: 0, teamKpi: 0, techs: new Set() });
    dd.teamKpi += num(r[C.kpi]); dd.techs.add(who);
    if (who !== tech) return;
    add(me, r); me.days.add(day);
    dd.mine += num(r[C.kpi]); dd.mineN++;
    if (mineOk) g.mine++;
    if (r[C.scan] === 'Pre') g.pre++; else if (r[C.scan] === 'Post') g.post++; else if (r[C.scan] === 'IVS') g.ivs++;
    list.push(r);
  });
  const techs = Object.keys(per).length;
  const fin = (a, isTeam) => {
    const days = a.days.size;
    const o = { sessions: a.sessions, invoiced: a.invoiced, notBillable: a.notBillable, workDays: days,
      adas1: a.adas1, adas2: a.adas2, adas3: a.adas3, programming: a.programming, sws: a.sws, sas: a.sas,
      asl: a.asl, diag: a.diag, addlKpi: (a.sws + a.sas + a.asl + a.diag) * addonPoints, kpi: a.kpi, price: a.price,
      avgKpi: a.sessions ? a.kpi / a.sessions : null, avgPerDay: days ? a.price / days : null,
      avgPerSession: a.sessions ? a.price / a.sessions : null };
    if (!isTeam) return o;
    // Team: per active technician, except the ratios, which are team totals divided.
    const t = {};
    Object.keys(o).forEach(k => { t[k] = techs ? o[k] / techs : null; });
    t.avgKpi = o.avgKpi; t.avgPerDay = o.avgPerDay; t.avgPerSession = o.avgPerSession;
    return t;
  };
  const r2 = x => Math.round(x * 100) / 100;
  const ranking = Object.keys(per).map(k => {
    const a = per[k];
    return { tech: k, sessions: a.sessions, invoiced: a.invoiced, kpi: r2(a.kpi), price: r2(a.price),
      avgKpi: a.sessions ? a.kpi / a.sessions : null, workDays: a.days.size, avgPerDay: a.days.size ? a.price / a.days.size : null };
  }).sort((a, b) => b.kpi - a.kpi || b.sessions - a.sessions || a.tech.localeCompare(b.tech));
  share.forEach(s => { s.team = techs ? s.team / techs : null; s.share = s.available ? s.mine / s.available : null; });
  const trend = Object.keys(daily).map(Number).sort((a, b) => a - b).map(d => ({ date: mmWebIso_(d),
    mine: r2(daily[d].mine), sessions: daily[d].mineN, team: daily[d].techs.size ? daily[d].teamKpi / daily[d].techs.size : 0 }));
  list.sort((a, b) => num(b[C.date]) - num(a[C.date]) || String(b[C.id]).localeCompare(String(a[C.id])));
  return {
    me: fin(me, false), team: fin(team, true), techsActive: techs, share: share, ranking: ranking, trend: trend,
    sessionsTotal: list.length,
    sessions: list.slice(0, MM_WEB.MAX_LIST).map(r => ({ date: mmWebIso_(num(r[C.date])), id: String(r[C.id]), vehicle: String(r[C.veh]),
      scan: String(r[C.scan]), adas: num(r[C.a1]) + num(r[C.a2]) + num(r[C.a3]), kpi: num(r[C.kpi]), price: num(r[C.price]),
      status: num(r[C.inv]) ? 'Invoiced' : num(r[C.nb]) ? 'Not Billable' : 'Open' }))
  };
}
 
/* ---------------- validation (writes nothing) ---------------- */
 
/**
 * Checks the web page's numbers against the Overview tab's formulas for the same technician and period.
 * Set the Overview tab (B3/B4) first; this reads them and calls mmWebReport the same way the page does.
 */
function mmWebCheck() {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(MM_OV.TAB);
  if (!sh) throw new Error('Needs the Overview tab (mmDeploy_12_OverviewApply) to compare against.');
  const tech = sh.getRange('B3').getDisplayValue().trim();
  const period = sh.getRange('B4').getDisplayValue().trim();
  const iso = a1 => { const v = sh.getRange(a1).getValue(); return v instanceof Date ? mmIso_(v) : ''; };
  const r = mmWebReport(tech, period, iso('B5'), iso('D5'));
  const L = mmOverviewLayout_();
  const map = { 'Total Sessions': 'sessions', 'Invoiced Sessions': 'invoiced', 'Not Billable Sessions': 'notBillable',
    'Work Days (days with 1+ session)': 'workDays', 'ADAS Level 1 Services': 'adas1', 'ADAS Level 2 Services': 'adas2',
    'ADAS Level 3 Services': 'adas3', 'Programming': 'programming', 'SWS': 'sws', 'SAS': 'sas', 'All Sensor Learn': 'asl',
    'Diagnostic Assist': 'diag', 'Additional Service KPI': 'addlKpi', 'Total KPI': 'kpi', 'Average KPI per Session': 'avgKpi',
    'Total Invoice List Price': 'price', 'Avg Invoice per Work Day': 'avgPerDay', 'Avg Invoice per Session': 'avgPerSession' };
  const same = (a, b) => (a === '' || a === null) ? (b === '' || b === null) : Math.abs(Number(a) - Number(b)) < 0.005;
  let ok = iso('B6') === r.period.start && iso('D6') === r.period.end;
  const lines = [(ok ? 'ok   ' : 'DIFF ') + 'Period: sheet ' + iso('B6') + ' to ' + iso('D6') + ', web ' + r.period.start + ' to ' + r.period.end];
  sh.getRange('A' + L.metricRows[0] + ':C' + L.metricRows[1]).getValues().forEach(row => {
    const k = map[row[0]];
    if (!k) return;
    [[row[1], r.me[k], ''], [row[2], r.team[k], ' (Team Avg)']].forEach(x => {
      const good = same(x[0], x[1]); if (!good) ok = false;
      lines.push((good ? 'ok   ' : 'DIFF ') + row[0] + x[2] + ': sheet ' + x[0] + ', web ' + x[1]);
    });
  });
  Logger.log('%s | %s\n%s\n%s', tech, period, lines.join('\n'), ok ? 'PASS' : 'FAIL');
  return ok;
}
 