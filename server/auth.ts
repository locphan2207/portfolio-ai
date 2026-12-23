import type { NextFunction, Request, Response } from 'express';
import { getAuth } from 'firebase-admin/auth';
import { ensureFirebaseAdminApp } from './store.js';

export interface VerifiedAdminUser {
  uid: string;
  email: string;
}

export type TokenVerifier = (idToken: string) => Promise<{
  uid: string;
  email?: string;
  email_verified?: boolean;
}>;

export function createFirebaseTokenVerifier(projectId?: string | null): TokenVerifier {
  const app = ensureFirebaseAdminApp(projectId);
  const auth = getAuth(app);
  return async (idToken: string) => {
    const decoded = await auth.verifyIdToken(idToken);
    return {
      uid: decoded.uid,
      email: decoded.email,
      email_verified: decoded.email_verified,
    };
  };
}

export function requireOwnerAuth(options: {
  adminEmail: string;
  verifyToken: TokenVerifier;
}) {
  const expectedEmail = options.adminEmail.toLowerCase();

  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Missing Authorization Bearer token.' });
      return;
    }

    const idToken = header.slice('Bearer '.length).trim();
    if (!idToken) {
      res.status(401).json({ error: 'Empty Authorization token.' });
      return;
    }

    try {
      const decoded = await options.verifyToken(idToken);
      const email = decoded.email?.toLowerCase() ?? '';
      if (!decoded.email_verified || email !== expectedEmail) {
        res.status(403).json({ error: 'Forbidden: account is not authorized for admin access.' });
        return;
      }

      (req as Request & { adminUser?: VerifiedAdminUser }).adminUser = {
        uid: decoded.uid,
        email,
      };
      next();
    } catch {
      res.status(401).json({ error: 'Invalid or expired Firebase ID token.' });
    }
  };
}
