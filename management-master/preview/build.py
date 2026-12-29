"""Builds preview.html: MM_Index.html with every mmInclude() inlined and a mock google.script.run
(sample data, fake names) in front of MM_App. Run from this folder: python3 build.py
Open preview.html (manager view) or preview.html?tech (non-manager view: no revenue)."""
import re, os
here = os.path.dirname(os.path.abspath(__file__)); src = os.path.join(here, '..', 'apps-script')
def inc(m):
    n = m.group(1)
    return (open(os.path.join(here, 'mock.js')).read() if n == 'MM_App' else '') + open(os.path.join(src, n + '.html')).read()
html = re.sub(r"<\?!= mmInclude\('(\w+)'\) \?>", inc, open(os.path.join(src, 'MM_Index.html')).read())
# List Cost Calculator panel (managers only on the live site; always shown in the preview)
html = html.replace("<?!= mmListCostPanel() ?>", open(os.path.join(src, 'MM_ListCostRates.html')).read() + open(os.path.join(src, 'MM_ListCostPanel.html')).read())
open(os.path.join(here, 'preview.html'), 'w').write(html)
print('wrote preview.html')
