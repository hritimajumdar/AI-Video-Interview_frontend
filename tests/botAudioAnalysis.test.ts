import test from "node:test";
import assert from "node:assert/strict";

import {
  clamp01,
  computeBands,
  computeRms,
  createEmptySnapshot,
  lerp,
  nextSpeakingState,
} from "../src/components/ai-video/botAudioAnalysis.ts";

test("clamp01 clamps finite values into 0..1", () => {
  assert.equal(clamp01(-1), 0);
  assert.equal(clamp01(0), 0);
  assert.equal(clamp01(0.42), 0.42);
  assert.equal(clamp01(1), 1);
  assert.equal(clamp01(2), 1);
  assert.equal(clamp01(Number.NaN), 0);
  assert.equal(clamp01(Number.POSITIVE_INFINITY), 0);
});

test("computeRms returns 0 for silence and ~1 for full-scale square wave", () => {
  const silence = new Uint8Array([128, 128, 128, 128]);
  assert.equal(computeRms(silence), 0);

  const loud = new Uint8Array([0, 255, 0, 255, 0, 255, 0, 255]);
  const rms = computeRms(loud);
  assert.ok(rms > 0.95 && rms <= 1, `expected near 1, got ${rms}`);
});

test("computeRms returns a mid value for a small waveform", () => {
  // +/- 16 around center (128) => amplitude 0.125
  const small = new Uint8Array([112, 144, 112, 144, 112, 144, 112, 144]);
  const rms = computeRms(small);
  assert.ok(rms > 0.1 && rms < 0.2, `expected ~0.125, got ${rms}`);
});

test("computeBands maps low/mid/high bins into normalized band energies", () => {
  // 1024 bins, sampleRate 48000, fftSize 2048 => ~23.44Hz per bin
  const bins = new Uint8Array(1024);
  // Bass: bins 1-8 (~23-187Hz)
  for (let i = 1; i <= 8; i++) bins[i] = 200;
  // Mid: bins 20-60 (~469-1406Hz)
  for (let i = 20; i <= 60; i++) bins[i] = 100;
  // Treble: bins 120-200 (~2812-4687Hz)
  for (let i = 120; i <= 200; i++) bins[i] = 255;

  const bands = computeBands(bins, 48000, 2048);
  assert.ok(bands.bass > 0.05, `bass should be present, got ${bands.bass}`);
  assert.ok(bands.mid > 0.02, `mid should be present, got ${bands.mid}`);
  assert.ok(bands.treble > 0.1, `treble should be present, got ${bands.treble}`);
  assert.ok(bands.treble > bands.mid, "treble should be stronger than mid in this fixture");
});

test("computeBands returns zeros for empty data", () => {
  const bands = computeBands(new Uint8Array(0), 48000, 2048);
  assert.deepEqual(bands, { bass: 0, mid: 0, treble: 0 });
});

test("lerp smooths toward the next value", () => {
  assert.equal(lerp(0, 1, 0), 1);
  assert.equal(lerp(0, 1, 1), 0);
  const mid = lerp(0.2, 0.8, 0.5);
  assert.ok(Math.abs(mid - 0.5) < 0.0001);
});

test("nextSpeakingState uses hysteresis and minimum speaking duration", () => {
  const config = { speakingOnThreshold: 0.05, speakingOffThreshold: 0.02, minSpeakingMs: 200 };

  let state = { isSpeaking: false, lastSpokeAtMs: 0 };
  state = nextSpeakingState(state, 0.01, 0, config);
  assert.equal(state.isSpeaking, false);

  // Cross on-threshold => speaking.
  state = nextSpeakingState(state, 0.06, 100, config);
  assert.equal(state.isSpeaking, true);

  // Brief pause below off-threshold but within minSpeakingMs => still speaking.
  state = nextSpeakingState(state, 0.0, 200, config);
  assert.equal(state.isSpeaking, true);

  // After minSpeakingMs and still below off-threshold => stops.
  state = nextSpeakingState(state, 0.0, 350, config);
  assert.equal(state.isSpeaking, false);

  // Does not flap back on below on-threshold.
  state = nextSpeakingState(state, 0.03, 400, config);
  assert.equal(state.isSpeaking, false);
});

test("nextSpeakingState keeps speaking when energy stays above off-threshold", () => {
  const config = { speakingOnThreshold: 0.05, speakingOffThreshold: 0.02, minSpeakingMs: 200 };
  let state = nextSpeakingState({ isSpeaking: false, lastSpokeAtMs: 0 }, 0.1, 0, config);
  state = nextSpeakingState(state, 0.03, 1000, config); // above off, below on
  assert.equal(state.isSpeaking, true);
});

test("createEmptySnapshot returns zeroed metrics", () => {
  const snap = createEmptySnapshot(128);
  assert.equal(snap.isAudioAvailable, false);
  assert.equal(snap.isSpeaking, false);
  assert.equal(snap.rms, 0);
  assert.equal(snap.bass, 0);
  assert.equal(snap.mid, 0);
  assert.equal(snap.treble, 0);
  assert.equal(snap.amplitude, 0);
  assert.equal(snap.frequencyData.length, 128);
  assert.equal(snap.error, null);
});
