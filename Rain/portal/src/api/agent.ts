import type {
  AgentConnectResponse,
  AgentDisconnectResponse,
  AgentErrorResponse,
  AgentHealthResponse,
  AgentStatusResponse,
  ConnectTicketResponse,
  VpnGatewayListResponse,
  VpnProviderType,
} from '@mango/shared';
import { getAgentBaseUrl, getApiBaseUrl } from '../lib/env';
import { fetchWithRefresh, type AuthRefreshContext } from './auth';

export const AGENT_BASE_URL = getAgentBaseUrl();

export function buildAgentPairUrl({ origin, apiUrl, nonce }: { origin: string; apiUrl?: string; nonce: string }): string {
  const url = new URL(`${getAgentBaseUrl()}/pair`);
  url.searchParams.set('origin', origin);
  url.searchParams.set('api', apiUrl || origin);
  url.searchParams.set('nonce', nonce);
  return url.toString();
}

export function openAgentPairingPopup({ apiBaseUrl, timeoutMs = 120000 }: { apiBaseUrl?: string; timeoutMs?: number } = {}): Promise<string> {
  const origin = window.location.origin;
  const apiUrl = !apiBaseUrl || apiBaseUrl.startsWith('/')
    ? new URL(apiBaseUrl || '/', origin).origin
    : apiBaseUrl.replace(/\/+$/, '');
  const bytes = new Uint8Array(32);
  window.crypto.getRandomValues(bytes);
  const nonce = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const pairUrl = buildAgentPairUrl({ origin, apiUrl, nonce });
  const popup = window.open(pairUrl, 'mango-agent-pair', 'width=520,height=640');
  if (!popup) return Promise.reject(new Error('Popup blocked by browser. Please allow popups for this site and try again.'));

  return new Promise((resolve, reject) => {
    let settled = false;
    let closePoll: number | undefined;
    let timeout: number | undefined;
    const cleanup = () => {
      window.removeEventListener('message', onMessage);
      if (closePoll) window.clearInterval(closePoll);
      if (timeout) window.clearTimeout(timeout);
    };
    const finish = (error?: Error, token?: string) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (error) reject(error); else resolve(token!);
    };
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== new URL(getAgentBaseUrl()).origin) return;
      if (event.source !== popup) return;
      if (event.data?.type !== 'mango-agent-paired' || event.data?.nonce !== nonce) return;
      if (typeof event.data?.pairingToken !== 'string' || !event.data.pairingToken.trim()) return;
      finish(undefined, event.data.pairingToken);
    };
    window.addEventListener('message', onMessage);
    closePoll = window.setInterval(() => {
      if (popup.closed) {
        // Let a postMessage queued by the approval page win this tick.
        window.setTimeout(() => {
          if (!settled) finish(new Error('Pairing was cancelled.'));
        }, 0);
      }
    }, 250);
    timeout = window.setTimeout(() => finish(new Error('Pairing timed out. Please try again.')), timeoutMs);
  });
}

export class AgentHttpError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'AgentHttpError';
  }
}

async function parseAgentError(res: Response, fallback: string): Promise<AgentHttpError> {
  try {
    const body = (await res.json()) as Partial<AgentErrorResponse>;
    if (body.error?.message) {
      return new AgentHttpError(
        res.status,
        body.error.code ?? 'AGENT_ERROR',
        body.error.message,
      );
    }
  } catch {
    // ignore non-JSON body
  }
  return new AgentHttpError(res.status, 'AGENT_ERROR', fallback);
}

export async function checkAgentHealth(): Promise<AgentHealthResponse> {
  const res = await fetch(`${getAgentBaseUrl()}/health`, {
    method: 'GET',
  });
  if (!res.ok) {
    throw await parseAgentError(res, `Agent health check failed (${res.status})`);
  }
  return (await res.json()) as AgentHealthResponse;
}

export async function fetchAgentStatus(pairingToken: string, userHint?: string): Promise<AgentStatusResponse> {
  const headers: Record<string, string> = {
    'X-Mango-Agent-Token': pairingToken,
  };
  if (userHint) {
    headers['X-Mango-Dev-User'] = userHint;
  }
  const res = await fetch(`${getAgentBaseUrl()}/status`, {
    method: 'GET',
    headers,
  });
  if (!res.ok) {
    throw await parseAgentError(res, `Agent status check failed (${res.status})`);
  }
  return (await res.json()) as AgentStatusResponse;
}

export async function fetchAvailableGateways(
  accessToken: string,
  auth?: AuthRefreshContext,
): Promise<VpnGatewayListResponse> {
  const res = await fetchWithRefresh(
    `${auth?.apiBaseUrl ?? getApiBaseUrl()}/api/vpn/gateways`,
    accessToken,
    { method: 'GET' },
    auth,
  );
  if (!res.ok) {
    let message = `Failed to load VPN gateways (${res.status})`;
    try {
      const body = (await res.json()) as { message?: string };
      if (body.message) message = body.message;
    } catch {
      // ignore non-JSON body
    }
    throw new Error(message);
  }
  return (await res.json()) as VpnGatewayListResponse;
}

export async function requestConnectTicket(
  accessToken: string,
  auth?: AuthRefreshContext,
  gatewayId?: string,
): Promise<ConnectTicketResponse> {
  const init: RequestInit = gatewayId
    ? {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ gatewayId }),
      }
    : { method: 'POST' };

  const res = await fetchWithRefresh(
    `${auth?.apiBaseUrl ?? getApiBaseUrl()}/api/vpn/ticket`,
    accessToken,
    init,
    auth,
  );
  if (!res.ok) {
    let message = `Failed to obtain connect ticket (${res.status})`;
    try {
      const body = (await res.json()) as { message?: string };
      if (body.message) message = body.message;
    } catch {
      // ignore non-JSON body
    }
    throw new Error(message);
  }
  return (await res.json()) as ConnectTicketResponse;
}

export async function connectAgent(
  pairingToken: string,
  ticket: string,
  options?: { providerType?: VpnProviderType; gatewayId?: string; userHint?: string },
): Promise<AgentConnectResponse> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Mango-Agent-Token': pairingToken,
  };
  if (options?.userHint) {
    headers['X-Mango-Dev-User'] = options.userHint;
  }

  const payload: Record<string, string> = { ticket };
  if (options?.providerType) {
    payload.providerType = options.providerType;
  }
  if (options?.gatewayId) {
    payload.gatewayId = options.gatewayId;
  }
  if (options?.userHint) {
    payload.userHint = options.userHint;
  }

  const res = await fetch(`${getAgentBaseUrl()}/connect`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw await parseAgentError(res, `Agent connect failed (${res.status})`);
  }
  return (await res.json()) as AgentConnectResponse;
}

export async function disconnectAgent(pairingToken: string, userHint?: string): Promise<AgentDisconnectResponse> {
  const headers: Record<string, string> = {
    'X-Mango-Agent-Token': pairingToken,
  };
  const init: RequestInit = {
    method: 'POST',
    headers,
  };
  if (userHint) {
    headers['X-Mango-Dev-User'] = userHint;
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify({ userHint });
  }
  const res = await fetch(`${getAgentBaseUrl()}/disconnect`, init);
  if (!res.ok) {
    throw await parseAgentError(res, `Agent disconnect failed (${res.status})`);
  }
  return (await res.json()) as AgentDisconnectResponse;
}
