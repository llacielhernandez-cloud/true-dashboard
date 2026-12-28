/**
 * MM_Config.gs
 * Every file ID and setting the Management Master code needs, in one place.
 *
 * The environment is picked automatically from the spreadsheet the script is
 * bound to. If it is the TEST Master, every ID below points at the TEST copies,
 * so nothing a test run does can reach production.
 * If the spreadsheet is neither, the code refuses to run.
 */
 
const MM_ENVIRONMENTS = {
  PRODUCTION: {
    name: 'PRODUCTION',
    masterId: '1_aeTsV8yyKC6e1xjzyWt5ukvm1nrL6gStenSW2sipq8',
    archives: {
      2025: '1UnnA9OQeJK4x5E7Ds3YTlCSD95qBFb2YLzK3UYjgu0U',
      2026: '1UeqeFpso2AarvO4yRuIt1ASA0gwiG14ZlpKXnm12P-4'
    },
    hiveTemplateId: '1gDzNzkFOdiOgFBHWRulXiIZmNgfpV-CibguD4azoKd8',
    csvFolderId: '1hf41TkVG0rzLHgHLQE-VG0XB2s5kyTHQ',
    // In production every technician's Hive sheet ID comes from the
    // Technician Directory (column F). No override.
    hiveSheetOverrides: null
  },
  TEST: {
    name: 'TEST',
    masterId: '15jZ9h16YtrQYb71BGlxKfPnwA1j8_2E9_zQa2QMDWGo',
    archives: {
      2025: '1dECQpIK-CMO2jfQKYBkZxdmyCmJ8I1jj6nTAuiWdhfA',
      2026: '1huIOqX4I_1izgMy8DWAYSq0_9OhbacBwbYw7VDdwEL8'
    },
    hiveTemplateId: '1tj3-2T6mBMoiKrnxygjrfu43dK1pZ5WyQBwP9ODep0w',
    // Reading the production CSV folder is safe: the importer never writes to it.
    csvFolderId: '1hf41TkVG0rzLHgHLQE-VG0XB2s5kyTHQ',
    // In TEST, Hive sync may ONLY write to these sheets. Every other
    // technician is skipped, even though the copied Directory still lists
    // their production sheet IDs.
    hiveSheetOverrides: {
      'andrew.plzak': '1DOM9Z5_bVPjcQWFXGKQFPrwYwXlT8TEiAsdrrm2R5Tc'
    }
  }
};
 
const MM = {
  SHEETS: {
    RAW: 'Raw Data',
    LOG: 'Import Log',
    DIRECTORY: 'Technician Directory',
    ALIASES: 'Username Aliases',
    SETTINGS: 'Settings'
  },
  RAW_HEADER_ROW: 3,
  RAW_FIRST_DATA_ROW: 4,
  ARCHIVE_TAB: 'Sessions',
  TIMEZONE: 'America/New_York',
  WEEK_START: 'MONDAY',
 
  // OPUS KPI rules, reconstructed from the 11-4-26 report (1,384 of 1,386 matched).
  KPI: {
    NOT_BILLABLE: 0.5,
    OPEN_SESSION: 0.5,
    ADAS_POINTS: 1.0,      // per unit of ADASLevel1 + ADASLevel2 + ADASLevel3
    ADDON_POINTS: 0.5,     // per SWS, SAS, All Sensor Learn, Diagfee flag
    // SWS_SAS is the legacy 2025 column that held SWS/SAS as one flag.
    ADDON_FIELDS: ['SWS', 'SAS', 'All Sensor Learn', 'Diagfee', 'SWS_SAS'],
    // Programming is worth 1.0 like ADAS (seen once, 10/19/2026, and it matched).
    ADAS_FIELDS: ['ADASLevel1', 'ADASLevel2', 'ADASLevel3', 'Programming'],
    UNKNOWN_MAKE_WEIGHT: 1.0,
    MAKE_WEIGHTS: {
      'HONDA': 1.33, 'ACURA': 1.30,
      'NISSAN': 1.07, 'INFINITI': 1.07,
      'SUBARU': 1.17,
      'BMW': 1.87, 'MINI': 1.90,
      'VOLVO': 1.37,
      'CADILLAC': 1.00,
      'MERCEDES-BENZ': 1.23, 'MERCEDES': 1.23,
      'CHEVROLET': 1.10, 'BUICK': 1.10, 'GMC': 1.10,
      'FORD': 1.20, 'LINCOLN': 1.20,
      'TOYOTA': 1.30, 'LEXUS': 1.30,
      'JEEP': 1.00, 'RAM': 1.00, 'DODGE': 1.00, 'CHRYSLER': 1.00,
      'HYUNDAI': 1.00, 'KIA': 1.00, 'GENESIS': 1.00,
      'VOLKSWAGEN': 1.20, 'VW': 1.20, 'AUDI': 1.20, 'MITSUBISHI': 1.20,
      'MAZDA': 1.10,
      'JAGUAR': 1.50, 'LAND ROVER': 1.50,
      // Seen in Jul-Nov 2026 OPUS data:
      'ALFA ROMEO': 0.93, 'FIAT': 1.00, 'HUMMER': 1.10,
      'PORSCHE': 0.50, 'TESLA': 0.50, 'MERCURY': 0.50, 'PONTIAC': 0.50
    },
    // OPUS changed these weights on 10/1/2026. Sessions dated before then
    // (and the 2025 estimates) use the older value.
    // OPUS sent no KPI for these years, so the formula is always used for them.
    ESTIMATED_YEARS: ['2025'],
    WEIGHT_CHANGES: [
      { before: '2026-10-01', weights: { 'RAM': 0.83, 'CADILLAC': 1.07 } }
    ]
  },
 
  // Must match Raw Data row 3, columns A:AW (49 OPUS columns) + 3 legacy columns.
  OPUS_HEADERS: [
    'SessionID', 'TicketID', 'InsuranceProvider', 'ProductionNumber',
    'VehicleYear', 'VehicleMake', 'VehicleModel', 'VIN', 'SoftwareType',
    'WindowsLogin', 'Office', 'Date', 'StartTime', 'ClaimTime', 'EndTime',
    'TechnicianRecomendationsNoteID', 'Closed_Invoiced',
    'Closed_NotBillable', 'Issues', 'OverrideReason', 'Description',
    'InvoiceSent', 'AppointmentType', 'PreOrPost', 'SerialNumber',
    'ShopName', 'Distributor', 'DriveSafeScanInfoRecord', 'Services',
    'List', 'Cost', 'OE License', 'Success', 'OEScan', 'SWS', 'SAS',
    'All Sensor Learn', 'Programming', 'Diagfee', 'ADASLevel1',
    'ADASLevel2', 'ADASLevel3', 'Total Time', 'Response Time',
    'Service Time', 'Make Type', 'Invoice List Price',
    'Invoice Cost Price', 'KPI'
  ],
  LEGACY_HEADERS: ['Flash', 'Initialization', 'SWS_SAS'],
 
  HIVE: {
    TAB: 'OPUS Sessions',
    START_DATE: '2025-01-01',       // sessions before this date are not sent to Hive sheets
    TIME_BUDGET_MS: 4.5 * 60 * 1000,
    HEADERS: [
      'SessionID', 'Date', 'Year', 'Month', 'Week Start', 'VehicleYear',
      'VehicleMake', 'VehicleModel', 'PreOrPost', 'AppointmentType', 'Services',
      'ADASLevel1', 'ADASLevel2', 'ADASLevel3', 'KPI', 'Total Time',
      'Response Time', 'Service Time', 'Invoice List Price', 'Closed_Invoiced',
      'Closed_NotBillable', 'Billing Status', 'WindowsLogin', 'Source Archive',
      // Added Nov 2026 for the KPI breakdown (columns Y-AC). SWS also counts the legacy 2025 SWS_SAS flag.
      'SWS', 'SAS', 'All Sensor Learn', 'Diagnostic Assist', 'Programming'
    ],
    BASE_COLUMNS: 24   // sheets created before Nov 2026 have only the first 24 columns
  },
 
  // Vehicle Make Share block on the dashboards (Nov 2026). Groups are shown in this order;
  // any make not listed falls under "Other". Makes are matched in upper case.
  MAKE_SHARE: {
    TAB: 'Team Totals',          // hidden tab in each Hive sheet: all-technician counts per day (make groups, team KPI)
    MAX_TECHS: 80,               // technician columns the dashboard formulas read (Team Totals columns T onwards)
    // What counts as "available": 'ALL' = every imported session of that make,
    // 'DIRECTORY' = only sessions by Technician Directory techs, 'INVOICED' = invoiced sessions only
    // (the technician's own count then also uses invoiced sessions only).
    COUNT: 'ALL',
    GROUPS: [
      { name: 'General Motors', makes: ['CHEVROLET', 'GMC', 'BUICK', 'CADILLAC', 'HUMMER', 'PONTIAC', 'SATURN', 'OLDSMOBILE'] },
      { name: 'Ford / Lincoln', makes: ['FORD', 'LINCOLN', 'MERCURY'] },
      { name: 'Stellantis', makes: ['JEEP', 'RAM', 'DODGE', 'CHRYSLER', 'FIAT', 'ALFA ROMEO', 'MASERATI'] },
      { name: 'Toyota / Lexus', makes: ['TOYOTA', 'LEXUS', 'SCION'] },
      { name: 'Honda / Acura', makes: ['HONDA', 'ACURA'] },
      { name: 'Nissan / Infiniti', makes: ['NISSAN', 'INFINITI'] },
      { name: 'Hyundai / Kia / Genesis', makes: ['HYUNDAI', 'KIA', 'GENESIS'] },
      { name: 'Subaru', makes: ['SUBARU'] },
      { name: 'Mazda', makes: ['MAZDA'] },
      { name: 'Mitsubishi', makes: ['MITSUBISHI'] },
      { name: 'VW / Audi', makes: ['VOLKSWAGEN', 'VW', 'AUDI', 'PORSCHE', 'BENTLEY', 'LAMBORGHINI'] },
      { name: 'BMW / Mini', makes: ['BMW', 'MINI', 'ROLLS-ROYCE'] },
      { name: 'Mercedes-Benz', makes: ['MERCEDES-BENZ', 'MERCEDES', 'SMART'] },
      { name: 'Volvo', makes: ['VOLVO', 'POLESTAR'] },
      { name: 'Jaguar / Land Rover', makes: ['JAGUAR', 'LAND ROVER'] }
    ],
    OTHER: 'Other'
  },
 
  PROPS: {
    MM_TOTALS_PENDING: 'MM_MAKE_TOTALS_PENDING',
    MM_TOTALS_QUEUED_AT: 'MM_MAKE_TOTALS_QUEUED_AT',
    CSV_FOLDER: 'VEHICLE_MIX_CSV_FOLDER_ID',
    HIVE_PENDING: 'HIVE_SYNC_PENDING',
    HIVE_CURSOR: 'HIVE_CSV_SYNC_CURSOR',
    HIVE_RESTART: 'HIVE_CSV_SYNC_RESTART',
    HIVE_FAILURES: 'HIVE_CSV_SYNC_FAILURES',
    LAST_IMPORT_FILE: 'MM_LAST_IMPORT_FILE_ID',
    MM_HIVE_QUEUE: 'MM_HIVE_QUEUE',
    MM_HIVE_FAILURES: 'MM_HIVE_FAILURES'
  }
};
 
MM.MASTER_HEADERS = MM.OPUS_HEADERS.concat(MM.LEGACY_HEADERS);
// An OPUS CSV must have these columns (by name, any order). Other known columns may be
// missing (older exports), and unknown extra columns are skipped and noted in the Import Log.
MM.REQUIRED_CSV_HEADERS = ['SessionID', 'WindowsLogin', 'Date', 'VehicleMake', 'Services',
  'Closed_Invoiced', 'Closed_NotBillable'];
 
/** Returns the environment for the bound spreadsheet, or throws. */
function mmEnv() {
  const id = SpreadsheetApp.getActiveSpreadsheet().getId();
  for (const key in MM_ENVIRONMENTS) {
    if (MM_ENVIRONMENTS[key].masterId === id) return MM_ENVIRONMENTS[key];
  }
  throw new Error(
    'MM_Config: this spreadsheet (' + id + ') is neither the TEST nor the ' +
    'PRODUCTION Management Master. Refusing to run.'
  );
}
 
function mmIsTest() {
  return mmEnv().name === 'TEST';
}
 
/** Archive spreadsheet ID for a year, or throws if the year has no archive yet. */
function mmArchiveId(year) {
  // Archives created automatically for a new year are saved as a script property.
  const id = PropertiesService.getScriptProperties()
      .getProperty('MM_ARCHIVE_ID_' + mmEnv().name + '_' + year) ||
    mmEnv().archives[year];
  if (!id) {
    throw new Error('No OPUS archive is configured for ' + year +
      '. Create it and add its ID to MM_Config.gs.');
  }
  return id;
}
 
/**
 * The Hive sheet a technician's data may be written to, or null if it must
 * be skipped. In TEST only the override list is allowed.
 */
function mmHiveSheetIdFor(username, directorySheetId) {
  const env = mmEnv();
  const key = String(username || '').trim().toLowerCase();
  if (env.hiveSheetOverrides) {
    return env.hiveSheetOverrides[key] || null;
  }
  return directorySheetId || null;
}
 
/** Shows which environment the script is bound to. Safe to run anywhere. */
function mmShowEnvironment() {
  const env = mmEnv();
  const msg = 'Environment: ' + env.name +
    '\nArchives: ' + Object.keys(env.archives).join(', ') +
    '\nHive writes limited to: ' +
    (env.hiveSheetOverrides ? Object.keys(env.hiveSheetOverrides).join(', ') : 'Technician Directory');
  try { SpreadsheetApp.getUi().alert(msg); } catch (e) { Logger.log(msg); }
  return env.name;
}
 