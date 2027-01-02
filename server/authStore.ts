import crypto from 'node:crypto';
import { getAuthDb } from './db.ts';

export type UserRole = 'citizen' | 'admin';

export interface LocalUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  passwordHash: string;
  emailVerifiedAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface AuthenticatedLocalUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
}

interface UserRow {
  id: string;
  email: string;
  name: string;
  role: string;
  password_hash: string;
  email_verified_at: string;
  created_at: string;
  updated_at: string;
  profile_name?: string | null;
}

interface ProfileRow {
  id: string;
  email: string;
  role: string;
  name: string;
  age: number | null;
  gender: string;
  state: string;
  district: string;
  area_type: string;
  occupation: string;
  annual_income: number | null;
  income_category: string;
  social_category: string;
  ews_holder: number;
  has_disability: number;
  disability_percentage: number | null;
  highest_education: string;
  current_education: string;
  interested_categories: string;
  interested_groups: string;
  notes: string;
  saved_on_device: number;
  has_category_certificate: number;
  has_landholding_record: number;
  has_business_plan: number;
  created_at: string;
  updated_at: string;
}

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 64;
const SCRYPT_MAXMEM = 64 * 1024 * 1024;

function scryptAsync(
  password: string,
  salt: Buffer,
  keylen: number,
  options: crypto.ScryptOptions,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, keylen, options, (error, derivedKey) => {
      if (error) reject(error);
      else resolve(derivedKey);
    });
  });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16);
  const derived = await scryptAsync(password.normalize('NFKC'), salt, SCRYPT_KEYLEN, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
    maxmem: SCRYPT_MAXMEM,
  });
  return [
    'scrypt',
    SCRYPT_N,
    SCRYPT_R,
    SCRYPT_P,
    salt.toString('base64url'),
    derived.toString('base64url'),
  ].join('$');
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  try {
    const parts = storedHash.split('$');
    if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
    const N = Number(parts[1]);
    const r = Number(parts[2]);
    const p = Number(parts[3]);
    if (!Number.isInteger(N) || !Number.isInteger(r) || !Number.isInteger(p)) return false;
    const salt = Buffer.from(parts[4], 'base64url');
    const expected = Buffer.from(parts[5], 'base64url');
    if (salt.length === 0 || expected.length === 0) return false;
    const actual = await scryptAsync(password.normalize('NFKC'), salt, expected.length, {
      N,
      r,
      p,
      maxmem: SCRYPT_MAXMEM,
    });
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

function nowIso(): string {
  return new Date().toISOString();
}

function mapUserRow(row: UserRow): LocalUser {
  const role: UserRole = row.role === 'admin' ? 'admin' : 'citizen';
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role,
    passwordHash: row.password_hash,
    emailVerifiedAt: row.email_verified_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function parseStringArray(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

function deserializeProfileRow(row: ProfileRow): Record<string, unknown> {
  return {
    ...row,
    ews_holder: Boolean(row.ews_holder),
    has_disability: Boolean(row.has_disability),
    saved_on_device: Boolean(row.saved_on_device),
    has_category_certificate: Boolean(row.has_category_certificate),
    has_landholding_record: Boolean(row.has_landholding_record),
    has_business_plan: Boolean(row.has_business_plan),
    interested_categories: parseStringArray(row.interested_categories),
    interested_groups: parseStringArray(row.interested_groups),
  };
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function getUserByEmail(email: string): LocalUser | null {
  const row = getAuthDb()
    .prepare('SELECT * FROM users WHERE email = ?')
    .get(normalizeEmail(email)) as unknown as UserRow | undefined;
  return row ? mapUserRow(row) : null;
}

export function getUserById(id: string): LocalUser | null {
  const row = getAuthDb()
    .prepare('SELECT * FROM users WHERE id = ?')
    .get(id) as unknown as UserRow | undefined;
  return row ? mapUserRow(row) : null;
}

export function getProfileRow(userId: string): Record<string, unknown> | null {
  const row = getAuthDb()
    .prepare('SELECT * FROM profiles WHERE id = ?')
    .get(userId) as unknown as ProfileRow | undefined;
  return row ? deserializeProfileRow(row) : null;
}

export function createUserWithProfile(params: {
  email: string;
  name: string;
  passwordHash: string;
  role: UserRole;
}): LocalUser {
  const db = getAuthDb();
  const id = crypto.randomUUID();
  const now = nowIso();
  const email = normalizeEmail(params.email);
  const name = params.name.trim() || email.split('@')[0] || 'Citizen';

  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(
      `INSERT INTO users (id, email, name, role, password_hash, email_verified_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(id, email, name, params.role, params.passwordHash, now, now, now);

    db.prepare(
      `INSERT INTO profiles (id, email, role, name, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(id, email, params.role, name, now, now);

    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }

  return {
    id,
    email,
    name,
    role: params.role,
    passwordHash: params.passwordHash,
    emailVerifiedAt: now,
    createdAt: now,
    updatedAt: now,
  };
}

export function ensureProfileForUser(user: LocalUser): Record<string, unknown> {
  const existing = getProfileRow(user.id);
  if (existing) return existing;
  const now = nowIso();
  getAuthDb()
    .prepare(
      `INSERT OR IGNORE INTO profiles (id, email, role, name, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(user.id, user.email, user.role, user.name, now, now);
  const created = getProfileRow(user.id);
  if (!created) throw new Error('Could not initialize user profile.');
  return created;
}

export function updateUserRole(userId: string, role: UserRole): void {
  const db = getAuthDb();
  const now = nowIso();
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('UPDATE users SET role = ?, updated_at = ? WHERE id = ?').run(role, now, userId);
    db.prepare('UPDATE profiles SET role = ?, updated_at = ? WHERE id = ?').run(role, now, userId);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function setPassword(userId: string, passwordHash: string): void {
  getAuthDb()
    .prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?')
    .run(passwordHash, nowIso(), userId);
}

export function revokeAllUserSessions(userId: string): void {
  getAuthDb().prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
}

export function updateProfile(userId: string, payload: Record<string, unknown>): Record<string, unknown> {
  const db = getAuthDb();
  const now = nowIso();
  const current = getProfileRow(userId);
  if (!current) {
    const user = getUserById(userId);
    if (!user) throw new Error('User not found.');
    ensureProfileForUser(user);
  }

  db.prepare(
    `UPDATE profiles SET
      name = ?,
      age = ?,
      gender = ?,
      state = ?,
      district = ?,
      area_type = ?,
      occupation = ?,
      annual_income = ?,
      income_category = ?,
      social_category = ?,
      ews_holder = ?,
      has_disability = ?,
      disability_percentage = ?,
      highest_education = ?,
      current_education = ?,
      interested_categories = ?,
      interested_groups = ?,
      notes = ?,
      saved_on_device = ?,
      has_category_certificate = ?,
      has_landholding_record = ?,
      has_business_plan = ?,
      updated_at = ?
     WHERE id = ?`,
  ).run(
    String(payload.name ?? ''),
    payload.age === null || payload.age === undefined ? null : Number(payload.age),
    String(payload.gender ?? 'Prefer not to say'),
    String(payload.state ?? 'Maharashtra'),
    String(payload.district ?? ''),
    payload.area_type === 'Rural' ? 'Rural' : 'Urban',
    String(payload.occupation ?? 'Student'),
    payload.annual_income === null || payload.annual_income === undefined
      ? null
      : Number(payload.annual_income),
    String(payload.income_category ?? ''),
    String(payload.social_category ?? 'Prefer not to say'),
    payload.ews_holder ? 1 : 0,
    payload.has_disability ? 1 : 0,
    payload.disability_percentage === null || payload.disability_percentage === undefined
      ? null
      : Number(payload.disability_percentage),
    String(payload.highest_education ?? ''),
    String(payload.current_education ?? ''),
    JSON.stringify(Array.isArray(payload.interested_categories) ? payload.interested_categories : []),
    JSON.stringify(Array.isArray(payload.interested_groups) ? payload.interested_groups : []),
    String(payload.notes ?? ''),
    payload.saved_on_device ? 1 : 0,
    payload.has_category_certificate ? 1 : 0,
    payload.has_landholding_record ? 1 : 0,
    payload.has_business_plan ? 1 : 0,
    now,
    userId,
  );

  const displayName = String(payload.name ?? '').trim();
  if (displayName) {
    db.prepare('UPDATE users SET name = ?, updated_at = ? WHERE id = ?').run(displayName, now, userId);
  }

  const updated = getProfileRow(userId);
  if (!updated) throw new Error('Could not read updated profile.');
  return updated;
}

const ACCESS_TTL_MS = (() => {
  const seconds = Number(process.env.SESSION_ACCESS_TTL_SECONDS || 12 * 60 * 60);
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 12 * 60 * 60 * 1000;
})();

const REFRESH_TTL_MS = (() => {
  const seconds = Number(process.env.SESSION_REFRESH_TTL_SECONDS || 30 * 24 * 60 * 60);
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 30 * 24 * 60 * 60 * 1000;
})();

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function randomToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export interface IssuedSession {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
}

export function createSession(userId: string): IssuedSession {
  const db = getAuthDb();
  const nowMs = Date.now();
  const now = new Date(nowMs).toISOString();
  const sessionId = crypto.randomUUID();
  const accessToken = randomToken();
  const refreshToken = randomToken();
  const accessExpiresAt = nowMs + ACCESS_TTL_MS;
  const refreshExpiresAt = nowMs + REFRESH_TTL_MS;

  db.prepare('DELETE FROM sessions WHERE refresh_expires_at <= ? OR access_expires_at <= ?').run(nowMs, nowMs - 24 * 60 * 60 * 1000);
  db.prepare(
    `INSERT INTO sessions (id, user_id, access_token_hash, refresh_token_hash, access_expires_at, refresh_expires_at, created_at, last_seen_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    sessionId,
    userId,
    hashToken(accessToken),
    hashToken(refreshToken),
    accessExpiresAt,
    refreshExpiresAt,
    now,
    now,
  );

  return {
    accessToken,
    refreshToken,
    expiresAt: Math.floor(accessExpiresAt / 1000),
  };
}

export function resolveAccessToken(accessToken: string): AuthenticatedLocalUser | null {
  if (!accessToken) return null;
  const db = getAuthDb();
  const nowMs = Date.now();
  const row = db
    .prepare(
      `SELECT u.id, u.email, u.role, u.name, u.password_hash, u.email_verified_at, u.created_at, u.updated_at,
              p.name AS profile_name
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       LEFT JOIN profiles p ON p.id = u.id
       WHERE s.access_token_hash = ? AND s.access_expires_at > ?`,
    )
    .get(hashToken(accessToken), nowMs) as unknown as UserRow | undefined;

  if (!row) return null;
  db.prepare('UPDATE sessions SET last_seen_at = ? WHERE access_token_hash = ?').run(
    new Date(nowMs).toISOString(),
    hashToken(accessToken),
  );
  const profileName = typeof row.profile_name === 'string' ? row.profile_name.trim() : '';
  return {
    id: row.id,
    email: row.email,
    name: profileName || row.name,
    role: row.role === 'admin' ? 'admin' : 'citizen',
  };
}

export function refreshSession(refreshToken: string): IssuedSession | null {
  if (!refreshToken) return null;
  const db = getAuthDb();
  const nowMs = Date.now();
  const now = new Date(nowMs).toISOString();
  const existing = db
    .prepare('SELECT id, user_id FROM sessions WHERE refresh_token_hash = ? AND refresh_expires_at > ?')
    .get(hashToken(refreshToken), nowMs) as unknown as { id: string; user_id: string } | undefined;
  if (!existing) return null;

  const accessToken = randomToken();
  const nextRefreshToken = randomToken();
  const accessExpiresAt = nowMs + ACCESS_TTL_MS;
  const refreshExpiresAt = nowMs + REFRESH_TTL_MS;
  db.prepare(
    `UPDATE sessions
     SET access_token_hash = ?, refresh_token_hash = ?, access_expires_at = ?, refresh_expires_at = ?, last_seen_at = ?
     WHERE id = ?`,
  ).run(
    hashToken(accessToken),
    hashToken(nextRefreshToken),
    accessExpiresAt,
    refreshExpiresAt,
    now,
    existing.id,
  );

  return {
    accessToken,
    refreshToken: nextRefreshToken,
    expiresAt: Math.floor(accessExpiresAt / 1000),
  };
}

export function revokeSession(params: { accessToken?: string | null; refreshToken?: string | null }): void {
  const db = getAuthDb();
  if (params.accessToken) {
    db.prepare('DELETE FROM sessions WHERE access_token_hash = ?').run(hashToken(params.accessToken));
  }
  if (params.refreshToken) {
    db.prepare('DELETE FROM sessions WHERE refresh_token_hash = ?').run(hashToken(params.refreshToken));
  }
}

export function addActivity(params: {
  userId: string;
  type: 'eligibility' | 'save' | 'document' | 'profile' | 'scheme';
  description: string;
  highlight: string;
}): void {
  getAuthDb()
    .prepare(
      `INSERT INTO activity_logs (id, user_id, type, description, highlight, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(
      crypto.randomUUID(),
      params.userId,
      params.type,
      params.description,
      params.highlight,
      nowIso(),
    );
}

export function getSavedSchemeIds(userId: string): string[] {
  const rows = getAuthDb()
    .prepare('SELECT scheme_id FROM saved_schemes WHERE user_id = ? ORDER BY created_at DESC')
    .all(userId) as unknown as Array<{ scheme_id: string }>;
  return rows.map((row) => row.scheme_id);
}

export function findSavedScheme(userId: string, schemeId: string): boolean {
  const row = getAuthDb()
    .prepare('SELECT 1 AS found FROM saved_schemes WHERE user_id = ? AND scheme_id = ?')
    .get(userId, schemeId) as unknown as { found: number } | undefined;
  return Boolean(row);
}

export function addSavedScheme(userId: string, schemeId: string): void {
  getAuthDb()
    .prepare('INSERT OR IGNORE INTO saved_schemes (user_id, scheme_id, created_at) VALUES (?, ?, ?)')
    .run(userId, schemeId, nowIso());
}

export function removeSavedScheme(userId: string, schemeId: string): void {
  getAuthDb()
    .prepare('DELETE FROM saved_schemes WHERE user_id = ? AND scheme_id = ?')
    .run(userId, schemeId);
}

export function getDocumentProgress(userId: string): Record<string, boolean> {
  const rows = getAuthDb()
    .prepare('SELECT doc_id, ready FROM document_progress WHERE user_id = ?')
    .all(userId) as unknown as Array<{ doc_id: string; ready: number }>;
  const result: Record<string, boolean> = {};
  for (const row of rows) {
    result[row.doc_id] = Boolean(row.ready);
  }
  return result;
}

export function upsertDocumentProgress(userId: string, docId: string, ready: boolean, docName: string): void {
  getAuthDb()
    .prepare(
      `INSERT INTO document_progress (user_id, doc_id, ready, doc_name, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(user_id, doc_id) DO UPDATE SET ready = excluded.ready, doc_name = excluded.doc_name, updated_at = excluded.updated_at`,
    )
    .run(userId, docId, ready ? 1 : 0, docName, nowIso());
}

export interface StoredEligibilityHistoryRow {
  id: string;
  scheme_id: string;
  scheme_name: string;
  status: string;
  matched_count: number;
  total_rules: number;
  checked_at: string;
}

export function getEligibilityHistory(userId: string, limit = 10): StoredEligibilityHistoryRow[] {
  return getAuthDb()
    .prepare(
      `SELECT id, scheme_id, scheme_name, status, matched_count, total_rules, checked_at
       FROM eligibility_history WHERE user_id = ? ORDER BY checked_at DESC LIMIT ?`,
    )
    .all(userId, limit) as unknown as StoredEligibilityHistoryRow[];
}

export function insertEligibilityHistory(params: {
  userId: string;
  schemeId: string;
  schemeName: string;
  status: string;
  matchedCount: number;
  totalRules: number;
}): StoredEligibilityHistoryRow {
  const row: StoredEligibilityHistoryRow = {
    id: crypto.randomUUID(),
    scheme_id: params.schemeId,
    scheme_name: params.schemeName,
    status: params.status,
    matched_count: params.matchedCount,
    total_rules: params.totalRules,
    checked_at: nowIso(),
  };
  getAuthDb()
    .prepare(
      `INSERT INTO eligibility_history (id, user_id, scheme_id, scheme_name, status, matched_count, total_rules, checked_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      row.id,
      params.userId,
      row.scheme_id,
      row.scheme_name,
      row.status,
      row.matched_count,
      row.total_rules,
      row.checked_at,
    );
  return row;
}

export interface StoredActivityRow {
  id: string;
  type: string;
  description: string;
  highlight: string;
  created_at: string;
}

export function getActivities(userId: string, limit = 10): StoredActivityRow[] {
  return getAuthDb()
    .prepare(
      `SELECT id, type, description, highlight, created_at
       FROM activity_logs WHERE user_id = ? ORDER BY created_at DESC LIMIT ?`,
    )
    .all(userId, limit) as unknown as StoredActivityRow[];
}

export function createOtpAudit(params: {
  challengeId: string;
  email: string;
  purpose: string;
  otpHash: string;
  expiresAtMs: number;
}): void {
  getAuthDb()
    .prepare(
      `INSERT INTO otp_verifications (id, email, purpose, otp_hash, attempts, max_attempts, expires_at, created_at)
       VALUES (?, ?, ?, ?, 0, 5, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         otp_hash = excluded.otp_hash,
         expires_at = excluded.expires_at,
         created_at = excluded.created_at,
         attempts = 0,
         consumed_at = NULL`,
    )
    .run(
      params.challengeId,
      normalizeEmail(params.email),
      params.purpose,
      params.otpHash,
      new Date(params.expiresAtMs).toISOString(),
      nowIso(),
    );
}

export function consumeOtpAudit(challengeId: string): void {
  getAuthDb()
    .prepare('UPDATE otp_verifications SET consumed_at = ? WHERE id = ?')
    .run(nowIso(), challengeId);
}
