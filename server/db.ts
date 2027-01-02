import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

let dbInstance: DatabaseSync | null = null;

export function getAuthDbPath(): string {
  const configured = (
    process.env.AUTH_DB_PATH ||
    process.env.JANYOJNA_DB_PATH ||
    ''
  ).trim();
  if (configured) return path.resolve(configured);
  return path.resolve(process.cwd(), 'data', 'janyojna.sqlite');
}

function initializeSchema(db: DatabaseSync): void {
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA journal_mode = WAL;

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'citizen' CHECK (role IN ('citizen', 'admin')),
      password_hash TEXT NOT NULL,
      email_verified_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS profiles (
      id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      email TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'citizen' CHECK (role IN ('citizen', 'admin')),
      name TEXT NOT NULL DEFAULT '',
      age INTEGER,
      gender TEXT NOT NULL DEFAULT 'Prefer not to say',
      state TEXT NOT NULL DEFAULT 'Maharashtra',
      district TEXT NOT NULL DEFAULT '',
      area_type TEXT NOT NULL DEFAULT 'Urban' CHECK (area_type IN ('Rural', 'Urban')),
      occupation TEXT NOT NULL DEFAULT 'Student',
      annual_income INTEGER,
      income_category TEXT NOT NULL DEFAULT '',
      social_category TEXT NOT NULL DEFAULT 'Prefer not to say',
      ews_holder INTEGER NOT NULL DEFAULT 0,
      has_disability INTEGER NOT NULL DEFAULT 0,
      disability_percentage INTEGER,
      highest_education TEXT NOT NULL DEFAULT '',
      current_education TEXT NOT NULL DEFAULT '',
      interested_categories TEXT NOT NULL DEFAULT '[]',
      interested_groups TEXT NOT NULL DEFAULT '[]',
      notes TEXT NOT NULL DEFAULT '',
      saved_on_device INTEGER NOT NULL DEFAULT 0,
      has_category_certificate INTEGER NOT NULL DEFAULT 0,
      has_landholding_record INTEGER NOT NULL DEFAULT 0,
      has_business_plan INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      access_token_hash TEXT NOT NULL UNIQUE,
      refresh_token_hash TEXT NOT NULL UNIQUE,
      access_expires_at INTEGER NOT NULL,
      refresh_expires_at INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_refresh ON sessions(refresh_token_hash);

    CREATE TABLE IF NOT EXISTS saved_schemes (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      scheme_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (user_id, scheme_id)
    );

    CREATE TABLE IF NOT EXISTS document_progress (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      doc_id TEXT NOT NULL,
      ready INTEGER NOT NULL DEFAULT 0,
      doc_name TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL,
      PRIMARY KEY (user_id, doc_id)
    );

    CREATE TABLE IF NOT EXISTS eligibility_history (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      scheme_id TEXT NOT NULL,
      scheme_name TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('eligible', 'potential', 'not-eligible', 'info', 'not-met')),
      matched_count INTEGER NOT NULL DEFAULT 0,
      total_rules INTEGER NOT NULL DEFAULT 0,
      checked_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_eligibility_history_user ON eligibility_history(user_id, checked_at DESC);

    CREATE TABLE IF NOT EXISTS activity_logs (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      type TEXT NOT NULL CHECK (type IN ('eligibility', 'save', 'document', 'profile', 'scheme')),
      description TEXT NOT NULL,
      highlight TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_activity_logs_user ON activity_logs(user_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS otp_verifications (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL,
      purpose TEXT NOT NULL,
      otp_hash TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      max_attempts INTEGER NOT NULL DEFAULT 5,
      expires_at TEXT NOT NULL,
      consumed_at TEXT,
      created_at TEXT NOT NULL
    );
  `);
}

export function getAuthDb(): DatabaseSync {
  if (dbInstance) return dbInstance;
  const dbPath = getAuthDbPath();
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  initializeSchema(db);
  dbInstance = db;
  return db;
}

export function closeAuthDb(): void {
  if (!dbInstance) return;
  try {
    dbInstance.close();
  } finally {
    dbInstance = null;
  }
}
