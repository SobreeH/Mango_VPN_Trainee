export enum RoleName {
  ADMIN = 'ADMIN',
  STAFF = 'STAFF',
  CUSTOMER = 'CUSTOMER',
}

export type AuthDirectoryMode = 'local_prisma' | 'external_db';

export interface HealthResponse {
  status: 'ok' | 'error';
  database: 'connected' | 'disconnected';
  headscale?: 'connected' | 'disconnected';
  timestamp: string;
}

export interface ApiErrorResponse {
  statusCode: number;
  error: string;
  message: string;
}

export interface UserDto {
  id: string;
  username: string;
  email: string;
  role: RoleName;
  isActive: boolean;
  totpEnabled: boolean;
  createdAt: string;
}

export interface CreateUserRequest {
  username: string;
  email: string;
  password: string;
  role: RoleName;
  isActive?: boolean;
}

export interface UpdateUserStatusRequest {
  isActive: boolean;
}

export interface UserListResponse {
  items: UserDto[];
}

export interface AuditLogDto {
  id: string;
  actorUserId: string | null;
  actorUsername?: string | null;
  action: string;
  targetType: string;
  targetId: string | null;
  ipAddress?: string | null;
  metadata: Record<string, unknown> | null;
  createdAt: string;
}

export interface AuditLogQuery {
  page?: number;
  pageSize?: number;
  action?: string;
  targetType?: string;
  actorUserId?: string;
  from?: string;
  to?: string;
  search?: string;
}

export interface AuditLogListResponse {
  items: AuditLogDto[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface AuthUserDto {
  id: string;
  username: string;
  email: string;
  role: RoleName;
  totpEnabled: boolean;
}

export interface LoginRequest {
  username: string;
  password: string;
}

export interface LoginResponse {
  status: 'MFA_SETUP_REQUIRED' | 'MFA_REQUIRED';
  mfaToken: string;
  otpauthUri?: string;
  secretBase32?: string;
  user: AuthUserDto;
}

export interface VerifyOtpRequest {
  mfaToken: string;
  code: string;
}

export interface AuthTokensResponse {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  user: AuthUserDto;
}

export interface RefreshRequest {
  refreshToken: string;
}

export interface LogoutRequest {
  refreshToken?: string;
}

export interface LogoutResponse {
  success: boolean;
}

// ============================================================================
// MANGO VPN v2 — Headscale Control Plane Contracts
// ============================================================================

export interface HeadscaleNodeDto {
  id: string;
  name: string;
  givenName: string;
  user: string;
  ipAddresses: string[];
  online: boolean;
  lastSeen: string | null;
  expiry: string | null;
  forcedTags: string[];
  validTags: string[];
  availableRoutes: string[];
  approvedRoutes: string[];
  createdAt: string;
}

export interface HeadscaleNodeListResponse {
  items: HeadscaleNodeDto[];
}

export interface ApproveNodeRoutesRequest {
  routes: string[];
}

export interface PreAuthKeyDto {
  id: string;
  user: string;
  key?: string;
  reusable: boolean;
  ephemeral: boolean;
  used: boolean;
  expiration: string;
  createdAt: string;
  aclTags: string[];
}

export interface PreAuthKeyListResponse {
  items: PreAuthKeyDto[];
}

export interface CreatePreAuthKeyRequest {
  reusable?: boolean;
  ephemeral?: boolean;
  ttlMinutes?: number;
  targetUserId?: string;
}

export interface CreatePreAuthKeyResponse {
  preAuthKey: PreAuthKeyDto;
  loginServerUrl: string;
  tailscaleUpCommand: string;
}

export interface ExpirePreAuthKeyRequest {
  user: string;
  key: string;
}

export interface AclPolicySummaryDto {
  tagOwnersCount: number;
  aclsCount: number;
  grantsCount: number;
  autoApproversCount: number;
  tags: string[];
}

export interface AclPolicyDto {
  policy: string;
  updatedAt: string | null;
  summary?: AclPolicySummaryDto;
}

export interface UpdateAclPolicyRequest {
  policy: string;
}

export interface AclPolicyTemplateDto {
  id: string;
  name: string;
  description: string;
  policy: string;
}

export interface AclPolicyTemplateListResponse {
  items: AclPolicyTemplateDto[];
}

export interface HeadscaleAnalyticsSummaryDto {
  totalNodes: number;
  onlineNodes: number;
  offlineNodes: number;
  nodesByRole: Record<RoleName, number>;
  activePreAuthKeys: number;
  totalUsers: number;
  usersByRole: Record<RoleName, number>;
  recentAuditCount: number;
}
