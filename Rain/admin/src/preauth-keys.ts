import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import {
  RoleName,
  type CreatePreAuthKeyRequest,
  type CreatePreAuthKeyResponse,
  type ExpirePreAuthKeyRequest,
  type PreAuthKeyDto,
  type PreAuthKeyListResponse,
} from '@mango/shared';
import { writeAuditLog } from './audit.js';
import {
  roleToAclTag,
  toHeadscaleUsername,
  UUID_REGEX,
  type AdminHeadscaleClient,
} from './headscale-client.js';

const MIN_TTL_MINUTES = 5;
const MAX_TTL_MINUTES = 10080;
const DEFAULT_TTL_MINUTES = 60;

export function registerPreAuthKeyRoutes(
  app: FastifyInstance,
  prisma: PrismaClient,
  headscale: AdminHeadscaleClient,
  headscalePublicUrl: string,
) {
  app.get<{ Querystring: { user?: string } }>('/preauth-keys', async (request, reply) => {
    const userFilter = request.query.user?.trim();

    try {
      if (userFilter) {
        const items = await headscale.listPreAuthKeys(userFilter);
        const response: PreAuthKeyListResponse = { items };
        return reply.status(200).send(response);
      }

      const users = await prisma.user.findMany({
        select: { username: true, headscaleUserId: true },
        orderBy: { username: 'asc' },
      });

      const hsUsernames = Array.from(new Set(users.map((u) => toHeadscaleUsername(u.username))));
      const keyGroups = await Promise.all(
        hsUsernames.map(async (hsUser) => {
          try {
            return await headscale.listPreAuthKeys(hsUser);
          } catch {
            // User may not have been provisioned in Headscale yet
            return [] as PreAuthKeyDto[];
          }
        }),
      );

      const items = keyGroups
        .flat()
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

      const response: PreAuthKeyListResponse = { items };
      return reply.status(200).send(response);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to list pre-auth keys';
      return reply.status(502).send({
        statusCode: 502,
        error: 'Bad Gateway',
        message: `Headscale error: ${message}`,
      });
    }
  });

  app.post<{ Body: Partial<CreatePreAuthKeyRequest> }>('/preauth-keys', async (request, reply) => {
    const targetUserId = request.body?.targetUserId?.trim() || request.authUser?.id || '';
    if (!targetUserId || !UUID_REGEX.test(targetUserId)) {
      return reply.status(400).send({
        statusCode: 400,
        error: 'Bad Request',
        message: 'A valid targetUserId UUID is required',
      });
    }

    const reusable = Boolean(request.body?.reusable ?? false);
    const ephemeral = Boolean(request.body?.ephemeral ?? false);
    const rawTtl = request.body?.ttlMinutes ?? DEFAULT_TTL_MINUTES;

    if (
      typeof rawTtl !== 'number' ||
      !Number.isInteger(rawTtl) ||
      rawTtl < MIN_TTL_MINUTES ||
      rawTtl > MAX_TTL_MINUTES
    ) {
      return reply.status(400).send({
        statusCode: 400,
        error: 'Bad Request',
        message: `ttlMinutes must be an integer between ${MIN_TTL_MINUTES} and ${MAX_TTL_MINUTES}`,
      });
    }

    const targetUser = await prisma.user.findUnique({
      where: { id: targetUserId },
      include: { role: { select: { name: true } } },
    });

    if (!targetUser) {
      return reply.status(404).send({
        statusCode: 404,
        error: 'Not Found',
        message: 'Target user not found',
      });
    }

    if (!targetUser.isActive) {
      return reply.status(400).send({
        statusCode: 400,
        error: 'Bad Request',
        message: 'Cannot mint a pre-auth key for an inactive user',
      });
    }

    const hsUsername = toHeadscaleUsername(targetUser.username);
    const aclTags = [roleToAclTag(targetUser.role.name as RoleName)];
    const expiration = new Date(Date.now() + rawTtl * 60_000).toISOString();

    let created: PreAuthKeyDto;
    try {
      const hsUser = await headscale.ensureUser(hsUsername);
      if (!targetUser.headscaleUserId && hsUser.id) {
        await prisma.user.update({
          where: { id: targetUser.id },
          data: { headscaleUserId: hsUser.id },
        });
      }

      created = await headscale.createPreAuthKey({
        user: hsUser.name || hsUsername,
        reusable,
        ephemeral,
        expiration,
        aclTags,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to create pre-auth key';
      return reply.status(502).send({
        statusCode: 502,
        error: 'Bad Gateway',
        message: `Headscale error: ${message}`,
      });
    }

    await writeAuditLog(prisma, {
      actorUserId: request.authUser?.id ?? null,
      action: 'PREAUTH_KEY_CREATED',
      targetType: 'PreAuthKey',
      targetId: created.id,
      ipAddress: request.ip,
      metadata: {
        targetUserId: targetUser.id,
        targetUsername: targetUser.username,
        headscaleUser: hsUsername,
        reusable,
        ephemeral,
        ttlMinutes: rawTtl,
        aclTags,
      },
    });

    const loginServerUrl = headscalePublicUrl.replace(/\/+$/, '');
    const keyValue = created.key ?? '<preauth-key>';
    const response: CreatePreAuthKeyResponse = {
      preAuthKey: created,
      loginServerUrl,
      tailscaleUpCommand: `tailscale up --login-server ${loginServerUrl} --authkey ${keyValue}`,
    };

    return reply.status(201).send(response);
  });

  app.post<{ Body: Partial<ExpirePreAuthKeyRequest> }>(
    '/preauth-keys/expire',
    async (request, reply) => {
      const user = request.body?.user?.trim() ?? '';
      const key = request.body?.key?.trim() ?? '';

      if (!user || !key) {
        return reply.status(400).send({
          statusCode: 400,
          error: 'Bad Request',
          message: 'Both user and key are required',
        });
      }

      try {
        await headscale.expirePreAuthKey(user, key);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Failed to expire pre-auth key';
        return reply.status(502).send({
          statusCode: 502,
          error: 'Bad Gateway',
          message: `Headscale error: ${message}`,
        });
      }

      await writeAuditLog(prisma, {
        actorUserId: request.authUser?.id ?? null,
        action: 'PREAUTH_KEY_EXPIRED',
        targetType: 'PreAuthKey',
        targetId: key.slice(0, 12),
        ipAddress: request.ip,
        metadata: { user },
      });

      return reply.status(200).send({ success: true });
    },
  );
}
