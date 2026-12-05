/**
 * Config.gs
 * Central configuration, schema definitions, and Script Property helpers.
 * Developed & Managed by SOJIB ROY
 */

const PORTAL_CONFIG = {
  APP_NAME: 'WhatsApp Community Membership Portal',
  REG_ID_PREFIX: 'WCM',
  SHEET_REGISTRATIONS: 'Registrations',
  SHEET_AUDIT_LOGS: 'AuditLogs',
  ROOT_DRIVE_FOLDER_NAME: 'WhatsApp_Community_Private_Documents',
  SESSION_TTL_SECONDS: 7200, // 2 hours
  MAX_LOGIN_ATTEMPTS: 5,
  LOCKOUT_SECONDS: 900, // 15 minutes
  MAX_EDUCATIONS: 10,
  MAX_FILE_SIZES: {
    profilePhoto: 2 * 1024 * 1024, // 2 MB
    nidPassport: 5 * 1024 * 1024, // 5 MB
    educationalCertificate: 5 * 1024 * 1024, // 5 MB
    professionalId: 5 * 1024 * 1024 // 5 MB
  },
  ALLOWED_MIME_TYPES: {
    profilePhoto: ['image/jpeg', 'image/png'],
    nidPassport: ['image/jpeg', 'image/png', 'application/pdf'],
    educationalCertificate: ['image/jpeg', 'image/png', 'application/pdf'],
    professionalId: ['image/jpeg', 'image/png', 'application/pdf']
  },
  ALLOWED_EXTENSIONS: {
    profilePhoto: ['jpg', 'jpeg', 'png'],
    nidPassport: ['jpg', 'jpeg', 'png', 'pdf'],
    educationalCertificate: ['jpg', 'jpeg', 'png', 'pdf'],
    professionalId: ['jpg', 'jpeg', 'png', 'pdf']
  },
  EDUCATION_LEVELS: [
    'SSC / Equivalent',
    'HSC / Equivalent',
    'Diploma',
    "Bachelor's / Honours",
    'Engineering',
    "Master's",
    'MPhil',
    'PhD',
    'Other'
  ],
  PROFESSIONAL_STATUSES: [
    'Student',
    'Job Holder',
    'Business Owner',
    'Freelancer',
    'Researcher',
    'Unemployed',
    'Other'
  ],
  VALID_STATUSES: ['Pending', 'Approved', 'Rejected']
};

const PROP_KEYS = {
  SPREADSHEET_ID: 'PORTAL_SPREADSHEET_ID',
  DRIVE_FOLDER_ID: 'PORTAL_DRIVE_FOLDER_ID',
  ADMIN_PASS_HASH: 'PORTAL_ADMIN_PASS_HASH',
  ADMIN_PASS_SALT: 'PORTAL_ADMIN_PASS_SALT',
  ADMIN_EMAILS: 'PORTAL_ADMIN_EMAILS',
  PRIVACY_CONTACT_EMAIL: 'PORTAL_PRIVACY_CONTACT_EMAIL'
};

const REGISTRATION_HEADERS = [
  'Registration ID',              // 0
  'Submitted At',                 // 1
  'Updated At',                   // 2
  'Status',                       // 3
  'Full Name',                    // 4
  'Father Name',                  // 5
  'Mother Name',                  // 6
  'Date of Birth',                // 7
  'Gender',                       // 8
  'WhatsApp Number',              // 9
  'Normalized WhatsApp',          // 10
  'Alternative Contact',          // 11
  'Email Address',                // 12
  'Nationality',                  // 13
  'NID / Passport Info',          // 14
  'Present Address',              // 15
  'Permanent Address',            // 16
  'District',                     // 17
  'Upazila / Thana',              // 18
  'Division',                     // 19
  'Country',                      // 20
  'Highest Education Level',      // 21
  'Education JSON',               // 22
  'Professional Status',          // 23
  'Organization / Institution',   // 24
  'Designation',                  // 25
  'Professional Field',           // 26
  'Workplace Address',            // 27
  'Reason to Join',               // 28
  'Areas of Interest',            // 29
  'Referred By',                  // 30
  'Additional Comments',          // 31
  'Consent Given',                // 32
  'Consent Timestamp',            // 33
  'Drive Subfolder ID',           // 34
  'Profile Photo File ID',        // 35
  'NID / Passport File ID',       // 36
  'Educational Certificate File ID', // 37
  'Professional ID File ID',      // 38
  'Admin Notes',                  // 39
  'Reviewed By',                  // 40
  'Reviewed At'                   // 41
];

const AUDIT_LOG_HEADERS = [
  'Timestamp',
  'Actor',
  'Action',
  'Registration ID',
  'Details'
];

/**
 * Retrieves a Script Property value or returns fallback.
 */
function getScriptProp(key, fallback) {
  const val = PropertiesService.getScriptProperties().getProperty(key);
  return val !== null && val !== '' ? val : (fallback || '');
}

/**
 * Stores a Script Property value.
 */
function setScriptProp(key, value) {
  PropertiesService.getScriptProperties().setProperty(key, String(value));
}

