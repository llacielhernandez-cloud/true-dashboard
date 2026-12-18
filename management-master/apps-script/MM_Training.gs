/**
 * MM_Training.gs  (Dec 2026)
 * Brings the Mentor Training Dashboard's data into the Management Master web page, so one page
 * shows a technician's numbers AND their training: sign-off status per category, Focused Training,
 * target sign-off dates, every status change the mentor tracker logged, and their recent sessions.
 *
 * Source: the "Mentor Tracking" spreadsheet (the same one the Mentor Training Dashboard reads).
 * The mentor dashboard already writes every status change to its "Status Change Log" tab, so
 * the moment a mentor changes a status there, this page shows it (after the short cache below).
 * This file only READS that spreadsheet. Nothing is written to it.
 *
 * The person who deploys the web app needs view access to Mentor Tracking.
 */

const MM_TR = {
  SPREADSHEET_ID: '1Ak1pJdMAyKHC3P_f6t0vfWART49acsejr6I0r_fq6do',   // "Mentor Tracking"
  ROSTER: 'Monday Training Logs',
  LOG: 'Status Change Log',
  TARGETS: 'Target Sign-Off Dates',
  SESSION_LOGS: ['Focused Training', 'Domestic', 'Asian', 'Consult 4', 'Audi/VW', 'SSM5', 'JLR', 'Volvo', 'BMW'],
  CATEGORIES: ['General Motors', 'Ford / Lincoln', 'Stellantis', 'Honda / Acura', 'Hyundai / Kia / Genesis', 'Subaru', 'SSM5',
    'Toyota / Lexus', 'Mitsubishi', 'Mazda', 'Nissan / Infiniti', 'Consult 4 Nissan', 'BMW / Mini', 'Jaguar / Land Rover', 'Volvo', 'Volkswagen / Audi'],
  STATUSES: ['Yes', 'Working On It', 'Focused Training', 'No'],
  CACHE_SECONDS: 120,     // a status change shows on the page within 2 minutes (or at once with Refresh)
  FEED: 150,              // newest status changes on the Training Activity page
  SESSIONS_PER_TECH: 40
};

/* ---------------- calls from the page ---------------- */

/**
 * Everyone's training at a glance: roster statuses, newest status changes, open targets.
 * @param {boolean} fresh  true = skip the cache (the Refresh button)
 */
function mmWebTrainingAll(fresh) {
  const d = mmTrLoad_(fresh);
  const v = mmWebViewer_();
  return {
    available: d.available, error: d.error || '', categories: MM_TR.CATEGORIES, statuses: MM_TR.STATUSES,
    roster: d.roster.map(t => ({ name: t.name, hireDate: t.hireDate, statuses: t.statuses })),
    feed: d.log.slice(0, MM_TR.FEED),
    targets: d.targets.filter(t => t.status === 'Open').map(t => mmTrTargetOut_(t, v.manager)),
    loadedAt: d.loadedAt
  };
}

/**
 * One technician's training. Matched by name (the Master's display name vs the tracker's name).
 * @param {string} tech  display name from the Master
 */
function mmWebTraining(tech, fresh) {
  const d = mmTrLoad_(fresh);
  const v = mmWebViewer_();
  if (!d.available) return { available: false, error: d.error || '', tech: tech };
  const match = mmTrMatcher_(d.roster.map(t => t.name));
  const name = match(tech);
  const me = name ? d.roster.filter(t => t.name === name)[0] : null;
  const mine = x => match(x) === name;
  const sessions = name ? d.sessions.filter(s => s.attendees.some(mine)) : [];
  return {
    available: true, tech: tech, matched: name || '', categories: MM_TR.CATEGORIES,
    hireDate: me ? me.hireDate : '', statuses: me ? me.statuses : {},
    log: name ? d.log.filter(r => mine(r.tech)) : [],
    targets: name ? d.targets.filter(t => mine(t.tech)).map(t => mmTrTargetOut_(t, v.manager)) : [],
    sessionsTotal: sessions.length,
    sessions: sessions.slice(0, MM_TR.SESSIONS_PER_TECH).map(s => ({
      date: s.date, log: s.log, session: s.session, vehicle: s.vehicle, make: s.make, mentor: s.mentor,
      notes: v.manager ? s.notes : ''    // mentor notes are for managers only
    })),
    loadedAt: d.loadedAt
  };
}

/* ---------------- reading Mentor Tracking (cached) ---------------- */

function mmTrLoad_(fresh) {
  const cache = CacheService.getScriptCache();
  const KEY = 'mmTr.v1';
  if (!fresh) {
    const hit = mmTrCacheGet_(cache, KEY);
    if (hit) return hit;
  }
  let out;
  try {
    const ss = SpreadsheetApp.openById(MM_TR.SPREADSHEET_ID);
    const tz = ss.getSpreadsheetTimeZone();
    const read = name => { const sh = ss.getSheetByName(name); return sh && sh.getLastRow() > 0 ? sh.getDataRange().getDisplayValues() : []; };
    const logs = {};
    MM_TR.SESSION_LOGS.forEach(n => { logs[n] = read(n); });
    out = mmTrParse_(read(MM_TR.ROSTER), read(MM_TR.LOG), read(MM_TR.TARGETS), logs);
    out.available = true;
    out.loadedAt = Utilities.formatDate(new Date(), tz, "yyyy-MM-dd'T'HH:mm:ss");
  } catch (e) {
    out = { available: false, error: 'Could not open the Mentor Tracking spreadsheet (' + e.message + ').',
      roster: [], log: [], targets: [], sessions: [], loadedAt: '' };
  }
  mmTrCachePut_(cache, KEY, out);
  return out;
}

/** CacheService holds 100 KB per key, so the JSON is split across keys. */
function mmTrCachePut_(cache, key, obj) {
  try {
    const s = JSON.stringify(obj), size = 90000, parts = {};
    const n = Math.ceil(s.length / size);
    for (let i = 0; i < n; i++) parts[key + '.' + i] = s.slice(i * size, (i + 1) * size);
    parts[key + '.n'] = String(n);
    cache.putAll(parts, MM_TR.CACHE_SECONDS);
  } catch (e) { /* too big for the cache: it is simply read again next time */ }
}

function mmTrCacheGet_(cache, key) {
  try {
    const n = Number(cache.get(key + '.n') || 0);
    if (!n) return null;
    const keys = []; for (let i = 0; i < n; i++) keys.push(key + '.' + i);
    const got = cache.getAll(keys);
    let s = '';
    for (const k of keys) { if (got[k] == null) return null; s += got[k]; }
    return JSON.parse(s);
  } catch (e) { return null; }
}

/* ---------------- pure helpers (no spreadsheet calls, tested offline) ---------------- */

/** Parses the raw tab values. */
function mmTrParse_(rosterRows, logRows, targetRows, sessionLogs) {
  const col = (head, name) => head.findIndex(h => String(h).trim().toLowerCase() === name.toLowerCase());
  const cell = (r, i) => i >= 0 && r[i] != null ? String(r[i]).trim() : '';

  // Roster: technician, hire date, one status column per category.
  const rh = rosterRows[0] || [];
  const iName = col(rh, 'Technician'), iHire = col(rh, 'Hire Date');
  const seen = {};
  const roster = [];
  rosterRows.slice(1).forEach(r => {
    const name = cell(r, iName);
    if (!name || seen[name.toLowerCase()] || name.toLowerCase() === 'test') return;
    seen[name.toLowerCase()] = true;
    const statuses = {};
    MM_TR.CATEGORIES.forEach(c => { statuses[c] = mmTrStatus_(cell(r, col(rh, c))); });
    roster.push({ name: name, hireDate: mmTrIso_(cell(r, iHire)).slice(0, 10), statuses: statuses });
  });
  roster.sort((a, b) => a.name.localeCompare(b.name));

  // Status Change Log: Changed At | Technician | Category | From | To | Source | Logged At
  const lh = logRows[0] || [];
  const L = { at: col(lh, 'Changed At'), tech: col(lh, 'Technician'), cat: col(lh, 'Category'), from: col(lh, 'From'),
    to: col(lh, 'To'), src: col(lh, 'Source'), logged: col(lh, 'Logged At') };
  const log = logRows.slice(1).map(r => ({
    at: mmTrIso_(cell(r, L.at)) || mmTrIso_(cell(r, L.logged)), tech: cell(r, L.tech), category: cell(r, L.cat),
    from: mmTrStatus_(cell(r, L.from)), to: mmTrStatus_(cell(r, L.to)), source: cell(r, L.src)
  })).filter(x => x.tech && x.at).sort((a, b) => b.at.localeCompare(a.at));

  // Target Sign-Off Dates: Technician | Category | Target Date | Agreed On | Set By | Notes | Status | Completed On | Last Updated
  const th = targetRows[0] || [];
  const targets = targetRows.slice(1).map(r => ({
    tech: cell(r, col(th, 'Technician')), category: cell(r, col(th, 'Category')),
    target: mmTrIso_(cell(r, col(th, 'Target Date'))).slice(0, 10), agreed: mmTrIso_(cell(r, col(th, 'Agreed On'))).slice(0, 10),
    setBy: cell(r, col(th, 'Set By')), notes: cell(r, col(th, 'Notes')), status: cell(r, col(th, 'Status')) || 'Open',
    completed: mmTrIso_(cell(r, col(th, 'Completed On'))).slice(0, 10)
  })).filter(t => t.tech && t.target);

  // Session logs: Date | Session # | Vehicle | Scan By (mentor) | Attendance | Notes | Vehicle Make
  const sessions = [];
  Object.keys(sessionLogs || {}).forEach(logName => {
    const rows = sessionLogs[logName] || [];
    const h = rows[0] || [];
    const find = start => h.findIndex(x => String(x).trim().toLowerCase().indexOf(start) === 0);
    const S = { date: find('date'), id: find('session'), veh: find('vehicle'), by: find('scan by'), att: find('attendance'),
      notes: find('notes'), make: h.findIndex(x => /vehicle make/i.test(String(x))) };
    rows.slice(1).forEach(r => {
      const date = mmTrIso_(cell(r, S.date));
      const att = cell(r, S.att);
      if (!date || !att) return;
      sessions.push({ date: date, log: logName, session: cell(r, S.id), vehicle: mmTrCleanVehicle_(cell(r, S.veh)),
        make: S.make >= 0 && S.make !== S.veh ? cell(r, S.make) : '', mentor: mmTrPeople_(cell(r, S.by)).join(', '),
        attendees: mmTrPeople_(att), notes: cell(r, S.notes) });
    });
  });
  sessions.sort((a, b) => b.date.localeCompare(a.date));
  return { roster: roster, log: log, targets: targets, sessions: sessions };
}

function mmTrTargetOut_(t, manager) {
  return { tech: t.tech, category: t.category, target: t.target, agreed: t.agreed, status: t.status,
    completed: t.completed, notes: manager ? t.notes : '', setBy: manager ? t.setBy : '' };
}

function mmTrStatus_(s) {
  const t = String(s || '').trim().toLowerCase();
  if (!t) return 'Not Set';
  for (const x of MM_TR.STATUSES) if (x.toLowerCase() === t) return x;
  return 'Not Set';
}

/** "12/15/2026 1:05:00 PM", "2026-12-15 13:05", "Dec 15, 2026" -> "2026-12-15T13:05:00" ('' if not a date). */
function mmTrIso_(text) {
  const s = String(text || '').trim();
  if (!s) return '';
  const pad = n => String(n).padStart(2, '0');
  const time = rest => {
    const m = rest && rest.match(/(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?/i);
    if (!m) return 'T00:00:00';
    let h = +m[1]; const ap = (m[4] || '').toLowerCase();
    if (ap === 'pm' && h < 12) h += 12;
    if (ap === 'am' && h === 12) h = 0;
    return 'T' + pad(h) + ':' + m[2] + ':' + pad(m[3] || 0);
  };
  const ok = (y, mo, d) => { y = y < 100 ? y + 2000 : y; return y > 1990 && y < 2100 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31 ? y + '-' + pad(mo) + '-' + pad(d) : ''; };
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ](.*))?$/);
  if (m) { const d = ok(+m[1], +m[2], +m[3]); return d ? d + time(m[4]) : ''; }
  m = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})(?:,?\s+(.*))?$/);
  if (m) { const d = ok(+m[3], +m[1], +m[2]); return d ? d + time(m[4]) : ''; }
  const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
  m = s.match(/^([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4})(?:,?\s+(.*))?$/);
  if (m && MON[m[1].toLowerCase()]) { const d = ok(+m[3], MON[m[1].toLowerCase()], +m[2]); return d ? d + time(m[4]) : ''; }
  return '';
}

/** "@Matt Waldschmidt @Norberto Cruz Jr." or "Matt, Omar R" -> names. */
function mmTrPeople_(text) {
  const t = String(text || '').replace(/[\r\n]+/g, ' ').trim();
  if (!t || /^(no ?one|nobody|none|n\/a)\b/i.test(t)) return [];
  const parts = t.indexOf('@') >= 0 ? t.split('@') : t.split(/,|;|\band\b|&|\//i);
  return parts.map(p => p.replace(/\*/g, '').trim().replace(/[\s,;]+$/, '')).filter(Boolean);
}

function mmTrCleanVehicle_(text) {
  return String(text || '').replace(/\(\s*[A-Za-z0-9]{11,17}\s*\)?/g, '').replace(/\b[A-HJ-NPR-Za-hj-npr-z0-9]{17}\b/g, '')
    .replace(/\s{2,}/g, ' ').trim();
}

/**
 * Name matcher: returns a function that maps any spelling ("Norberto Cruz Jr.", "norberto cruz",
 * "Andrew Plzak (aplzak)") to one roster name, or '' when it is unknown or ambiguous.
 * A first name alone matches only when exactly one person has it.
 */
function mmTrMatcher_(names) {
  const norm = s => String(s || '').toLowerCase().replace(/\(.*?\)/g, ' ').replace(/[.,@*]/g, ' ')
    .split(/\s+/).filter(w => w && !/^(jr|sr|ii|iii|iv)$/.test(w));
  const exact = {}, loose = {};
  const addLoose = (k, n) => { (loose[k] = loose[k] || new Set()).add(n); };
  names.forEach(n => {
    const w = norm(n);
    if (!w.length) return;
    const set = k => { exact[k] = exact[k] === undefined || exact[k] === n ? n : ''; };   // '' = two people share it
    set(w.join(' '));
    if (w.length > 1) { set(w[0] + ' ' + w[w.length - 1]); addLoose(w[0] + ' ' + w[w.length - 1][0], n); }
    addLoose(w[0], n);
  });
  return function (name) {
    const w = norm(name);
    if (!w.length) return '';
    const k = w.join(' ');
    if (exact[k] !== undefined) return exact[k];
    if (w.length > 2 && exact[w[0] + ' ' + w[w.length - 1]] !== undefined) return exact[w[0] + ' ' + w[w.length - 1]];
    const l = loose[k];
    return l && l.size === 1 ? Array.from(l)[0] : '';
  };
}
