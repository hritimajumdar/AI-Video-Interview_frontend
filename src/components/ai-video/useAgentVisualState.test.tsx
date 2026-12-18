// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { ConnectionState } from "livekit-client";
import { resolveAgentVisualState, useAgentVisualState } from "./useAgentVisualState";

let mockConnectionState: ConnectionState = ConnectionState.Connecting;
let mockAgentState: string | undefined = "initializing";
let mockAgent: { identity: string } | undefined = undefined;

vi.mock("@livekit/components-react", () => ({
  useConnectionState: () => mockConnectionState,
  useVoiceAssistant: () => ({ state: mockAgentState, agent: mockAgent }),
}));

function makeAudio(overrides: Partial<{ isSpeaking: boolean; isAudioAvailable: boolean }> = {}) {
  return {
    isSpeaking: false,
    isAudioAvailable: false,
    metricsRef: { current: null } as any,
    getSnapshot: () => null as any,
    ...overrides,
  };
}

describe("resolveAgentVisualState", () => {
  it("maps disconnected room to disconnected", () => {
    const r = resolveAgentVisualState({
      roomConnectionState: ConnectionState.Disconnected,
      agentState: "listening",
      agentPresent: true,
      audioSpeaking: false,
      audioAvailable: true,
    });
    expect(r.state).toBe("disconnected");
    expect(r.reason).toBe("room-disconnected");
  });

  it("maps connecting/reconnecting room to connecting", () => {
    expect(
      resolveAgentVisualState({
        roomConnectionState: ConnectionState.Connecting,
        agentState: undefined,
        agentPresent: false,
        audioSpeaking: false,
        audioAvailable: false,
      }).state,
    ).toBe("connecting");

    expect(
      resolveAgentVisualState({
        roomConnectionState: ConnectionState.Reconnecting,
        agentState: "listening",
        agentPresent: true,
        audioSpeaking: false,
        audioAvailable: true,
      }).reason,
    ).toBe("room-reconnecting");
  });

  it("maps connected room with no agent to connecting (waiting for agent)", () => {
    const r = resolveAgentVisualState({
      roomConnectionState: ConnectionState.Connected,
      agentState: "disconnected",
      agentPresent: false,
      audioSpeaking: false,
      audioAvailable: false,
    });
    expect(r.state).toBe("connecting");
    expect(r.reason).toBe("waiting-for-agent");
  });

  it("maps agent listening to listening", () => {
    const r = resolveAgentVisualState({
      roomConnectionState: ConnectionState.Connected,
      agentState: "listening",
      agentPresent: true,
      audioSpeaking: false,
      audioAvailable: true,
    });
    expect(r.state).toBe("listening");
  });

  it("maps bot audio speaking to speaking (audio-driven)", () => {
    const r = resolveAgentVisualState({
      roomConnectionState: ConnectionState.Connected,
      agentState: "listening",
      agentPresent: true,
      audioSpeaking: true,
      audioAvailable: true,
    });
    expect(r.state).toBe("speaking");
    expect(r.source).toBe("bot-audio");
  });

  it("does not mark speaking when audio is unavailable even if agent reports speaking", () => {
    const r = resolveAgentVisualState({
      roomConnectionState: ConnectionState.Connected,
      agentState: "speaking",
      agentPresent: true,
      audioSpeaking: true,
      audioAvailable: false,
    });
    expect(r.state).toBe("listening");
    expect(r.reason).toBe("agent-speaking-no-audio");
  });

  it("maps verified agent thinking signal to thinking", () => {
    const r = resolveAgentVisualState({
      roomConnectionState: ConnectionState.Connected,
      agentState: "thinking",
      agentPresent: true,
      audioSpeaking: false,
      audioAvailable: true,
    });
    expect(r.state).toBe("thinking");
    expect(r.source).toBe("livekit-agent-state");
  });

  it("does not classify silence as thinking when no thinking signal exists", () => {
    const r = resolveAgentVisualState({
      roomConnectionState: ConnectionState.Connected,
      agentState: "listening",
      agentPresent: true,
      audioSpeaking: false,
      audioAvailable: true,
    });
    expect(r.state).toBe("listening");
    expect(r.state).not.toBe("thinking");
  });

  it("maps agent failed to disconnected", () => {
    const r = resolveAgentVisualState({
      roomConnectionState: ConnectionState.Connected,
      agentState: "failed",
      agentPresent: true,
      audioSpeaking: false,
      audioAvailable: false,
    });
    expect(r.state).toBe("disconnected");
    expect(r.reason).toBe("agent-failed");
  });

  it("maps agent initializing/pre-connect-buffering to connecting", () => {
    expect(
      resolveAgentVisualState({
        roomConnectionState: ConnectionState.Connected,
        agentState: "initializing",
        agentPresent: true,
        audioSpeaking: false,
        audioAvailable: false,
      }).state,
    ).toBe("connecting");

    expect(
      resolveAgentVisualState({
        roomConnectionState: ConnectionState.Connected,
        agentState: "pre-connect-buffering",
        agentPresent: true,
        audioSpeaking: false,
        audioAvailable: false,
      }).state,
    ).toBe("connecting");
  });

  it("prefers speaking over thinking when actual bot audio is active", () => {
    const r = resolveAgentVisualState({
      roomConnectionState: ConnectionState.Connected,
      agentState: "thinking",
      agentPresent: true,
      audioSpeaking: true,
      audioAvailable: true,
    });
    expect(r.state).toBe("speaking");
  });
});

describe("useAgentVisualState hook", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mockConnectionState = ConnectionState.Connecting;
    mockAgentState = "initializing";
    mockAgent = undefined;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("starts in connecting state", () => {
    const { result } = renderHook(() => useAgentVisualState({ audio: makeAudio() }));
    expect(result.current.visualState).toBe("connecting");
    expect(result.current.isConnected).toBe(false);
  });

  it("transitions to listening when room connected and agent is listening", () => {
    mockConnectionState = ConnectionState.Connected;
    mockAgentState = "listening";
    mockAgent = { identity: "agent-1" };
    const { result } = renderHook(() => useAgentVisualState({ audio: makeAudio({ isAudioAvailable: true }) }));
    expect(result.current.visualState).toBe("listening");
    expect(result.current.isConnected).toBe(true);
    expect(result.current.isListening).toBe(true);
  });

  it("transitions to speaking when bot audio is active", () => {
    mockConnectionState = ConnectionState.Connected;
    mockAgentState = "speaking";
    mockAgent = { identity: "agent-1" };
    const { result } = renderHook(() =>
      useAgentVisualState({ audio: makeAudio({ isSpeaking: true, isAudioAvailable: true }) }),
    );
    // speakingEnterMs default 60; first render will debounce.
    expect(result.current.visualState === "speaking" || result.current.transitionReason === "speaking-enter-debounce").toBe(true);
    act(() => {
      vi.advanceTimersByTime(80);
    });
    expect(result.current.visualState).toBe("speaking");
    expect(result.current.isSpeaking).toBe(true);
  });

  it("holds speaking briefly to avoid flicker on short pauses", () => {
    mockConnectionState = ConnectionState.Connected;
    mockAgentState = "speaking";
    mockAgent = { identity: "agent-1" };
    const audio = { ...makeAudio({ isSpeaking: true, isAudioAvailable: true }) };
    const { result, rerender } = renderHook(
      ({ a }: { a: ReturnType<typeof makeAudio> }) => useAgentVisualState({ audio: a, config: { speakingHoldMs: 220, speakingEnterMs: 0, disconnectedDelayMs: 0 } }),
      { initialProps: { a: audio } },
    );
    expect(result.current.visualState).toBe("speaking");

    // Audio dips (brief pause)
    rerender({ a: { ...makeAudio({ isSpeaking: false, isAudioAvailable: true }) } });
    // Should still be speaking due to hold
    expect(result.current.visualState).toBe("speaking");
    expect(result.current.transitionReason).toBe("speaking-hold");

    // After hold expires, becomes listening
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(result.current.visualState).toBe("listening");
  });

  it("candidate mic activity alone does not produce speaking (audio.isSpeaking is bot-only)", () => {
    // The hook only reads Phase 1 audio (bot track). We simulate "no bot speaking".
    mockConnectionState = ConnectionState.Connected;
    mockAgentState = "listening";
    mockAgent = { identity: "agent-1" };
    const { result } = renderHook(() => useAgentVisualState({ audio: makeAudio({ isSpeaking: false, isAudioAvailable: true }) }));
    expect(result.current.visualState).toBe("listening");
    expect(result.current.isSpeaking).toBe(false);
  });

  it("transitions to thinking when agent reports thinking", () => {
    mockConnectionState = ConnectionState.Connected;
    mockAgentState = "thinking";
    mockAgent = { identity: "agent-1" };
    const { result } = renderHook(() => useAgentVisualState({ audio: makeAudio({ isAudioAvailable: true }) }));
    expect(result.current.visualState).toBe("thinking");
    expect(result.current.isThinking).toBe(true);
  });

  it("does not falsely classify silence as thinking without agent thinking signal", () => {
    mockConnectionState = ConnectionState.Connected;
    mockAgentState = "listening";
    mockAgent = { identity: "agent-1" };
    const { result } = renderHook(() => useAgentVisualState({ audio: makeAudio({ isSpeaking: false, isAudioAvailable: true }) }));
    expect(result.current.visualState).toBe("listening");
  });

  it("transitions to disconnected on agent failure / room disconnect", () => {
    mockConnectionState = ConnectionState.Connected;
    mockAgentState = "listening";
    mockAgent = { identity: "agent-1" };
    const { result, rerender } = renderHook(
      ({ cs, as, ag }: { cs: ConnectionState; as: string; ag: any }) => {
        mockConnectionState = cs;
        mockAgentState = as;
        mockAgent = ag;
        return useAgentVisualState({ audio: makeAudio({ isAudioAvailable: true }), config: { disconnectedDelayMs: 0, speakingEnterMs: 0, speakingHoldMs: 0 } });
      },
      { initialProps: { cs: ConnectionState.Connected, as: "listening", ag: { identity: "agent-1" } } },
    );
    expect(result.current.visualState).toBe("listening");

    rerender({ cs: ConnectionState.Disconnected, as: "disconnected", ag: undefined });
    expect(result.current.visualState).toBe("disconnected");
  });

  it("recovers to listening on reconnection", () => {
    mockConnectionState = ConnectionState.Disconnected;
    mockAgentState = "disconnected";
    mockAgent = undefined;
    const { result, rerender } = renderHook(
      ({ cs, as, ag }: { cs: ConnectionState; as: string; ag: any }) => {
        mockConnectionState = cs;
        mockAgentState = as;
        mockAgent = ag;
        return useAgentVisualState({ audio: makeAudio({ isAudioAvailable: true }), config: { disconnectedDelayMs: 0, speakingEnterMs: 0, speakingHoldMs: 0 } });
      },
      { initialProps: { cs: ConnectionState.Disconnected, as: "disconnected", ag: undefined as any } },
    );
    expect(result.current.visualState).toBe("disconnected");

    rerender({ cs: ConnectionState.Connected, as: "listening", ag: { identity: "agent-1" } });
    expect(result.current.visualState).toBe("listening");
    expect(result.current.isConnected).toBe(true);
  });

  it("temporary room signal reconnect shows connecting (not disconnected)", () => {
    mockConnectionState = ConnectionState.Connected;
    mockAgentState = "listening";
    mockAgent = { identity: "agent-1" };
    const { result, rerender } = renderHook(
      ({ cs }: { cs: ConnectionState }) => {
        mockConnectionState = cs;
        return useAgentVisualState({ audio: makeAudio({ isAudioAvailable: true }), config: { disconnectedDelayMs: 0, speakingEnterMs: 0, speakingHoldMs: 0 } });
      },
      { initialProps: { cs: ConnectionState.Connected } },
    );
    expect(result.current.visualState).toBe("listening");

    rerender({ cs: ConnectionState.SignalReconnecting });
    expect(result.current.visualState).toBe("connecting");
    expect(result.current.visualState).not.toBe("disconnected");
  });

  it("does not treat temporary track unsubscribe as disconnection (agent still connected)", () => {
    // Audio becomes unavailable briefly but room+agent remain connected.
    mockConnectionState = ConnectionState.Connected;
    mockAgentState = "listening";
    mockAgent = { identity: "agent-1" };
    const { result, rerender } = renderHook(
      ({ speaking, available }: { speaking: boolean; available: boolean }) =>
        useAgentVisualState({ audio: makeAudio({ isSpeaking: speaking, isAudioAvailable: available }), config: { disconnectedDelayMs: 0, speakingEnterMs: 0, speakingHoldMs: 0 } }),
      { initialProps: { speaking: false, available: true } },
    );
    expect(result.current.visualState).toBe("listening");

    // Track unsubscribed momentarily: audio unavailable, but agent still connected.
    rerender({ speaking: false, available: false });
    expect(result.current.visualState).toBe("listening");
    expect(result.current.isConnected).toBe(true);
  });

  it("exposes a visualStateRef for animation consumers", () => {
    mockConnectionState = ConnectionState.Connected;
    mockAgentState = "listening";
    mockAgent = { identity: "agent-1" };
    const { result } = renderHook(() => useAgentVisualState({ audio: makeAudio({ isAudioAvailable: true }) }));
    expect(result.current.visualStateRef.current.visualState).toBe("listening");
  });

  it("stale lifecycle values do not override newer state (latest wins)", () => {
    // Simulate rapid changes: connecting -> connected/listening -> disconnected -> connected/listening
    mockConnectionState = ConnectionState.Connecting;
    mockAgentState = "initializing";
    mockAgent = undefined;
    const { result, rerender } = renderHook(
      ({ cs, as, ag }: { cs: ConnectionState; as: string | undefined; ag: any }) => {
        mockConnectionState = cs;
        mockAgentState = as;
        mockAgent = ag;
        return useAgentVisualState({ audio: makeAudio({ isAudioAvailable: true }), config: { disconnectedDelayMs: 0, speakingEnterMs: 0, speakingHoldMs: 0 } });
      },
      { initialProps: { cs: ConnectionState.Connecting, as: "initializing" as string | undefined, ag: undefined as any } },
    );
    expect(result.current.visualState).toBe("connecting");

    rerender({ cs: ConnectionState.Connected, as: "listening", ag: { identity: "agent-1" } });
    expect(result.current.visualState).toBe("listening");

    rerender({ cs: ConnectionState.Disconnected, as: "disconnected", ag: undefined });
    expect(result.current.visualState).toBe("disconnected");

    rerender({ cs: ConnectionState.Connected, as: "listening", ag: { identity: "agent-2" } });
    expect(result.current.visualState).toBe("listening");
    expect(result.current.transitionReason).toBe("agent-listening");
  });

  it("cleans up interval on unmount (Strict Mode safe)", () => {
    mockConnectionState = ConnectionState.Connected;
    mockAgentState = "speaking";
    mockAgent = { identity: "agent-1" };
    const { unmount } = renderHook(() =>
      useAgentVisualState({ audio: makeAudio({ isSpeaking: true, isAudioAvailable: true }), config: { speakingEnterMs: 500 } }),
    );
    // While speaking-enter-debounce is pending, interval is active.
    expect(() => unmount()).not.toThrow();
    // Advancing timers after unmount should not throw.
    expect(() => {
      vi.advanceTimersByTime(1000);
    }).not.toThrow();
  });
});
