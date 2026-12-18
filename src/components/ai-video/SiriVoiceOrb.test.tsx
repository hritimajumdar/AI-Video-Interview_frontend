// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { SiriVoiceOrb } from "./SiriVoiceOrb";
import { clamp01, hexToRgb01, lerp } from "./orbAnimationConfig";

describe("orbAnimationConfig helpers", () => {
  it("clamps values to 0..1", () => {
    expect(clamp01(-1)).toBe(0);
    expect(clamp01(0.4)).toBe(0.4);
    expect(clamp01(2)).toBe(1);
    expect(clamp01(Number.NaN)).toBe(0);
  });

  it("lerps between values", () => {
    expect(lerp(0, 10, 0.5)).toBe(5);
    expect(lerp(2, 6, 0)).toBe(2);
  });

  it("parses hex colors to rgb 0..1", () => {
    const [r, g, b] = hexToRgb01("#ff00aa");
    expect(r).toBeCloseTo(1, 3);
    expect(g).toBeCloseTo(0, 3);
    expect(b).toBeCloseTo(0.666, 2);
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
