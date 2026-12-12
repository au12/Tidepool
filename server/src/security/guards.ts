import type { FastifyRequest } from 'fastify';
import { forbidden, unauthorized, AppError } from '../lib/errors.js';
import { ipInCidrs, parseCidrList, type Cidr } from '../lib/ip.js';
import type { AuthContext } from './sessions.js';

export function requireUser(req: FastifyRequest): AuthContext {
  if (!req.auth) throw unauthorized();
  return req.auth;
}

export function requireAdmin(req: FastifyRequest): AuthContext {
  const auth = requireUser(req);
  if (!auth.user.is_admin) throw forbidden('Only admins can do that.');
  return auth;
}

let cidrCache: { source: string; cidrs: Cidr[] } | null = null;

export function adminCidrs(configured: string, defaults: string[]): Cidr[] {
  const source = configured.trim() || defaults.join(',');
  if (cidrCache?.source !== source) cidrCache = { source, cidrs: parseCidrList(source) };
  return cidrCache.cidrs;
}

/**
 * True when the *real* client address (after peeling trusted proxies) sits inside the
 * admin networks. A request relayed by an untrusted hop keeps that hop's public address,
 * so it fails closed.
 */
export function isAdminNetwork(req: FastifyRequest, cidrs: Cidr[]): boolean {
  return ipInCidrs(req.ip, cidrs);
}

export function requireAdminNetwork(req: FastifyRequest, cidrs: Cidr[]): AuthContext {
  const auth = requireAdmin(req);
  if (!isAdminNetwork(req, cidrs)) {
    throw new AppError(
      403,
      'admin_network',
      'Admin settings can only be changed from your home network or VPN.',
    );
  }
  return auth;
}
