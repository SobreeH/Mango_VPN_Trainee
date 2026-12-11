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
  min_version: z.string().nullish(),
});

export const netBirdPostureCheckSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().nullish(),
  checks: z
    .object({
      nb_version_check: netBirdVersionCheckSchema.nullish(),
    })
    .passthrough()
    .nullish(),
});

export const netBirdPostureChecksResponseSchema = z.array(
  netBirdPostureCheckSchema
);

export const netBirdAuditEventSchema = z.object({
  id: z.union([z.string(), z.number()]).transform(String),
  timestamp: z.string(),
  activity: z.string(),
  activity_code: z
    .string()
    .nullish()
    .transform((v) => v ?? ""),
  initiator_id: z
    .string()
    .nullish()
    .transform((v) => v ?? ""),
  initiator_name: z
    .string()
    .nullish()
    .transform((v) => v ?? ""),
  initiator_email: z
    .string()
    .nullish()
    .transform((v) => v ?? ""),
  target_id: z
    .string()
    .nullish()
    .transform((v) => v ?? ""),
  meta: z
    .record(z.string(), z.unknown())
    .nullish()
    .transform((v) => v ?? {}),
});

export const netBirdAuditEventsResponseSchema = z.array(
  netBirdAuditEventSchema
);

export type NetBirdPeerGroup = z.infer<typeof netBirdPeerGroupSchema>;
export type NetBirdPeer = z.infer<typeof netBirdPeerSchema>;
export type NetBirdUser = z.infer<typeof netBirdUserSchema>;
export type NetBirdPostureCheck = z.infer<typeof netBirdPostureCheckSchema>;
export type NetBirdAuditEvent = z.infer<typeof netBirdAuditEventSchema>;

export type NetBirdApiMode = "mock" | "live";

export interface NetBirdClient {
  readonly mode: NetBirdApiMode;
  listPeers(): Promise<NetBirdPeer[]>;
  listUsers(): Promise<NetBirdUser[]>;
  listPostureChecks(): Promise<NetBirdPostureCheck[]>;
  listAuditEvents(): Promise<NetBirdAuditEvent[]>;
}
