import { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import { hashPassword, verifyPassword, needsRehash, verifyDummyPassword, MAX_PASSWORD_LENGTH } from './argon2Service.js';
import {
  generateAccessToken,
  generateRawRefreshToken,
  hashRefreshToken,
  generateSessionId,
  generateFamilyId,
  verifyAccessToken,
  validateJwtSecretOnStartup,
  ACCESS_TOKEN_EXPIRATION_SECONDS,
  REFRESH_TOKEN_EXPIRATION_MS,
  GamingHubTokenPayload,
} from './tokenService.js';
import { authRepo, AuthCredential, AuthSession, REFRESH_GRACE_WINDOW_MS } from './authRepository.js';
import { authRateLimiter } from './authRateLimiter.js';
import { verifyFirebaseIdToken } from '../firebaseAdmin.js';
import { createEmailVerificationToken, hashEmailVerificationToken, sendVerificationEmail } from './emailVerificationService.js';

export interface GamingHubAuthenticatedRequest extends Request {
  gamingHubUser?: GamingHubTokenPayload;
}

/**
 * Validates email format according to standard RFC rules
 */
export function validateEmailFormat(email: string): boolean {
  if (!email || typeof email !== 'string') return false;
  const trimmed = email.trim();
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  return emailRegex.test(trimmed);
}

/**
 * Validates password strength:
 * - Minimum 8 characters, maximum 128 characters
 * - Contains at least one letter and one number
 */
export function validatePasswordStrength(password: string): { valid: boolean; reason?: string } {
  if (!password || typeof password !== 'string') {
    return { valid: false, reason: 'Password is required' };
  }
  if (password.length > MAX_PASSWORD_LENGTH) {
    return { valid: false, reason: `Password cannot exceed ${MAX_PASSWORD_LENGTH} characters` };
  }
  if (password.length < 8) {
    return { valid: false, reason: 'Password must be at least 8 characters long' };
  }
  if (!/[a-zA-Z]/.test(password)) {
    return { valid: false, reason: 'Password must contain at least one letter' };
  }
  if (!/[0-9]/.test(password)) {
    return { valid: false, reason: 'Password must contain at least one number' };
  }
  return { valid: true };
}

/**
 * POST /api/auth/register
 * 
 * Strict Account Ownership Policy:
 * Ordinary registration NEVER automatically attaches credentials to an existing Firebase UID
 * based solely on an email match. If an account already exists, the user must authenticate
 * through the dedicated /api/auth/link-credentials endpoint using a valid Firebase ID token.
 */
export async function handleRegister(req: Request, res: Response) {
  try {
    // Validate signing configuration before any account, profile, or session writes.
    // A missing/invalid production secret must not leave a partially registered account.
    validateJwtSecretOnStartup();

    const { email, password, displayName } = req.body || {};

    if (!email || typeof email !== 'string') {
      return res.status(400).json({
        success: false,
        error: 'Email is required',
        code: 'VALIDATION_ERROR',
      });
    }

    const normalizedEmail = email.trim().toLowerCase();
    if (!validateEmailFormat(normalizedEmail)) {
      return res.status(400).json({
        success: false,
        error: 'Please enter a valid email address (e.g. player@gaminghub.ng)',
        code: 'INVALID_EMAIL_FORMAT',
      });
    }

    const passwordValidation = validatePasswordStrength(password);
    if (!passwordValidation.valid) {
      return res.status(400).json({
        success: false,
        error: passwordValidation.reason,
        code: 'WEAK_PASSWORD',
      });
    }

    // 1. Check if independent credentials or deterministic email index already exist for this email
    const [existingCred, existingEmailIndex] = await Promise.all([
      authRepo.getCredentialByEmail(normalizedEmail),
      authRepo.getEmailIndex(normalizedEmail),
    ]);
    if (existingCred || existingEmailIndex) {
      return res.status(409).json({
        success: false,
        error: 'An account with this email address already exists. Please sign in instead.',
        code: 'EMAIL_ALREADY_IN_USE',
      });
    }

    // 2. Check if an existing Firebase player profile exists for this email without independent credentials
    const existingUser = await authRepo.findExistingUserByEmail(normalizedEmail);
    if (existingUser) {
      return res.status(409).json({
        success: false,
        error: 'An account with this email already exists in Gaming Hub. Please authenticate with your existing account to link credentials.',
        code: 'FIREBASE_ACCOUNT_EXISTS_LINKING_REQUIRED',
      });
    }

    // New independent registration: generate fresh gaming hub UID

    const userId = `gh_${crypto.randomBytes(14).toString('hex')}`;

    // Hash password with Argon2id

    const passwordHash = await hashPassword(password);

    const nowIso = new Date().toISOString();
    const newCredential: AuthCredential = {
      userId,
      email: normalizedEmail,
      passwordHash,
      failedLoginAttempts: 0,
      lockUntil: null,
      createdAt: nowIso,
      updatedAt: nowIso,
      emailVerified: false,
    };

    const finalDisplayName = (displayName && typeof displayName === 'string' && displayName.trim().length >= 2)
      ? displayName.trim()
      : normalizedEmail.split('@')[0];

    let userProfile;
    try {
      const regResult = await authRepo.registerMemberAtomic({
        credential: newCredential,
        profile: {
          id: userId,
          email: normalizedEmail,
          phoneNumber: '',
          displayName: finalDisplayName,
          role: 'user',
          createdAt: nowIso,
        },
        initialBalance: 0,
      });
      userProfile = regResult.user;
    } catch (atomicErr: any) {
      if (atomicErr.code === 'EMAIL_ALREADY_IN_USE' || atomicErr.code === 'CREDENTIALS_ALREADY_LINKED') {
        return res.status(409).json({
          success: false,
          error: 'An account with this email already exists.',
          code: 'EMAIL_ALREADY_IN_USE',
        });
      }
      throw atomicErr;
    }


    // Independent registrations remain unauthenticated until a single-use email token is consumed.
    const verification = createEmailVerificationToken();
    await authRepo.createEmailVerificationToken({
      tokenHash: verification.tokenHash,
      userId,
      email: normalizedEmail,
      expiresAt: verification.expiresAt,
      createdAt: nowIso,
    });
    const emailSent = await sendVerificationEmail(normalizedEmail, verification.token);

    return res.status(201).json({
      success: true,
      monetization: 'free-to-play',
      verificationRequired: true,
      emailDelivery: emailSent ? 'sent' : 'not_configured_or_unavailable',
      message: emailSent
        ? 'Account created. Check your email for the verification link before signing in.'
        : 'Account created, but the verification email could not be sent yet. Use resend verification after email delivery is configured.',
      user: {
        id: userId,
        email: normalizedEmail,
        displayName: userProfile.displayName,
        role: userProfile.role,
        createdAt: userProfile.createdAt,
      },
    });
  } catch (err: any) {
    console.error('[AuthController] Registration error:', err);
    return res.status(500).json({
      success: false,
      error: 'An unexpected error occurred during registration. Please try again.',
      code: 'INTERNAL_SERVER_ERROR',
    });
  }
}

/**
 * POST /api/auth/link-credentials
 * 
 * Secure Credential Linking Endpoint:
 * Allows an existing authenticated Firebase user to create independent Gaming Hub credentials.
 * Strict Requirements:
 * - Requires Authorization: Bearer <firebaseIdToken>
 * - Verifies token with Firebase Admin Auth
 * - Identity (UID and Email) is derived exclusively from verified token claims (client-supplied IDs ignored)
 * - Prevents duplicate linking if credentials already exist
 * - Preserves the existing Firebase UID and player profile; legacy financial records are not modified
 */
export async function handleLinkCredentials(req: Request, res: Response) {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({
        success: false,
        error: 'Unauthorized: Missing or malformed Authorization header. Firebase ID token required.',
        code: 'AUTH_HEADER_MISSING',
      });
    }

    const firebaseToken = authHeader.substring(7).trim();
    if (!firebaseToken) {
      return res.status(401).json({
        success: false,
        error: 'Unauthorized: Bearer token is empty.',
        code: 'AUTH_TOKEN_EMPTY',
      });
    }

    let authenticatedFirebaseUser;
    try {
      // Enforce revocation checking for sensitive credential linking operation
      authenticatedFirebaseUser = await verifyFirebaseIdToken(firebaseToken, true);
    } catch (err: any) {
      return res.status(401).json({
        success: false,
        error: 'Unauthorized: Invalid, expired, or revoked Firebase authentication token.',
        code: 'FIREBASE_TOKEN_INVALID',
      });
    }

    const tokenUid = authenticatedFirebaseUser.uid;
    const tokenEmail = authenticatedFirebaseUser.email;

    if (!tokenUid || !tokenEmail) {
      return res.status(400).json({
        success: false,
        error: 'The authenticated Firebase session must have an associated email address to link credentials.',
        code: 'FIREBASE_EMAIL_REQUIRED',
      });
    }

    // Require verified email status on the Firebase account before linking independent credentials
    if (!authenticatedFirebaseUser.emailVerified) {
      return res.status(403).json({
        success: false,
        error: 'Firebase email address must be verified before linking independent credentials.',
        code: 'FIREBASE_EMAIL_UNVERIFIED',
      });
    }

    const normalizedTokenEmail = tokenEmail.trim().toLowerCase();

    // If client supplied an email in request body, it MUST match the token's email
    if (req.body?.email) {
      const bodyEmail = String(req.body.email).trim().toLowerCase();
      if (bodyEmail !== normalizedTokenEmail) {
        return res.status(400).json({
          success: false,
          error: 'The provided email does not match the authenticated Firebase account email.',
          code: 'EMAIL_MISMATCH',
        });
      }
    }

    const { password } = req.body || {};
    const passwordValidation = validatePasswordStrength(password);
    if (!passwordValidation.valid) {
      return res.status(400).json({
        success: false,
        error: passwordValidation.reason,
        code: 'WEAK_PASSWORD',
      });
    }

    const clientIp = authRateLimiter.getClientIp(req);
    const nowIso = new Date().toISOString();

    // Enforce failed-attempt throttling for account-linking recovery using existing (email, ip) limits
    const attemptCheck = authRateLimiter.checkFailedLoginAllowed(normalizedTokenEmail, clientIp);
    if (!attemptCheck.allowed) {
      res.setHeader('Retry-After', attemptCheck.retryAfterSeconds.toString());
      return res.status(429).json({
        success: false,
        error: `Too many failed verification attempts. Please wait ${attemptCheck.retryAfterSeconds} seconds before trying again.`,
        code: 'RATE_LIMIT_EXCEEDED',
        retryAfter: attemptCheck.retryAfterSeconds,
      });
    }

    // Check if credentials are already linked to this UID
    const existingCredByUid = await authRepo.getCredentialByUserId(tokenUid);
    if (existingCredByUid) {
      // Check if credentials belong to this exact verified member and normalized email
      if (existingCredByUid.email.trim().toLowerCase() === normalizedTokenEmail) {
        // Safe Account-Linking Recovery:
        // The legitimate owner has verified ownership via their Firebase ID token
        // and provides the matching password for their linked credentials.
        const passwordMatches = await verifyPassword(existingCredByUid.passwordHash, password);
        if (passwordMatches) {
          await authRepo.updateCredential(tokenUid, { emailVerified: true });
          // Clear failed attempt tracking only upon successful password verification
          authRateLimiter.resetFailedLogin(normalizedTokenEmail, clientIp);

          // Safely backfill deterministic email index for pre-index legacy credentials
          await authRepo.ensureEmailIndex(tokenUid, normalizedTokenEmail, existingCredByUid.createdAt);

          let userProfile = await authRepo.getUserProfile(tokenUid);
          if (!userProfile) {
            userProfile = await authRepo.ensureUserProfile({
              id: tokenUid,
              email: normalizedTokenEmail,
              phoneNumber: authenticatedFirebaseUser.phoneNumber || '',
              displayName: req.body?.displayName?.trim() || normalizedTokenEmail.split('@')[0],
              role: 'user',
              createdAt: existingCredByUid.createdAt,
            });
          }

          const sessionId = generateSessionId();
          const familyId = generateFamilyId();
          const rawRefreshToken = generateRawRefreshToken();
          const refreshTokenHash = hashRefreshToken(rawRefreshToken);
          const userAgent = req.headers['user-agent'] || 'unknown';

          const session: AuthSession = {
            sessionId,
            userId: tokenUid,
            familyId,
            refreshTokenHash,
            previousRefreshTokenHash: null,
            consumedTokenHashes: [],
            isRevoked: false,
            revokedReason: null,
            expiresAt: Date.now() + REFRESH_TOKEN_EXPIRATION_MS,
            createdAt: nowIso,
            lastRotatedAt: nowIso,
            userAgent,
            ip: clientIp,
          };

          await authRepo.createSession(session);

          const accessToken = generateAccessToken({
            sub: tokenUid,
            uid: tokenUid,
            email: normalizedTokenEmail,
            sessionId,
            role: userProfile.role || 'user',
          });

          return res.status(200).json({
            success: true,
            recovered: true,
            message: 'Account credentials already linked. Authenticated session established.',
            user: {
              id: tokenUid,
              email: normalizedTokenEmail,
              displayName: userProfile.displayName,
              role: userProfile.role,
              createdAt: userProfile.createdAt,
            },
            tokens: {
              accessToken,
              refreshToken: rawRefreshToken,
              expiresIn: ACCESS_TOKEN_EXPIRATION_SECONDS,
              tokenType: 'Bearer',
            },
          });
        }

        // Failed recovery password verification: record against (email, ip) rate limiter
        const recordResult = authRateLimiter.recordFailedLogin(normalizedTokenEmail, clientIp);
        if (!recordResult.allowed) {
          res.setHeader('Retry-After', recordResult.retryAfterSeconds.toString());
          return res.status(429).json({
            success: false,
            error: `Too many failed verification attempts. Please wait ${recordResult.retryAfterSeconds} seconds before trying again.`,
            code: 'RATE_LIMIT_EXCEEDED',
            retryAfter: recordResult.retryAfterSeconds,
          });
        }
      }

      return res.status(409).json({
        success: false,
        error: 'Unable to link or verify independent credentials for this account.',
        code: 'CREDENTIALS_ALREADY_LINKED',
      });
    }

    // Pre-check email index and legacy credentials without revealing ownership to caller
    const [existingCredByEmail, existingEmailIndex] = await Promise.all([
      authRepo.getCredentialByEmail(normalizedTokenEmail),
      authRepo.getEmailIndex(normalizedTokenEmail),
    ]);
    if (
      (existingCredByEmail && existingCredByEmail.userId !== tokenUid) ||
      (existingEmailIndex && existingEmailIndex.userId !== tokenUid)
    ) {
      return res.status(409).json({
        success: false,
        error: 'Unable to link or verify independent credentials for this account.',
        code: 'CREDENTIALS_ALREADY_LINKED',
      });
    }

    // Hash password with Argon2id
    const passwordHash = await hashPassword(password);

    const credential: AuthCredential = {
      userId: tokenUid,
      email: normalizedTokenEmail,
      passwordHash,
      failedLoginAttempts: 0,
      lockUntil: null,
      createdAt: nowIso,
      updatedAt: nowIso,
      emailVerified: true,
    };

    // Atomic transaction: creates credential and deterministic email index together
    try {
      await authRepo.createCredentialAtomic(credential);
    } catch (atomicErr: any) {
      if (atomicErr.code === 'CREDENTIALS_ALREADY_LINKED' || atomicErr.code === 'EMAIL_ALREADY_LINKED') {
        return res.status(409).json({
          success: false,
          error: 'Unable to link or verify independent credentials for this account.',
          code: 'CREDENTIALS_ALREADY_LINKED',
        });
      }
      throw atomicErr;
    }


    // Ensure the player profile exists for this verified UID
    let existingProfile = await authRepo.getUserProfile(tokenUid);
    if (!existingProfile) {
      existingProfile = await authRepo.ensureUserProfile({
        id: tokenUid,
        email: normalizedTokenEmail,
        phoneNumber: authenticatedFirebaseUser.phoneNumber || '',
        displayName: req.body?.displayName?.trim() || normalizedTokenEmail.split('@')[0],
        role: 'user',
        createdAt: nowIso,
      });
    }

    // Create session and issue tokens (reuse clientIp captured above)
    const sessionId = generateSessionId();
    const familyId = generateFamilyId();
    const rawRefreshToken = generateRawRefreshToken();
    const refreshTokenHash = hashRefreshToken(rawRefreshToken);
    const userAgent = req.headers['user-agent'] || 'unknown';

    const session: AuthSession = {
      sessionId,
      userId: tokenUid,
      familyId,
      refreshTokenHash,
      previousRefreshTokenHash: null,
      consumedTokenHashes: [],
      isRevoked: false,
      revokedReason: null,
      expiresAt: Date.now() + REFRESH_TOKEN_EXPIRATION_MS,
      createdAt: nowIso,
      lastRotatedAt: nowIso,
      userAgent,
      ip: clientIp,
    };

    await authRepo.createSession(session);

    const accessToken = generateAccessToken({
      sub: tokenUid,
      uid: tokenUid,
      email: normalizedTokenEmail,
      sessionId,
      role: existingProfile.role || 'user',
    });

    return res.status(201).json({
      success: true,
      monetization: 'free-to-play',
      message: 'Credentials successfully linked to existing Firebase account.',
      user: {
        id: tokenUid,
        email: normalizedTokenEmail,
        displayName: existingProfile.displayName,
        role: existingProfile.role,
        createdAt: existingProfile.createdAt,
      },
      tokens: {
        accessToken,
        refreshToken: rawRefreshToken,
        expiresIn: ACCESS_TOKEN_EXPIRATION_SECONDS,
        tokenType: 'Bearer',
      },
    });
  } catch (err: any) {
    console.error('[AuthController] Link credentials error:', err);
    return res.status(500).json({
      success: false,
      error: 'An unexpected error occurred while linking credentials.',
      code: 'INTERNAL_SERVER_ERROR',
    });
  }
}


/**
 * POST /api/auth/login
 */
export async function handleLogin(req: Request, res: Response) {
  try {
    const { email, password } = req.body || {};

    if (!email || !password || typeof email !== 'string' || typeof password !== 'string') {
      return res.status(400).json({
        success: false,
        error: 'Email and password are required',
        code: 'VALIDATION_ERROR',
      });
    }

    const normalizedEmail = email.trim().toLowerCase();
    const clientIp = authRateLimiter.getClientIp(req);

    // Generic error message to prevent user enumeration
    const invalidCredentialsResponse = () =>
      res.status(401).json({
        success: false,
        error: 'Incorrect email or password. Please verify your credentials or reset your password.',
        code: 'INVALID_CREDENTIALS',
      });

    // Enforce 128-character limit early
    if (password.length > MAX_PASSWORD_LENGTH) {
      return invalidCredentialsResponse();
    }

    // IP-scoped and composite (email, ip) rate-limiting to prevent global account lockout DoS
    const attemptCheck = authRateLimiter.checkFailedLoginAllowed(normalizedEmail, clientIp);
    if (!attemptCheck.allowed) {
      res.setHeader('Retry-After', attemptCheck.retryAfterSeconds.toString());
      return res.status(429).json({
        success: false,
        error: `Too many failed login attempts. Please wait ${attemptCheck.retryAfterSeconds} seconds before trying again.`,
        code: 'RATE_LIMIT_EXCEEDED',
        retryAfter: attemptCheck.retryAfterSeconds,
      });
    }

    const cred = await authRepo.getCredentialByEmail(normalizedEmail);

    if (!cred) {
      // User does not exist: run dummy Argon2 verification to equalize timing (~60-90ms)
      await verifyDummyPassword(password);
      authRateLimiter.recordFailedLogin(normalizedEmail, clientIp);
      return invalidCredentialsResponse();
    }

    // Verify Argon2id password hash
    const isValid = await verifyPassword(cred.passwordHash, password);

    if (!isValid) {
      const recordResult = authRateLimiter.recordFailedLogin(normalizedEmail, clientIp);
      if (!recordResult.allowed) {
        res.setHeader('Retry-After', recordResult.retryAfterSeconds.toString());
        return res.status(429).json({
          success: false,
          error: `Too many failed login attempts. Please wait ${recordResult.retryAfterSeconds} seconds before trying again.`,
          code: 'RATE_LIMIT_EXCEEDED',
          retryAfter: recordResult.retryAfterSeconds,
        });
      }
      return invalidCredentialsResponse();
    }

    if (cred.emailVerified === false) {
      return res.status(403).json({
        success: false,
        error: 'Please verify your email address before signing in. You can request a new verification link.',
        code: 'EMAIL_NOT_VERIFIED',
      });
    }

    // Successful login: reset failed attempts for this (email, ip) pair
    authRateLimiter.resetFailedLogin(normalizedEmail, clientIp);

    // Safely lazy-backfill deterministic email index for legacy pre-index credentials
    authRepo
      .ensureEmailIndex(cred.userId, cred.email, cred.createdAt)
      .catch((e) => console.warn('[AuthController] Lazy email index backfill error:', e.message));

    // Check if Argon2 hash needs rehash due to upgraded parameters
    if (needsRehash(cred.passwordHash)) {
      hashPassword(password)
        .then((newHash) => authRepo.updateCredential(cred.userId, { passwordHash: newHash }))
        .catch((e) => console.warn('[AuthController] Background rehash error:', e.message));
    }

    // Fetch user profile
    const userProfile = await authRepo.getUserProfile(cred.userId);
    const nowIso = new Date().toISOString();

    // Create new session
    const sessionId = generateSessionId();
    const familyId = generateFamilyId();
    const rawRefreshToken = generateRawRefreshToken();
    const refreshTokenHash = hashRefreshToken(rawRefreshToken);
    const userAgent = req.headers['user-agent'] || 'unknown';

    const session: AuthSession = {
      sessionId,
      userId: cred.userId,
      familyId,
      refreshTokenHash,
      previousRefreshTokenHash: null,
      consumedTokenHashes: [],
      isRevoked: false,
      revokedReason: null,
      expiresAt: Date.now() + REFRESH_TOKEN_EXPIRATION_MS,
      createdAt: nowIso,
      lastRotatedAt: nowIso,
      userAgent,
      ip: clientIp,
    };

    await authRepo.createSession(session);

    const normalizedCredEmail = cred.email.trim().toLowerCase();

    const accessToken = generateAccessToken({
      sub: cred.userId,
      uid: cred.userId,
      email: normalizedCredEmail,
      sessionId,
      role: userProfile?.role || 'user',
    });

    return res.json({
      success: true,
      monetization: 'free-to-play',
      user: {
        id: cred.userId,
        email: normalizedCredEmail,
        displayName: userProfile?.displayName || normalizedCredEmail.split('@')[0],
        role: userProfile?.role || 'user',
        createdAt: userProfile?.createdAt || cred.createdAt,
      },
      tokens: {
        accessToken,
        refreshToken: rawRefreshToken,
        expiresIn: ACCESS_TOKEN_EXPIRATION_SECONDS,
        tokenType: 'Bearer',
      },
    });
  } catch (err: any) {
    console.error('[AuthController] Login error:', err);
    return res.status(500).json({
      success: false,
      error: 'An unexpected error occurred during login. Please try again.',
      code: 'INTERNAL_SERVER_ERROR',
    });
  }
}

/**
 * POST /api/auth/refresh
 * 
 * Secure Refresh-Token Rotation with Concurrency Grace Window:
 * - Current valid token: Rotates atomically, adds previous token to bounded history.
 * - Consumed token within grace window (25s): Recognizes multi-tab race / network retry;
 *   returns 409 CONCURRENT_REFRESH without revoking the session family.
 * - Consumed token outside grace window (>25s): Confirmed token theft/replay attack;
 *   immediately revokes entire token family and returns 401 AUTH_REPLAY_ATTACK_DETECTED.
 */
export async function handleRefresh(req: Request, res: Response) {
  try {
    const { refreshToken } = req.body || {};

    if (!refreshToken || typeof refreshToken !== 'string') {
      return res.status(400).json({
        success: false,
        error: 'Refresh token is required',
        code: 'MISSING_REFRESH_TOKEN',
      });
    }

    const providedTokenHash = hashRefreshToken(refreshToken);

    // Look up session by either current active token or consumed token history
    const sessionResult = await authRepo.findSessionByTokenHash(providedTokenHash);

    if (!sessionResult || sessionResult.session.isRevoked) {
      return res.status(401).json({
        success: false,
        error: 'Invalid or revoked refresh token. Please sign in again.',
        code: 'AUTH_TOKEN_INVALID',
      });
    }

    const { session, isCurrent, isConsumed, consumedRecord } = sessionResult;

    const sessionCredential = await authRepo.getCredentialByUserId(session.userId);
    if (!sessionCredential || sessionCredential.emailVerified === false) {
      return res.status(403).json({
        success: false,
        error: 'Email verification is required before this session can be refreshed.',
        code: 'EMAIL_NOT_VERIFIED',
      });
    }

    // Optional cryptographic idempotency key for safe lost-response retry recovery
    const clientKey = req.body?.idempotencyKey || req.headers['x-idempotency-key'];
    const effectiveIdempotencyKey = (typeof clientKey === 'string' && clientKey.trim().length >= 8)
      ? clientKey.trim()
      : null;

    // Case 1: Consumed token presented
    if (isConsumed) {
      const consumedAt = consumedRecord?.consumedAt || new Date(session.lastRotatedAt).getTime() || 0;
      const elapsedMs = Date.now() - consumedAt;

      if (elapsedMs <= REFRESH_GRACE_WINDOW_MS) {
        // Safe Lost-Response Recovery:
        // If the client supplies the identical idempotency key bound to the rotation whose response was dropped,
        // safely re-rotate the session to a fresh token generation, invalidating the unacknowledged token.
        if (effectiveIdempotencyKey) {
          const idempotencyKeyHash = hashRefreshToken(effectiveIdempotencyKey);
          const newRawRefreshToken = generateRawRefreshToken();
          const newRefreshTokenHash = hashRefreshToken(newRawRefreshToken);

          const recoveredSession = await authRepo.recoverLostSessionResponse(
            session.sessionId,
            providedTokenHash,
            idempotencyKeyHash,
            newRefreshTokenHash
          );

          if (recoveredSession) {
            const userProfile = await authRepo.getUserProfile(recoveredSession.userId);
            const cred = await authRepo.getCredentialByUserId(recoveredSession.userId);

            const accessToken = generateAccessToken({
              sub: recoveredSession.userId,
              uid: recoveredSession.userId,
              email: cred?.email || '',
              sessionId: recoveredSession.sessionId,
              role: userProfile?.role || 'user',
            });

            return res.json({
              success: true,
              recovered: true,
              tokens: {
                accessToken,
                refreshToken: newRawRefreshToken,
                expiresIn: ACCESS_TOKEN_EXPIRATION_SECONDS,
                tokenType: 'Bearer',
              },
            });
          }
        }

        // Fail-Closed: If no matching idempotency key was supplied or recovery failed,
        // do NOT return active tokens to an untrusted requester possessing only a consumed token hash.
        return res.status(409).json({
          success: false,
          error: 'A token refresh operation is currently in progress or recently completed. If you did not receive new tokens, please retry with your matching idempotency key.',
          code: 'CONCURRENT_REFRESH',
          retryable: true,
          graceWindowActive: true,
        });
      }

      // Outside grace window: Confirmed replay attack!
      console.warn(
        `[AuthController] SECURITY ALERT: Refresh token reuse detected outside grace window (${elapsedMs}ms elapsed) for session ${session.sessionId}, user ${session.userId}! Revoking token family ${session.familyId}.`
      );
      await authRepo.revokeFamily(session.familyId, 'replay_attack_detected');
      return res.status(401).json({
        success: false,
        error: 'Refresh token reuse detected. Your session has been revoked for security. Please sign in again.',
        code: 'AUTH_REPLAY_ATTACK_DETECTED',
      });
    }

    // Case 2: Active current token presented
    if (isCurrent) {
      if (session.expiresAt <= Date.now()) {
        await authRepo.revokeSession(session.sessionId, 'expired');
        return res.status(401).json({
          success: false,
          error: 'Refresh token has expired. Please sign in again.',
          code: 'AUTH_TOKEN_EXPIRED',
        });
      }

      // Atomically rotate refresh token
      const newRawRefreshToken = generateRawRefreshToken();
      const newRefreshTokenHash = hashRefreshToken(newRawRefreshToken);
      const idempotencyKeyHash = effectiveIdempotencyKey ? hashRefreshToken(effectiveIdempotencyKey) : null;

      try {
        await authRepo.rotateSessionToken(
          session.sessionId,
          providedTokenHash,
          newRefreshTokenHash,
          idempotencyKeyHash
        );
      } catch (rotationErr: any) {
        if (rotationErr.code === 'CONCURRENT_ROTATION_CONFLICT') {
          return res.status(409).json({
            success: false,
            error: 'A token refresh operation is currently in progress. If you did not receive new tokens, please retry shortly with your matching idempotency key.',
            code: 'CONCURRENT_REFRESH',
            retryable: true,
            graceWindowActive: true,
          });
        }
        throw rotationErr;
      }

      const userProfile = await authRepo.getUserProfile(session.userId);
      const cred = await authRepo.getCredentialByUserId(session.userId);

      const accessToken = generateAccessToken({
        sub: session.userId,
        uid: session.userId,
        email: cred?.email || '',
        sessionId: session.sessionId,
        role: userProfile?.role || 'user',
      });

      return res.json({
        success: true,
        user: userProfile ? {
          id: userProfile.id,
          email: cred?.email || (userProfile as any)?.email || '',
          displayName: userProfile.displayName,
          role: userProfile.role,
          createdAt: userProfile.createdAt,
        } : null,
        tokens: {
          accessToken,
          refreshToken: newRawRefreshToken,
          expiresIn: ACCESS_TOKEN_EXPIRATION_SECONDS,
          tokenType: 'Bearer',
        },
      });
    }


    return res.status(401).json({
      success: false,
      error: 'Invalid or unrecognized refresh token.',
      code: 'AUTH_TOKEN_INVALID',
    });
  } catch (err: any) {
    console.error('[AuthController] Token refresh error:', err);
    return res.status(500).json({
      success: false,
      error: 'An unexpected error occurred while refreshing authentication token.',
      code: 'INTERNAL_SERVER_ERROR',
    });
  }
}


/**
 * POST /api/auth/verify-email — atomically consumes a one-time token.
 */
export async function handleVerifyEmail(req: Request, res: Response) {
  try {
    const token = req.body?.token;
    if (typeof token !== 'string' || token.length < 32 || token.length > 128) {
      return res.status(400).json({ success: false, error: 'A valid verification token is required.', code: 'INVALID_VERIFICATION_TOKEN' });
    }
    const consumed = await authRepo.consumeEmailVerificationToken(hashEmailVerificationToken(token));
    if (!consumed) {
      return res.status(400).json({ success: false, error: 'This verification link is invalid, expired, or already used. Request a new link.', code: 'VERIFICATION_TOKEN_INVALID_OR_EXPIRED' });
    }
    return res.json({ success: true, verified: true, message: 'Email verified. You can now sign in.' });
  } catch (err: any) {
    console.error('[AuthController] Email verification error:', err);
    return res.status(500).json({ success: false, error: 'Unable to verify this email right now.', code: 'INTERNAL_SERVER_ERROR' });
  }
}

/**
 * POST /api/auth/resend-verification — generic response avoids email enumeration.
 */
export async function handleResendVerification(req: Request, res: Response) {
  try {
    const email = req.body?.email;
    if (typeof email !== 'string' || !validateEmailFormat(email.trim())) {
      return res.status(400).json({ success: false, error: 'A valid email address is required.', code: 'INVALID_EMAIL_FORMAT' });
    }
    const normalizedEmail = email.trim().toLowerCase();
    const credential = await authRepo.getCredentialByEmail(normalizedEmail);
    if (credential && credential.emailVerified === false) {
      const verification = createEmailVerificationToken();
      await authRepo.createEmailVerificationToken({
        tokenHash: verification.tokenHash,
        userId: credential.userId,
        email: normalizedEmail,
        expiresAt: verification.expiresAt,
        createdAt: new Date().toISOString(),
      });
      await sendVerificationEmail(normalizedEmail, verification.token);
    }
    return res.json({
      success: true,
      message: 'If an unverified Gaming Hub account exists for this address, a verification email will be sent.',
    });
  } catch (err: any) {
    console.error('[AuthController] Verification resend error:', err);
    return res.status(500).json({ success: false, error: 'Unable to process the verification request right now.', code: 'INTERNAL_SERVER_ERROR' });
  }
}

/**
 * POST /api/auth/logout
 */
export async function handleLogout(req: Request, res: Response) {
  try {
    const { refreshToken } = req.body || {};
    let revoked = false;

    if (refreshToken && typeof refreshToken === 'string') {
      const hash = hashRefreshToken(refreshToken);
      const session = await authRepo.findSessionByRefreshTokenHash(hash);
      if (session) {
        await authRepo.revokeSession(session.sessionId, 'logout');
        revoked = true;
      }
    }

    // Also check Bearer access token if provided
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.substring(7).trim();
      try {
        const claims = verifyAccessToken(token);
        if (claims.sessionId) {
          await authRepo.revokeSession(claims.sessionId, 'logout');
          revoked = true;
        }
      } catch {
        // Ignore token verification errors during logout
      }
    }

    return res.json({
      success: true,
      message: 'Logged out successfully',
      sessionRevoked: revoked,
    });
  } catch (err: any) {
    console.error('[AuthController] Logout error:', err);
    return res.status(500).json({
      success: false,
      error: 'An unexpected error occurred during logout.',
      code: 'INTERNAL_SERVER_ERROR',
    });
  }
}

/**
 * Middleware: authenticateGamingHubToken
 * Optional middleware for routes that wish to authenticate via Gaming Hub JWT access tokens.
 * Validates the JWT signature and verifies that the session is still active and not revoked.
 */
export async function authenticateGamingHubToken(
  req: GamingHubAuthenticatedRequest,
  res: Response,
  next: NextFunction
) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({
      success: false,
      error: 'Unauthorized: Missing or malformed Authorization header.',
      code: 'AUTH_HEADER_MISSING',
    });
  }

  const token = authHeader.substring(7).trim();
  try {
    const decoded = verifyAccessToken(token);

    // Verify session has not been revoked
    if (decoded.sessionId) {
      const session = await authRepo.getSessionById(decoded.sessionId);
      if (!session || session.isRevoked) {
        return res.status(401).json({
          success: false,
          error: 'Unauthorized: Session has been revoked or expired.',
          code: 'SESSION_REVOKED',
        });
      }
    }

    const credential = await authRepo.getCredentialByUserId(decoded.uid);
    if (!credential || credential.emailVerified === false) {
      return res.status(403).json({
        success: false,
        error: 'Email verification is required.',
        code: 'EMAIL_NOT_VERIFIED',
      });
    }

    req.gamingHubUser = decoded;
    next();
  } catch (err: any) {
    const isExpired = err.name === 'TokenExpiredError';
    return res.status(401).json({
      success: false,
      error: isExpired ? 'Unauthorized: Token has expired.' : 'Unauthorized: Invalid token.',
      code: isExpired ? 'TOKEN_EXPIRED' : 'TOKEN_INVALID',
    });
  }
}
