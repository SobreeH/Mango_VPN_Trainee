import net from 'node:net';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import type { ApproveNodeRoutesRequest, HeadscaleNodeListResponse } from '@mango/shared';
import { writeAuditLog } from './audit.js';
import type { AdminHeadscaleClient } from './headscale-client.js';

function isValidCidr(value: string): boolean {
  const parts = value.split('/');
  if (parts.length !== 2) return false;
  const [ip, prefixStr] = parts;
  if (!ip || !prefixStr || !/^\d+$/.test(prefixStr)) return false;

  const ipVersion = net.isIP(ip);
  const prefix = Number.parseInt(prefixStr, 10);
  if (ipVersion === 4) {
    return prefix >= 0 && prefix <= 32;
  }
  if (ipVersion === 6) {
    return prefix >= 0 && prefix <= 128;
  }
  return false;
}

export function registerNodeRoutes(
  app: FastifyInstance,
  prisma: PrismaClient,
  headscale: AdminHeadscaleClient,
) {
  app.get<{ Querystring: { user?: string } }>('/nodes', async (request, reply) => {
    const userFilter = request.query.user?.trim() || undefined;
    try {
      const items = await headscale.listNodes(userFilter);
      const response: HeadscaleNodeListResponse = { items };
      return reply.status(200).send(response);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to list Headscale nodes';
      return reply.status(502).send({
        statusCode: 502,
        error: 'Bad Gateway',
        message: `Headscale error: ${message}`,
      });
    }
  });

  app.post<{ Params: { id: string } }>('/nodes/:id/expire', async (request, reply) => {
    const id = request.params.id?.trim();
    if (!id) {
      return reply.status(400).send({
        statusCode: 400,
        error: 'Bad Request',
        message: 'Node id is required',
      });
    }

    try {
      await headscale.expireNode(id);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to expire Headscale node';
      return reply.status(502).send({
        statusCode: 502,
        error: 'Bad Gateway',
        message: `Headscale error: ${message}`,
      });
    }

    await writeAuditLog(prisma, {
      actorUserId: request.authUser?.id ?? null,
      action: 'NODE_EXPIRED',
      targetType: 'Node',
      targetId: id,
      ipAddress: request.ip,
      metadata: { nodeId: id },
    });

    return reply.status(200).send({ success: true, id });
  });

  app.delete<{ Params: { id: string } }>('/nodes/:id', async (request, reply) => {
    const id = request.params.id?.trim();
    if (!id) {
      return reply.status(400).send({
        statusCode: 400,
        error: 'Bad Request',
        message: 'Node id is required',
      });
    }

    try {
      await headscale.deleteNode(id);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to delete Headscale node';
      return reply.status(502).send({
        statusCode: 502,
        error: 'Bad Gateway',
        message: `Headscale error: ${message}`,
      });
    }

    await writeAuditLog(prisma, {
      actorUserId: request.authUser?.id ?? null,
      action: 'NODE_DELETED',
      targetType: 'Node',
      targetId: id,
      ipAddress: request.ip,
      metadata: { nodeId: id },
    });

    return reply.status(200).send({ success: true, id });
  });

  app.post<{ Params: { id: string }; Body: Partial<ApproveNodeRoutesRequest> }>(
    '/nodes/:id/routes',
    async (request, reply) => {
      const id = request.params.id?.trim();
      if (!id) {
        return reply.status(400).send({
          statusCode: 400,
          error: 'Bad Request',
          message: 'Node id is required',
        });
      }

      const routes = request.body?.routes;
      if (!Array.isArray(routes)) {
        return reply.status(400).send({
          statusCode: 400,
          error: 'Bad Request',
          message: 'routes must be an array of CIDR strings',
        });
      }

      const normalizedRoutes: string[] = [];
      for (const route of routes) {
        if (typeof route !== 'string' || !isValidCidr(route.trim())) {
          return reply.status(400).send({
            statusCode: 400,
            error: 'Bad Request',
            message: `Invalid CIDR route: ${String(route)}`,
          });
        }
        normalizedRoutes.push(route.trim());
      }

      let updatedNode;
      try {
        updatedNode = await headscale.approveNodeRoutes(id, normalizedRoutes);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Failed to approve node routes';
        return reply.status(502).send({
          statusCode: 502,
          error: 'Bad Gateway',
          message: `Headscale error: ${message}`,
        });
      }

      await writeAuditLog(prisma, {
        actorUserId: request.authUser?.id ?? null,
        action: 'NODE_ROUTES_APPROVED',
        targetType: 'Node',
        targetId: id,
        ipAddress: request.ip,
        metadata: { nodeId: id, routes: normalizedRoutes },
      });

      return reply.status(200).send(updatedNode);
    },
  );
}
