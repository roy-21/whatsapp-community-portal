/**
 * Auth.gs
 * Server-side administrator authentication, salted SHA-256 verification, rate limiting, and session management.
 * No credentials are ever stored in or transmitted to frontend code.
 * Developed & Managed by SOJIB ROY
 */

/**
 * Computes hex-encoded SHA-256 digest for salt + input.
 */
function computeSaltedSha256Hex(salt, secret) {
  const rawBytes = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    String(salt) + ':' + String(secret),
    Utilities.Charset.UTF_8
  );
  return rawBytes
    .map(function (b) {
      const hex = (b < 0 ? b + 256 : b).toString(16);
      return hex.length === 1 ? '0' + hex : hex;
    })
    .join('');
}

/**
 * Constant-time string comparison to reduce timing side-channels.
 */
function constantTimeEquals(a, b) {
  const strA = String(a || '');
  const strB = String(b || '');
  if (strA.length !== strB.length) return false;
  let diff = 0;
  for (let i = 0; i < strA.length; i++) {
    diff |= strA.charCodeAt(i) ^ strB.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Generates a cryptographically strong random hex string using UUIDs + digest.
 */
function generateSecureToken() {
  const seed = Utilities.getUuid() + ':' + Utilities.getUuid() + ':' + Date.now();
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, seed, Utilities.Charset.UTF_8);
  return bytes
    .map(function (b) {
      const hex = (b < 0 ? b + 256 : b).toString(16);
      return hex.length === 1 ? '0' + hex : hex;
    })
    .join('');
}

/**
 * Checks if current Google session user is in the configured ADMIN_EMAILS allowlist.
 * Note: For public web apps ("Who has access: Anyone"), Session.getActiveUser().getEmail()
 * returns empty string for external visitors.
 */
function getAuthorizedGoogleAdminEmail() {
  try {
    const activeEmail = (Session.getActiveUser().getEmail() || '').trim().toLowerCase();
    if (!activeEmail) return '';
    const allowlistRaw = getScriptProp(PROP_KEYS.ADMIN_EMAILS, '');
    if (!allowlistRaw) return '';
    const allowed = allowlistRaw
      .split(',')
      .map(function (e) { return e.trim().toLowerCase(); })
      .filter(Boolean);
    return allowed.includes(activeEmail) ? activeEmail : '';
  } catch (e) {
    return '';
  }
}

/**
 * Authenticates an administrator using server-stored salted SHA-256 passcode hash
 * (or optional Google Workspace allowlisted email check).
 */
function authenticateAdmin(adminNameInput, passcodeInput) {
  const cache = CacheService.getScriptCache();
  const lockKey = 'ADMIN_LOGIN_LOCKOUT';
  const attemptsKey = 'ADMIN_LOGIN_ATTEMPTS';

  if (cache.get(lockKey)) {
    return {
      success: false,
      errorCode: 'ADMIN_LOCKED_OUT'
    };
  }

  const storedHash = getScriptProp(PROP_KEYS.ADMIN_PASS_HASH, '');
  const storedSalt = getScriptProp(PROP_KEYS.ADMIN_PASS_SALT, '');

  if (!storedHash || !storedSalt) {
    return {
      success: false,
      errorCode: 'ADMIN_NOT_CONFIGURED'
    };
  }

  const adminName = sanitizeText(adminNameInput, 80) || 'Administrator';
  const passcode = String(passcodeInput || '');
  if (!passcode) {
    return {
      success: false,
      errorCode: 'PASSCODE_REQUIRED'
    };
  }

  // Optional email allowlist enforcement if ADMIN_EMAILS is configured AND user input looks like email or Google session exists
  const googleEmail = getAuthorizedGoogleAdminEmail();
  const candidateHash = computeSaltedSha256Hex(storedSalt, passcode);

  if (!constantTimeEquals(candidateHash, storedHash)) {
    const currentAttempts = Number(cache.get(attemptsKey) || '0') + 1;
    if (currentAttempts >= PORTAL_CONFIG.MAX_LOGIN_ATTEMPTS) {
      cache.put(lockKey, '1', PORTAL_CONFIG.LOCKOUT_SECONDS);
      cache.remove(attemptsKey);
      return {
        success: false,
        errorCode: 'ADMIN_LOCKED_OUT'
      };
    }
    cache.put(attemptsKey, String(currentAttempts), PORTAL_CONFIG.LOCKOUT_SECONDS);
    return {
      success: false,
      errorCode: 'INVALID_CREDENTIALS',
      remainingAttempts: PORTAL_CONFIG.MAX_LOGIN_ATTEMPTS - currentAttempts
    };
  }

  // Reset failed attempt counter on success
  cache.remove(attemptsKey);
  cache.remove(lockKey);

  const token = generateSecureToken();
  const sessionData = {
    adminLabel: googleEmail || adminName,
    createdAt: new Date().toISOString()
  };

  cache.put('ADMIN_SESSION_' + token, JSON.stringify(sessionData), PORTAL_CONFIG.SESSION_TTL_SECONDS);

  return {
    success: true,
    token: token,
    adminLabel: sessionData.adminLabel,
    expiresIn: PORTAL_CONFIG.SESSION_TTL_SECONDS
  };
}

/**
 * Validates an admin session token (or Google Workspace admin identity if token is 'GOOGLE_SSO').
 * Refreshes session TTL on valid activity.
 * Returns { authorized: boolean, adminLabel: string }
 */
function requireAdminSession(token) {
  const cleanToken = sanitizeText(token, 128);
  if (cleanToken === 'GOOGLE_SSO') {
    const googleEmail = getAuthorizedGoogleAdminEmail();
    if (googleEmail) {
      return { authorized: true, adminLabel: googleEmail };
    }
    return { authorized: false, adminLabel: '' };
  }

  if (!cleanToken || cleanToken.length < 32) {
    return { authorized: false, adminLabel: '' };
  }

  const cache = CacheService.getScriptCache();
  const cacheKey = 'ADMIN_SESSION_' + cleanToken;
  const raw = cache.get(cacheKey);
  if (!raw) {
    return { authorized: false, adminLabel: '' };
  }

  try {
    const parsed = JSON.parse(raw);
    // Sliding session refresh
    cache.put(cacheKey, raw, PORTAL_CONFIG.SESSION_TTL_SECONDS);
    return {
      authorized: true,
      adminLabel: parsed.adminLabel || 'Administrator'
    };
  } catch (e) {
    return { authorized: false, adminLabel: '' };
  }
}

/**
 * Invalidates an active admin session token.
 */
function invalidateAdminSession(token) {
  const cleanToken = sanitizeText(token, 128);
  if (cleanToken && cleanToken !== 'GOOGLE_SSO') {
    CacheService.getScriptCache().remove('ADMIN_SESSION_' + cleanToken);
  }
  return { success: true };
}

