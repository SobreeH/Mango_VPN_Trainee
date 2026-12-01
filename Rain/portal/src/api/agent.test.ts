import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildAgentPairUrl, openAgentPairingPopup } from './agent';

describe('agent pairing popup', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('builds an agent URL with the browser origin, API origin, and URL-safe nonce', () => {
    const url = new URL(buildAgentPairUrl({
      origin: 'http://localhost:3000',
      apiUrl: 'http://localhost:4000',
      nonce: 'nonce_with-safe.chars',
    }));

    expect(url.origin).toBe('http://127.0.0.1:47821');
    expect(url.pathname).toBe('/pair');
    expect(url.searchParams.get('origin')).toBe('http://localhost:3000');
    expect(url.searchParams.get('api')).toBe('http://localhost:4000');
    expect(url.searchParams.get('nonce')).toBe('nonce_with-safe.chars');
  });

  it('rejects popup messages from the wrong origin, source, or nonce and accepts only the valid message', async () => {
    const popup = { closed: false } as Window;
    vi.spyOn(window, 'open').mockReturnValue(popup);
    const promise = openAgentPairingPopup({ timeoutMs: 5000 });
    const pairUrl = new URL(vi.mocked(window.open).mock.calls[0]![0] as string);
    const nonce = pairUrl.searchParams.get('nonce')!;
    const data = { type: 'mango-agent-paired', nonce, pairingToken: 'pairing-token-123' };

    window.dispatchEvent(new MessageEvent('message', {
      origin: 'https://attacker.example',
      source: popup,
      data,
    }));
    window.dispatchEvent(new MessageEvent('message', {
      origin: 'http://127.0.0.1:47821',
      source: window,
      data,
    }));
    window.dispatchEvent(new MessageEvent('message', {
      origin: 'http://127.0.0.1:47821',
      source: popup,
      data: { ...data, nonce: 'wrong-nonce' },
    }));

    window.dispatchEvent(new MessageEvent('message', {
      origin: 'http://127.0.0.1:47821',
      source: popup,
      data,
    }));

    await expect(promise).resolves.toBe('pairing-token-123');
  });

  it('returns the exact popup-blocked error and cleans up on cancellation', async () => {
    vi.spyOn(window, 'open').mockReturnValue(null);
    await expect(openAgentPairingPopup()).rejects.toThrow(
      'Popup blocked by browser. Please allow popups for this site and try again.',
    );

    vi.restoreAllMocks();
    vi.useFakeTimers();
    const popup = { closed: true } as Window;
    vi.spyOn(window, 'open').mockReturnValue(popup);
    const promise = openAgentPairingPopup({ timeoutMs: 5000 });
    const cancellation = expect(promise).rejects.toThrow('Pairing was cancelled.');
    await vi.advanceTimersByTimeAsync(300);
    await cancellation;
    vi.useRealTimers();
  });
});
