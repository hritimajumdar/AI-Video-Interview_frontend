// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { RoomEvent, Track } from "livekit-client";
import { useScreenShare } from "./useScreenShare";

type Handler = (...args: unknown[]) => void;

class FakeMediaStreamTrack {
  kind = "video";
  readyState: "live" | "ended" = "live";
  stop = vi.fn(() => {
    this.readyState = "ended";
  });
  private listeners = new Map<string, Set<Handler>>();
  addEventListener = vi.fn((event: string, cb: Handler) => {
    const set = this.listeners.get(event) ?? new Set<Handler>();
    set.add(cb);
    this.listeners.set(event, set);
  });
  removeEventListener = vi.fn((event: string, cb: Handler) => {
    this.listeners.get(event)?.delete(cb);
  });
  emit(event: string) {
    for (const cb of this.listeners.get(event) ?? []) cb();
  }
}

class FakeLocalTrack {
  kind = Track.Kind.Video;
  source = Track.Source.ScreenShare;
  mediaStreamTrack: FakeMediaStreamTrack;
  stop = vi.fn(() => {
    this.mediaStreamTrack.stop();
  });
  constructor(media?: FakeMediaStreamTrack) {
    this.mediaStreamTrack = media ?? new FakeMediaStreamTrack();
  }
}

function createFakeRoom() {
  const listeners = new Map<string, Set<Handler>>();
  const publication = { track: undefined as FakeLocalTrack | undefined };
  const localParticipant = {
    createScreenTracks: vi.fn(async (_opts?: unknown) => [new FakeLocalTrack()]),
    publishTrack: vi.fn(async (_track: FakeLocalTrack, _opts?: unknown) => ({ track: _track })),
    unpublishTrack: vi.fn(async (_track: FakeLocalTrack, _stop?: boolean) => {
      publication.track = undefined;
      return { track: _track };
    }),
    getTrackPublication: vi.fn((_source: Track.Source) => publication),
  };
  const room = {
    localParticipant,
    on: vi.fn((event: string, cb: Handler) => {
      const set = listeners.get(event) ?? new Set<Handler>();
      set.add(cb);
      listeners.set(event, set);
      return room;
    }),
    off: vi.fn((event: string, cb: Handler) => {
      listeners.get(event)?.delete(cb);
      return room;
    }),
    emit(event: string, ...args: unknown[]) {
      for (const cb of listeners.get(event) ?? []) cb(...args);
    },
  };
  return { room, localParticipant, publication, listeners };
}

let fakeRoom = createFakeRoom();

vi.mock("@livekit/components-react", () => ({
  useRoomContext: () => fakeRoom.room,
}));

describe("useScreenShare", () => {
  beforeEach(() => {
    fakeRoom = createFakeRoom();
    // jsdom doesn't always expose getDisplayMedia; hook uses it only for support check.
    Object.defineProperty(navigator, "mediaDevices", {
      value: { getDisplayMedia: vi.fn() },
      configurable: true,
    });
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("starts screen sharing and publishes a screen video track", async () => {
    const { result } = renderHook(() => useScreenShare());

    await act(async () => {
      await result.current.startScreenShare();
    });

    expect(fakeRoom.localParticipant.createScreenTracks).toHaveBeenCalledWith({ audio: false });
    expect(fakeRoom.localParticipant.publishTrack).toHaveBeenCalledTimes(1);
    const [track, options] = fakeRoom.localParticipant.publishTrack.mock.calls[0];
    expect(track.kind).toBe(Track.Kind.Video);
    expect(options).toMatchObject({ source: Track.Source.ScreenShare });
    expect(result.current.isScreenSharing).toBe(true);
    expect(result.current.screenShareStatus).toBe("active");
    expect(result.current.screenShareError).toBeNull();
  });

  it("reports permission denial and allows retry", async () => {
    const err = new DOMException("Permission denied", "NotAllowedError");
    fakeRoom.localParticipant.createScreenTracks.mockRejectedValueOnce(err);
    const { result } = renderHook(() => useScreenShare());

    await act(async () => {
      await result.current.startScreenShare();
    });

    expect(result.current.isScreenSharing).toBe(false);
    expect(result.current.screenShareStatus).toBe("idle");
    expect(result.current.screenShareError).toBeNull(); // cancelled/denied is non-scary
    expect(fakeRoom.localParticipant.publishTrack).not.toHaveBeenCalled();

    // Retry succeeds.
    await act(async () => {
      await result.current.startScreenShare();
    });
    expect(result.current.isScreenSharing).toBe(true);
  });

  it("treats picker cancellation (AbortError) as non-error idle", async () => {
    fakeRoom.localParticipant.createScreenTracks.mockRejectedValueOnce(new DOMException("Cancelled", "AbortError"));
    const { result } = renderHook(() => useScreenShare());

    await act(async () => {
      await result.current.startScreenShare();
    });

    expect(result.current.screenShareStatus).toBe("idle");
    expect(result.current.screenShareError).toBeNull();
  });

  it("surfaces publication failure and cleans up the created track", async () => {
    const created = new FakeLocalTrack();
    fakeRoom.localParticipant.createScreenTracks.mockResolvedValueOnce([created]);
    fakeRoom.localParticipant.publishTrack.mockRejectedValueOnce(new Error("publish failed"));
    const { result } = renderHook(() => useScreenShare());

    await act(async () => {
      await result.current.startScreenShare();
    });

    expect(result.current.isScreenSharing).toBe(false);
    expect(result.current.screenShareStatus).toBe("error");
    expect(result.current.screenShareError).toContain("publish failed");
    expect(created.stop).toHaveBeenCalled();
  });

  it("cleans up when the browser native stop event fires", async () => {
    const created = new FakeLocalTrack();
    fakeRoom.localParticipant.createScreenTracks.mockResolvedValueOnce([created]);
    fakeRoom.localParticipant.publishTrack.mockImplementationOnce(async () => {
      fakeRoom.publication.track = created;
      return { track: created };
    });
    const { result } = renderHook(() => useScreenShare());

    await act(async () => {
      await result.current.startScreenShare();
    });
    expect(result.current.isScreenSharing).toBe(true);

    await act(async () => {
      created.mediaStreamTrack.emit("ended");
    });

    await waitFor(() => {
      expect(result.current.isScreenSharing).toBe(false);
    });
    expect(result.current.screenShareStatus).toBe("idle");
    expect(fakeRoom.localParticipant.unpublishTrack).toHaveBeenCalledWith(created, true);
  });

  it("stops sharing on explicit application stop", async () => {
    const created = new FakeLocalTrack();
    fakeRoom.localParticipant.createScreenTracks.mockResolvedValueOnce([created]);
    fakeRoom.localParticipant.publishTrack.mockImplementationOnce(async () => {
      fakeRoom.publication.track = created;
      return { track: created };
    });
    const { result } = renderHook(() => useScreenShare());

    await act(async () => {
      await result.current.startScreenShare();
    });

    await act(async () => {
      await result.current.stopScreenShare();
    });

    expect(result.current.isScreenSharing).toBe(false);
    expect(result.current.screenShareStatus).toBe("idle");
    expect(fakeRoom.localParticipant.unpublishTrack).toHaveBeenCalledWith(created, true);
  });

  it("is idempotent when cleanup runs twice", async () => {
    const created = new FakeLocalTrack();
    fakeRoom.localParticipant.createScreenTracks.mockResolvedValueOnce([created]);
    fakeRoom.localParticipant.publishTrack.mockImplementationOnce(async () => {
      fakeRoom.publication.track = created;
      return { track: created };
    });
    const { result } = renderHook(() => useScreenShare());

    await act(async () => {
      await result.current.startScreenShare();
    });

    await act(async () => {
      await result.current.stopScreenShare();
      await result.current.stopScreenShare();
    });

    expect(fakeRoom.localParticipant.unpublishTrack).toHaveBeenCalledTimes(1);
    expect(result.current.screenShareStatus).toBe("idle");
  });

  it("cleans up on room disconnect without touching room connection", async () => {
    const created = new FakeLocalTrack();
    fakeRoom.localParticipant.createScreenTracks.mockResolvedValueOnce([created]);
    fakeRoom.localParticipant.publishTrack.mockImplementationOnce(async () => {
      fakeRoom.publication.track = created;
      return { track: created };
    });
    const { result } = renderHook(() => useScreenShare());

    await act(async () => {
      await result.current.startScreenShare();
    });

    await act(async () => {
      fakeRoom.room.emit(RoomEvent.Disconnected);
    });

    await waitFor(() => {
      expect(result.current.isScreenSharing).toBe(false);
    });
    expect(fakeRoom.localParticipant.unpublishTrack).toHaveBeenCalled();
    // No room.disconnect() call exists on our fake; the hook never calls it.
    expect((fakeRoom.room as any).disconnect).toBeUndefined();
  });

  it("does not create a duplicate track when already active", async () => {
    const created = new FakeLocalTrack();
    fakeRoom.localParticipant.createScreenTracks.mockResolvedValue([created]);
    fakeRoom.localParticipant.publishTrack.mockImplementation(async () => {
      fakeRoom.publication.track = created;
      return { track: created };
    });
    const { result } = renderHook(() => useScreenShare());

    await act(async () => {
      await result.current.startScreenShare();
    });
    await act(async () => {
      await result.current.startScreenShare();
    });

    expect(fakeRoom.localParticipant.createScreenTracks).toHaveBeenCalledTimes(1);
    expect(fakeRoom.localParticipant.publishTrack).toHaveBeenCalledTimes(1);
  });

  it("cleans up on unmount", async () => {
    const created = new FakeLocalTrack();
    fakeRoom.localParticipant.createScreenTracks.mockResolvedValueOnce([created]);
    fakeRoom.localParticipant.publishTrack.mockImplementationOnce(async () => {
      fakeRoom.publication.track = created;
      return { track: created };
    });
    const { result, unmount } = renderHook(() => useScreenShare());

    await act(async () => {
      await result.current.startScreenShare();
    });

    unmount();

    await waitFor(() => {
      expect(fakeRoom.localParticipant.unpublishTrack).toHaveBeenCalledWith(created, true);
    });
  });

  it("resets to share-ready when LiveKit emits LocalTrackUnpublished for the screen share (Phase 3C-D regression)", async () => {
    const created = new FakeLocalTrack();
    fakeRoom.localParticipant.createScreenTracks.mockResolvedValueOnce([created]);
    fakeRoom.localParticipant.publishTrack.mockImplementationOnce(async () => {
      fakeRoom.publication.track = created;
      return { track: created };
    });
    const { result } = renderHook(() => useScreenShare());

    await act(async () => {
      await result.current.startScreenShare();
    });
    expect(result.current.screenShareStatus).toBe("active");

    // Simulate LiveKit-side unpublish (the browser/track end surfaced as unsub/unpublish).
    await act(async () => {
      fakeRoom.room.emit(RoomEvent.LocalTrackUnpublished, { source: Track.Source.ScreenShare, track: created });
    });

    await waitFor(() => {
      expect(result.current.isScreenSharing).toBe(false);
      expect(result.current.screenShareStatus).toBe("idle");
    });
    expect(result.current.screenShareError).toBeNull();
  });

  it("allows restarting screen share after a LiveKit LocalTrackUnpublished event", async () => {
    const first = new FakeLocalTrack();
    const second = new FakeLocalTrack();
    fakeRoom.localParticipant.createScreenTracks
      .mockResolvedValueOnce([first])
      .mockResolvedValueOnce([second]);
    fakeRoom.localParticipant.publishTrack.mockImplementation(async (track: FakeLocalTrack) => {
      fakeRoom.publication.track = track;
      return { track };
    });
    const { result } = renderHook(() => useScreenShare());

    await act(async () => {
      await result.current.startScreenShare();
    });
    await act(async () => {
      fakeRoom.room.emit(RoomEvent.LocalTrackUnpublished, { source: Track.Source.ScreenShare, track: first });
    });
    await waitFor(() => {
      expect(result.current.screenShareStatus).toBe("idle");
    });

    await act(async () => {
      await result.current.startScreenShare();
    });

    expect(result.current.isScreenSharing).toBe(true);
    expect(result.current.screenShareStatus).toBe("active");
    expect(fakeRoom.localParticipant.createScreenTracks).toHaveBeenCalledTimes(2);
    expect(fakeRoom.localParticipant.publishTrack).toHaveBeenCalledTimes(2);
  });

  it("ignores duplicate ended and LocalTrackUnpublished events without errors", async () => {
    const created = new FakeLocalTrack();
    fakeRoom.localParticipant.createScreenTracks.mockResolvedValueOnce([created]);
    fakeRoom.localParticipant.publishTrack.mockImplementationOnce(async () => {
      fakeRoom.publication.track = created;
      return { track: created };
    });
    const { result } = renderHook(() => useScreenShare());

    await act(async () => {
      await result.current.startScreenShare();
    });

    await act(async () => {
      created.mediaStreamTrack.emit("ended");
      fakeRoom.room.emit(RoomEvent.LocalTrackUnpublished, { source: Track.Source.ScreenShare, track: created });
      fakeRoom.room.emit(RoomEvent.LocalTrackUnpublished, { source: Track.Source.ScreenShare, track: created });
    });

    await waitFor(() => {
      expect(result.current.screenShareStatus).toBe("idle");
    });
    expect(fakeRoom.localParticipant.unpublishTrack).toHaveBeenCalledTimes(1);
    expect(result.current.screenShareError).toBeNull();
  });

  it("does not react to camera/mic LocalTrackUnpublished events", async () => {
    const created = new FakeLocalTrack();
    fakeRoom.localParticipant.createScreenTracks.mockResolvedValueOnce([created]);
    fakeRoom.localParticipant.publishTrack.mockImplementationOnce(async () => {
      fakeRoom.publication.track = created;
      return { track: created };
    });
    const { result } = renderHook(() => useScreenShare());

    await act(async () => {
      await result.current.startScreenShare();
    });

    await act(async () => {
      fakeRoom.room.emit(RoomEvent.LocalTrackUnpublished, { source: Track.Source.Camera, track: { kind: "video" } });
      fakeRoom.room.emit(RoomEvent.LocalTrackUnpublished, { source: Track.Source.Microphone, track: { kind: "audio" } });
    });

    expect(result.current.isScreenSharing).toBe(true);
    expect(result.current.screenShareStatus).toBe("active");
  });

  describe("existing publication reuse", () => {
    it("reuses an existing screen-share publication without creating a new track", async () => {
      const existing = new FakeLocalTrack();
      fakeRoom.publication.track = existing;
      const { result } = renderHook(() => useScreenShare());

      await act(async () => {
        await result.current.startScreenShare();
      });

      expect(fakeRoom.localParticipant.createScreenTracks).not.toHaveBeenCalled();
      expect(fakeRoom.localParticipant.publishTrack).not.toHaveBeenCalled();
      expect(result.current.isScreenSharing).toBe(true);
      expect(result.current.screenShareStatus).toBe("active");
      expect(result.current.screenShareError).toBeNull();
    });

    it("attaches native ended listener when reusing an existing publication", async () => {
      const existing = new FakeLocalTrack();
      fakeRoom.publication.track = existing;
      const { result } = renderHook(() => useScreenShare());

      await act(async () => {
        await result.current.startScreenShare();
      });

      expect(existing.mediaStreamTrack.addEventListener).toHaveBeenCalledWith("ended", expect.any(Function));

      await act(async () => {
        existing.mediaStreamTrack.emit("ended");
      });

      await waitFor(() => {
        expect(result.current.isScreenSharing).toBe(false);
        expect(result.current.screenShareStatus).toBe("idle");
      });
      expect(fakeRoom.localParticipant.unpublishTrack).toHaveBeenCalledWith(existing, true);
    });

    it("unpublishes the reused publication on explicit stop", async () => {
      const existing = new FakeLocalTrack();
      fakeRoom.publication.track = existing;
      const { result } = renderHook(() => useScreenShare());

      await act(async () => {
        await result.current.startScreenShare();
      });
      await act(async () => {
        await result.current.stopScreenShare();
      });

      expect(fakeRoom.localParticipant.unpublishTrack).toHaveBeenCalledWith(existing, true);
      expect(existing.mediaStreamTrack.stop).toHaveBeenCalled();
      expect(result.current.screenShareStatus).toBe("idle");
    });

    it("is idempotent after reusing an existing publication", async () => {
      const existing = new FakeLocalTrack();
      fakeRoom.publication.track = existing;
      const { result } = renderHook(() => useScreenShare());

      await act(async () => {
        await result.current.startScreenShare();
      });
      await act(async () => {
        await result.current.stopScreenShare();
        await result.current.stopScreenShare();
      });

      expect(fakeRoom.localParticipant.unpublishTrack).toHaveBeenCalledTimes(1);
      expect(result.current.screenShareStatus).toBe("idle");
    });

    it("does not attach duplicate ended listeners when reuse path is hit again after stop", async () => {
      const existing = new FakeLocalTrack();
      fakeRoom.publication.track = existing;
      const { result } = renderHook(() => useScreenShare());

      await act(async () => {
        await result.current.startScreenShare();
      });
      await act(async () => {
        await result.current.stopScreenShare();
      });

      // Simulate the publication still existing (defensive case) and start again.
      fakeRoom.publication.track = existing;
      await act(async () => {
        await result.current.startScreenShare();
      });

      // Only one active ended handler should be attached for the current reuse.
      const endedCalls = (existing.mediaStreamTrack.addEventListener as any).mock.calls.filter((c: any[]) => c[0] === "ended");
      const endedRemoves = (existing.mediaStreamTrack.removeEventListener as any).mock.calls.filter((c: any[]) => c[0] === "ended");
      // After second reuse: previous handler removed, then new one attached => net 1 active.
      expect(endedCalls.length).toBe(2);
      expect(endedRemoves.length).toBeGreaterThanOrEqual(1);

      // Native end should clean up once.
      await act(async () => {
        existing.mediaStreamTrack.emit("ended");
      });
      await waitFor(() => {
        expect(result.current.screenShareStatus).toBe("idle");
      });
    });
  });
});
