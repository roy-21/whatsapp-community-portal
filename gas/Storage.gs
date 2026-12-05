/**
 * Storage.gs
 * Google Sheets database operations and private Google Drive document storage.
 * Developed & Managed by SOJIB ROY
 */

/**
 * Opens the configured Google Spreadsheet.
 */
function getPortalSpreadsheet() {
  const ssId = getScriptProp(PROP_KEYS.SPREADSHEET_ID, '');
  if (!ssId) {
    throw new Error('PORTAL_NOT_INITIALIZED: Missing PORTAL_SPREADSHEET_ID script property. Run initializePortal() first.');
  }
  return SpreadsheetApp.openById(ssId);
}

/**
 * Gets or creates a sheet tab and ensures header row exists.
 */
function ensureSheetWithHeaders(spreadsheet, sheetName, headers) {
  let sheet = spreadsheet.getSheetByName(sheetName);
  if (!sheet) {
    sheet = spreadsheet.insertSheet(sheetName);
  }
  if (sheet.getLastRow() === 0) {
    const headerRange = sheet.getRange(1, 1, 1, headers.length);
    headerRange.setValues([headers]);
    headerRange.setFontWeight('bold');
    headerRange.setBackground('#0F172A');
    headerRange.setFontColor('#FFFFFF');
    sheet.setFrozenRows(1);
  }
  return sheet;
}

/**
 * Gets the Registrations sheet.
 */
function getRegistrationsSheet() {
  const ss = getPortalSpreadsheet();
  return ensureSheetWithHeaders(ss, PORTAL_CONFIG.SHEET_REGISTRATIONS, REGISTRATION_HEADERS);
}

/**
 * Appends an entry to the AuditLogs sheet.
 */
function appendAuditLog(actor, action, registrationId, details) {
  try {
    const ss = getPortalSpreadsheet();
    const auditSheet = ensureSheetWithHeaders(ss, PORTAL_CONFIG.SHEET_AUDIT_LOGS, AUDIT_LOG_HEADERS);
    auditSheet.appendRow([
      new Date().toISOString(),
      sanitizeForSheetCell(sanitizeText(actor, 120)),
      sanitizeForSheetCell(sanitizeText(action, 60)),
      sanitizeForSheetCell(sanitizeText(registrationId, 40)),
      sanitizeForSheetCell(sanitizeText(details, 500))
    ]);
  } catch (e) {
    Logger.log('Audit log write warning: ' + e.message);
  }
}

/**
 * Gets the private root Google Drive folder and enforces restricted access.
 */
function getPrivateRootFolder() {
  const folderId = getScriptProp(PROP_KEYS.DRIVE_FOLDER_ID, '');
  if (!folderId) {
    throw new Error('PORTAL_NOT_INITIALIZED: Missing PORTAL_DRIVE_FOLDER_ID script property. Run initializePortal() first.');
  }
  const folder = DriveApp.getFolderById(folderId);
  try {
    folder.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE);
  } catch (e) {
    // Some Workspace policies restrict changing sharing if already private; ignore safely
  }
  return folder;
}

/**
 * Generates a unique Registration ID (e.g. WCM-2026-482917) guaranteed not to collide in sheet.
 */
function generateUniqueRegistrationId(existingIdsSet) {
  const year = Utilities.formatDate(new Date(), 'Asia/Dhaka', 'yyyy');
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (let attempt = 0; attempt < 25; attempt++) {
    let suffix = '';
    for (let i = 0; i < 6; i++) {
      suffix += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    const candidate = PORTAL_CONFIG.REG_ID_PREFIX + '-' + year + '-' + suffix;
    if (!existingIdsSet.has(candidate)) {
      return candidate;
    }
  }
  return PORTAL_CONFIG.REG_ID_PREFIX + '-' + year + '-' + Date.now().toString(36).toUpperCase();
}

/**
 * Checks if a normalized WhatsApp number already exists in the Registrations sheet.
 */
function isWhatsAppAlreadyRegistered(normalizedPhone) {
  const sheet = getRegistrationsSheet();
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return false;
  const colIndex = REGISTRATION_HEADERS.indexOf('Normalized WhatsApp') + 1;
  const values = sheet.getRange(2, colIndex, lastRow - 1, 1).getValues();
  for (let i = 0; i < values.length; i++) {
    const cellVal = String(values[i][0] || '').trim().replace(/^'/, '');
    if (cellVal === normalizedPhone) {
      return true;
    }
  }
  return false;
}

/**
 * Saves validated files to a private per-registration Drive subfolder.
 * Returns { subfolderId, fileIds: { profilePhoto, nidPassport, educationalCertificate, professionalId } }
 */
function storeDocumentsPrivately(regId, validatedFiles) {
  const fileKeys = Object.keys(validatedFiles || {});
  const result = {
    subfolderId: '',
    fileIds: {
      profilePhoto: '',
      nidPassport: '',
      educationalCertificate: '',
      professionalId: ''
    }
  };

  if (fileKeys.length === 0) {
    return result;
  }

  const rootFolder = getPrivateRootFolder();
  const subfolder = rootFolder.createFolder(regId);
  try {
    subfolder.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE);
  } catch (e) {}
  result.subfolderId = subfolder.getId();

  fileKeys.forEach(function (fieldKey) {
    const fileInfo = validatedFiles[fieldKey];
    const safeFileName = regId + '_' + fieldKey + '_' + fileInfo.fileName;
    const blob = Utilities.newBlob(fileInfo.bytes, fileInfo.mimeType, safeFileName);
    const createdFile = subfolder.createFile(blob);
    try {
      createdFile.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE);
    } catch (e) {}
    result.fileIds[fieldKey] = createdFile.getId();
  });

  return result;
}

/**
 * Saves a validated registration atomically using ScriptLock to prevent duplicate WhatsApp race conditions.
 */
function createRegistrationRecord(validatedData, validatedFiles) {
  const lock = LockService.getScriptLock();
  lock.waitLock(25000);

  let uploadedStorage = null;
  try {
    const sheet = getRegistrationsSheet();
    const lastRow = sheet.getLastRow();

    const existingIds = new Set();
    if (lastRow > 1) {
      const idAndPhoneRange = sheet.getRange(2, 1, lastRow - 1, 11).getValues();
      for (let i = 0; i < idAndPhoneRange.length; i++) {
        const existingId = String(idAndPhoneRange[i][0] || '').trim();
        const existingNormPhone = String(idAndPhoneRange[i][10] || '').trim().replace(/^'/, '');
        if (existingId) existingIds.add(existingId);
        if (existingNormPhone && existingNormPhone === validatedData.normalizedWhatsApp) {
          return {
            success: false,
            errorCode: 'DUPLICATE_WHATSAPP'
          };
        }
      }
    }

    const regId = generateUniqueRegistrationId(existingIds);
    const nowIso = new Date().toISOString();

    // Store documents privately in Google Drive
    uploadedStorage = storeDocumentsPrivately(regId, validatedFiles);

    const rowValues = [
      regId,                                                              // 0 Registration ID
      nowIso,                                                             // 1 Submitted At
      nowIso,                                                             // 2 Updated At
      'Pending',                                                          // 3 Status
      sanitizeForSheetCell(validatedData.fullName),                       // 4 Full Name
      sanitizeForSheetCell(validatedData.fatherName),                     // 5 Father Name
      sanitizeForSheetCell(validatedData.motherName),                     // 6 Mother Name
      sanitizeForSheetCell(validatedData.dateOfBirth),                    // 7 Date of Birth
      sanitizeForSheetCell(validatedData.gender),                         // 8 Gender
      "'" + validatedData.whatsappNumber,                                 // 9 WhatsApp Number (plain text)
      "'" + validatedData.normalizedWhatsApp,                             // 10 Normalized WhatsApp (plain text)
      validatedData.alternativeContact ? "'" + validatedData.alternativeContact : '', // 11 Alternative Contact
      sanitizeForSheetCell(validatedData.email),                          // 12 Email Address
      sanitizeForSheetCell(validatedData.nationality),                    // 13 Nationality
      sanitizeForSheetCell(validatedData.nidPassportInfo),                // 14 NID / Passport Info
      sanitizeForSheetCell(validatedData.presentAddress),                 // 15 Present Address
      sanitizeForSheetCell(validatedData.permanentAddress),               // 16 Permanent Address
      sanitizeForSheetCell(validatedData.district),                       // 17 District
      sanitizeForSheetCell(validatedData.upazilaThana),                   // 18 Upazila / Thana
      sanitizeForSheetCell(validatedData.division),                       // 19 Division
      sanitizeForSheetCell(validatedData.country),                        // 20 Country
      sanitizeForSheetCell(validatedData.highestEducationLevel),          // 21 Highest Education Level
      JSON.stringify(validatedData.educations || []),                     // 22 Education JSON
      sanitizeForSheetCell(validatedData.professionalStatus),             // 23 Professional Status
      sanitizeForSheetCell(validatedData.organization),                   // 24 Organization / Institution
      sanitizeForSheetCell(validatedData.designation),                    // 25 Designation
      sanitizeForSheetCell(validatedData.professionalField),              // 26 Professional Field
      sanitizeForSheetCell(validatedData.workplaceAddress),               // 27 Workplace Address
      sanitizeForSheetCell(validatedData.reasonToJoin),                   // 28 Reason to Join
      sanitizeForSheetCell(validatedData.areasOfInterest),                // 29 Areas of Interest
      sanitizeForSheetCell(validatedData.referredBy),                     // 30 Referred By
      sanitizeForSheetCell(validatedData.additionalComments),             // 31 Additional Comments
      'YES',                                                              // 32 Consent Given
      nowIso,                                                             // 33 Consent Timestamp
      uploadedStorage.subfolderId,                                        // 34 Drive Subfolder ID
      uploadedStorage.fileIds.profilePhoto,                               // 35 Profile Photo File ID
      uploadedStorage.fileIds.nidPassport,                                // 36 NID / Passport File ID
      uploadedStorage.fileIds.educationalCertificate,                     // 37 Educational Certificate File ID
      uploadedStorage.fileIds.professionalId,                             // 38 Professional ID File ID
      '',                                                                 // 39 Admin Notes
      '',                                                                 // 40 Reviewed By
      ''                                                                  // 41 Reviewed At
    ];

    const targetRow = sheet.getLastRow() + 1;
    const range = sheet.getRange(targetRow, 1, 1, REGISTRATION_HEADERS.length);
    range.setNumberFormat('@');
    range.setValues([rowValues]);

    appendAuditLog('APPLICANT', 'SUBMIT', regId, 'New registration submitted (' + validatedData.normalizedWhatsApp + ')');

    return {
      success: true,
      registrationId: regId,
      submittedAt: nowIso,
      status: 'Pending'
    };
  } catch (err) {
    // Clean up orphaned Drive folder if sheet write failed
    if (uploadedStorage && uploadedStorage.subfolderId) {
      try {
        DriveApp.getFolderById(uploadedStorage.subfolderId).setTrashed(true);
      } catch (cleanupErr) {}
    }
    throw err;
  } finally {
    lock.releaseLock();
  }
}

/**
 * Public status lookup requiring BOTH Registration ID and matching WhatsApp number.
 * Exposes only minimal non-sensitive verification status.
 */
function lookupPublicRegistrationStatus(regIdInput, whatsappInput) {
  const regId = sanitizeText(regIdInput, 40).toUpperCase();
  const phoneCheck = validateAndNormalizePhone(whatsappInput);

  if (!regId || !phoneCheck.valid) {
    return { found: false, errorCode: 'INVALID_LOOKUP_INPUT' };
  }

  const sheet = getRegistrationsSheet();
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) {
    return { found: false, errorCode: 'RECORD_NOT_FOUND' };
  }

  const rows = sheet.getRange(2, 1, lastRow - 1, REGISTRATION_HEADERS.length).getValues();
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const rowRegId = String(row[0] || '').trim().toUpperCase();
    const rowPhone = String(row[10] || '').trim().replace(/^'/, '');

    if (rowRegId === regId && rowPhone === phoneCheck.normalized) {
      const fullName = String(row[4] || '').replace(/^'/, '');
      const maskedName = fullName.length > 2
        ? fullName.slice(0, 2) + '***' + fullName.slice(-1)
        : '***';
      return {
        found: true,
        registrationId: rowRegId,
        applicantHint: maskedName,
        status: String(row[3] || 'Pending'),
        submittedAt: String(row[1] || ''),
        reviewedAt: String(row[41] || '')
      };
    }
  }

  return { found: false, errorCode: 'RECORD_NOT_FOUND' };
}

/**
 * Strips leading apostrophe added for Sheets plain-text preservation.
 */
function unescapeSheetValue(val) {
  const s = String(val === null || val === undefined ? '' : val);
  return s.startsWith("'") ? s.slice(1) : s;
}

/**
 * Maps a sheet row array into a structured registration object for Admin view.
 * Notice: NEVER includes public Drive URLs, only private File IDs which require admin proxy fetch.
 */
function mapRowToAdminRecord(row) {
  let educations = [];
  try {
    educations = JSON.parse(String(row[22] || '[]'));
    if (!Array.isArray(educations)) educations = [];
  } catch (e) {
    educations = [];
  }

  return {
    registrationId: unescapeSheetValue(row[0]),
    submittedAt: unescapeSheetValue(row[1]),
    updatedAt: unescapeSheetValue(row[2]),
    status: unescapeSheetValue(row[3]) || 'Pending',
    fullName: unescapeSheetValue(row[4]),
    fatherName: unescapeSheetValue(row[5]),
    motherName: unescapeSheetValue(row[6]),
    dateOfBirth: unescapeSheetValue(row[7]),
    gender: unescapeSheetValue(row[8]),
    whatsappNumber: unescapeSheetValue(row[9]),
    normalizedWhatsApp: unescapeSheetValue(row[10]),
    alternativeContact: unescapeSheetValue(row[11]),
    email: unescapeSheetValue(row[12]),
    nationality: unescapeSheetValue(row[13]),
    nidPassportInfo: unescapeSheetValue(row[14]),
    presentAddress: unescapeSheetValue(row[15]),
    permanentAddress: unescapeSheetValue(row[16]),
    district: unescapeSheetValue(row[17]),
    upazilaThana: unescapeSheetValue(row[18]),
    division: unescapeSheetValue(row[19]),
    country: unescapeSheetValue(row[20]),
    highestEducationLevel: unescapeSheetValue(row[21]),
    educations: educations,
    professionalStatus: unescapeSheetValue(row[23]),
    organization: unescapeSheetValue(row[24]),
    designation: unescapeSheetValue(row[25]),
    professionalField: unescapeSheetValue(row[26]),
    workplaceAddress: unescapeSheetValue(row[27]),
    reasonToJoin: unescapeSheetValue(row[28]),
    areasOfInterest: unescapeSheetValue(row[29]),
    referredBy: unescapeSheetValue(row[30]),
    additionalComments: unescapeSheetValue(row[31]),
    consentGiven: unescapeSheetValue(row[32]) === 'YES',
    consentTimestamp: unescapeSheetValue(row[33]),
    documents: {
      profilePhoto: unescapeSheetValue(row[35]),
      nidPassport: unescapeSheetValue(row[36]),
      educationalCertificate: unescapeSheetValue(row[37]),
      professionalId: unescapeSheetValue(row[38])
    },
    adminNotes: unescapeSheetValue(row[39]),
    reviewedBy: unescapeSheetValue(row[40]),
    reviewedAt: unescapeSheetValue(row[41])
  };
}

/**
 * Fetches all registration records for authorized administrators (newest first).
 */
function fetchAllRegistrationsForAdmin() {
  const sheet = getRegistrationsSheet();
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return [];

  const rows = sheet.getRange(2, 1, lastRow - 1, REGISTRATION_HEADERS.length).getValues();
  const records = rows
    .filter(function (row) { return String(row[0] || '').trim() !== ''; })
    .map(mapRowToAdminRecord);

  // Sort newest first
  records.sort(function (a, b) {
    return String(b.submittedAt).localeCompare(String(a.submittedAt));
  });

  return records;
}

/**
 * Updates status & admin notes for a specific registration.
 */
function updateRegistrationByAdmin(regIdInput, newStatus, adminNotes, adminLabel) {
  const regId = sanitizeText(regIdInput, 40).toUpperCase();
  if (!PORTAL_CONFIG.VALID_STATUSES.includes(newStatus)) {
    return { success: false, errorCode: 'INVALID_STATUS' };
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const sheet = getRegistrationsSheet();
    const lastRow = sheet.getLastRow();
    if (lastRow <= 1) {
      return { success: false, errorCode: 'RECORD_NOT_FOUND' };
    }

    const ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
    let targetRowNum = -1;
    for (let i = 0; i < ids.length; i++) {
      if (String(ids[i][0] || '').trim().toUpperCase() === regId) {
        targetRowNum = i + 2;
        break;
      }
    }

    if (targetRowNum === -1) {
      return { success: false, errorCode: 'RECORD_NOT_FOUND' };
    }

    const nowIso = new Date().toISOString();
    const cleanNotes = sanitizeForSheetCell(sanitizeText(adminNotes, 1500));

    // Columns: 3=Updated At, 4=Status, 40=Admin Notes, 41=Reviewed By, 42=Reviewed At (1-based)
    sheet.getRange(targetRowNum, 3).setValue(nowIso);
    sheet.getRange(targetRowNum, 4).setValue(newStatus);
    sheet.getRange(targetRowNum, 40).setValue(cleanNotes);
    sheet.getRange(targetRowNum, 41).setValue(sanitizeForSheetCell(adminLabel));
    sheet.getRange(targetRowNum, 42).setValue(nowIso);

    appendAuditLog(adminLabel, 'STATUS_UPDATE', regId, 'Status set to ' + newStatus);

    return {
      success: true,
      registrationId: regId,
      status: newStatus,
      adminNotes: sanitizeText(adminNotes, 1500),
      reviewedBy: adminLabel,
      reviewedAt: nowIso,
      updatedAt: nowIso
    };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Securely retrieves a private Drive document ONLY if it belongs to the specified Registration ID.
 * Returns base64 payload for in-app preview without exposing any Drive URL.
 */
function getPrivateDocumentForAdmin(regIdInput, fileIdInput, adminLabel) {
  const regId = sanitizeText(regIdInput, 40).toUpperCase();
  const fileId = sanitizeText(fileIdInput, 120);
  if (!regId || !fileId) {
    return { success: false, errorCode: 'INVALID_DOCUMENT_REQUEST' };
  }

  const sheet = getRegistrationsSheet();
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) {
    return { success: false, errorCode: 'RECORD_NOT_FOUND' };
  }

  const rows = sheet.getRange(2, 1, lastRow - 1, REGISTRATION_HEADERS.length).getValues();
  let matchedRow = null;
  for (let i = 0; i < rows.length; i++) {
    if (String(rows[i][0] || '').trim().toUpperCase() === regId) {
      matchedRow = rows[i];
      break;
    }
  }

  if (!matchedRow) {
    return { success: false, errorCode: 'RECORD_NOT_FOUND' };
  }

  const allowedFileIds = [
    unescapeSheetValue(matchedRow[35]),
    unescapeSheetValue(matchedRow[36]),
    unescapeSheetValue(matchedRow[37]),
    unescapeSheetValue(matchedRow[38])
  ].filter(Boolean);

  if (!allowedFileIds.includes(fileId)) {
    return { success: false, errorCode: 'DOCUMENT_NOT_ASSOCIATED' };
  }

  const file = DriveApp.getFileById(fileId);
  const blob = file.getBlob();
  const base64 = Utilities.base64Encode(blob.getBytes());

  appendAuditLog(adminLabel, 'DOCUMENT_VIEW', regId, 'Viewed private file: ' + file.getName());

  return {
    success: true,
    fileName: file.getName(),
    mimeType: blob.getContentType(),
    sizeBytes: blob.getBytes().length,
    base64Data: base64
  };
}

/**
 * Deletes a registration record and trashes its private Drive folder (supports user data deletion requests).
 */
function deleteRegistrationByAdmin(regIdInput, adminLabel) {
  const regId = sanitizeText(regIdInput, 40).toUpperCase();
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const sheet = getRegistrationsSheet();
    const lastRow = sheet.getLastRow();
    if (lastRow <= 1) {
      return { success: false, errorCode: 'RECORD_NOT_FOUND' };
    }

    const rows = sheet.getRange(2, 1, lastRow - 1, REGISTRATION_HEADERS.length).getValues();
    let targetRowNum = -1;
    let subfolderId = '';
    for (let i = 0; i < rows.length; i++) {
      if (String(rows[i][0] || '').trim().toUpperCase() === regId) {
        targetRowNum = i + 2;
        subfolderId = unescapeSheetValue(rows[i][34]);
        break;
      }
    }

    if (targetRowNum === -1) {
      return { success: false, errorCode: 'RECORD_NOT_FOUND' };
    }

    if (subfolderId) {
      try {
        DriveApp.getFolderById(subfolderId).setTrashed(true);
      } catch (e) {
        Logger.log('Drive folder trash warning: ' + e.message);
      }
    }

    sheet.deleteRow(targetRowNum);
    appendAuditLog(adminLabel, 'DELETE_RECORD', regId, 'Registration and private Drive folder deleted');

    return { success: true, registrationId: regId };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Builds an RFC-4180 CSV export string (with formula injection protection) for admin export.
 */
function generateAdminCsvExport(records, adminLabel) {
  const csvHeaders = [
    'Registration ID',
    'Submitted At',
    'Status',
    'Full Name',
    'Father Name',
    'Mother Name',
    'Date of Birth',
    'Gender',
    'WhatsApp Number',
    'Alternative Contact',
    'Email Address',
    'Nationality',
    'NID / Passport Info',
    'Present Address',
    'Permanent Address',
    'District',
    'Upazila / Thana',
    'Division',
    'Country',
    'Highest Education Level',
    'Education Details',
    'Professional Status',
    'Organization / Institution',
    'Designation',
    'Professional Field',
    'Workplace Address',
    'Reason to Join',
    'Areas of Interest',
    'Referred By',
    'Additional Comments',
    'Has Profile Photo',
    'Has NID/Passport Doc',
    'Has Educational Cert',
    'Has Professional ID',
    'Admin Notes',
    'Reviewed By',
    'Reviewed At'
  ];

  function csvCell(val) {
    let str = String(val === null || val === undefined ? '' : val);
    // Neutralize formula injection in Excel/Sheets CSV imports
    if (/^[=+\-@\t\r]/.test(str)) {
      str = "'" + str;
    }
    return '"' + str.replace(/"/g, '""') + '"';
  }

  const lines = [csvHeaders.map(csvCell).join(',')];

  records.forEach(function (rec) {
    const eduSummary = (rec.educations || [])
      .map(function (e) {
        return [e.level, e.institution, e.department, e.passingYear, e.result].filter(Boolean).join(' | ');
      })
      .join(' ; ');

    const row = [
      rec.registrationId,
      rec.submittedAt,
      rec.status,
      rec.fullName,
      rec.fatherName,
      rec.motherName,
      rec.dateOfBirth,
      rec.gender,
      rec.normalizedWhatsApp || rec.whatsappNumber,
      rec.alternativeContact,
      rec.email,
      rec.nationality,
      rec.nidPassportInfo,
      rec.presentAddress,
      rec.permanentAddress,
      rec.district,
      rec.upazilaThana,
      rec.division,
      rec.country,
      rec.highestEducationLevel,
      eduSummary,
      rec.professionalStatus,
      rec.organization,
      rec.designation,
      rec.professionalField,
      rec.workplaceAddress,
      rec.reasonToJoin,
      rec.areasOfInterest,
      rec.referredBy,
      rec.additionalComments,
      rec.documents && rec.documents.profilePhoto ? 'Yes' : 'No',
      rec.documents && rec.documents.nidPassport ? 'Yes' : 'No',
      rec.documents && rec.documents.educationalCertificate ? 'Yes' : 'No',
      rec.documents && rec.documents.professionalId ? 'Yes' : 'No',
      rec.adminNotes,
      rec.reviewedBy,
      rec.reviewedAt
    ];
    lines.push(row.map(csvCell).join(','));
  });

  appendAuditLog(adminLabel, 'EXPORT_CSV', 'BULK', 'Exported ' + records.length + ' registration rows');
  return lines.join('\r\n');
}

