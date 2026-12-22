// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useScreenCapture } from './useScreenCapture';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('waits for opt-in, skips duplicates, rechecks stationary content and stops on withdrawal', async () => {
  vi.useFakeTimers();
  const video = { current: { videoWidth: 2400, videoHeight: 1200, readyState: 4 } as HTMLVideoElement };
  const drawImage = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage,
  } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((cb) =>
    cb({ arrayBuffer: async () => new ArrayBuffer(5) } as Blob),
  );
  vi.stubGlobal('crypto', { subtle: { digest: async () => new Uint8Array([1, 2, 3]).buffer } });
  const calls: string[] = [];
  vi.stubGlobal('fetch', async (url: string) => {
    calls.push(url.split('/').pop());
    return Response.json({ id: 'session', share: 'lease' });
  });
  const { rerender, unmount } = renderHook(
    (share: string) => useScreenCapture(video, 'candidate', { id: 'session', share, intervalMs: 3000 }),
    { initialProps: '' },
  );
  await act(() => vi.advanceTimersByTimeAsync(6000));
  expect(calls).toEqual([]);
  rerender('candidate');
  await act(() => vi.advanceTimersByTimeAsync(12000));
  expect(calls).toEqual(['frames']);
  expect(drawImage).toHaveBeenCalledWith(video.current, 0, 0, 1920, 960);
  await act(() => vi.advanceTimersByTimeAsync(3000));
  rerender('');
  await act(() => vi.advanceTimersByTimeAsync(30000));
  expect(calls).toEqual(['frames', 'frames']);
  unmount();
});

it('does not upload an image that finishes encoding after stop', async () => {
  const video = { current: { videoWidth: 10, videoHeight: 10, readyState: 4 } as HTMLVideoElement };
  let finish: BlobCallback;
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((cb) => {
    finish = cb;
  });
  vi.stubGlobal('crypto', { subtle: { digest: async () => new ArrayBuffer(2) } });
  vi.stubGlobal('fetch', vi.fn());
  const { unmount } = renderHook(() =>
    useScreenCapture(video, 'token', { id: 'session', share: 'live', intervalMs: 3000 }),
  );
  unmount();
  await act(async () => finish({ arrayBuffer: async () => new ArrayBuffer(5) } as Blob));
  expect(fetch).not.toHaveBeenCalled();
});
