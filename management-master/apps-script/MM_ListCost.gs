/**
 * MM_ListCost.gs — serves the List Cost Calculator side panel on the website.
 *
 * MM_Index.html pulls it in with one line, just above the MM_App include:
 *     <?!= mmListCostPanel() ?>
 * The panel (MM_ListCostPanel.html) adds its own "List Cost Calculator" link at the bottom of the
 * side menu. The rate table (MM_ListCostRates.html) is built from the Pricing agreement workbook
 * by management-master/list-cost/build_rates.py.
 *
 * Who sees it: everyone who can open the site (person's choice, 30 Dec 2026). It was managers only by default (the same people who see revenue: the deploying
 * account plus MM_WEB_MANAGERS), so agreement prices never reach other browsers.
 * Set MM_LISTCOST.MANAGERS_ONLY to false to show it to everyone who can open the site.
 */
const MM_LISTCOST = {
  MANAGERS_ONLY: false
};

/** Returns the panel's HTML for this viewer, or '' when they may not see it. */
function mmListCostPanel() {
  try {
    if (MM_LISTCOST.MANAGERS_ONLY && !mmWebViewer_().manager) return '';
    return HtmlService.createHtmlOutputFromFile('MM_ListCostRates').getContent() +
           HtmlService.createHtmlOutputFromFile('MM_ListCostPanel').getContent();
  } catch (e) {
    // Never break the website over the calculator.
    console.error('mmListCostPanel: ' + (e && e.stack || e));
    return '';
  }
}
