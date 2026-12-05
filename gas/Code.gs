/**
 * Code.gs
 * Web App entry point (doGet) and server-side RPC handlers invoked via google.script.run.
 * Developed & Managed by SOJIB ROY
 */

/**
 * Renders the main Web App HTML interface.
 * Supports ?view=admin (or ?page=admin) to open directly to the Admin login gate.
 */
function doGet(e) {
  const params = (e && e.parameter) ? e.parameter : {};
  const requestedView = String(params.view || params.page || 'register').toLowerCase();
  const initialView = requestedView === 'admin' ? 'admin' : 'register';

  const template = HtmlService.createTemplateFromFile('Index');
  template.initialView = initialView;
  template.privacyContactEmail = getScriptProp(PROP_KEYS.PRIVACY_CONTACT_EMAIL, '');

  return template
    .evaluate()
    .setTitle('WhatsApp Community Membership Portal | SOJIB ROY')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, maximum-scale=5');
}

/**
 * Includes partial HTML files (Styles, I18n, App) inside Index.html.
 */
function include(filename) {
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}

/**
 * Public: Checks whether a WhatsApp number is valid and available (not already registered).
 */
function checkWhatsAppAvailability(rawPhone) {
  try {
    const check = validateAndNormalizePhone(rawPhone);
    if (!check.valid) {
      return {
        valid: false,
        available: false,
        errorCode: check.errorCode
      };
    }
    const exists = isWhatsAppAlreadyRegistered(check.normalized);
    return {
      valid: true,
      available: !exists,
      normalized: check.normalized,
      errorCode: exists ? 'DUPLICATE_WHATSAPP' : ''
    };
  } catch (err) {
    Logger.log('checkWhatsAppAvailability error: ' + err.message);
    return { valid: false, available: false, errorCode: 'SERVER_ERROR' };
  }
}

/**
 * Public: Validates and submits a new membership registration.
 */
function submitRegistration(payload) {
  try {
    const validation = validateRegistrationPayload(payload);
    if (!validation.valid) {
      return {
        success: false,
        errorCode: 'VALIDATION_FAILED',
        errors: validation.errors
      };
    }

    const saved = createRegistrationRecord(validation.data, validation.files);
    if (!saved.success) {
      return saved;
    }

    return {
      success: true,
      registrationId: saved.registrationId,
      submittedAt: saved.submittedAt,
      status: saved.status
    };
  } catch (err) {
    Logger.log('submitRegistration error: ' + err.message + '\n' + err.stack);
    return {
      success: false,
      errorCode: 'SERVER_ERROR',
      message: err.message
    };
  }
}

/**
 * Public: Allows applicants to check their own verification status using Reg ID + WhatsApp number.
 */
function checkRegistrationStatus(registrationId, whatsappNumber) {
  try {
    return lookupPublicRegistrationStatus(registrationId, whatsappNumber);
  } catch (err) {
    Logger.log('checkRegistrationStatus error: ' + err.message);
    return { found: false, errorCode: 'SERVER_ERROR' };
  }
}

/**
 * Admin: Authenticates admin credentials on the server and returns an ephemeral session token.
 */
function adminLogin(adminName, passcode) {
  try {
    return authenticateAdmin(adminName, passcode);
  } catch (err) {
    Logger.log('adminLogin error: ' + err.message);
    return { success: false, errorCode: 'SERVER_ERROR' };
  }
}

/**
 * Admin: Checks if an existing session token (or Google SSO allowlisted user) is valid.
 */
function adminVerifySession(token) {
  try {
    const auth = requireAdminSession(token);
    if (!auth.authorized) {
      // Check if Google Workspace SSO is available for this user
      const googleEmail = getAuthorizedGoogleAdminEmail();
      if (googleEmail) {
        return { authorized: true, token: 'GOOGLE_SSO', adminLabel: googleEmail };
      }
      return { authorized: false };
    }
    return { authorized: true, token: token, adminLabel: auth.adminLabel };
  } catch (err) {
    return { authorized: false };
  }
}

/**
 * Admin: Logs out and destroys the session token.
 */
function adminLogout(token) {
  return invalidateAdminSession(token);
}

/**
 * Admin: Lists all registrations for the dashboard.
 */
function adminListRegistrations(token) {
  try {
    const auth = requireAdminSession(token);
    if (!auth.authorized) {
      return { success: false, errorCode: 'UNAUTHORIZED' };
    }
    const records = fetchAllRegistrationsForAdmin();
    return {
      success: true,
      adminLabel: auth.adminLabel,
      records: records
    };
  } catch (err) {
    Logger.log('adminListRegistrations error: ' + err.message);
    return { success: false, errorCode: 'SERVER_ERROR', message: err.message };
  }
}

/**
 * Admin: Updates approval status and admin notes for a registration.
 */
function adminUpdateRegistration(token, registrationId, status, adminNotes) {
  try {
    const auth = requireAdminSession(token);
    if (!auth.authorized) {
      return { success: false, errorCode: 'UNAUTHORIZED' };
    }
    return updateRegistrationByAdmin(registrationId, status, adminNotes, auth.adminLabel);
  } catch (err) {
    Logger.log('adminUpdateRegistration error: ' + err.message);
    return { success: false, errorCode: 'SERVER_ERROR', message: err.message };
  }
}

/**
 * Admin: Securely fetches a private Drive document via server proxy (base64) after auth + ownership check.
 */
function adminGetDocument(token, registrationId, fileId) {
  try {
    const auth = requireAdminSession(token);
    if (!auth.authorized) {
      return { success: false, errorCode: 'UNAUTHORIZED' };
    }
    return getPrivateDocumentForAdmin(registrationId, fileId, auth.adminLabel);
  } catch (err) {
    Logger.log('adminGetDocument error: ' + err.message);
    return { success: false, errorCode: 'SERVER_ERROR', message: err.message };
  }
}

/**
 * Admin: Permanently deletes a registration record & trashes private Drive folder (e.g. privacy deletion request).
 */
function adminDeleteRegistration(token, registrationId) {
  try {
    const auth = requireAdminSession(token);
    if (!auth.authorized) {
      return { success: false, errorCode: 'UNAUTHORIZED' };
    }
    return deleteRegistrationByAdmin(registrationId, auth.adminLabel);
  } catch (err) {
    Logger.log('adminDeleteRegistration error: ' + err.message);
    return { success: false, errorCode: 'SERVER_ERROR', message: err.message };
  }
}

/**
 * Admin: Exports filtered or all registrations to CSV on the server.
 */
function adminExportCsv(token, filters) {
  try {
    const auth = requireAdminSession(token);
    if (!auth.authorized) {
      return { success: false, errorCode: 'UNAUTHORIZED' };
    }
    let records = fetchAllRegistrationsForAdmin();
    if (filters && typeof filters === 'object') {
      const q = String(filters.search || '').trim().toLowerCase();
      const edu = String(filters.education || '').trim();
      const prof = String(filters.professionalStatus || '').trim();
      const status = String(filters.status || '').trim();

      records = records.filter(function (rec) {
        if (status && rec.status !== status) return false;
        if (prof && rec.professionalStatus !== prof) return false;
        if (edu) {
          const hasEdu = rec.highestEducationLevel === edu ||
            (rec.educations || []).some(function (e) { return e.level === edu; });
          if (!hasEdu) return false;
        }
        if (q) {
          const haystack = [
            rec.registrationId,
            rec.fullName,
            rec.whatsappNumber,
            rec.normalizedWhatsApp,
            rec.email,
            rec.district,
            rec.organization
          ].join(' ').toLowerCase();
          if (!haystack.includes(q)) return false;
        }
        return true;
      });
    }

    const csv = generateAdminCsvExport(records, auth.adminLabel);
    return {
      success: true,
      fileName: 'community-registrations-' + Utilities.formatDate(new Date(), 'Asia/Dhaka', 'yyyyMMdd-HHmm') + '.csv',
      csvContent: csv,
      count: records.length
    };
  } catch (err) {
    Logger.log('adminExportCsv error: ' + err.message);
    return { success: false, errorCode: 'SERVER_ERROR', message: err.message };
  }
}

