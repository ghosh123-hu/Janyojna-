import { Router, type Request } from 'express';
import {
  createSession,
  createUserWithProfile,
  createOtpAudit,
  consumeOtpAudit,
  ensureProfileForUser,
  getProfileRow,
  getUserByEmail,
  getUserById,
  hashPassword,
  refreshSession,
  revokeAllUserSessions,
  revokeSession,
  setPassword,
  updateUserRole,
  verifyPassword,
  type LocalUser,
  type UserRole,
} from '../authStore.ts';
import { extractBearerToken, requireAuth } from '../middleware/auth.ts';
import { mapProfileRowToClient } from '../mappers.ts';
import { isAdminEmail } from '../util.ts';
import { isSmtpConfigured, sendOtpEmail, type OtpPurpose } from '../services/mailer.ts';
import { otpManager } from '../services/otpStore.ts';

const router = Router();
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function getClientIp(req: Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim();
  }
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

function recordOtpAudit(params: {
  challengeId: string;
  email: string;
  purpose: OtpPurpose;
  otpHash: string;
  expiresAtMs: number;
}): void {
  try {
    createOtpAudit(params);
  } catch {
    // Audit persistence must never block OTP authentication.
  }
}

function consumeOtpAuditSafely(challengeId: string): void {
  try {
    consumeOtpAudit(challengeId);
  } catch {
    // Audit persistence must never block OTP authentication.
  }
}

function getDisplayName(user: LocalUser): string {
  const profile = getProfileRow(user.id);
  const profileName = typeof profile?.name === 'string' ? profile.name.trim() : '';
  return profileName || user.name.trim() || user.email.split('@')[0] || 'Citizen';
}

function applyAdminAllowlist(user: LocalUser): LocalUser {
  if (!isAdminEmail(user.email) || user.role === 'admin') return user;
  updateUserRole(user.id, 'admin');
  return { ...user, role: 'admin' };
}

function issueSessionPayload(user: LocalUser, status = 200) {
  const ensuredProfile = ensureProfileForUser(user);
  const session = createSession(user.id);
  return {
    status,
    body: {
      ok: true,
      user: {
        id: user.id,
        email: user.email,
        name: getDisplayName(user),
        role: user.role,
      },
      profile: mapProfileRowToClient(ensuredProfile),
      accessToken: session.accessToken,
      refreshToken: session.refreshToken,
      expiresAt: session.expiresAt,
    },
  };
}

// Step 1 of Sign Up: validate input, check duplicates, send 6-digit OTP via Gmail SMTP.
// The account is NOT created until /api/auth/verify-otp succeeds.
router.post('/register', async (req, res) => {
  try {
    const name = String(req.body?.name ?? '').trim();
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const password = String(req.body?.password ?? '');

    if (!name || name.length < 2 || name.length > 100) {
      res.status(400).json({ error: 'Please enter your full name (2–100 characters).' });
      return;
    }
    if (!email || !EMAIL_REGEX.test(email) || email.length > 254) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }
    if (password.length < 6 || password.length > 128) {
      res.status(400).json({ error: 'Password must be between 6 and 128 characters long.' });
      return;
    }

    if (getUserByEmail(email)) {
      res.status(409).json({
        error: 'An account with this email address is already registered. Please sign in instead.',
        code: 'EMAIL_ALREADY_EXISTS',
      });
      return;
    }

    if (!isSmtpConfigured()) {
      console.error('[auth] Registration OTP request rejected: SMTP is not configured on the server.');
      res.status(503).json({
        error: 'Unable to send OTP. Please try again.',
        code: 'SMTP_NOT_CONFIGURED',
      });
      return;
    }

    const challenge = otpManager.createChallenge({
      email,
      purpose: 'signup',
      payload: { kind: 'signup', name, email, password },
      clientIp: getClientIp(req),
    });

    if (!challenge.ok) {
      res.status(429).json({
        error: challenge.error,
        code: challenge.code,
        retryAfterSeconds: challenge.retryAfterSeconds,
      });
      return;
    }

    const mailResult = await sendOtpEmail({
      to: email,
      recipientName: name,
      otp: challenge.otp,
      purpose: 'signup',
      expiresMinutes: 5,
    });

    if (!mailResult.ok) {
      otpManager.discardChallenge(challenge.challengeId);
      const statusCode = mailResult.code === 'SMTP_NOT_CONFIGURED' ? 503 : 502;
      res.status(statusCode).json({
        error: mailResult.error,
        code: mailResult.code,
      });
      return;
    }

    recordOtpAudit({
      challengeId: challenge.challengeId,
      email,
      purpose: 'signup',
      otpHash: challenge.otpHash,
      expiresAtMs: challenge.expiresAt,
    });

    res.status(200).json({
      otpRequired: true,
      purpose: 'signup',
      challengeId: challenge.challengeId,
      maskedEmail: challenge.maskedEmail,
      expiresInSeconds: challenge.expiresInSeconds,
      resendCooldownSeconds: challenge.resendCooldownSeconds,
      message: 'OTP sent to your registered email address.',
    });
  } catch (err: unknown) {
    console.error(`[auth] Registration failed: ${err instanceof Error ? err.message : 'unknown error'}`);
    res.status(500).json({ error: 'Unable to initiate registration right now.' });
  }
});

// Step 1 of Login: verify email + password against the local account store,
// then send a 6-digit OTP via Gmail SMTP. No session is issued until OTP passes.
router.post('/login', async (req, res) => {
  try {
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const password = String(req.body?.password ?? '');

    if (!email || !EMAIL_REGEX.test(email) || !password) {
      res.status(400).json({ error: 'Please enter a valid email address and password.' });
      return;
    }

    const user = getUserByEmail(email);
    if (!user) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    const passwordValid = await verifyPassword(password, user.passwordHash);
    if (!passwordValid) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    if (!isSmtpConfigured()) {
      console.error('[auth] Login OTP request rejected: SMTP is not configured on the server.');
      res.status(503).json({
        error: 'Unable to send OTP. Please try again.',
        code: 'SMTP_NOT_CONFIGURED',
      });
      return;
    }

    const activeUser = applyAdminAllowlist(user);
    const displayName = getDisplayName(activeUser);

    const challenge = otpManager.createChallenge({
      email: activeUser.email,
      purpose: 'login',
      payload: {
        kind: 'login',
        userId: activeUser.id,
        email: activeUser.email,
        displayName,
        role: activeUser.role,
      },
      clientIp: getClientIp(req),
    });

    if (!challenge.ok) {
      res.status(429).json({
        error: challenge.error,
        code: challenge.code,
        retryAfterSeconds: challenge.retryAfterSeconds,
      });
      return;
    }

    const mailResult = await sendOtpEmail({
      to: activeUser.email,
      recipientName: displayName,
      otp: challenge.otp,
      purpose: 'login',
      expiresMinutes: 5,
    });

    if (!mailResult.ok) {
      otpManager.discardChallenge(challenge.challengeId);
      const statusCode = mailResult.code === 'SMTP_NOT_CONFIGURED' ? 503 : 502;
      res.status(statusCode).json({
        error: mailResult.error,
        code: mailResult.code,
      });
      return;
    }

    recordOtpAudit({
      challengeId: challenge.challengeId,
      email: activeUser.email,
      purpose: 'login',
      otpHash: challenge.otpHash,
      expiresAtMs: challenge.expiresAt,
    });

    res.json({
      otpRequired: true,
      purpose: 'login',
      challengeId: challenge.challengeId,
      maskedEmail: challenge.maskedEmail,
      expiresInSeconds: challenge.expiresInSeconds,
      resendCooldownSeconds: challenge.resendCooldownSeconds,
      message: 'OTP sent to your registered email address.',
    });
  } catch (err: unknown) {
    console.error(`[auth] Login failed: ${err instanceof Error ? err.message : 'unknown error'}`);
    res.status(500).json({ error: 'Unable to sign in right now.' });
  }
});

// Step 2 (Sign Up & Login): verify 6-digit OTP and activate/authenticate user.
router.post('/verify-otp', async (req, res) => {
  try {
    const challengeId = String(req.body?.challengeId ?? '').trim();
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const otp = String(req.body?.otp ?? '').trim();
    const purpose = req.body?.purpose === 'signup' ? 'signup' : req.body?.purpose === 'login' ? 'login' : null;

    if (!challengeId || !email || !EMAIL_REGEX.test(email) || !purpose) {
      res.status(400).json({ error: 'Invalid verification request parameters.' });
      return;
    }
    if (!/^\d{6}$/.test(otp)) {
      res.status(400).json({ error: 'Please enter the 6-digit numeric verification code.' });
      return;
    }

    const result = otpManager.verifyChallenge({ challengeId, email, purpose, otp });
    if (!result.ok) {
      const status =
        result.code === 'NOT_FOUND'
          ? 404
          : result.code === 'EXPIRED'
            ? 410
            : result.code === 'TOO_MANY_ATTEMPTS'
              ? 429
              : 401;
      res.status(status).json({
        error: result.error,
        code: result.code,
        remainingAttempts: result.remainingAttempts,
      });
      return;
    }

    consumeOtpAuditSafely(challengeId);

    const payload = result.payload;
    if (payload.kind === 'reset') {
      res.status(400).json({ error: 'Invalid verification request parameters.' });
      return;
    }

    if (payload.kind === 'signup') {
      if (getUserByEmail(payload.email)) {
        res.status(409).json({
          error: 'An account with this email already exists. Please sign in instead.',
          code: 'EMAIL_ALREADY_EXISTS',
        });
        return;
      }

      const passwordHash = await hashPassword(payload.password);
      const assignedRole: UserRole = isAdminEmail(payload.email) ? 'admin' : 'citizen';
      let created: LocalUser;
      try {
        created = createUserWithProfile({
          email: payload.email,
          name: payload.name,
          passwordHash,
          role: assignedRole,
        });
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : '';
        if (/unique constraint/i.test(message)) {
          res.status(409).json({
            error: 'An account with this email already exists. Please sign in instead.',
            code: 'EMAIL_ALREADY_EXISTS',
          });
          return;
        }
        throw error;
      }

      const issued = issueSessionPayload(created, 201);
      res.status(issued.status).json(issued.body);
      return;
    }

    const user = getUserById(payload.userId);
    if (!user || user.email !== payload.email) {
      res.status(401).json({
        error: 'Account not found. Please sign up or try signing in again.',
        code: 'ACCOUNT_NOT_FOUND',
      });
      return;
    }

    const activeUser = applyAdminAllowlist(user);
    const issued = issueSessionPayload(activeUser);
    res.status(issued.status).json(issued.body);
  } catch (err: unknown) {
    console.error(`[auth] OTP verification failed: ${err instanceof Error ? err.message : 'unknown error'}`);
    res.status(500).json({ error: 'Unable to verify OTP right now.' });
  }
});

// Resend a fresh 6-digit OTP for an active signup, login, or password-reset challenge.
router.post('/resend-otp', async (req, res) => {
  try {
    const challengeId = String(req.body?.challengeId ?? '').trim();
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const purpose =
      req.body?.purpose === 'signup'
        ? 'signup'
        : req.body?.purpose === 'login'
          ? 'login'
          : req.body?.purpose === 'reset'
            ? 'reset'
            : null;

    if (!challengeId || !email || !EMAIL_REGEX.test(email) || !purpose) {
      res.status(400).json({ error: 'Invalid resend OTP request parameters.' });
      return;
    }

    if (!isSmtpConfigured()) {
      console.error('[auth] Resend OTP request rejected: SMTP is not configured on the server.');
      res.status(503).json({
        error: 'Unable to send OTP. Please try again.',
        code: 'SMTP_NOT_CONFIGURED',
      });
      return;
    }

    const resend = otpManager.prepareResend({
      challengeId,
      email,
      purpose,
      clientIp: getClientIp(req),
    });

    if (!resend.ok) {
      const status =
        resend.code === 'NOT_FOUND' ? 404 : resend.code === 'EXPIRED' ? 410 : 429;
      res.status(status).json({
        error: resend.error,
        code: resend.code,
        retryAfterSeconds: resend.retryAfterSeconds,
      });
      return;
    }

    const existingUser = getUserByEmail(email);
    const mailResult = await sendOtpEmail({
      to: email,
      recipientName: existingUser ? getDisplayName(existingUser) : email.split('@')[0] || 'Citizen',
      otp: resend.otp,
      purpose,
      expiresMinutes: 5,
    });

    if (!mailResult.ok) {
      const statusCode = mailResult.code === 'SMTP_NOT_CONFIGURED' ? 503 : 502;
      res.status(statusCode).json({
        error: mailResult.error,
        code: mailResult.code,
      });
      return;
    }

    recordOtpAudit({
      challengeId: resend.challengeId,
      email,
      purpose,
      otpHash: resend.otpHash,
      expiresAtMs: resend.expiresAt,
    });

    res.json({
      ok: true,
      challengeId: resend.challengeId,
      purpose,
      maskedEmail: resend.maskedEmail,
      expiresInSeconds: resend.expiresInSeconds,
      resendCooldownSeconds: resend.resendCooldownSeconds,
      resendsRemaining: resend.resendsRemaining,
      message: 'OTP sent to your registered email address.',
    });
  } catch (err: unknown) {
    console.error(`[auth] Resend OTP failed: ${err instanceof Error ? err.message : 'unknown error'}`);
    res.status(500).json({ error: 'Unable to resend OTP right now.' });
  }
});

// Send password-reset OTP via Gmail SMTP. Response is identical for known and unknown emails.
router.post('/forgot-password', async (req, res) => {
  try {
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    if (!email || !EMAIL_REGEX.test(email)) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }

    if (!isSmtpConfigured()) {
      console.error('[auth] Password reset request rejected: SMTP is not configured on the server.');
      res.status(503).json({
        error: 'Unable to send reset code. Please try again.',
        code: 'SMTP_NOT_CONFIGURED',
      });
      return;
    }

    const user = getUserByEmail(email);
    const displayName = user ? getDisplayName(user) : email.split('@')[0] || 'Citizen';
    const challenge = otpManager.createChallenge({
      email,
      purpose: 'reset',
      payload: {
        kind: 'reset',
        userId: user?.id ?? '',
        email,
        displayName,
      },
      clientIp: getClientIp(req),
    });

    if (!challenge.ok) {
      res.status(429).json({
        error: challenge.error,
        code: challenge.code,
        retryAfterSeconds: challenge.retryAfterSeconds,
      });
      return;
    }

    if (user) {
      const mailResult = await sendOtpEmail({
        to: email,
        recipientName: displayName,
        otp: challenge.otp,
        purpose: 'reset',
        expiresMinutes: 5,
      });
      if (!mailResult.ok) {
        otpManager.discardChallenge(challenge.challengeId);
        const statusCode = mailResult.code === 'SMTP_NOT_CONFIGURED' ? 503 : 502;
        res.status(statusCode).json({
          error: mailResult.error,
          code: mailResult.code,
        });
        return;
      }
      recordOtpAudit({
        challengeId: challenge.challengeId,
        email,
        purpose: 'reset',
        otpHash: challenge.otpHash,
        expiresAtMs: challenge.expiresAt,
      });
    }

    res.json({
      ok: true,
      challengeId: challenge.challengeId,
      maskedEmail: challenge.maskedEmail,
      expiresInSeconds: challenge.expiresInSeconds,
      message: 'If an account matches this email, a password reset code has been sent.',
    });
  } catch (err: unknown) {
    console.error(`[auth] Password reset request failed: ${err instanceof Error ? err.message : 'unknown error'}`);
    res.status(500).json({ error: 'Unable to process password recovery right now.' });
  }
});

router.post('/reset-password', async (req, res) => {
  try {
    const challengeId = String(req.body?.challengeId ?? '').trim();
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const otp = String(req.body?.otp ?? '').trim();
    const newPassword = String(req.body?.newPassword ?? '');

    if (!challengeId || !email || !EMAIL_REGEX.test(email) || !/^\d{6}$/.test(otp)) {
      res.status(400).json({ error: 'Invalid password reset request.' });
      return;
    }
    if (newPassword.length < 6 || newPassword.length > 128) {
      res.status(400).json({ error: 'Password must be between 6 and 128 characters long.' });
      return;
    }

    const result = otpManager.verifyChallenge({ challengeId, email, purpose: 'reset', otp });
    if (!result.ok) {
      const status =
        result.code === 'NOT_FOUND'
          ? 404
          : result.code === 'EXPIRED'
            ? 410
            : result.code === 'TOO_MANY_ATTEMPTS'
              ? 429
              : 401;
      res.status(status).json({
        error: result.error,
        code: result.code,
        remainingAttempts: result.remainingAttempts,
      });
      return;
    }
    consumeOtpAuditSafely(challengeId);

    if (result.payload.kind !== 'reset' || !result.payload.userId) {
      res.status(400).json({ error: 'Invalid or expired password reset request.' });
      return;
    }

    const user = getUserById(result.payload.userId);
    if (!user || user.email !== email) {
      res.status(400).json({ error: 'Invalid or expired password reset request.' });
      return;
    }

    const passwordHash = await hashPassword(newPassword);
    setPassword(user.id, passwordHash);
    revokeAllUserSessions(user.id);
    res.json({ ok: true, message: 'Password reset successful. Please sign in with your new password.' });
  } catch (err: unknown) {
    console.error(`[auth] Password reset failed: ${err instanceof Error ? err.message : 'unknown error'}`);
    res.status(500).json({ error: 'Unable to reset password right now.' });
  }
});

// Refresh an expiring local session token (rotates both tokens).
router.post('/refresh', async (req, res) => {
  try {
    const refreshToken = String(req.body?.refreshToken ?? '').trim();
    if (!refreshToken) {
      res.status(400).json({ error: 'Refresh token required.' });
      return;
    }

    const rotated = refreshSession(refreshToken);
    if (!rotated) {
      res.status(401).json({ error: 'Session expired. Please sign in again.' });
      return;
    }

    res.json({
      accessToken: rotated.accessToken,
      refreshToken: rotated.refreshToken,
      expiresAt: rotated.expiresAt,
    });
  } catch (err: unknown) {
    console.error(`[auth] Session refresh failed: ${err instanceof Error ? err.message : 'unknown error'}`);
    res.status(500).json({ error: 'Could not refresh session.' });
  }
});

// Revoke the active session. Accepts access token and/or refresh token.
router.post('/logout', async (req, res) => {
  try {
    const accessToken = extractBearerToken(req);
    const refreshToken = String(req.body?.refreshToken ?? '').trim() || null;
    if (accessToken || refreshToken) {
      revokeSession({ accessToken, refreshToken });
    }
    res.json({ ok: true });
  } catch (err: unknown) {
    console.error(`[auth] Logout failed: ${err instanceof Error ? err.message : 'unknown error'}`);
    res.json({ ok: true });
  }
});

// Verify current session and return authenticated user + profile.
router.get('/me', requireAuth, async (req, res) => {
  try {
    const user = getUserById(req.authUser!.id);
    if (!user) {
      res.status(401).json({ error: 'Your session is invalid or expired. Please sign in again.' });
      return;
    }
    const profileRow = ensureProfileForUser(user);
    res.json({
      user: {
        id: user.id,
        email: user.email,
        name: getDisplayName(user),
        role: user.role,
      },
      profile: mapProfileRowToClient(profileRow),
    });
  } catch (err: unknown) {
    console.error(`[auth] Profile fetch failed: ${err instanceof Error ? err.message : 'unknown error'}`);
    res.status(500).json({ error: 'Could not load current user profile.' });
  }
});

export default router;
