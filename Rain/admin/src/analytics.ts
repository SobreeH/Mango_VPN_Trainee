import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import {
  RoleName,
  type HeadscaleAnalyticsSummaryDto,
  type PreAuthKeyDto,
} from '@mango/shared';
import {
  roleToAclTag,
  toHeadscaleUsername,
  type AdminHeadscaleClient,
} from './headscale-client.js';

export function registerAnalyticsRoutes(
  app: FastifyInstance,
  prisma: PrismaClient,
  headscale: AdminHeadscaleClient,
) {
  app.get('/analytics/summary', async (_request, reply) => {
    const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000);

    try {
      const [nodes, users, recentAuditCount] = await Promise.all([
        headscale.listNodes(),
        prisma.user.findMany({
          select: {
            username: true,
            role: { select: { name: true } },
          },
        }),
        prisma.auditLog.count({
          where: { createdAt: { gte: since24h } },
        }),
      ]);

      const nodesByRole: Record<RoleName, number> = {
        [RoleName.ADMIN]: 0,
        [RoleName.STAFF]: 0,
        [RoleName.CUSTOMER]: 0,
      };

      const adminTag = roleToAclTag(RoleName.ADMIN);
      const staffTag = roleToAclTag(RoleName.STAFF);
      const customerTag = roleToAclTag(RoleName.CUSTOMER);

      let onlineNodes = 0;
      let offlineNodes = 0;

      for (const node of nodes) {
        if (node.online) {
          onlineNodes += 1;
        } else {
          offlineNodes += 1;
        }

        const tags = new Set([...(node.forcedTags ?? []), ...(node.validTags ?? [])]);
        if (tags.has(adminTag)) {
          nodesByRole[RoleName.ADMIN] += 1;
        } else if (tags.has(staffTag)) {
          nodesByRole[RoleName.STAFF] += 1;
        } else if (tags.has(customerTag)) {
          nodesByRole[RoleName.CUSTOMER] += 1;
        }
      }

      const usersByRole: Record<RoleName, number> = {
        [RoleName.ADMIN]: 0,
        [RoleName.STAFF]: 0,
        [RoleName.CUSTOMER]: 0,
      };

      for (const user of users) {
        const role = user.role.name as RoleName;
        if (role in usersByRole) {
          usersByRole[role] += 1;
        }
      }

      const hsUsernames = Array.from(new Set(users.map((u) => toHeadscaleUsername(u.username))));
      const keyGroups = await Promise.all(
        hsUsernames.map(async (hsUser) => {
          try {
            return await headscale.listPreAuthKeys(hsUser);
          } catch {
            return [] as PreAuthKeyDto[];
          }
        }),
      );

      const nowMs = Date.now();
      let activePreAuthKeys = 0;
      for (const key of keyGroups.flat()) {
        const expMs = new Date(key.expiration).getTime();
        const isNotExpired = !Number.isNaN(expMs) && expMs > nowMs;
        const isUsable = !key.used || key.reusable;
        if (isNotExpired && isUsable) {
          activePreAuthKeys += 1;
        }
      }

      const summary: HeadscaleAnalyticsSummaryDto = {
        totalNodes: nodes.length,
        onlineNodes,
        offlineNodes,
        nodesByRole,
        activePreAuthKeys,
        totalUsers: users.length,
        usersByRole,
        recentAuditCount,
      };

      return reply.status(200).send(summary);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to compute analytics summary';
      return reply.status(502).send({
        statusCode: 502,
        error: 'Bad Gateway',
        message: `Headscale error: ${message}`,
      });
    }
  });
}
