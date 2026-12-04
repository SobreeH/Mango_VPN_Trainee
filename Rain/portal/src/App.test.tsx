import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RoleName } from '@mango/shared';
import { App } from './App';

vi.mock('./components/TailscaleConnectCard', () => ({ TailscaleConnectCard: () => <div>Mock Tailscale Connect</div> }));
vi.mock('./components/NodesTab', () => ({ NodesTab: () => <div>Mock Nodes</div> }));
vi.mock('./components/PreAuthKeysTab', () => ({ PreAuthKeysTab: () => <div>Mock Pre-Auth Keys</div> }));

describe('v2 portal shell', () => {
  const fetchMock = vi.fn();
  beforeEach(() => { fetchMock.mockReset(); vi.stubGlobal('fetch', fetchMock); window.sessionStorage.clear(); });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it('keeps login validation and completes MFA setup', async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ status: 'MFA_SETUP_REQUIRED', mfaToken: 'mfa', secretBase32: 'JBSWY3DPEHPK3PXP', otpauthUri: 'otpauth://totp/MANGO?secret=test', user: { id: 'u1', username: 'alice', email: 'a@m.co', role: RoleName.ADMIN, totpEnabled: false } }), { status: 200 })).mockResolvedValueOnce(new Response(JSON.stringify({ accessToken: 'access', refreshToken: 'refresh', expiresIn: 900, user: { id: 'u1', username: 'alice', email: 'a@m.co', role: RoleName.ADMIN, totpEnabled: true } }), { status: 200 }));
    render(<App apiBaseUrl="http://localhost:4000" />);
    fireEvent.click(screen.getByRole('button', { name: /sign in/i }));
    expect(screen.getByRole('alert')).toHaveTextContent(/username is required/i);
    fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'alice' } }); fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'password' } }); fireEvent.click(screen.getByRole('button', { name: /sign in/i }));
    expect(await screen.findByText('JBSWY3DPEHPK3PXP')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('6-Digit Code'), { target: { value: '123456' } }); fireEvent.click(screen.getByRole('button', { name: /verify/i }));
    expect(await screen.findByText('Mock Tailscale Connect')).toBeInTheDocument();
  });

  it('exposes the v2 admin tabs and does not request retired resources', async () => {
    render(<App initialSession={{ accessToken: 'token', refreshToken: 'refresh', user: { id: 'u1', username: 'admin', email: 'a@m.co', role: RoleName.ADMIN, totpEnabled: true } }} />);
    expect(screen.getByRole('tab', { name: /Analytics/i })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Nodes/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: /Pre-Auth Keys/i }));
    expect(screen.getByText('Mock Pre-Auth Keys')).toBeInTheDocument();
    await waitFor(() => expect(fetchMock).not.toHaveBeenCalled());
  });
});
