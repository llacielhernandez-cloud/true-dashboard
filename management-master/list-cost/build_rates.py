"""Builds the list-cost rate table from the Pricing agreement workbook.

Usage:  python3 -I build_rates.py <pricing.xlsx> > rates.json
        python3 -I build_rates.py <pricing.xlsx> --html > ../apps-script/MM_ListCostRates.html
The workbook is "Remote Services Price Table - Insurer Pricing" (Drive folder "Pricing agreement"),
exported as .xlsx. Reads tab "MAS Remote Price List": the insurer blocks in rows 3-32 and the CSAA
block in rows 45-72. Glass America has its own service list in columns BO-BR.
"""
import json, sys, openpyxl
from openpyxl.utils import column_index_from_string as ci

PILOT_STATES = ['MI', 'IA', 'GA', 'CO']   # tab "Progressive *Pilot States ONLY*": Michigan, Iowa, Georgia, Colorado

# key, label, first column (Wholesale), header text expected in row 1
BLOCKS = [
    ('standard',   'Standard',               'J',  'Standard - Gerber'),
    ('thirdparty', 'Third Party Standard',   'E',  'Third Party Standard Pricing'),
    ('statefarm',  'State Farm',             'O',  'State Farm'),
    ('geico',      'Geico',                  'T',  'Geico'),
    ('amfam',      'American Family',        'Y',  'American Family'),
    ('allstate',   'Allstate',               'AD', 'Allstate'),
    ('travelers',  'Travelers',              'AI', 'Travelers'),
    ('farmers',    'Farmers',                'AN', 'Farmers'),
    ('erie',       'Erie',                   'AS', 'Erie'),
    ('alfa',       'Alfa',                   'AX', 'Alfa'),
    ('progressive','Progressive (pilot states)', 'BC', 'Progressive *Pilot States ONLY*'),
    ('enterprise', 'Enterprise',             'BH', 'Enterprise'),
]

def num(v):
    if isinstance(v, (int, float)): return float(v)
    return None

def main(path):
    ws = openpyxl.load_workbook(path, data_only=True)['MAS Remote Price List']
    cell = lambda col, row: ws.cell(row=row, column=ci(col) if isinstance(col, str) else col).value
    out = {'source': 'Remote Services Price Table - Insurer Pricing / MAS Remote Price List',
           'pilotStates': PILOT_STATES, 'agreements': {}}
    for key, label, col, head in BLOCKS:
        c0 = ci(col)
        got = str(cell(c0, 1) or '').strip()
        if got != head: raise SystemExit('Layout changed: expected %r above %s1, found %r' % (head, col, got))
        services, notes = [], []
        for r in range(3, 33):
            name, sku = cell('B', r), cell('C', r)
            if not name: continue
            w, rt, note = num(cell(c0, r)), num(cell(c0 + 1, r)), cell(c0 + 3, r)
            s = {'name': str(name).strip(), 'sku': str(sku).strip()}
            if w is not None and rt is not None: s['wholesale'], s['retail'] = w, rt
            else: s['covered'] = False
            if isinstance(note, str) and ('*' in note or 'License' in note): s['note'] = note.strip().lstrip('*').strip()
            services.append(s)
        out['agreements'][key] = {'label': label, 'services': services}
    # notes written in the sheet
    out['agreements']['geico']['notes'] = ['SWS included with OEM post-scan (agreement note).']
    out['agreements']['enterprise']['notes'] = ['Enterprise does not approve any services outside of post scanning.']
    # CSAA block
    cs = []
    for r in range(45, 73):
        name, sku, w, rt = cell('B', r), cell('C', r), num(cell('E', r)), num(cell('F', r))
        if name and w is not None and rt is not None:
            cs.append({'name': str(name).strip(), 'sku': str(sku).strip(), 'wholesale': w, 'retail': rt})
    out['agreements']['csaa'] = {'label': 'CSAA', 'services': cs}
    # Glass America
    ga = []
    for r in range(3, 10):
        t, w, rt = cell('BO', r), num(cell('BP', r)), num(cell('BQ', r))
        if t and w is not None: ga.append({'name': str(t).strip().title().replace('And', 'and'), 'sku': 'GA-' + str(t).strip(), 'wholesale': w, 'retail': rt})
    ga.append({'name': 'OE Scan', 'sku': 'GA-OE Scan', 'wholesale': 0.0, 'retail': 0.0, 'note': 'OE scans are included at $0'})
    out['agreements']['glassamerica'] = {'label': 'Glass America', 'services': ga}
    out['oeLicenseNote'] = 'OEM license fees are passed through at invoice (added to list and cost, no discount).'
    if len(sys.argv) > 2 and sys.argv[2] == '--html':
        sys.stdout.write('<script>\n/* MM_ListCostRates.html: built by management-master/list-cost/build_rates.py from the\n   Pricing agreement workbook. Rebuild it when the agreement changes; do not edit by hand. */\n'
                         'window.MM_LC_RATES = ' + json.dumps(out, separators=(',', ':')) + ';\n</script>\n')
    else:
        json.dump(out, sys.stdout, indent=1)

if __name__ == '__main__':
    main(sys.argv[1])
