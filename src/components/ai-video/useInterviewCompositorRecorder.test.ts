// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { drawOrbIntoCompositor } from "./useInterviewCompositorRecorder";

function makeCtx() {
  return {
    save: vi.fn(),
    restore: vi.fn(),
    beginPath: vi.fn(),
    arc: vi.fn(),
    closePath: vi.fn(),
    clip: vi.fn(),
    drawImage: vi.fn(),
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
