import crypto from 'node:crypto';
import type { NextFunction, Request, RequestHandler, Response } from 'express';

const CLIENT_TOKEN_RE = /^[A-Za-z0-9_-]{16,128}$/;

export function hashOwnerToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex').slice(0, 32);
}

export function extractClientToken(req: Request): string | null {
  const raw = req.header('x-client-token');
  if (!raw) return null;
  const trimmed = raw.trim();
  return CLIENT_TOKEN_RE.test(trimmed) ? trimmed : null;
}

function isLoopbackAddress(addr?: string): boolean {
  if (!addr) return false;
  return (
    addr === '127.0.0.1' ||
    addr === '::1' ||
    addr === '::ffff:127.0.0.1'
  );
}

export function isLoopbackRequest(req: Request): boolean {
  if (req.header('x-forwarded-for') || req.header('x-real-ip')) {
    return false;
  }
  return isLoopbackAddress(req.socket?.remoteAddress);
}

function extractAdminCredential(req: Request): string | null {
  const headerToken = req.header('x-admin-token')?.trim();
  if (headerToken) return headerToken;
  const auth = req.header('authorization')?.trim();
  if (auth && /^Bearer\s+/i.test(auth)) {
    const token = auth.replace(/^Bearer\s+/i, '').trim();
    return token || null;
  }
  return null;
}

function timingSafeMatch(provided: string, expected: string): boolean {
  const bufA = Buffer.from(provided, 'utf-8');
  const bufB = Buffer.from(expected, 'utf-8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function isValidAdminRequest(req: Request, adminToken?: string): boolean {
  const normalized = adminToken?.trim();
  if (normalized) {
    const provided = extractAdminCredential(req);
    return Boolean(provided && timingSafeMatch(provided, normalized));
  }
  return isLoopbackRequest(req);
}

export interface AccessContext {
  ownerId?: string;
  isAdmin: boolean;
}

export function getAccessContext(res: Response): AccessContext {
  return {
    ownerId: typeof res.locals.ownerId === 'string' ? res.locals.ownerId : undefined,
    isAdmin: Boolean(res.locals.isAdmin),
  };
}

export function requireSessionAccess(adminToken?: string): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    const token = extractClientToken(req);
    const ownerId = token ? hashOwnerToken(token) : undefined;

    if (isValidAdminRequest(req, adminToken)) {
      res.locals.isAdmin = true;
      res.locals.ownerId = ownerId;
      next();
      return;
    }

    if (!ownerId) {
      res.status(401).json({ error: '缺少访问凭证，请通过页面重新访问' });
      return;
    }

    res.locals.isAdmin = false;
    res.locals.ownerId = ownerId;
    next();
  };
}

export function requireAdminAccess(adminToken?: string): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    if (isValidAdminRequest(req, adminToken)) {
      res.locals.isAdmin = true;
      next();
      return;
    }

    const normalized = adminToken?.trim();
    if (normalized && !extractAdminCredential(req)) {
      res.status(401).json({ error: '需要管理员口令才能访问大模型配置' });
      return;
    }

    res.status(403).json({ error: '无权访问大模型配置：仅限管理员操作' });
  };
}
