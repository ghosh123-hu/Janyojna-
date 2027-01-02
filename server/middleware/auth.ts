import type { Request, Response, NextFunction } from 'express';
import { resolveAccessToken, type AuthenticatedLocalUser } from '../authStore.ts';

export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string;
  role: 'citizen' | 'admin';
}

declare global {
  namespace Express {
    interface Request {
      authUser?: AuthenticatedUser;
      accessToken?: string;
    }
  }
}

export function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice('Bearer '.length).trim();
  return token || null;
}

export function resolveUserFromToken(token: string): AuthenticatedLocalUser | null {
  return resolveAccessToken(token);
}

export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }

  try {
    const authUser = resolveUserFromToken(token);
    if (!authUser) {
      res.status(401).json({ error: 'Your session is invalid or expired. Please sign in again.' });
      return;
    }
    req.authUser = authUser;
    req.accessToken = token;
    next();
  } catch {
    res.status(500).json({ error: 'Unable to verify authentication session right now.' });
  }
}

export async function optionalAuth(req: Request, _res: Response, next: NextFunction): Promise<void> {
  const token = extractBearerToken(req);
  if (!token) {
    next();
    return;
  }
  try {
    const authUser = resolveUserFromToken(token);
    if (authUser) {
      req.authUser = authUser;
      req.accessToken = token;
    }
  } catch {
    // Ignore optional auth failures
  }
  next();
}

export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  if (!req.authUser) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  if (req.authUser.role !== 'admin') {
    res.status(403).json({ error: 'Administrator access required for this action.' });
    return;
  }
  next();
}
