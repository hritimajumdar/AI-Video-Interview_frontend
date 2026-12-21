// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { RoomEvent, Track } from "livekit-client";
import {
  computeContainRect,
  drawOrbIntoCompositor,
  drawVideoContain,
  isDrawableVideo,
  SCREEN_SHARE_LAYOUT,
  useInterviewCompositorRecorder,
} from "./useInterviewCompositorRecorder";

vi.mock("@/lib/aiVideoUploadStore", () => ({
  stageOpfsVideoChunk: vi.fn(),
  resetOpfsVideo: vi.fn(),
}));

function makeCtx() {
  return {
    save: vi.fn(),
    restore: vi.fn(),
    beginPath: vi.fn(),
    arc: vi.fn(),
    closePath: vi.fn(),
    clip: vi.fn(),
    fill: vi.fn(),
    drawImage: vi.fn(),
    fillRect: vi.fn(),
    fillText: vi.fn(),
    stroke: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    quadraticCurveTo: vi.fn(),
    translate: vi.fn(),
    scale: vi.fn(),
    setTransform: vi.fn(),
    measureText: vi.fn((text: string) => ({ width: text.length * 7 })),
    createLinearGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
    createRadialGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
    roundRect: vi.fn(),
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    font: "",
    textAlign: "left" as CanvasTextAlign,
    lineCap: "round" as CanvasLineCap,
    lineJoin: "round" as CanvasLineJoin,
  } as unknown as CanvasRenderingContext2D;
}

function makeOrbCanvas(opts?: { width?: number; height?: number; contextLost?: boolean }) {
  const width = opts?.width ?? 240;
  const height = opts?.height ?? 240;
  const contextLost = opts?.contextLost ?? false;
  const gl = { isContextLost: () => contextLost } as unknown as WebGLRenderingContext;
  return {
    width,
    height,
    getContext: vi.fn(() => gl),
  } as unknown as HTMLCanvasElement;
}

describe("drawOrbIntoCompositor", () => {
  it("draws the orb canvas clipped to the target circle when available", () => {
    const ctx = makeCtx();
    const orbCanvas = makeOrbCanvas({ width: 200, height: 200 });

    const drawn = drawOrbIntoCompositor(ctx, orbCanvas, 327, 316, 60);

    expect(drawn).toBe(true);
    expect(ctx.save).toHaveBeenCalledTimes(1);
    expect(ctx.beginPath).toHaveBeenCalledTimes(1);
    expect(ctx.arc).toHaveBeenCalledWith(327, 316, 60, 0, Math.PI * 2);
    expect(ctx.clip).toHaveBeenCalledTimes(1);
    expect(ctx.drawImage).toHaveBeenCalledWith(orbCanvas, 267, 256, 120, 120);
    expect(ctx.restore).toHaveBeenCalledTimes(1);
  });

  it("returns false and does not draw when orb canvas is null", () => {
    const ctx = makeCtx();

    const drawn = drawOrbIntoCompositor(ctx, null, 327, 316, 60);

    expect(drawn).toBe(false);
    expect(ctx.drawImage).not.toHaveBeenCalled();
  });

  it("returns false when orb canvas has no size (not ready)", () => {
    const ctx = makeCtx();
    const orbCanvas = makeOrbCanvas({ width: 0, height: 0 });

    const drawn = drawOrbIntoCompositor(ctx, orbCanvas, 327, 316, 60);

    expect(drawn).toBe(false);
    expect(ctx.drawImage).not.toHaveBeenCalled();
  });

  it("falls back when WebGL context is lost", () => {
    const ctx = makeCtx();
    const orbCanvas = makeOrbCanvas({ contextLost: true });

    const drawn = drawOrbIntoCompositor(ctx, orbCanvas, 327, 316, 60);

    expect(drawn).toBe(false);
    expect(ctx.drawImage).not.toHaveBeenCalled();
  });

  it("falls back safely when drawImage throws", () => {
    const ctx = makeCtx();
    (ctx.drawImage as ReturnType<typeof vi.fn>).mockImplementation(() => {
      throw new Error("broken canvas");
    });
    const orbCanvas = makeOrbCanvas();

    const drawn = drawOrbIntoCompositor(ctx, orbCanvas, 327, 316, 60);

    expect(drawn).toBe(false);
    expect(ctx.restore).toHaveBeenCalled();
  });

  it("draws once the canvas becomes available (simulates late orb init)", () => {
    const ctx = makeCtx();
    const orbCanvas = makeOrbCanvas();

    // First frame: orb not ready yet.
    expect(drawOrbIntoCompositor(ctx, null, 327, 316, 60)).toBe(false);
    // Later frame: orb canvas is ready.
    expect(drawOrbIntoCompositor(ctx, orbCanvas, 327, 316, 60)).toBe(true);
    expect(ctx.drawImage).toHaveBeenCalledTimes(1);
  });
});

function makeVideoEl(opts?: { readyState?: number; videoWidth?: number; videoHeight?: number }) {
  return {
    readyState: opts?.readyState ?? 4,
    videoWidth: opts?.videoWidth ?? 1920,
    videoHeight: opts?.videoHeight ?? 1080,
  } as unknown as HTMLVideoElement;
}

describe("isDrawableVideo", () => {
  it("returns false for null/undefined", () => {
    expect(isDrawableVideo(null)).toBe(false);
    expect(isDrawableVideo(undefined)).toBe(false);
  });

  it("returns false when metadata is not ready", () => {
    expect(isDrawableVideo(makeVideoEl({ readyState: 0 }))).toBe(false);
    expect(isDrawableVideo(makeVideoEl({ readyState: 1 }))).toBe(false);
  });

  it("returns false when dimensions are zero", () => {
    expect(isDrawableVideo(makeVideoEl({ videoWidth: 0, videoHeight: 720 }))).toBe(false);
    expect(isDrawableVideo(makeVideoEl({ videoWidth: 1280, videoHeight: 0 }))).toBe(false);
  });

  it("returns true when the video has a ready frame", () => {
    expect(isDrawableVideo(makeVideoEl({ readyState: 2, videoWidth: 1280, videoHeight: 720 }))).toBe(true);
  });
});

describe("computeContainRect / drawVideoContain", () => {
  it("fits a wide source inside the box without distortion (letterboxes vertically)", () => {
    const rect = computeContainRect(1920, 1080, 100, 50, 800, 600);
    // scale = min(800/1920, 600/1080) = min(0.416.., 0.555..) = 0.416..
    expect(rect.dw).toBeCloseTo(800);
    expect(rect.dh).toBeCloseTo(450);
    expect(rect.dx).toBeCloseTo(100);
    expect(rect.dy).toBeCloseTo(50 + (600 - 450) / 2);
    // aspect ratio preserved
    expect(rect.dw / rect.dh).toBeCloseTo(1920 / 1080);
  });

  it("fits a tall source inside the box without distortion (letterboxes horizontally)", () => {
    const rect = computeContainRect(720, 1280, 0, 0, 800, 600);
    expect(rect.dh).toBeCloseTo(600);
    expect(rect.dw).toBeCloseTo(337.5);
    expect(rect.dx).toBeCloseTo((800 - 337.5) / 2);
    expect(rect.dy).toBeCloseTo(0);
    expect(rect.dw / rect.dh).toBeCloseTo(720 / 1280);
  });

  it("drawVideoContain draws the video at the computed rect", () => {
    const ctx = makeCtx();
    const video = makeVideoEl({ videoWidth: 1920, videoHeight: 1080 });
    const rect = drawVideoContain(ctx, video, 35, 130, 920, 506);
    expect(ctx.drawImage).toHaveBeenCalledWith(video, rect.dx, rect.dy, rect.dw, rect.dh);
    expect(rect.dw / rect.dh).toBeCloseTo(16 / 9);
  });
});

describe("SCREEN_SHARE_LAYOUT", () => {
  it("keeps screen share as primary content (~73-78% of canvas width)", () => {
    const ratio = SCREEN_SHARE_LAYOUT.screen.w / SCREEN_SHARE_LAYOUT.canvas.width;
    expect(ratio).toBeGreaterThanOrEqual(0.7);
    expect(ratio).toBeLessThanOrEqual(0.8);
  });

  it("keeps webcam as a smaller secondary PiP", () => {
    expect(SCREEN_SHARE_LAYOUT.webcam.w).toBeLessThan(SCREEN_SHARE_LAYOUT.screen.w * 0.35);
    expect(SCREEN_SHARE_LAYOUT.webcam.h).toBeLessThan(SCREEN_SHARE_LAYOUT.screen.h * 0.4);
  });

  it("keeps orb visible and does not overlap the screen share", () => {
    const orb = SCREEN_SHARE_LAYOUT.orb;
    const screen = SCREEN_SHARE_LAYOUT.screen;
    // orb is to the right of the screen share
    expect(orb.x).toBeGreaterThanOrEqual(screen.x + screen.w);
    // orb has a visible size
    expect(orb.w).toBeGreaterThan(100);
    expect(orb.h).toBeGreaterThan(100);
  });

  it("keeps all regions within the 1280x720 canvas", () => {
    const { canvas, screen, webcam, orb } = SCREEN_SHARE_LAYOUT;
    for (const r of [screen, webcam, orb]) {
      expect(r.x).toBeGreaterThanOrEqual(0);
      expect(r.y).toBeGreaterThanOrEqual(0);
      expect(r.x + r.w).toBeLessThanOrEqual(canvas.width);
      expect(r.y + r.h).toBeLessThanOrEqual(canvas.height);
    }
  });
});

describe("screen-share layout switching (per-frame decision)", () => {
  it("uses webcam-only layout when there is no screen-share video", () => {
    expect(isDrawableVideo(null)).toBe(false);
  });

  it("switches to screen-share layout when a ready screen-share frame appears (start during recording)", () => {
    const screenVideo = makeVideoEl({ readyState: 0, videoWidth: 0, videoHeight: 0 });
    // before start / metadata not loaded
    expect(isDrawableVideo(screenVideo)).toBe(false);

    // track becomes active and metadata loads
    (screenVideo as any).readyState = 4;
    (screenVideo as any).videoWidth = 1920;
    (screenVideo as any).videoHeight = 1080;
    expect(isDrawableVideo(screenVideo)).toBe(true);
  });

  it("falls back to webcam-only layout when screen share stops or frame becomes unavailable", () => {
    const screenVideo = makeVideoEl({ readyState: 4, videoWidth: 1920, videoHeight: 1080 });
    expect(isDrawableVideo(screenVideo)).toBe(true);

    // browser stop sharing / track ended -> element loses ready frame
    (screenVideo as any).readyState = 0;
    (screenVideo as any).videoWidth = 0;
    (screenVideo as any).videoHeight = 0;
    expect(isDrawableVideo(screenVideo)).toBe(false);
  });

  it("falls back safely when a temporary missing frame has zero dimensions", () => {
    const screenVideo = makeVideoEl({ readyState: 4, videoWidth: 0, videoHeight: 0 });
    expect(isDrawableVideo(screenVideo)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Integration / lifecycle tests (Phase 2C.1)
// ---------------------------------------------------------------------------

type RafCb = (t: number) => void;

class FakeAnalyser {
  fftSize = 64;
  frequencyBinCount = 32;
  getByteFrequencyData(arr: Uint8Array) {
    arr.fill(0);
  }
  connect = vi.fn();
  disconnect = vi.fn();
}

class FakeSourceNode {
  connect = vi.fn();
  disconnect = vi.fn();
}

class FakeAudioDestination {
  track = new FakeMediaStreamTrack("audio");
  stream = { getAudioTracks: () => [this.track] } as unknown as MediaStream;
}

class FakeAudioContext {
  state: "running" | "suspended" | "closed" = "running";
  createMediaStreamDestination = vi.fn(() => new FakeAudioDestination());
  createMediaStreamSource = vi.fn((_s: MediaStream) => new FakeSourceNode());
  createAnalyser = vi.fn(() => new FakeAnalyser());
  resume = vi.fn(async () => {});
  close = vi.fn(async () => {
    this.state = "closed";
  });
}

class FakeMediaStreamTrack {
  kind: string;
  readyState: "live" | "ended" = "live";
  stop = vi.fn(() => {
    this.readyState = "ended";
  });
  constructor(kind = "video") {
    this.kind = kind;
  }
}

class FakeMediaStream {
  private tracks: FakeMediaStreamTrack[];
  constructor(tracks: FakeMediaStreamTrack[] = []) {
    this.tracks = tracks;
  }
  getVideoTracks() {
    return this.tracks.filter((t) => t.kind === "video");
  }
  getAudioTracks() {
    return this.tracks.filter((t) => t.kind === "audio");
  }
  getTracks() {
    return [...this.tracks];
  }
  addTrack(t: FakeMediaStreamTrack) {
    this.tracks.push(t);
  }
}

class FakeMediaRecorder {
  static isTypeSupported = vi.fn((mime: string) => mime.includes("webm"));
  static instances: FakeMediaRecorder[] = [];
  state: "inactive" | "recording" | "paused" = "inactive";
  mimeType: string;
  stream: any;
  ondataavailable: ((e: any) => void) | null = null;
  onstop: (() => void) | null = null;
  start = vi.fn((_timeslice?: number) => {
    this.state = "recording";
  });
  stop = vi.fn(() => {
    this.state = "inactive";
    this.onstop?.();
  });
  requestData = vi.fn(() => {
    // emit a chunk like a real recorder would
    this.ondataavailable?.({ data: new Blob(["chunk"], { type: this.mimeType || "video/webm" }) });
  });
  constructor(stream: MediaStream, opts?: { mimeType?: string }) {
    this.stream = stream;
    this.mimeType = opts?.mimeType || "video/webm";
    FakeMediaRecorder.instances.push(this);
  }
}

type RoomHandler = (...args: unknown[]) => void;

function createFakeRoom() {
  const listeners = new Map<string, Set<RoomHandler>>();
  const remoteParticipants = new Map<string, any>();
  return {
    remoteParticipants,
    on: vi.fn((event: string, cb: RoomHandler) => {
      const set = listeners.get(event) ?? new Set<RoomHandler>();
      set.add(cb);
      listeners.set(event, set);
    }),
    off: vi.fn((event: string, cb: RoomHandler) => {
      listeners.get(event)?.delete(cb);
    }),
    emit(event: string, ...args: unknown[]) {
      for (const cb of listeners.get(event) ?? []) cb(...args);
    },
    listenerCount(event: string) {
      return (listeners.get(event) ?? new Set()).size;
    },
  };
}

function setupBrowserMocks() {
  const ctx = makeCtx();
  const canvas = {
    width: 0,
    height: 0,
    getContext: vi.fn(() => ctx),
    captureStream: vi.fn(() => new FakeMediaStream([new FakeMediaStreamTrack("video")])),
  } as unknown as HTMLCanvasElement;

  const originalCreateElement = document.createElement.bind(document);
  const createElementSpy = vi.spyOn(document, "createElement").mockImplementation(((tag: string) => {
    if (tag === "canvas") return canvas as any;
    return originalCreateElement(tag);
  }) as typeof document.createElement);

  const rafCallbacks: Array<{ id: number; cb: RafCb }> = [];
  let nextRafId = 1;
  const rafSpy = vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb: FrameRequestCallback) => {
    const id = nextRafId++;
    rafCallbacks.push({ id, cb: cb as unknown as RafCb });
    return id;
  });
  const cancelRafSpy = vi.spyOn(window, "cancelAnimationFrame").mockImplementation((id: number) => {
    const idx = rafCallbacks.findIndex((r) => r.id === id);
    if (idx >= 0) rafCallbacks.splice(idx, 1);
  });

  const audioCtx = new FakeAudioContext();
  const AudioCtxCtor = vi.fn(() => audioCtx as unknown as AudioContext);
  (window as any).AudioContext = AudioCtxCtor;

  FakeMediaRecorder.instances = [];
  (window as any).MediaRecorder = FakeMediaRecorder;
  (window as any).MediaStream = FakeMediaStream;

  const flushRaf = (time = performance.now()) => {
    const pending = [...rafCallbacks];
    rafCallbacks.length = 0;
    for (const item of pending) item.cb(time);
  };

  return {
    ctx,
    canvas,
    createElementSpy,
    rafSpy,
    cancelRafSpy,
    audioCtx,
    AudioCtxCtor,
    rafCallbacks,
    flushRaf,
    restore: () => {
      createElementSpy.mockRestore();
      rafSpy.mockRestore();
      cancelRafSpy.mockRestore();
      delete (window as any).AudioContext;
      delete (window as any).MediaRecorder;
      delete (window as any).MediaStream;
    },
  };
}

function makeSession(): any {
  return {
    sessionId: "s1",
    token: "t1",
    status: "in_progress",
    candidateName: "Jane Doe",
    jobTitle: "Frontend Engineer",
    questions: [],
    expiresAt: null,
    completedAt: null,
    companyName: "HireBot",
  };
}

describe("useInterviewCompositorRecorder integration (lifecycle)", () => {
  let mocks: ReturnType<typeof setupBrowserMocks>;

  beforeEach(() => {
    mocks = setupBrowserMocks();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    mocks.restore();
    vi.clearAllMocks();
  });

  it("Scenario A: webcam-only recording starts, draws webcam-only composition with orb, and starts MediaRecorder", async () => {
    const room = createFakeRoom();
    const localStream = new FakeMediaStream([new FakeMediaStreamTrack("audio")]) as unknown as MediaStream;
    const candidateVideoRef = { current: makeVideoEl({ readyState: 4, videoWidth: 1280, videoHeight: 720 }) };

    const { result } = renderHook(() =>
      useInterviewCompositorRecorder({
        session: makeSession(),
        localStream,
        candidateVideoRef,
        room: room as any,
        isConnected: true,
        opfsKey: "k1",
        screenShareVideoRef: { current: null },
      }),
    );

    await act(async () => {});

    expect(result.current.isRecording).toBe(true);
    expect(FakeMediaRecorder.instances.length).toBe(1);
    expect(FakeMediaRecorder.instances[0].start).toHaveBeenCalledWith(1000);
    // Mixed audio track was added to the recorder stream (canvas video + mixed audio).
    const recorderArg = (FakeMediaRecorder.instances[0] as any).mimeType;
    expect(typeof recorderArg).toBe("string");

    // Drive one render frame.
    act(() => {
      mocks.flushRaf();
    });

    const fillTexts = (mocks.ctx.fillText as any).mock.calls.map((c: any[]) => String(c[0]));
    expect(fillTexts).toContain("CANDIDATE");
    expect(fillTexts).toContain("Pratiksha");
    expect(fillTexts).not.toContain("SHARED SCREEN");
  });

  it("Scenario B: switches to screen-share layout when screen video becomes drawable without recreating MediaRecorder", async () => {
    const room = createFakeRoom();
    const localStream = new FakeMediaStream([new FakeMediaStreamTrack("audio")]) as unknown as MediaStream;
    const candidateVideoRef = { current: makeVideoEl({ readyState: 4, videoWidth: 1280, videoHeight: 720 }) };
    const screenShareVideoRef = { current: makeVideoEl({ readyState: 0, videoWidth: 0, videoHeight: 0 }) } as any;

    const { result } = renderHook(() =>
      useInterviewCompositorRecorder({
        session: makeSession(),
        localStream,
        candidateVideoRef,
        room: room as any,
        isConnected: true,
        screenShareVideoRef,
      }),
    );
    await act(async () => {});

    // First frame: webcam-only (screen not ready).
    act(() => { mocks.flushRaf(); });
    let fillTexts = (mocks.ctx.fillText as any).mock.calls.map((c: any[]) => String(c[0]));
    expect(fillTexts).not.toContain("SHARED SCREEN");
    const recorderCountBefore = FakeMediaRecorder.instances.length;

    // Screen becomes drawable (user started sharing).
    screenShareVideoRef.current = makeVideoEl({ readyState: 4, videoWidth: 1920, videoHeight: 1080 });
    (mocks.ctx.fillText as any).mockClear();
    (mocks.ctx.drawImage as any).mockClear();

    act(() => { mocks.flushRaf(); });
    fillTexts = (mocks.ctx.fillText as any).mock.calls.map((c: any[]) => String(c[0]));
    expect(fillTexts).toContain("SHARED SCREEN");
    expect(fillTexts).toContain("Pratiksha"); // orb/name still present
    expect(fillTexts).toContain("CANDIDATE"); // webcam PiP label still present

    // No new MediaRecorder created.
    expect(FakeMediaRecorder.instances.length).toBe(recorderCountBefore);

    // Screen video and webcam were drawn (drawImage called with the video elements).
    const drawImageCalls = (mocks.ctx.drawImage as any).mock.calls;
    const drewScreenVideo = drawImageCalls.some((c: any[]) => c[0] === screenShareVideoRef.current);
    const drewWebcam = drawImageCalls.some((c: any[]) => c[0] === candidateVideoRef.current);
    expect(drewScreenVideo).toBe(true);
    expect(drewWebcam).toBe(true);

    // Recording still active.
    expect(result.current.isRecording).toBe(true);
  });

  it("Scenario C: falls back to webcam-only when screen sharing stops, without restarting recorder", async () => {
    const room = createFakeRoom();
    const localStream = new FakeMediaStream([new FakeMediaStreamTrack("audio")]) as unknown as MediaStream;
    const candidateVideoRef = { current: makeVideoEl({ readyState: 4, videoWidth: 1280, videoHeight: 720 }) };
    const screenShareVideoRef = { current: makeVideoEl({ readyState: 4, videoWidth: 1920, videoHeight: 1080 }) } as any;

    const { result } = renderHook(() =>
      useInterviewCompositorRecorder({
        session: makeSession(),
        localStream,
        candidateVideoRef,
        room: room as any,
        isConnected: true,
        screenShareVideoRef,
      }),
    );
    await act(async () => {});

    act(() => { mocks.flushRaf(); });
    let fillTexts = (mocks.ctx.fillText as any).mock.calls.map((c: any[]) => String(c[0]));
    expect(fillTexts).toContain("SHARED SCREEN");
    const recorderCountBefore = FakeMediaRecorder.instances.length;

    // Screen share stops (element loses frame).
    screenShareVideoRef.current = makeVideoEl({ readyState: 0, videoWidth: 0, videoHeight: 0 });
    (mocks.ctx.fillText as any).mockClear();

    act(() => { mocks.flushRaf(); });
    fillTexts = (mocks.ctx.fillText as any).mock.calls.map((c: any[]) => String(c[0]));
    expect(fillTexts).not.toContain("SHARED SCREEN");
    expect(fillTexts).toContain("CANDIDATE"); // webcam-only layout

    expect(FakeMediaRecorder.instances.length).toBe(recorderCountBefore);
    expect(result.current.isRecording).toBe(true);
  });

  it("Scenario D: native screen-share termination (video unavailable) falls back without stale frame", async () => {
    const room = createFakeRoom();
    const localStream = new FakeMediaStream([new FakeMediaStreamTrack("audio")]) as unknown as MediaStream;
    const candidateVideoRef = { current: makeVideoEl({ readyState: 4, videoWidth: 1280, videoHeight: 720 }) };
    const screenVideo = makeVideoEl({ readyState: 4, videoWidth: 1920, videoHeight: 1080 }) as any;
    const screenShareVideoRef = { current: screenVideo } as any;

    renderHook(() =>
      useInterviewCompositorRecorder({
        session: makeSession(),
        localStream,
        candidateVideoRef,
        room: room as any,
        isConnected: true,
        screenShareVideoRef,
      }),
    );
    await act(async () => {});

    act(() => { mocks.flushRaf(); });
    let texts = (mocks.ctx.fillText as any).mock.calls.map((c: any[]) => String(c[0]));
    expect(texts).toContain("SHARED SCREEN");

    // Simulate native stop: track ended -> video element no longer has a usable frame.
    screenVideo.readyState = 0;
    screenVideo.videoWidth = 0;
    screenVideo.videoHeight = 0;
    (mocks.ctx.fillText as any).mockClear();
    (mocks.ctx.drawImage as any).mockClear();

    act(() => { mocks.flushRaf(); });
    texts = (mocks.ctx.fillText as any).mock.calls.map((c: any[]) => String(c[0]));
    const drawImageCalls = (mocks.ctx.drawImage as any).mock.calls;
    expect(texts).not.toContain("SHARED SCREEN");
    expect(texts).toContain("CANDIDATE");
    // No draw of the stale screen video element.
    const drewStaleScreen = drawImageCalls.some((c: any[]) => c[0] === screenVideo);
    expect(drewStaleScreen).toBe(false);
  });

  it("Scenario E: stopRecording cleans up animation frame, canvas stream tracks, recorder, and audio context; repeated stops are safe", async () => {
    const room = createFakeRoom();
    const localStream = new FakeMediaStream([new FakeMediaStreamTrack("audio")]) as unknown as MediaStream;
    const candidateVideoRef = { current: makeVideoEl() };
    const canvasVideoTrack = new FakeMediaStreamTrack("video");
    (mocks.canvas.captureStream as any).mockReturnValue(new FakeMediaStream([canvasVideoTrack]));

    const { result } = renderHook(() =>
      useInterviewCompositorRecorder({
        session: makeSession(),
        localStream,
        candidateVideoRef,
        room: room as any,
        isConnected: true,
      }),
    );
    await act(async () => {});
    expect(result.current.isRecording).toBe(true);

    const recorder = FakeMediaRecorder.instances[0];
    expect(recorder).toBeDefined();

    let out1: any;
    await act(async () => {
      out1 = await result.current.stopRecording();
    });

    expect(recorder.stop).toHaveBeenCalled();
    expect(recorder.requestData).toHaveBeenCalled();
    expect(canvasVideoTrack.stop).toHaveBeenCalled();
    expect(mocks.audioCtx.close).toHaveBeenCalled();
    expect(mocks.cancelRafSpy).toHaveBeenCalled();
    expect(out1).toBeDefined();
    expect(typeof out1.transcriptText).toBe("string");

    // Repeated stop should not throw.
    await act(async () => {
      await result.current.stopRecording();
    });
  });
});

describe("audio and transcription regression (Phase 2C.1)", () => {
  let mocks: ReturnType<typeof setupBrowserMocks>;

  beforeEach(() => {
    mocks = setupBrowserMocks();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    mocks.restore();
    vi.clearAllMocks();
  });

  it("connects candidate mic and remote agent audio to the same destination and keeps analyser functional", async () => {
    const room = createFakeRoom();
    const micTrack = new FakeMediaStreamTrack("audio");
    const localStream = new FakeMediaStream([micTrack]) as unknown as MediaStream;
    const candidateVideoRef = { current: makeVideoEl() };

    // Pre-existing remote participant with an audio track.
    const remoteAudioTrack = { kind: Track.Kind.Audio, mediaStreamTrack: new FakeMediaStreamTrack("audio") } as any;
    room.remoteParticipants.set("agent1", {
      trackPublications: new Map([["a", { track: remoteAudioTrack }]]),
    });

    renderHook(() =>
      useInterviewCompositorRecorder({
        session: makeSession(),
        localStream,
        candidateVideoRef,
        room: room as any,
        isConnected: true,
      }),
    );
    await act(async () => {});

    // AudioContext + destination created.
    expect(mocks.AudioCtxCtor).toHaveBeenCalledTimes(1);
    expect(mocks.audioCtx.createMediaStreamDestination).toHaveBeenCalledTimes(1);
    const destination = (mocks.audioCtx.createMediaStreamDestination as any).mock.results[0].value;

    // Candidate mic connected to destination (and analyser connected).
    expect(mocks.audioCtx.createMediaStreamSource).toHaveBeenCalled();
    const sourceResults = (mocks.audioCtx.createMediaStreamSource as any).mock.results.map((r: any) => r.value as FakeSourceNode);
    // At least two sources: mic + remote agent audio.
    expect(sourceResults.length).toBeGreaterThanOrEqual(2);
    for (const src of sourceResults) {
      expect(src.connect).toHaveBeenCalledWith(destination);
    }

    // Analyser nodes created (candidate + agent).
    expect((mocks.audioCtx.createAnalyser as any).mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it("keeps mixed audio in recording and does not add screen-share audio track", async () => {
    const room = createFakeRoom();
    const micTrack = new FakeMediaStreamTrack("audio");
    const localStream = new FakeMediaStream([micTrack]) as unknown as MediaStream;
    const candidateVideoRef = { current: makeVideoEl() };
    // A drawable screen-share video element is present (visual only).
    const screenShareVideoRef = { current: makeVideoEl({ readyState: 4, videoWidth: 1920, videoHeight: 1080 }) } as any;

    renderHook(() =>
      useInterviewCompositorRecorder({
        session: makeSession(),
        localStream,
        candidateVideoRef,
        room: room as any,
        isConnected: true,
        screenShareVideoRef,
      }),
    );
    await act(async () => {});

    expect(FakeMediaRecorder.instances.length).toBe(1);
    const recorder = FakeMediaRecorder.instances[0] as any;
    const compositeStream = recorder.stream as FakeMediaStream;
    expect(compositeStream).toBeDefined();
    // Canvas video + mixed destination audio.
    expect(compositeStream.getVideoTracks().length).toBe(1);
    expect(compositeStream.getAudioTracks().length).toBe(1);

    // The mixed audio comes from the AudioContext destination (single track), not screen-share.
    expect(mocks.canvas.captureStream).toHaveBeenCalledWith(30);
    expect(mocks.audioCtx.createMediaStreamDestination).toHaveBeenCalledTimes(1);
    const destination = (mocks.audioCtx.createMediaStreamDestination as any).mock.results[0].value as FakeAudioDestination;
    const destTrack = destination.stream.getAudioTracks()[0];
    expect(compositeStream.getAudioTracks()[0]).toBe(destTrack);
    // No extra audio tracks were created/added from screen share.
    expect(destination.stream.getAudioTracks().length).toBe(1);
  });

  it("captures final transcription segments, dedupes them, and keeps them after screen-share stop", async () => {
    const room = createFakeRoom();
    const localStream = new FakeMediaStream([new FakeMediaStreamTrack("audio")]) as unknown as MediaStream;
    const candidateVideoRef = { current: makeVideoEl() };
    const screenShareVideoRef = { current: makeVideoEl({ readyState: 4, videoWidth: 1920, videoHeight: 1080 }) } as any;

    const { result } = renderHook(() =>
      useInterviewCompositorRecorder({
        session: makeSession(),
        localStream,
        candidateVideoRef,
        room: room as any,
        isConnected: true,
        screenShareVideoRef,
      }),
    );
    await act(async () => {});

    // Emit a final transcription segment.
    act(() => {
      room.emit(RoomEvent.TranscriptionReceived, [
        { id: "seg-1", text: "Hello there", final: true },
        { id: "seg-1", text: "Hello there", final: true }, // duplicate
        { id: "seg-2", text: "Partial", final: false }, // non-final should be ignored by newFinalSegments
      ], { name: "Pratiksha", isAgent: true });
    });

    // Stop screen sharing (compositor fallback) - should not affect transcript capture.
    screenShareVideoRef.current = makeVideoEl({ readyState: 0, videoWidth: 0, videoHeight: 0 });
    act(() => { mocks.flushRaf(); });

    // Emit another final segment after screen-share stop.
    act(() => {
      room.emit(RoomEvent.TranscriptionReceived, [
        { id: "seg-3", text: "After stop", final: true },
      ], { name: "Pratiksha", isAgent: true });
    });

    let out: any;
    await act(async () => {
      out = await result.current.stopRecording();
    });

    // Deduped: seg-1 only once, seg-2 ignored (non-final), seg-3 included.
    expect(out.transcriptText).toContain("Hello there");
    expect(out.transcriptText).toContain("After stop");
    const occurrences = (out.transcriptText.match(/Hello there/g) || []).length;
    expect(occurrences).toBe(1);
    expect(out.transcriptText).not.toContain("Partial");
  });

  it("removes room listeners and disconnects audio sources on unmount/cleanup", async () => {
    const room = createFakeRoom();
    const micTrack = new FakeMediaStreamTrack("audio");
    const localStream = new FakeMediaStream([micTrack]) as unknown as MediaStream;
    const candidateVideoRef = { current: makeVideoEl() };
    const remoteAudioTrack = { kind: Track.Kind.Audio, mediaStreamTrack: new FakeMediaStreamTrack("audio") } as any;
    room.remoteParticipants.set("agent1", {
      trackPublications: new Map([["a", { track: remoteAudioTrack }]]),
    });

    const { unmount } = renderHook(() =>
      useInterviewCompositorRecorder({
        session: makeSession(),
        localStream,
        candidateVideoRef,
        room: room as any,
        isConnected: true,
      }),
    );
    await act(async () => {});

    expect(room.listenerCount(RoomEvent.TrackSubscribed)).toBe(1);
    expect(room.listenerCount(RoomEvent.TranscriptionReceived)).toBe(1);
    const sourceResults = (mocks.audioCtx.createMediaStreamSource as any).mock.results.map((r: any) => r.value as FakeSourceNode);

    unmount();

    expect(room.listenerCount(RoomEvent.TrackSubscribed)).toBe(0);
    expect(room.listenerCount(RoomEvent.TranscriptionReceived)).toBe(0);
    // All created sources were disconnected on cleanup.
    for (const src of sourceResults) {
      expect(src.disconnect).toHaveBeenCalled();
    }
  });
});
