import type { FastifyInstance, FastifyReply } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import type {
  CreatePreAuthKeyRequest,
  CreatePreAuthKeyResponse,
  HeadscaleNodeListResponse,
  PreAuthKeyListResponse,
  RoleName,
} from '@mango/shared';
import type { ApiConfig } from '../../config.js';
import {
  buildTailscaleUpCommand,
  HeadscaleApiError,
  roleToAclTag,
  toHeadscaleUsername,
  type HeadscaleClient,
} from '../../lib/headscale.js';
import { createAuthenticateHook } from '../../middleware/auth.js';

const MIN_PREAUTH_TTL_MINUTES = 5;
const MAX_PREAUTH_TTL_MINUTES = 10080; // 7 days
const DEFAULT_PREAUTH_TTL_MINUTES = 60;

function clampTtlMinutes(raw?: number): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return DEFAULT_PREAUTH_TTL_MINUTES;
  }
  return Math.min(MAX_PREAUTH_TTL_MINUTES, Math.max(MIN_PREAUTH_TTL_MINUTES, Math.round(raw)));
}

function handleHeadscaleError(reply: FastifyReply, err: unknown) {
  if (err instanceof HeadscaleApiError) {
    const status = err.statusCode >= 400 && err.statusCode < 600 ? err.statusCode : 502;
    return reply.status(status).send({
      statusCode: status,
      error: 'Headscale Error',
      message: err.message,
    });
  }
  const message = err instanceof Error ? err.message : 'Headscale control plane unavailable';
  return reply.status(502).send({
    statusCode: 502,
    error: 'Bad Gateway',
    message,
  });
}

export async function registerVpnRoutes(
  app: FastifyInstance,
  {
    config,
    prisma,
    headscale,
  }: { config: ApiConfig; prisma: PrismaClient; headscale: HeadscaleClient },
): Promise<void> {
  const authenticate = createAuthenticateHook(config, prisma);

  app.get('/api/vpn/me/nodes', { preHandler: authenticate }, async (request, reply) => {
    const authUser = request.authUser!;
    const hsUsername = toHeadscaleUsername(authUser.username);
    try {
      const items = await headscale.listNodes(hsUsername);
      const response: HeadscaleNodeListResponse = { items };
      return reply.status(200).send(response);
    } catch (err) {
      return handleHeadscaleError(reply, err);
    }
  });

  app.get('/api/vpn/me/preauth-keys', { preHandler: authenticate }, async (request, reply) => {
    const authUser = request.authUser!;
    const hsUsername = toHeadscaleUsername(authUser.username);
    try {
      const items = await headscale.listPreAuthKeys(hsUsername);
      const response: PreAuthKeyListResponse = { items };
      return reply.status(200).send(response);
    } catch (err) {
      return handleHeadscaleError(reply, err);
    }
  });

  app.post<{ Body: CreatePreAuthKeyRequest }>(
    '/api/vpn/me/preauth-keys',
    { preHandler: authenticate },
    async (request, reply) => {
      const authUser = request.authUser!;
      const user = await prisma.user.findUnique({
        where: { id: authUser.id },
        include: { role: true },
      });

      if (!user || !user.isActive) {
        return reply.status(401).send({
          statusCode: 401,
          error: 'Unauthorized',
          message: 'User account is not active',
        });
      }

      const reusable = Boolean(request.body?.reusable ?? false);
      const ephemeral = Boolean(request.body?.ephemeral ?? false);
      const ttlMinutes = clampTtlMinutes(request.body?.ttlMinutes);
      const expiration = new Date(Date.now() + ttlMinutes * 60 * 1000).toISOString();

      // Strictly derive ACL tags server-side from the authenticated user's role
      const aclTags = [roleToAclTag(user.role.name as RoleName)];

      try {
        const hsUser = await headscale.ensureUser(user.username);
        if (!user.headscaleUserId || user.headscaleUserId !== hsUser.id) {
          await prisma.user.update({
            where: { id: user.id },
            data: { headscaleUserId: hsUser.id },
          });
        }

        const preAuthKey = await headscale.createPreAuthKey({
          user: hsUser.name,
          reusable,
          ephemeral,
          expiration,
          aclTags,
        });

        await prisma.auditLog.create({
          data: {
            actorUserId: user.id,
            action: 'PREAUTH_KEY_CREATED',
            targetType: 'PreAuthKey',
            targetId: preAuthKey.id || null,
            ipAddress: request.ip,
            metadata: {
              headscaleUser: hsUser.name,
              reusable,
              ephemeral,
              ttlMinutes,
              aclTags,
            },
          },
        });

        const response: CreatePreAuthKeyResponse = {
          preAuthKey,
          loginServerUrl: config.headscalePublicUrl,
          tailscaleUpCommand: buildTailscaleUpCommand(
            config.headscalePublicUrl,
            preAuthKey.key ?? '',
          ),
        };
        return reply.status(201).send(response);
      } catch (err) {
        return handleHeadscaleError(reply, err);
      }
    },
  );

  app.post<{ Body: { key?: string } }>(
    '/api/vpn/me/preauth-keys/expire',
    { preHandler: authenticate },
    async (request, reply) => {
      const authUser = request.authUser!;
      const key = request.body?.key?.trim();
      if (!key) {
        return reply.status(400).send({
          statusCode: 400,
          error: 'Bad Request',
          message: 'key is required',
        });
      }

      const hsUsername = toHeadscaleUsername(authUser.username);
      try {
        await headscale.expirePreAuthKey(hsUsername, key);
        await prisma.auditLog.create({
          data: {
            actorUserId: authUser.id,
            action: 'PREAUTH_KEY_EXPIRED',
            targetType: 'PreAuthKey',
            targetId: null,
            ipAddress: request.ip,
            metadata: {
              headscaleUser: hsUsername,
            },
          },
        });
        return reply.status(200).send({ success: true });
      } catch (err) {
        return handleHeadscaleError(reply, err);
      }
    },
  );
}
