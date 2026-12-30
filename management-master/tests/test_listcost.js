// Tests for the List Cost Calculator (MM_ListCostPanel.html engine, MM_ListCostRates.html, MM_ListCost.gs).
// Run: node test_listcost.js [path/to/OPUS.csv]   (the CSV is optional: it prints a check against OPUS prices)
const fs = require('fs'), vm = require('vm'), assert = require('assert');
const ratesHtml = fs.readFileSync('../apps-script/MM_ListCostRates.html', 'utf8');
const panelHtml = fs.readFileSync('../apps-script/MM_ListCostPanel.html', 'utf8');
const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
vm.runInContext(ratesHtml.replace(/<\/?script>/g, '').replace('window.MM_LC_RATES', 'globalThis.MM_LC_RATES'), ctx);
const engine = panelHtml.split('<script>')[1].split('/* ---------- the panel')[0];
vm.runInContext(engine + '\nglobalThis.MMLC = MMLC;', ctx);
const L = ctx.MMLC, R = L.rates;
const svc = (key, name, skuPart) => { const i = L.services(key).findIndex(s => s.name === name && (!skuPart || s.sku.includes(skuPart))); assert(i >= 0, key + ' has no ' + name); return i; };
const cost = (key, name, list, skuPart) => L.calc({ key, lines: [{ svc: svc(key, name, skuPart), list }] }).totalCost;

// 1. Rates read from the agreement sheet (spot checks against "MAS Remote Price List")
const W = (k, n, p) => { const s = L.services(k)[svc(k, n, p)]; return [s.wholesale, s.retail]; };
assert.deepEqual(W('progressive', 'OE Post Scan'), [81, 135]);
assert.deepEqual(W('progressive', 'ADAS Level 1'), [57, 95]);
assert.deepEqual(W('progressive', 'ADAS Level 3 (A)'), [240, 400]);
assert.deepEqual(W('progressive', 'Programming Service Fee'), [135, 225]);
assert.deepEqual(W('statefarm', 'ADAS Level 1 (2nd)'), [90, 150]);
assert.deepEqual(W('geico', 'Seat Weight Service'), [70, 125]);
assert.deepEqual(W('standard', 'ADAS Level 2'), [150, 250]);
assert.deepEqual(W('thirdparty', 'ADAS Level 1'), [157.5, 225]);
assert.deepEqual(W('enterprise', 'OE Post Scan'), [51.75, 69]);
assert.deepEqual(W('csaa', 'ADAS Level 1 - Euro'), [180, 300]);
assert.deepEqual(W('glassamerica', 'Static and Dynamic'), [192.5, 385]);
assert.deepEqual(R.pilotStates, ['MI', 'IA', 'GA', 'CO']);

// 2. Which agreement applies
for (const st of ['MI', 'IA', 'GA', 'CO', 'ga', ' co ']) { const a = L.agreementFor('Progressive', st); assert.equal(a.key, 'progressive', st); assert(a.pilot); }
for (const st of ['WI', 'NY', 'FL', 'OH']) assert.equal(L.agreementFor('Progressive', st).key, 'standard', st);
assert(L.agreementFor('Progressive', '').needState); assert.equal(L.agreementFor('Progressive', '').key, 'standard');
assert.equal(L.agreementFor('GEICO', 'MI').key, 'geico');
assert.equal(L.agreementFor('State Farm', 'GA').key, 'statefarm');           // pilot states only change Progressive
assert.equal(L.agreementFor('American Family Auto Insurance').key, 'amfam');
assert.equal(L.agreementFor('USAA').key, 'standard'); assert.equal(L.agreementFor('Liberty Mutual').key, 'standard'); assert.equal(L.agreementFor('Other').key, 'standard');
assert.equal(L.agreementFor('agreement:glassamerica').key, 'glassamerica');

// 3. The agreement's own list price always gives its wholesale price
let n = 0;
for (const [k, a] of Object.entries(R.agreements)) a.services.forEach((s, i) => {
  if (s.covered === false) return;
  assert.equal(L.calc({ key: k, lines: [{ svc: i, list: s.retail }] }).totalCost, s.wholesale, k + ' ' + s.name); n++;
});
assert(n > 250, 'only ' + n + ' services checked');

// 4. Other list prices scale by wholesale / retail
assert.equal(cost('geico', 'Seat Weight Service', 125), 70);     // Geico SWS: $70 on $125 (the sheet's 30% column disagrees; OPUS bills $70)
assert.equal(cost('geico', 'Steering Angle Service', 105), 70);
assert.equal(cost('statefarm', 'ADAS Level 1', 250), 150);
assert.equal(cost('standard', 'OE Post Scan', 125, 'Domestic'), 87.5);
assert.equal(cost('progressive', 'OE Post Scan', 135, 'Domestic'), 81);
assert.equal(cost('enterprise', 'OE Post Scan', 100, 'Domestic'), 75);
assert.equal(cost('standard', 'Code Clearing', 0), 0);

// 5. Totals: several services, OE license passed through, uncovered services left out
const r = L.calc({ key: 'progressive', oe: '15', lines: [{ svc: svc('progressive', 'OE Post Scan', 'Domestic'), list: 135 }, { svc: svc('progressive', 'Steering Angle Service'), list: 95 }, { svc: svc('progressive', 'ADAS Level 2'), list: 225 }] });
assert.deepEqual([r.servicesList, r.servicesCost, r.oe, r.totalList, r.totalCost], [455, 282.5, 15, 470, 297.5]);
const u = L.calc({ key: 'enterprise', lines: [{ svc: svc('enterprise', 'ADAS Level 2'), list: 250 }, { svc: svc('enterprise', 'OE Post Scan', 'Domestic'), list: 69 }] });
assert.equal(u.skipped, 1); assert.equal(u.totalCost, 51.75); assert.equal(u.lines[0].covered, false);
assert.equal(L.calc({ key: 'standard', lines: [{ svc: 0, list: 'abc' }] }).totalCost, 0);

// 6. Moving a service between agreements keeps the same service
assert.equal(L.services('progressive')[L.matchService('progressive', L.services('statefarm')[svc('statefarm', 'ADAS Level 2 (2nd)')])].name, 'ADAS Level 2 (2nd)');

// 7. Server include: managers only by default
const g = { console, HtmlService: { createHtmlOutputFromFile: f => ({ getContent: () => '<' + f + '>' }) } };
vm.createContext(g); vm.runInContext(fs.readFileSync('../apps-script/MM_ListCost.gs', 'utf8').replace(/^const /gm, 'var '), g);
g.mmWebViewer_ = () => ({ manager: false }); assert.equal(g.mmListCostPanel(), '<MM_ListCostRates><MM_ListCostPanel>');   // everyone (MANAGERS_ONLY false)
g.MM_LISTCOST.MANAGERS_ONLY = true; assert.equal(g.mmListCostPanel(), ''); g.MM_LISTCOST.MANAGERS_ONLY = false;
g.mmWebViewer_ = () => ({ manager: true }); assert.equal(g.mmListCostPanel(), '<MM_ListCostRates><MM_ListCostPanel>');
g.MM_LISTCOST.MANAGERS_ONLY = true; g.mmWebViewer_ = () => { throw new Error('x'); }; g.console = { error() {} }; assert.equal(g.mmListCostPanel(), '');
console.log('list cost tests pass (' + n + ' agreement prices checked)');

// Optional: compare with what OPUS charged, per service line
const csvPath = process.argv[2];
if (csvPath) {
  const lines = fs.readFileSync(csvPath, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean);
  const parse = s => { const o = []; let cur = '', q = false; for (const ch of s) { if (ch === '"') q = !q; else if (ch === ',' && !q) { o.push(cur); cur = ''; } else cur += ch; } o.push(cur); return o; };
  const head = parse(lines[0]), ix = k => head.indexOf(k);
  const tally = {};
  for (const ln of lines.slice(1)) {
    const c = parse(ln), sv = c[ix('Services')].split(','), lp = c[ix('List')].split(','), cp = c[ix('Cost')].split(',');
    const a = L.agreementFor(c[ix('InsuranceProvider')], c[ix('State')]);
    const group = c[ix('InsuranceProvider')] === 'Progressive' ? (a.pilot ? 'Progressive (pilot state)' : 'Progressive (other states)') : a.label;
    sv.forEach((s, i) => {
      const list = Number(lp[i]), opus = Number(cp[i]); if (!(list >= 1)) return;
      const t = tally[group] = tally[group] || { lines: 0, same: 0, unmatched: 0, diff: 0, ex: {} };
      t.lines++;
      const cand = L.services(a.key).map((x, j) => [x, j]).filter(([x]) => x.sku === s.trim() && x.covered !== false);
      if (!cand.length) { t.unmatched++; return; }
      const best = cand.find(([x]) => x.retail === list) || cand[0];
      const mine = L.calc({ key: a.key, lines: [{ svc: best[1], list }] }).totalCost;
      if (Math.abs(mine - opus) < 0.01) t.same++; else { t.diff += mine - opus; const k = s.trim() + ' list ' + list + ': OPUS ' + opus + ' vs agreement ' + mine; t.ex[k] = (t.ex[k] || 0) + 1; }
    });
  }
  for (const [g2, t] of Object.entries(tally).sort((a, b) => b[1].lines - a[1].lines)) {
    console.log(g2 + ': ' + t.same + '/' + (t.lines - t.unmatched) + ' lines match' + (t.unmatched ? ', ' + t.unmatched + ' SKUs not in sheet' : '') + (t.diff ? ', agreement minus OPUS = ' + t.diff.toFixed(2) : ''));
    Object.entries(t.ex).sort((a, b) => b[1] - a[1]).slice(0, 4).forEach(([k, v]) => console.log('    ' + v + ' x ' + k));
  }
}
