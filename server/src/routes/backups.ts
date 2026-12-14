import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Ctx } from '../context.js';
import { requireAdminNetwork } from '../security/guards.js';
import { parse } from './util.js';

const passphrase = z.string().min(8, 'Use a passphrase of at least 8 characters.').max(200);

/**
 * Backups hold every saved login and the secret key, so all of this is admin-only and
 * home-network only, like the rest of the sensitive settings.
 */
export function registerBackupRoutes(app: FastifyInstance, ctx: Ctx): void {
  const b = ctx.backups;

  app.get('/api/admin/backups', async (req) => {
    requireAdminNetwork(req, ctx.adminCidrs());
    return { ...b.status(), canRestart: b.canRestart };
  });

  app.post('/api/admin/backups/run', async (req) => {
    requireAdminNetwork(req, ctx.adminCidrs());
    b.runNightly(true);
    return b.status();
  });

  app.put('/api/admin/backups/auto', async (req) => {
    const auth = requireAdminNetwork(req, ctx.adminCidrs());
    const body = parse(z.object({ auto: z.boolean() }).strict(), req.body);
    ctx.settings.set({ autoBackups: body.auto });
    ctx.audit.log({ userId: auth.user.id, username: auth.user.username, ip: req.ip, action: 'backup.auto', detail: { auto: body.auto } });
    return b.status();
  });

  /** POST so the passphrase never lands in a URL or a log. */
  app.post('/api/admin/backups/download', async (req, reply) => {
    const auth = requireAdminNetwork(req, ctx.adminCidrs());
    const body = parse(z.object({ passphrase }).strict(), req.body);
    const file = b.exportFile(body.passphrase);
    ctx.audit.log({ userId: auth.user.id, username: auth.user.username, ip: req.ip, action: 'backup.download', detail: {} });
    return reply
      .header('content-type', 'application/octet-stream')
      .header('content-disposition', `attachment; filename="${file.name}"`)
      .header('cache-control', 'no-store')
      .send(file.data);
  });

  app.post(
    '/api/admin/backups/restore',
    { bodyLimit: 512 * 1024 * 1024 },
    async (req) => {
      const auth = requireAdminNetwork(req, ctx.adminCidrs());
      const body = parse(
        z.union([
          z.object({ file: z.string().min(1), passphrase }).strict(),
          z.object({ name: z.string().min(1).max(200) }).strict(),
        ]),
        req.body,
      );
      let detail: Record<string, unknown>;
      if ('file' in body) {
        const r = b.stageUpload(Buffer.from(body.file, 'base64'), body.passphrase);
        detail = { from: 'upload', ...r };
      } else {
        b.stageLocal(body.name);
        detail = { from: body.name };
      }
      ctx.audit.log({ userId: auth.user.id, username: auth.user.username, ip: req.ip, action: 'backup.restore', detail });
      const restarting = b.canRestart;
      if (restarting) setTimeout(() => ctx.restart(), 400);
      return { ok: true, restarting };
    },
  );
}
