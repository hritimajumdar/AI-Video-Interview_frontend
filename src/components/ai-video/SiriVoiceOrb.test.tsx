// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { SiriVoiceOrb } from "./SiriVoiceOrb";
import { clamp01, orbTargets } from "./orbAnimationConfig";

describe("orbAnimationConfig helpers", () => {
  it("clamps values to 0..1", () => {
    expect(clamp01(-1)).toBe(0);
    expect(clamp01(0.4)).toBe(0.4);
    expect(clamp01(2)).toBe(1);
    expect(clamp01(Number.NaN)).toBe(0);
  });

  it("follows the voice only while speaking", () => {
    const quiet = { amplitude: 0, bass: 0 };
    const loud = { amplitude: 0.2, bass: 0.6 };
    expect(orbTargets("speaking", quiet, 0).level).toBe(0);
    expect(orbTargets("speaking", loud, 0).level).toBeGreaterThan(0.6);
    expect(orbTargets("speaking", { amplitude: 1, bass: 1 }, 0).level).toBe(1);
    for (const mode of ["listening", "thinking", "connecting", "disconnected"] as const) {
      expect(orbTargets(mode, loud, 1)).toEqual(orbTargets(mode, quiet, 1));
    }
  });
});

describe("SiriVoiceOrb", () => {
  it("renders fallback orb when WebGL is unavailable", () => {
    render(<SiriVoiceOrb mode="idle" ariaLabel="Test orb" />);
    const orb = screen.getByRole("img", { name: "Test orb" });
    expect(orb.getAttribute("data-orb-mode")).toBe("idle");
    expect(orb.getAttribute("data-orb-renderer")).toBe("fallback");
  });

  it("renders disabled mode", () => {
    render(<SiriVoiceOrb mode="disabled" ariaLabel="Disabled orb" />);
    const orb = screen.getByRole("img", { name: "Disabled orb" });
    expect(orb.getAttribute("data-orb-mode")).toBe("disabled");
  });
});
