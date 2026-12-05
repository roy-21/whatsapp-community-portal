/**
 * Setup.gs
 * One-time initialization and configuration helpers to be run from the Google Apps Script Editor.
 * Developed & Managed by SOJIB ROY
 */

/**
 * Initializes the Spreadsheet, Drive private folder, and Script Properties.
 * Usage from GAS Editor:
 *   1. Run initializePortal() directly, OR create a quick wrapper passing your desired passcode/IDs.
 *   2. Check View -> Logs (or Execution Log) for the Spreadsheet URL, Drive Folder URL, and Admin setup status.
 */
function initializePortal(options) {
  const opts = options || {};

  // 1. Spreadsheet Setup
  let ssId = opts.spreadsheetId || getScriptProp(PROP_KEYS.SPREADSHEET_ID, '');
  let ss;
  if (ssId) {
    ss = SpreadsheetApp.openById(ssId);
  } else {
    ss = SpreadsheetApp.create('WhatsApp Community Membership Database');
    ssId = ss.getId();
    // Rename default Sheet1 if empty
    const firstSheet = ss.getSheets()[0];
    if (firstSheet && firstSheet.getName() === 'Sheet1' && firstSheet.getLastRow() === 0) {
      firstSheet.setName(PORTAL_CONFIG.SHEET_REGISTRATIONS);
    }
  }
  setScriptProp(PROP_KEYS.SPREADSHEET_ID, ssId);

  const regSheet = ensureSheetWithHeaders(ss, PORTAL_CONFIG.SHEET_REGISTRATIONS, REGISTRATION_HEADERS);
  ensureSheetWithHeaders(ss, PORTAL_CONFIG.SHEET_AUDIT_LOGS, AUDIT_LOG_HEADERS);

  // Set plain text format on WhatsApp & ID columns for existing/future rows
  regSheet.getRange('A:A').setNumberFormat('@');
  regSheet.getRange('J:L').setNumberFormat('@');

  // 2. Private Google Drive Root Folder Setup
  let folderId = opts.driveFolderId || getScriptProp(PROP_KEYS.DRIVE_FOLDER_ID, '');
  let rootFolder;
  if (folderId) {
    rootFolder = DriveApp.getFolderById(folderId);
  } else {
    rootFolder = DriveApp.createFolder(PORTAL_CONFIG.ROOT_DRIVE_FOLDER_NAME);
    folderId = rootFolder.getId();
  }
  try {
    rootFolder.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE);
  } catch (e) {}
  setScriptProp(PROP_KEYS.DRIVE_FOLDER_ID, folderId);

  // 3. Admin Passcode Setup (never hardcoded!)
  if (opts.adminPasscode) {
    setAdminPasscode(opts.adminPasscode);
  } else if (!getScriptProp(PROP_KEYS.ADMIN_PASS_HASH, '')) {
    const generatedPasscode = 'Admin-' + Utilities.getUuid().slice(0, 12);
    setAdminPasscode(generatedPasscode);
    Logger.log('GENERATED INITIAL ADMIN PASSCODE (save and change via setAdminPasscode): ' + generatedPasscode);
  }

  // 4. Optional Privacy Contact Email
  if (opts.privacyContactEmail) {
    setScriptProp(PROP_KEYS.PRIVACY_CONTACT_EMAIL, sanitizeText(opts.privacyContactEmail, 254));
  } else if (!getScriptProp(PROP_KEYS.PRIVACY_CONTACT_EMAIL, '')) {
    const ownerEmail = Session.getEffectiveUser().getEmail() || '';
    if (ownerEmail) {
      setScriptProp(PROP_KEYS.PRIVACY_CONTACT_EMAIL, ownerEmail);
    }
  }

  Logger.log('=== PORTAL INITIALIZATION COMPLETE ===');
  Logger.log('Spreadsheet URL: ' + ss.getUrl());
  Logger.log('Spreadsheet ID: ' + ssId);
  Logger.log('Private Drive Folder URL: ' + rootFolder.getUrl());
  Logger.log('Private Drive Folder ID: ' + folderId);

  return {
    spreadsheetId: ssId,
    spreadsheetUrl: ss.getUrl(),
    driveFolderId: folderId,
    driveFolderUrl: rootFolder.getUrl()
  };
}

/**
 * Sets or rotates the Administrator Passcode in Script Properties using a fresh random salt + SHA-256.
 * Run from GAS editor or via a temporary setup call: setAdminPasscode('YourStrongPasscode!2026')
 */
function setAdminPasscode(newPasscode) {
  const pass = String(newPasscode || '').trim();
  if (pass.length < 8) {
    throw new Error('Admin passcode must be at least 8 characters long.');
  }
  const salt = Utilities.getUuid().replace(/-/g, '');
  const hash = computeSaltedSha256Hex(salt, pass);
  setScriptProp(PROP_KEYS.ADMIN_PASS_SALT, salt);
  setScriptProp(PROP_KEYS.ADMIN_PASS_HASH, hash);
  Logger.log('Admin passcode hash updated successfully.');
}

/**
 * Optionally sets comma-separated Google account emails allowed to use SSO admin access.
 */
function setAdminEmails(commaSeparatedEmails) {
  setScriptProp(PROP_KEYS.ADMIN_EMAILS, String(commaSeparatedEmails || '').trim());
  Logger.log('Admin email allowlist updated.');
}

/**
 * Verifies that all required resources and properties are reachable.
 */
function verifySetup() {
  const ss = getPortalSpreadsheet();
  const folder = getPrivateRootFolder();
  const hasPassHash = Boolean(getScriptProp(PROP_KEYS.ADMIN_PASS_HASH, ''));
  const summary = {
    spreadsheetName: ss.getName(),
    registrationsCount: Math.max(0, getRegistrationsSheet().getLastRow() - 1),
    driveFolderName: folder.getName(),
    driveSharingAccess: String(folder.getSharingAccess()),
    adminPasscodeConfigured: hasPassHash
  };
  Logger.log(JSON.stringify(summary, null, 2));
  return summary;
}

