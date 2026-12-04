import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import type {
  AclPolicyDto,
  AclPolicyTemplateDto,
  AclPolicyTemplateListResponse,
  UpdateAclPolicyRequest,
} from '@mango/shared';
import { writeAuditLog } from './audit.js';
import {
  parseAclPolicySummary,
  parseHujson,
  type AdminHeadscaleClient,
} from './headscale-client.js';

const ACL_POLICY_TEMPLATES: AclPolicyTemplateDto[] = [
  {
    id: 'zero-trust-role-baseline',
    name: 'Zero-Trust Role Baseline',
    description:
      'Default MANGO VPN role-based segmentation: Admins have full mesh access, Staff can reach internal services, Customers are restricted to designated portal ports.',
    policy: `{
  // MANGO VPN v2 — Zero-Trust Role Baseline (HuJSON)
  "tagOwners": {
    "tag:admin": ["autogroup:admin"],
    "tag:staff": ["autogroup:admin"],
    "tag:customer": ["autogroup:admin"],
    "tag:internal-app": ["autogroup:admin"],
  },
  "acls": [
    // Admins can reach all nodes and ports
    {
      "action": "accept",
      "src": ["tag:admin"],
      "dst": ["*:*"],
    },
    // Staff can reach internal apps over HTTPS and SSH
    {
      "action": "accept",
      "src": ["tag:staff"],
      "dst": ["tag:internal-app:443,22"],
    },
    // Customers can only reach internal apps over HTTPS
    {
      "action": "accept",
      "src": ["tag:customer"],
      "dst": ["tag:internal-app:443"],
    },
  ],
}
`,
  },
  {
    id: 'subnet-router-targets',
    name: 'Subnet Router Targets',
    description:
      'Enables corporate subnet routers with auto-approved RFC1918 routes and role-scoped access to internal LAN CIDRs.',
    policy: `{
  // MANGO VPN v2 — Subnet Router Targets (HuJSON)
  "tagOwners": {
    "tag:admin": ["autogroup:admin"],
    "tag:staff": ["autogroup:admin"],
    "tag:customer": ["autogroup:admin"],
    "tag:router": ["autogroup:admin"],
  },
  "autoApprovers": {
    "routes": {
      "10.10.0.0/16": ["tag:router"],
      "192.168.100.0/24": ["tag:router"],
    },
  },
  "acls": [
    {
      "action": "accept",
      "src": ["tag:admin"],
      "dst": ["*:*"],
    },
    {
      "action": "accept",
      "src": ["tag:staff"],
      "dst": ["10.10.0.0/16:443,80,22", "192.168.100.0/24:443"],
    },
    {
      "action": "accept",
      "src": ["tag:customer"],
      "dst": ["192.168.100.0/24:443"],
    },
  ],
}
`,
  },
  {
    id: 'strict-customer-isolation',
    name: 'Strict Customer Isolation',
    description:
      'Isolates customer nodes from peer-to-peer traffic and restricts them strictly to a single customer-facing gateway tag on port 443.',
    policy: `{
  // MANGO VPN v2 — Strict Customer Isolation (HuJSON)
  "tagOwners": {
    "tag:admin": ["autogroup:admin"],
    "tag:staff": ["autogroup:admin"],
    "tag:customer": ["autogroup:admin"],
    "tag:customer-gateway": ["autogroup:admin"],
  },
  "acls": [
    {
      "action": "accept",
      "src": ["tag:admin"],
      "dst": ["*:*"],
    },
    {
      "action": "accept",
      "src": ["tag:staff"],
      "dst": ["tag:staff:*", "tag:customer-gateway:443,22"],
    },
    // Customers cannot reach each other or staff; only tag:customer-gateway:443
    {
      "action": "accept",
      "src": ["tag:customer"],
      "dst": ["tag:customer-gateway:443"],
    },
  ],
}
`,
  },
];

export function registerPolicyRoutes(
  app: FastifyInstance,
  prisma: PrismaClient,
  headscale: AdminHeadscaleClient,
) {
  app.get('/policy', async (_request, reply) => {
    try {
      const live = await headscale.getPolicy();
      const response: AclPolicyDto = {
        policy: live.policy,
        updatedAt: live.updatedAt,
        summary: parseAclPolicySummary(live.policy),
      };
      return reply.status(200).send(response);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to fetch Headscale ACL policy';
      return reply.status(502).send({
        statusCode: 502,
        error: 'Bad Gateway',
        message: `Headscale error: ${message}`,
      });
    }
  });

  app.put<{ Body: Partial<UpdateAclPolicyRequest> }>('/policy', async (request, reply) => {
    const policy = request.body?.policy;
    if (typeof policy !== 'string' || !policy.trim()) {
      return reply.status(400).send({
        statusCode: 400,
        error: 'Bad Request',
        message: 'policy must be a non-empty HuJSON string',
      });
    }

    let parsed: unknown;
    try {
      parsed = parseHujson(policy);
    } catch (err) {
      const reason = err instanceof Error ? err.message : 'Invalid HuJSON syntax';
      return reply.status(400).send({
        statusCode: 400,
        error: 'Bad Request',
        message: `Invalid HuJSON policy syntax: ${reason}`,
      });
    }

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return reply.status(400).send({
        statusCode: 400,
        error: 'Bad Request',
        message: 'HuJSON policy must evaluate to a JSON object',
      });
    }

    let updated: { policy: string; updatedAt: string | null };
    try {
      updated = await headscale.setPolicy(policy);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to update Headscale ACL policy';
      return reply.status(502).send({
        statusCode: 502,
        error: 'Bad Gateway',
        message: `Headscale error: ${message}`,
      });
    }

    const summary = parseAclPolicySummary(updated.policy);

    await writeAuditLog(prisma, {
      actorUserId: request.authUser?.id ?? null,
      action: 'ACL_POLICY_UPDATED',
      targetType: 'AclPolicy',
      targetId: 'headscale',
      ipAddress: request.ip,
      metadata: {
        updatedAt: updated.updatedAt,
        summary,
      },
    });

    const response: AclPolicyDto = {
      policy: updated.policy,
      updatedAt: updated.updatedAt,
      summary,
    };
    return reply.status(200).send(response);
  });

  app.get('/policy/templates', async (_request, reply) => {
    const response: AclPolicyTemplateListResponse = {
      items: ACL_POLICY_TEMPLATES,
    };
    return reply.status(200).send(response);
  });
}
