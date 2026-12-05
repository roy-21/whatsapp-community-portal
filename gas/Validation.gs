/**
 * Validation.gs
 * Server-side input validation, phone normalization, magic-byte file verification, and sanitization.
 * Developed & Managed by SOJIB ROY
 */

/**
 * Strips control characters, trims whitespace, and caps length.
 */
function sanitizeText(value, maxLength) {
  if (value === null || value === undefined) return '';
  const limit = maxLength || 500;
  return String(value)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim()
    .slice(0, limit);
}

/**
 * Neutralizes spreadsheet formula injection for free-text cells.
 * Keeps standard phone numbers starting with '+' untouched when cell is formatted as plain text,
 * or prefixes dangerous leading formula chars (=, +, -, @) on general text fields.
 */
function sanitizeForSheetCell(value) {
  const str = String(value || '');
  if (/^[=+\-@\t\r]/.test(str)) {
    return "'" + str;
  }
  return str;
}

/**
 * Normalizes and validates WhatsApp / Contact phone numbers.
 * Supports:
 *   - Bangladesh local: 01[3-9]XXXXXXXX -> +8801[3-9]XXXXXXXX
 *   - Bangladesh with 880 / +880: 8801[3-9]XXXXXXXX or +8801[3-9]XXXXXXXX -> +8801[3-9]XXXXXXXX
 *   - International E.164: +[1-9][0-9]{7,14} (excluding malformed +880 numbers)
 *
 * Returns { valid: boolean, normalized: string, formatted: string, region: string, errorCode: string }
 */
function validateAndNormalizePhone(rawInput) {
  const raw = sanitizeText(rawInput, 32);
  if (!raw) {
    return { valid: false, normalized: '', formatted: '', region: '', errorCode: 'PHONE_REQUIRED' };
  }

  // Remove spaces, hyphens, parentheses, dots
  let cleaned = raw.replace(/[\s\-\(\)\.]/g, '');

  // Convert leading 00 to +
  if (cleaned.startsWith('00')) {
    cleaned = '+' + cleaned.slice(2);
  }

  // Handle Bangladesh formats
  if (/^01[3-9]\d{8}$/.test(cleaned)) {
    const normalized = '+880' + cleaned.slice(1);
    return { valid: true, normalized: normalized, formatted: normalized, region: 'BD', errorCode: '' };
  }

  if (/^8801[3-9]\d{8}$/.test(cleaned)) {
    const normalized = '+' + cleaned;
    return { valid: true, normalized: normalized, formatted: normalized, region: 'BD', errorCode: '' };
  }

  if (/^\+88001[3-9]\d{8}$/.test(cleaned)) {
    // Common user typo: +880017... -> normalize to +88017...
    const normalized = '+880' + cleaned.slice(5);
    return { valid: true, normalized: normalized, formatted: normalized, region: 'BD', errorCode: '' };
  }

  if (/^\+8801[3-9]\d{8}$/.test(cleaned)) {
    return { valid: true, normalized: cleaned, formatted: cleaned, region: 'BD', errorCode: '' };
  }

  // Reject malformed +880 numbers explicitly
  if (cleaned.startsWith('+880') || cleaned.startsWith('880')) {
    return { valid: false, normalized: '', formatted: '', region: 'BD', errorCode: 'INVALID_BD_PHONE' };
  }

  // International E.164 (+<country><number>, total 8 to 15 digits)
  if (/^\+[1-9]\d{7,14}$/.test(cleaned)) {
    return { valid: true, normalized: cleaned, formatted: cleaned, region: 'INTL', errorCode: '' };
  }

  return { valid: false, normalized: '', formatted: '', region: '', errorCode: 'INVALID_PHONE_FORMAT' };
}

/**
 * Validates email format if provided.
 */
function isValidEmail(email) {
  if (!email) return true;
  if (email.length > 254) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
}

/**
 * Validates Date of Birth (YYYY-MM-DD) within reasonable bounds.
 */
function isValidDateOfBirth(dob) {
  if (!dob) return true;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dob)) return false;
  const parts = dob.split('-').map(Number);
  const year = parts[0];
  const month = parts[1];
  const day = parts[2];
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return false;
  }
  const now = new Date();
  const minYear = 1920;
  return year >= minYear && date.getTime() <= now.getTime();
}

/**
 * Verifies file payload integrity using extension, MIME type, size, and magic bytes.
 * fileObj: { fieldName, fileName, mimeType, base64Data }
 */
function validateUploadedFile(fieldName, fileObj) {
  if (!fileObj || !fileObj.base64Data) {
    return { valid: true, skipped: true };
  }

  const allowedMimes = PORTAL_CONFIG.ALLOWED_MIME_TYPES[fieldName];
  const allowedExts = PORTAL_CONFIG.ALLOWED_EXTENSIONS[fieldName];
  const maxBytes = PORTAL_CONFIG.MAX_FILE_SIZES[fieldName];

  if (!allowedMimes || !allowedExts || !maxBytes) {
    return { valid: false, errorCode: 'UNKNOWN_DOCUMENT_FIELD' };
  }

  const fileName = sanitizeText(fileObj.fileName || 'document', 180).replace(/[^\w.\- ]+/g, '_');
  const extMatch = fileName.toLowerCase().match(/\.([a-z0-9]+)$/);
  const ext = extMatch ? extMatch[1] : '';

  if (!allowedExts.includes(ext)) {
    return { valid: false, errorCode: 'INVALID_FILE_EXTENSION', field: fieldName };
  }

  const mimeType = sanitizeText(fileObj.mimeType, 100).toLowerCase();
  if (!allowedMimes.includes(mimeType)) {
    return { valid: false, errorCode: 'INVALID_FILE_MIME', field: fieldName };
  }

  // Strip optional data URI prefix if present
  let b64 = String(fileObj.base64Data);
  const commaIdx = b64.indexOf(',');
  if (commaIdx !== -1) {
    b64 = b64.slice(commaIdx + 1);
  }
  b64 = b64.replace(/\s+/g, '');

  if (!b64) {
    return { valid: false, errorCode: 'EMPTY_FILE', field: fieldName };
  }

  let bytes;
  try {
    bytes = Utilities.base64Decode(b64);
  } catch (e) {
    return { valid: false, errorCode: 'CORRUPT_FILE_DATA', field: fieldName };
  }

  if (!bytes || bytes.length === 0) {
    return { valid: false, errorCode: 'EMPTY_FILE', field: fieldName };
  }

  if (bytes.length > maxBytes) {
    return { valid: false, errorCode: 'FILE_TOO_LARGE', field: fieldName, maxBytes: maxBytes };
  }

  // Magic-byte signature check (bytes in Apps Script are signed -128..127)
  const b0 = bytes[0] & 0xFF;
  const b1 = bytes.length > 1 ? (bytes[1] & 0xFF) : 0;
  const b2 = bytes.length > 2 ? (bytes[2] & 0xFF) : 0;
  const b3 = bytes.length > 3 ? (bytes[3] & 0xFF) : 0;

  let detectedMime = '';
  if (b0 === 0xFF && b1 === 0xD8 && b2 === 0xFF) {
    detectedMime = 'image/jpeg';
  } else if (b0 === 0x89 && b1 === 0x50 && b2 === 0x4E && b3 === 0x47) {
    detectedMime = 'image/png';
  } else if (b0 === 0x25 && b1 === 0x50 && b2 === 0x44 && b3 === 0x46) {
    detectedMime = 'application/pdf';
  }

  if (!detectedMime || !allowedMimes.includes(detectedMime)) {
    return { valid: false, errorCode: 'INVALID_FILE_SIGNATURE', field: fieldName };
  }

  return {
    valid: true,
    skipped: false,
    fileName: fileName,
    mimeType: detectedMime,
    bytes: bytes,
    size: bytes.length
  };
}

/**
 * Validates and normalizes the complete registration payload on the server.
 * Returns { valid: boolean, errors: Array<{field, code}>, data: Object, files: Object }
 */
function validateRegistrationPayload(payload) {
  const errors = [];
  if (!payload || typeof payload !== 'object') {
    return { valid: false, errors: [{ field: 'form', code: 'INVALID_PAYLOAD' }] };
  }

  // Section A: Personal Information
  const fullName = sanitizeText(payload.fullName, 120);
  if (!fullName || fullName.length < 2) {
    errors.push({ field: 'fullName', code: 'FULL_NAME_REQUIRED' });
  }

  const fatherName = sanitizeText(payload.fatherName, 120);
  const motherName = sanitizeText(payload.motherName, 120);
  const dob = sanitizeText(payload.dateOfBirth, 20);
  if (dob && !isValidDateOfBirth(dob)) {
    errors.push({ field: 'dateOfBirth', code: 'INVALID_DOB' });
  }

  const allowedGenders = ['', 'Male', 'Female', 'Other', 'Prefer not to say'];
  const gender = sanitizeText(payload.gender, 30);
  if (!allowedGenders.includes(gender)) {
    errors.push({ field: 'gender', code: 'INVALID_GENDER' });
  }

  const whatsappCheck = validateAndNormalizePhone(payload.whatsappNumber);
  if (!whatsappCheck.valid) {
    errors.push({ field: 'whatsappNumber', code: whatsappCheck.errorCode || 'INVALID_PHONE_FORMAT' });
  }

  let altContact = '';
  if (sanitizeText(payload.alternativeContact, 32)) {
    const altCheck = validateAndNormalizePhone(payload.alternativeContact);
    if (!altCheck.valid) {
      errors.push({ field: 'alternativeContact', code: 'INVALID_ALT_PHONE' });
    } else {
      altContact = altCheck.normalized;
    }
  }

  const email = sanitizeText(payload.email, 254).toLowerCase();
  if (email && !isValidEmail(email)) {
    errors.push({ field: 'email', code: 'INVALID_EMAIL' });
  }

  const nationality = sanitizeText(payload.nationality, 80);
  const nidPassportInfo = sanitizeText(payload.nidPassportInfo, 80);

  // Section B: Address Information
  const presentAddress = sanitizeText(payload.presentAddress, 400);
  const permanentAddress = sanitizeText(payload.permanentAddress, 400);
  const district = sanitizeText(payload.district, 100);
  const upazilaThana = sanitizeText(payload.upazilaThana, 100);
  const division = sanitizeText(payload.division, 100);
  const country = sanitizeText(payload.country, 100);

  // Section C: Educational Background
  const rawEducations = Array.isArray(payload.educations) ? payload.educations : [];
  if (rawEducations.length > PORTAL_CONFIG.MAX_EDUCATIONS) {
    errors.push({ field: 'educations', code: 'TOO_MANY_EDUCATIONS' });
  }

  const cleanEducations = [];
  for (let i = 0; i < Math.min(rawEducations.length, PORTAL_CONFIG.MAX_EDUCATIONS); i++) {
    const item = rawEducations[i] || {};
    const level = sanitizeText(item.level, 60);
    const institution = sanitizeText(item.institution, 180);
    const boardUniversity = sanitizeText(item.boardUniversity, 180);
    const department = sanitizeText(item.department, 150);
    const passingYear = sanitizeText(item.passingYear, 10);
    const result = sanitizeText(item.result, 40);

    // Skip completely empty rows
    if (!level && !institution && !boardUniversity && !department && !passingYear && !result) {
      continue;
    }

    if (level && !PORTAL_CONFIG.EDUCATION_LEVELS.includes(level)) {
      errors.push({ field: 'educations', code: 'INVALID_EDUCATION_LEVEL' });
      break;
    }

    if (passingYear) {
      const yr = Number(passingYear);
      if (!/^\d{4}$/.test(passingYear) || yr < 1950 || yr > 2035) {
        errors.push({ field: 'educations', code: 'INVALID_PASSING_YEAR' });
        break;
      }
    }

    cleanEducations.push({
      level: level || 'Other',
      institution: institution,
      boardUniversity: boardUniversity,
      department: department,
      passingYear: passingYear,
      result: result
    });
  }

  // Determine highest education level using order in EDUCATION_LEVELS
  let highestEducation = '';
  if (cleanEducations.length > 0) {
    let bestRank = -1;
    cleanEducations.forEach(function (ed) {
      const idx = PORTAL_CONFIG.EDUCATION_LEVELS.indexOf(ed.level);
      // Treat 'Other' (last index) as lower rank than explicit degrees when another degree exists
      const rank = ed.level === 'Other' ? 0 : (idx + 1);
      if (rank >= bestRank) {
        bestRank = rank;
        highestEducation = ed.level;
      }
    });
  }

  // Section D: Professional Information
  const professionalStatus = sanitizeText(payload.professionalStatus, 60);
  if (professionalStatus && !PORTAL_CONFIG.PROFESSIONAL_STATUSES.includes(professionalStatus)) {
    errors.push({ field: 'professionalStatus', code: 'INVALID_PROFESSIONAL_STATUS' });
  }
  const organization = sanitizeText(payload.organization, 180);
  const designation = sanitizeText(payload.designation, 120);
  const professionalField = sanitizeText(payload.professionalField, 120);
  const workplaceAddress = sanitizeText(payload.workplaceAddress, 300);

  // Section E: Documents
  const rawDocs = payload.documents && typeof payload.documents === 'object' ? payload.documents : {};
  const docFields = ['profilePhoto', 'nidPassport', 'educationalCertificate', 'professionalId'];
  const validatedFiles = {};

  docFields.forEach(function (fieldName) {
    if (rawDocs[fieldName] && rawDocs[fieldName].base64Data) {
      const fileCheck = validateUploadedFile(fieldName, rawDocs[fieldName]);
      if (!fileCheck.valid) {
        errors.push({ field: fieldName, code: fileCheck.errorCode });
      } else if (!fileCheck.skipped) {
        validatedFiles[fieldName] = fileCheck;
      }
    }
  });

  // Section F: Additional Information
  const reasonToJoin = sanitizeText(payload.reasonToJoin, 1500);
  const areasOfInterest = sanitizeText(payload.areasOfInterest, 500);
  const referredBy = sanitizeText(payload.referredBy, 150);
  const additionalComments = sanitizeText(payload.additionalComments, 1000);

  // Privacy & Consent
  if (payload.consentGiven !== true) {
    errors.push({ field: 'consentGiven', code: 'CONSENT_REQUIRED' });
  }

  if (errors.length > 0) {
    return { valid: false, errors: errors };
  }

  return {
    valid: true,
    errors: [],
    data: {
      fullName: fullName,
      fatherName: fatherName,
      motherName: motherName,
      dateOfBirth: dob,
      gender: gender,
      whatsappNumber: sanitizeText(payload.whatsappNumber, 32),
      normalizedWhatsApp: whatsappCheck.normalized,
      alternativeContact: altContact,
      email: email,
      nationality: nationality,
      nidPassportInfo: nidPassportInfo,
      presentAddress: presentAddress,
      permanentAddress: permanentAddress,
      district: district,
      upazilaThana: upazilaThana,
      division: division,
      country: country,
      highestEducationLevel: highestEducation,
      educations: cleanEducations,
      professionalStatus: professionalStatus,
      organization: organization,
      designation: designation,
      professionalField: professionalField,
      workplaceAddress: workplaceAddress,
      reasonToJoin: reasonToJoin,
      areasOfInterest: areasOfInterest,
      referredBy: referredBy,
      additionalComments: additionalComments,
      consentGiven: true
    },
    files: validatedFiles
  };
}

