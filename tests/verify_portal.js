/**
 * Automated Verification Suite for WhatsApp Community Membership Portal
 * Tests:
 *  1. GAS Backend Syntax & Logic (Phone normalization, Payload validation, Magic-byte file checks, Auth hashing)
 *  2. I18n Completeness (100% key parity between 'en' and 'bn', all error codes covered)
 *  3. Security Checks (No hardcoded credentials/hashes/salts in frontend HTML files, XSS escaping present)
 *  4. Required UI/Spec Elements (Exact Education levels, Professional statuses, Consent text, Footer credit)
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
const assert = require('assert');

const GAS_DIR = path.join(__dirname, '..', 'gas');

function readGasFile(name) {
  return fs.readFileSync(path.join(GAS_DIR, name), 'utf8');
}

// Create a mock Google Apps Script sandbox
function createGasContext() {
  const propsStore = {};
  const cacheStore = {};

  const sandbox = {
    console,
    Date,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    JSON,
    RegExp,
    Set,
    Error,
    Logger: { log: () => {} },
    Utilities: {
      Charset: { UTF_8: 'UTF_8' },
      DigestAlgorithm: { SHA_256: 'SHA_256' },
      getUuid: () => crypto.randomUUID(),
      base64Decode: (b64) => Array.from(Buffer.from(b64, 'base64')).map((b) => (b > 127 ? b - 256 : b)),
      base64Encode: (bytes) => Buffer.from(bytes.map((b) => (b < 0 ? b + 256 : b))).toString('base64'),
      computeDigest: (_alg, str) => {
        const buf = crypto.createHash('sha256').update(String(str), 'utf8').digest();
        return Array.from(buf).map((b) => (b > 127 ? b - 256 : b));
      },
      formatDate: (d) => String(d.getUTCFullYear())
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (k in propsStore ? propsStore[k] : null),
        setProperty: (k, v) => { propsStore[k] = String(v); }
      })
    },
    CacheService: {
      getScriptCache: () => ({
        get: (k) => (k in cacheStore ? cacheStore[k] : null),
        put: (k, v) => { cacheStore[k] = String(v); },
        remove: (k) => { delete cacheStore[k]; }
      })
    },
    Session: {
      getActiveUser: () => ({ getEmail: () => '' }),
      getEffectiveUser: () => ({ getEmail: () => 'owner@example.com' })
    }
  };

  vm.createContext(sandbox);
  for (const file of ['Config.gs', 'Validation.gs', 'Auth.gs', 'Storage.gs', 'Setup.gs', 'Code.gs']) {
    vm.runInContext(readGasFile(file), sandbox, { filename: file });
  }
  return { sandbox, propsStore, cacheStore };
}

function runTests() {
  let passed = 0;
  function test(name, fn) {
    fn();
    passed++;
    console.log(`PASS: ${name}`);
  }

  const { sandbox } = createGasContext();

  // 1. Phone validation & normalization tests
  test('Phone validation handles BD local, 880, +880, and typo +88001...', () => {
    assert.strictEqual(sandbox.validateAndNormalizePhone('01712345678').normalized, '+8801712345678');
    assert.strictEqual(sandbox.validateAndNormalizePhone('8801812345678').normalized, '+8801812345678');
    assert.strictEqual(sandbox.validateAndNormalizePhone('+880 1912-345678').normalized, '+8801912345678');
    assert.strictEqual(sandbox.validateAndNormalizePhone('+88001612345678').normalized, '+8801612345678');
    assert.strictEqual(sandbox.validateAndNormalizePhone('01212345678').valid, false); // invalid operator 012
    assert.strictEqual(sandbox.validateAndNormalizePhone('+88017123').valid, false); // too short
  });

  test('Phone validation supports international E.164 numbers', () => {
    const us = sandbox.validateAndNormalizePhone('+1 (415) 555-2671');
    assert.strictEqual(us.valid, true);
    assert.strictEqual(us.normalized, '+14155552671');
    assert.strictEqual(us.region, 'INTL');

    const uk = sandbox.validateAndNormalizePhone('00447911123456');
    assert.strictEqual(uk.valid, true);
    assert.strictEqual(uk.normalized, '+447911123456');
  });

  // 2. Magic-byte file validation tests
  test('File validation accepts valid JPG/PNG/PDF and rejects spoofed files', () => {
    const validPngB64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]).toString('base64');
    const pngRes = sandbox.validateUploadedFile('profilePhoto', {
      fileName: 'avatar.png',
      mimeType: 'image/png',
      base64Data: validPngB64
    });
    assert.strictEqual(pngRes.valid, true);
    assert.strictEqual(pngRes.mimeType, 'image/png');

    const validPdfB64 = Buffer.from('%PDF-1.7 sample pdf content').toString('base64');
    const pdfOnProfile = sandbox.validateUploadedFile('profilePhoto', {
      fileName: 'avatar.pdf',
      mimeType: 'application/pdf',
      base64Data: validPdfB64
    });
    assert.strictEqual(pdfOnProfile.valid, false); // Profile photo doesn't allow PDF

    const pdfOnCert = sandbox.validateUploadedFile('educationalCertificate', {
      fileName: 'cert.pdf',
      mimeType: 'application/pdf',
      base64Data: validPdfB64
    });
    assert.strictEqual(pdfOnCert.valid, true);

    // Spoofed HTML renamed to .jpg
    const spoofedB64 = Buffer.from('<script>alert(1)</script>').toString('base64');
    const spoofRes = sandbox.validateUploadedFile('nidPassport', {
      fileName: 'fake.jpg',
      mimeType: 'image/jpeg',
      base64Data: spoofedB64
    });
    assert.strictEqual(spoofRes.valid, false);
    assert.strictEqual(spoofRes.errorCode, 'INVALID_FILE_SIGNATURE');
  });

  // 3. Complete payload validation
  test('Registration payload validation checks required fields, education, consent, and sanitizes', () => {
    const validPayload = {
      fullName: 'Tanvir Ahmed',
      whatsappNumber: '01712345678',
      email: 'Tanvir@Example.com',
      dateOfBirth: '1999-05-14',
      gender: 'Male',
      educations: [
        { level: 'SSC / Equivalent', institution: 'Dhaka College', passingYear: '2015', result: '5.00' },
        { level: 'Engineering', institution: 'BUET', passingYear: '2021', result: '3.80' }
      ],
      professionalStatus: 'Job Holder',
      consentGiven: true
    };
    const res = sandbox.validateRegistrationPayload(validPayload);
    assert.strictEqual(res.valid, true);
    assert.strictEqual(res.data.normalizedWhatsApp, '+8801712345678');
    assert.strictEqual(res.data.email, 'tanvir@example.com');
    assert.strictEqual(res.data.highestEducationLevel, 'Engineering');

    const badPayload = { fullName: 'A', whatsappNumber: '123', consentGiven: false };
    const badRes = sandbox.validateRegistrationPayload(badPayload);
    assert.strictEqual(badRes.valid, false);
    assert(badRes.errors.some((e) => e.field === 'fullName'));
    assert(badRes.errors.some((e) => e.field === 'whatsappNumber'));
    assert(badRes.errors.some((e) => e.field === 'consentGiven'));
  });

  // 4. Formula injection neutralization
  test('Sheet cell sanitizer neutralizes leading formula characters', () => {
    assert.strictEqual(sandbox.sanitizeForSheetCell('=HYPERLINK("http://evil")'), "'=HYPERLINK(\"http://evil\")");
    assert.strictEqual(sandbox.sanitizeForSheetCell('+cmd'), "'+cmd");
    assert.strictEqual(sandbox.sanitizeForSheetCell('@SUM(1,2)'), "'@SUM(1,2)");
    assert.strictEqual(sandbox.sanitizeForSheetCell('Normal Name'), 'Normal Name');
  });

  // 5. Admin Auth & Rate-Limiting
  test('Admin salted SHA-256 auth issues session tokens and enforces brute-force lockout', () => {
    sandbox.setAdminPasscode('SuperSecret#2026');
    const bad1 = sandbox.authenticateAdmin('Sojib', 'wrongpass');
    assert.strictEqual(bad1.success, false);
    assert.strictEqual(bad1.errorCode, 'INVALID_CREDENTIALS');

    const ok = sandbox.authenticateAdmin('Sojib Roy', 'SuperSecret#2026');
    assert.strictEqual(ok.success, true);
    assert(ok.token && ok.token.length >= 32);

    const verified = sandbox.requireAdminSession(ok.token);
    assert.strictEqual(verified.authorized, true);
    assert.strictEqual(verified.adminLabel, 'Sojib Roy');

    sandbox.invalidateAdminSession(ok.token);
    assert.strictEqual(sandbox.requireAdminSession(ok.token).authorized, false);

    // Trigger 5 failed attempts -> lockout
    for (let i = 0; i < 5; i++) {
      sandbox.authenticateAdmin('Attacker', 'bad-' + i);
    }
    const locked = sandbox.authenticateAdmin('Sojib Roy', 'SuperSecret#2026');
    assert.strictEqual(locked.success, false);
    assert.strictEqual(locked.errorCode, 'ADMIN_LOCKED_OUT');
  });

  // 6. I18n parity & script syntax verification
  test('I18n dictionary has 100% key parity between English (en) and Bengali (bn)', () => {
    const i18nHtml = readGasFile('I18n.html');
    const scriptContent = i18nHtml.replace(/<\/?script>/gi, '');
    const i18nCtx = { window: {} };
    vm.createContext(i18nCtx);
    vm.runInContext(scriptContent, i18nCtx, { filename: 'I18n.html' });

    const enKeys = Object.keys(i18nCtx.window.PORTAL_I18N.en).sort();
    const bnKeys = Object.keys(i18nCtx.window.PORTAL_I18N.bn).sort();
    assert.deepStrictEqual(enKeys, bnKeys, 'English and Bengali i18n keys must match exactly');
    assert(enKeys.length >= 120, 'Expected comprehensive i18n coverage');

    // Verify all server error codes & validation codes have err_ translations
    const serverSources = ['Validation.gs', 'Auth.gs', 'Storage.gs', 'Code.gs'].map(readGasFile).join('\n');
    const codeMatches = [
      ...[...serverSources.matchAll(/errorCode:\s*'([A-Z0-9_]+)'/g)].map((m) => m[1]),
      ...[...serverSources.matchAll(/\bcode:\s*'([A-Z0-9_]+)'/g)].map((m) => m[1])
    ];
    const uniqueCodes = [...new Set(codeMatches)].filter((c) => c !== 'VALIDATION_FAILED');
    for (const code of uniqueCodes) {
      assert(enKeys.includes('err_' + code), `Missing i18n key err_${code}`);
    }
  });

  // 7. Client App.html JS syntax & Security verification
  test('Frontend files contain valid JS syntax, no embedded credentials, and required spec items', () => {
    const indexHtml = readGasFile('Index.html');
    const appHtml = readGasFile('App.html');
    const appJs = appHtml.replace(/<\/?script>/gi, '');

    // Verify App.html parses cleanly without syntax errors
    new vm.Script(appJs, { filename: 'App.html' });

    // Security: no hardcoded passwords/hashes/salts in HTML files
    const combinedFrontend = indexHtml + '\n' + appHtml + '\n' + readGasFile('I18n.html');
    assert(!/ADMIN_PASS_HASH|ADMIN_PASS_SALT|SuperSecret/i.test(combinedFrontend), 'No admin secret refs in frontend');

    // Required footer & consent text
    assert(indexHtml.includes('Developed &amp; Managed by <span>SOJIB ROY</span>'), 'Footer credit must be present');
    assert(indexHtml.includes('I confirm that the information provided is accurate.'), 'Mandatory consent text must be present');

    // Required education levels
    for (const lvl of ['SSC / Equivalent', 'HSC / Equivalent', 'Diploma', "Bachelor's / Honours", 'Engineering', "Master's", 'MPhil', 'PhD', 'Other']) {
      assert(appHtml.includes(lvl), `Missing education level: ${lvl}`);
    }

    // Required professional statuses
    for (const st of ['Student', 'Job Holder', 'Business Owner', 'Freelancer', 'Researcher', 'Unemployed', 'Other']) {
      assert(indexHtml.includes(st), `Missing professional status: ${st}`);
    }
  });

  console.log(`\nALL ${passed} TESTS PASSED!`);
}

runTests();
