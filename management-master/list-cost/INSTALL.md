# List Cost Calculator: install in the live website

Adds a **List Cost Calculator** link under a new "Tools" heading at the bottom of the website's side menu.
It opens a panel where you pick the insurance company (and the shop state for Progressive), pick the
services, and enter the list price. It shows the cost under the pricing agreement.

Nothing on the server changes except one new function, and the calculator reads and writes no sheet.

## Steps (production Apps Script, Management Master)

1. Make a copy of the live **MM_Index.html** first (paste it in a text file), so you can undo.
2. Add three new files with **+ (Add a file)**, names exactly as shown, and paste in the contents from this folder:
   - Script: `MM_ListCost` -> `apps-script/MM_ListCost.gs`
   - HTML: `MM_ListCostPanel` -> `apps-script/MM_ListCostPanel.html` (Apps Script will not allow an HTML file with the same name as MM_ListCost.gs)
   - HTML: `MM_ListCostRates` -> `apps-script/MM_ListCostRates.html`
3. In **MM_Index.html**, add this one line directly above the line `<?!= mmInclude('MM_App') ?>`:
   ```
   <?!= mmListCostPanel() ?>
   ```
4. Save, then **Deploy > Manage deployments > edit > Version: New version > Deploy**.
   (Without a new version the /exec link keeps serving the old page.)
5. Open the website. "List Cost Calculator" is at the bottom of the side menu.

## Undo
Remove the line from step 3 and deploy a new version. The three files can stay or be deleted.

## Who sees it
Everyone who can open the site (the person chose this on 30 Dec 2026). It used to be managers only: the deploying account and the emails in `MM_WEB_MANAGERS`
(the same people who see revenue). For anyone else the panel is not sent to their browser at all.
To limit it to managers again, set `MANAGERS_ONLY: true` in `MM_ListCost.gs` and deploy a new version.

## How it calculates
- Cost of a service = list price x (agreement wholesale / agreement retail) for that service.
  Entering the agreement's own list price gives exactly the agreement's wholesale price.
- OEM license fees are passed through: added to list and cost with no discount (as OPUS does).
- Agreement used: State Farm, Geico, American Family, Allstate, Travelers, Farmers, Erie, Alfa,
  Enterprise and CSAA use their own columns. **Progressive** uses its pilot pricing only when the shop
  state is **MI, IA, GA or CO**, and Standard pricing anywhere else. Every other insurer (USAA,
  Liberty Mutual, "Other"...) uses Standard pricing (the "Standard - Gerber" column, which is what
  OPUS charges them). Standard (Gerber), Third Party Standard and Glass America can also be picked directly.

## When the agreement changes
Download the "Remote Services Price Table - Insurer Pricing" sheet as .xlsx, then:
```
python3 -I list-cost/build_rates.py pricing.xlsx --html > apps-script/MM_ListCostRates.html
```
and paste the new `MM_ListCostRates.html` into the script project (then deploy a new version).
The script stops with an error if the sheet's column layout has moved.

## Tests
```
cd tests && node test_listcost.js [optional OPUS report .csv]
```
With a CSV it also prints how OPUS's charged cost compares with the agreement, per insurer.
