import { z } from "zod";

export const netBirdPeerGroupSchema = z.object({
  id: z.string(),
  name: z.string(),
});

export const netBirdPeerSchema = z.object({
  id: z.string(),
  name: z.string(),
  ip: z.string(),
  connected: z.boolean(),
  last_seen: z.string(),
  os: z.string(),
  version: z.string(),
  user_id: z.string(),
  login_expired: z.boolean(),
  groups: z.array(netBirdPeerGroupSchema),
});

export const netBirdPeersResponseSchema = z.array(netBirdPeerSchema);

export const netBirdUserSchema = z.object({
  id: z.string(),
  email: z.union([z.string().email(), z.literal("")]),
  name: z.string(),
  role: z.string(),
  status: z.string(),
  is_blocked: z.boolean(),
  is_service_user: z.boolean().optional(),
});

export const netBirdUsersResponseSchema = z.array(netBirdUserSchema);

export const netBirdVersionCheckSchema = z.object({
  min_version: z.string(),
});

export const netBirdPostureCheckSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().optional(),
  checks: z
    .object({
      nb_version_check: netBirdVersionCheckSchema.nullable().optional(),
    })
    .passthrough()
    .nullable()
    .optional(),
});

export const netBirdPostureChecksResponseSchema = z.array(
  netBirdPostureCheckSchema
);

export type NetBirdPeerGroup = z.infer<typeof netBirdPeerGroupSchema>;
export type NetBirdPeer = z.infer<typeof netBirdPeerSchema>;
export type NetBirdUser = z.infer<typeof netBirdUserSchema>;
export type NetBirdPostureCheck = z.infer<typeof netBirdPostureCheckSchema>;

export type NetBirdApiMode = "mock" | "live";

export interface NetBirdClient {
  readonly mode: NetBirdApiMode;
  listPeers(): Promise<NetBirdPeer[]>;
  listUsers(): Promise<NetBirdUser[]>;
  listPostureChecks(): Promise<NetBirdPostureCheck[]>;
}
