import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import type { PrismaClient } from '@prisma/client';
import { RoleName, type HealthResponse } from '@mango/shared';
import { adminPlugin } from '@mango/rain-admin';
import type { ApiConfig } from './config.js';
import { HttpHeadscaleClient, type HeadscaleClient } from './lib/headscale.js';
import { registerAuthRoutes } from './modules/auth/auth.routes.js';
import type { UserDirectoryAdapter } from './modules/auth/directory/index.js';
import { registerVpnRoutes } from './modules/vpn/vpn.routes.js';
import { createAuthMiddleware } from './middleware/auth.js';

export type { HeadscaleClient, UserDirectoryAdapter };

export interface AppDependencies {
  config: ApiConfig;
  prisma: PrismaClient;
  headscale?: HeadscaleClient;
  userDirectory?: UserDirectoryAdapter;
}

export async function buildApp({
  config,
  prisma,
  headscale,
  userDirectory,
}: AppDependencies): Promise<FastifyInstance> {
  const hsClient = headscale ?? new HttpHeadscaleClient(config);
  const app = Fastify({
    logger: config.nodeEnv !== 'test',
  });

  await app.register(cors, {
    origin: config.corsOrigin,
    credentials: true,
  });

  app.get('/health', async (_request, reply) => {
    let dbOk = false;
    try {
      await prisma.$queryRaw`SELECT 1`;
      dbOk = true;
    } catch {
      dbOk = false;
    }

    const hsOk = await hsClient.healthCheck().catch(() => false);

    if (dbOk) {
      const response: HealthResponse = {
        status: 'ok',
        database: 'connected',
        headscale: hsOk ? 'connected' : 'disconnected',
        timestamp: new Date().toISOString(),
      };
      return reply.status(200).send(response);
    }

    const response: HealthResponse = {
      status: 'error',
      database: 'disconnected',
      headscale: hsOk ? 'connected' : 'disconnected',
      timestamp: new Date().toISOString(),
    };
    return reply.status(503).send(response);
  });

  const { authenticate, requireRole } = createAuthMiddleware(config, prisma);
  await registerAuthRoutes(app, { config, prisma, userDirectory });
  await registerVpnRoutes(app, { config, prisma, headscale: hsClient });
  await app.register(adminPlugin, {
    prefix: '/api',
    prisma,
    authenticate,
    requireAdmin: requireRole(RoleName.ADMIN),
    headscale: hsClient,
    headscalePublicUrl: config.headscalePublicUrl,
  });

  app.addHook('onClose', async () => {
    await prisma.$disconnect();
  });

  return app;
}
