import type {
  AclPolicyDto,
  AclPolicyTemplateListResponse,
  ApproveNodeRoutesRequest,
  AuditLogListResponse,
  AuditLogQuery,
  CreatePreAuthKeyRequest,
  CreatePreAuthKeyResponse,
  CreateUserRequest,
  ExpirePreAuthKeyRequest,
  HeadscaleAnalyticsSummaryDto,
  HeadscaleNodeDto,
  HeadscaleNodeListResponse,
  PreAuthKeyListResponse,
  UpdateAclPolicyRequest,
  UpdateUserStatusRequest,
  UserDto,
  UserListResponse,
} from '@mango/shared';
import { fetchWithRefresh, type AuthRefreshContext } from '../api/auth';
import { getApiBaseUrl } from './env';

export const DEFAULT_API_URL = getApiBaseUrl();

async function requestJson<T>(
  url: string,
  accessToken: string,
  init?: RequestInit,
  auth?: AuthRefreshContext,
): Promise<T> {
  const response = await fetchWithRefresh(
    url,
    accessToken,
    {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...(init?.headers ?? {}),
      },
    },
    auth,
  );

  if (!response.ok) {
    let message = `Request failed with status ${response.status}`;
    try {
      const errBody = (await response.json()) as { message?: string };
      if (errBody?.message) {
        message = errBody.message;
      }
    } catch {
      // keep fallback HTTP status message
    }
    throw new Error(message);
  }

  return (await response.json()) as T;
}

// ============================================================================
// Self-Service VPN Endpoints (/api/vpn/me/*)
// ============================================================================

export function fetchMyNodes(
  apiBaseUrl: string,
  accessToken: string,
  auth?: AuthRefreshContext,
): Promise<HeadscaleNodeListResponse> {
  return requestJson<HeadscaleNodeListResponse>(
    `${apiBaseUrl}/api/vpn/me/nodes`,
    accessToken,
    undefined,
    auth,
  );
}

export function fetchMyPreAuthKeys(
  apiBaseUrl: string,
  accessToken: string,
  auth?: AuthRefreshContext,
): Promise<PreAuthKeyListResponse> {
  return requestJson<PreAuthKeyListResponse>(
    `${apiBaseUrl}/api/vpn/me/preauth-keys`,
    accessToken,
    undefined,
    auth,
  );
}

export function createMyPreAuthKey(
  apiBaseUrl: string,
  accessToken: string,
  payload: Omit<CreatePreAuthKeyRequest, 'targetUserId'>,
  auth?: AuthRefreshContext,
): Promise<CreatePreAuthKeyResponse> {
  return requestJson<CreatePreAuthKeyResponse>(
    `${apiBaseUrl}/api/vpn/me/preauth-keys`,
    accessToken,
    { method: 'POST', body: JSON.stringify(payload) },
    auth,
  );
}

export function expireMyPreAuthKey(
  apiBaseUrl: string,
  accessToken: string,
  key: string,
  auth?: AuthRefreshContext,
): Promise<{ success: boolean }> {
  return requestJson<{ success: boolean }>(
    `${apiBaseUrl}/api/vpn/me/preauth-keys/expire`,
    accessToken,
    { method: 'POST', body: JSON.stringify({ key }) },
    auth,
  );
}

// ============================================================================
// Admin Users & Audit Logs
// ============================================================================

export function fetchAuditLogs(
  apiBaseUrl: string,
  accessToken: string,
  query: AuditLogQuery,
  auth?: AuthRefreshContext,
): Promise<AuditLogListResponse> {
  const params = new URLSearchParams();
  if (query.page) params.set('page', String(query.page));
  if (query.pageSize) params.set('pageSize', String(query.pageSize));
  if (query.action?.trim()) params.set('action', query.action.trim());
  if (query.targetType?.trim()) params.set('targetType', query.targetType.trim());
  if (query.actorUserId?.trim()) params.set('actorUserId', query.actorUserId.trim());
  if (query.from?.trim()) params.set('from', query.from.trim());
  if (query.to?.trim()) params.set('to', query.to.trim());
  if (query.search?.trim()) params.set('search', query.search.trim());
  const qs = params.toString();
  return requestJson<AuditLogListResponse>(
    `${apiBaseUrl}/api/audit-logs${qs ? `?${qs}` : ''}`,
    accessToken,
    undefined,
    auth,
  );
}

export function fetchUsers(
  apiBaseUrl: string,
  accessToken: string,
  auth?: AuthRefreshContext,
): Promise<UserListResponse> {
  return requestJson<UserListResponse>(`${apiBaseUrl}/api/users`, accessToken, undefined, auth);
}

export function createUser(
  apiBaseUrl: string,
  accessToken: string,
  payload: CreateUserRequest,
  auth?: AuthRefreshContext,
): Promise<UserDto> {
  return requestJson<UserDto>(
    `${apiBaseUrl}/api/users`,
    accessToken,
    { method: 'POST', body: JSON.stringify(payload) },
    auth,
  );
}

export function updateUserStatus(
  apiBaseUrl: string,
  accessToken: string,
  userId: string,
  payload: UpdateUserStatusRequest,
  auth?: AuthRefreshContext,
): Promise<UserDto> {
  return requestJson<UserDto>(
    `${apiBaseUrl}/api/users/${encodeURIComponent(userId)}/status`,
    accessToken,
    { method: 'PATCH', body: JSON.stringify(payload) },
    auth,
  );
}

// ============================================================================
// Admin Headscale Nodes, Pre-Auth Keys, ACL Policy & Analytics
// ============================================================================

export function fetchNodes(
  apiBaseUrl: string,
  accessToken: string,
  user?: string,
  auth?: AuthRefreshContext,
): Promise<HeadscaleNodeListResponse> {
  const qs = user?.trim() ? `?user=${encodeURIComponent(user.trim())}` : '';
  return requestJson<HeadscaleNodeListResponse>(
    `${apiBaseUrl}/api/nodes${qs}`,
    accessToken,
    undefined,
    auth,
  );
}

export function expireNode(
  apiBaseUrl: string,
  accessToken: string,
  nodeId: string,
  auth?: AuthRefreshContext,
): Promise<{ success: boolean; id: string }> {
  return requestJson<{ success: boolean; id: string }>(
    `${apiBaseUrl}/api/nodes/${encodeURIComponent(nodeId)}/expire`,
    accessToken,
    { method: 'POST', body: JSON.stringify({}) },
    auth,
  );
}

export function deleteNode(
  apiBaseUrl: string,
  accessToken: string,
  nodeId: string,
  auth?: AuthRefreshContext,
): Promise<{ success: boolean; id: string }> {
  return requestJson<{ success: boolean; id: string }>(
    `${apiBaseUrl}/api/nodes/${encodeURIComponent(nodeId)}`,
    accessToken,
    { method: 'DELETE' },
    auth,
  );
}

export function approveNodeRoutes(
  apiBaseUrl: string,
  accessToken: string,
  nodeId: string,
  payload: ApproveNodeRoutesRequest,
  auth?: AuthRefreshContext,
): Promise<HeadscaleNodeDto> {
  return requestJson<HeadscaleNodeDto>(
    `${apiBaseUrl}/api/nodes/${encodeURIComponent(nodeId)}/routes`,
    accessToken,
    { method: 'POST', body: JSON.stringify(payload) },
    auth,
  );
}

export function fetchPreAuthKeys(
  apiBaseUrl: string,
  accessToken: string,
  user?: string,
  auth?: AuthRefreshContext,
): Promise<PreAuthKeyListResponse> {
  const qs = user?.trim() ? `?user=${encodeURIComponent(user.trim())}` : '';
  return requestJson<PreAuthKeyListResponse>(
    `${apiBaseUrl}/api/preauth-keys${qs}`,
    accessToken,
    undefined,
    auth,
  );
}

export function createPreAuthKey(
  apiBaseUrl: string,
  accessToken: string,
  payload: CreatePreAuthKeyRequest,
  auth?: AuthRefreshContext,
): Promise<CreatePreAuthKeyResponse> {
  return requestJson<CreatePreAuthKeyResponse>(
    `${apiBaseUrl}/api/preauth-keys`,
    accessToken,
    { method: 'POST', body: JSON.stringify(payload) },
    auth,
  );
}

export function expirePreAuthKey(
  apiBaseUrl: string,
  accessToken: string,
  payload: ExpirePreAuthKeyRequest,
  auth?: AuthRefreshContext,
): Promise<{ success: boolean }> {
  return requestJson<{ success: boolean }>(
    `${apiBaseUrl}/api/preauth-keys/expire`,
    accessToken,
    { method: 'POST', body: JSON.stringify(payload) },
    auth,
  );
}

export function fetchAclPolicy(
  apiBaseUrl: string,
  accessToken: string,
  auth?: AuthRefreshContext,
): Promise<AclPolicyDto> {
  return requestJson<AclPolicyDto>(`${apiBaseUrl}/api/policy`, accessToken, undefined, auth);
}

export function updateAclPolicy(
  apiBaseUrl: string,
  accessToken: string,
  payload: UpdateAclPolicyRequest,
  auth?: AuthRefreshContext,
): Promise<AclPolicyDto> {
  return requestJson<AclPolicyDto>(
    `${apiBaseUrl}/api/policy`,
    accessToken,
    { method: 'PUT', body: JSON.stringify(payload) },
    auth,
  );
}

export function fetchAclPolicyTemplates(
  apiBaseUrl: string,
  accessToken: string,
  auth?: AuthRefreshContext,
): Promise<AclPolicyTemplateListResponse> {
  return requestJson<AclPolicyTemplateListResponse>(
    `${apiBaseUrl}/api/policy/templates`,
    accessToken,
    undefined,
    auth,
  );
}

export function fetchAnalyticsSummary(
  apiBaseUrl: string,
  accessToken: string,
  auth?: AuthRefreshContext,
): Promise<HeadscaleAnalyticsSummaryDto> {
  return requestJson<HeadscaleAnalyticsSummaryDto>(
    `${apiBaseUrl}/api/analytics/summary`,
    accessToken,
    undefined,
    auth,
  );
}
