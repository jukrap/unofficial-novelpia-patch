import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetModules();
});

async function slowLibrary(protocol: string) {
  const { initializeUserFonts } = await import('./user-fonts');
  vi.useFakeTimers();
  vi.stubGlobal('location', { protocol });
  const sendMessage = vi.fn(
    () => new Promise((resolve) => setTimeout(() => resolve({ ok: true, data: [] }), 3000))
  );
  vi.stubGlobal('chrome', {
    runtime: { sendMessage },
    storage: { onChanged: { addListener: vi.fn() } },
  });
  return { initializeUserFonts, sendMessage };
}

it('lets the settings page share a slow first font list request without a manual retry', async () => {
  const { initializeUserFonts, sendMessage } = await slowLibrary('chrome-extension:');
  const initial = initializeUserFonts();
  const result = initial.catch((error: unknown) => error);
  await vi.advanceTimersByTimeAsync(1000);
  expect(initializeUserFonts()).toBe(initial);
  await vi.advanceTimersByTimeAsync(2000);
  expect(await result).toBeUndefined();
  expect(sendMessage).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
});

it('keeps the viewer startup deadline and allows a fresh request after timeout', async () => {
  const { initializeUserFonts, sendMessage } = await slowLibrary('https:');
  const result = expect(initializeUserFonts()).rejects.toThrow('글꼴 보관함 응답이 늦습니다');
  await vi.advanceTimersByTimeAsync(2000);
  await result;
  sendMessage.mockResolvedValueOnce({ ok: true, data: [] });
  await initializeUserFonts();
  expect(sendMessage).toHaveBeenCalledTimes(2);
});
