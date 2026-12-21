// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import LiveKitLabPage from "./LiveKitLabPage";

const createLiveKitLabSession = vi.fn();
const endLiveKitLabSession = vi.fn();
const joinAiVideoSession = vi.fn();

vi.mock("@/lib/livekitLabApi", () => ({
  createLiveKitLabSession: (...args: unknown[]) => createLiveKitLabSession(...args),
  endLiveKitLabSession: (...args: unknown[]) => endLiveKitLabSession(...args),
}));

vi.mock("@/lib/aiVideoInterviewApi", () => ({
  joinAiVideoSession: (...args: unknown[]) => joinAiVideoSession(...args),
}));

const startScreenShare = vi.fn();
const stopScreenShare = vi.fn();

vi.mock("@/components/ai-video/useScreenShare", () => ({
  useScreenShare: () => ({
    startScreenShare,
    stopScreenShare,
    isScreenSharing: false,
    screenShareStatus: "idle",
    screenVideoRef: vi.fn(),
    screenVideoElementRef: { current: null },
    screenShareError: null,
  }),
}));

vi.mock("@livekit/components-react", () => ({
  LiveKitRoom: ({ children }: { children: React.ReactNode }) => <div data-testid="livekit-room">{children}</div>,
  RoomAudioRenderer: () => <div data-testid="room-audio" />,
  useConnectionState: () => "connected",
  useLocalParticipant: () => ({
    localParticipant: { setCameraEnabled: vi.fn().mockResolvedValue(undefined) },
    isCameraEnabled: false,
  }),
  useRoomContext: () => ({ disconnect: vi.fn() }),
}));

describe("LiveKitLabPage", () => {
  beforeEach(() => {
    createLiveKitLabSession.mockReset();
    joinAiVideoSession.mockReset();
    startScreenShare.mockReset();
    stopScreenShare.mockReset();
  });
  afterEach(() => cleanup());

  it("creates an independent lab session without calling VoiceKit join", async () => {
    createLiveKitLabSession.mockResolvedValue({
      success: true,
      sessionId: "lksession-1",
      roomName: "lab-screen-1",
      candidate: { identity: "candidate-1", token: "candidate-token", wsUrl: "wss://livekit.example" },
      session: { sessionId: "lksession-1", roomName: "lab-screen-1", candidateName: "Lab Candidate", jobTitle: "Screen Share Test" },
    });

    render(<LiveKitLabPage />);
    fireEvent.click(screen.getByRole("button", { name: "Create independent LiveKit lab session" }));

    await waitFor(() => {
      expect(screen.getByTestId("livekit-room")).toBeTruthy();
    });

    expect(createLiveKitLabSession).toHaveBeenCalledTimes(1);
    expect(joinAiVideoSession).not.toHaveBeenCalled();
    expect(screen.getByText(/Independent LiveKit Lab \(Screen Share Test\)/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Share Screen" })).toBeTruthy();
    expect(screen.getByTestId("lab-camera-toggle")).toBeTruthy();
  });
});
