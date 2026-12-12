import type { FastifyRequest } from 'fastify';
import type { z } from 'zod';
import { badRequest } from '../lib/errors.js';

export function parse<T extends z.ZodType>(schema: T, data: unknown): z.infer<T> {
  const r = schema.safeParse(data);
  if (!r.success) {
    const first = r.error.issues[0];
    throw badRequest(first ? `${first.path.join('.') || 'input'}: ${first.message}` : 'Invalid input.', r.error.issues.slice(0, 5));
  }
  return r.data;
}

export function isNative(req: FastifyRequest): boolean {
  return req.headers['x-tidepool-client'] === 'native';
}
