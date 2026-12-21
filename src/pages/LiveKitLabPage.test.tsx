 // @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import LiveKitLabPage from "./LiveKitLabPage";

const createLiveKitLabSession = vi.fn();
const endLiveKitLabSession = vi.fn();
const joinAiVideoSession = vi.fn();
const startScreenShare = vi.fn();
const stopScreenShare = vi.fn();
const disconnect = vi.fn();
const setCameraEnabled = vi.fn().mockResolvedValue(undefined);

let screenShareState = {
  startScreenShare,
  stopScreenShare,
  isScreenSharing: false,
  screenShareStatus: "idle" as "idle" | "starting" | "active" | "error",
  screenVideoRef: vi.fn(),
  screenVideoElementRef: { current: null } as React.RefObject<HTMLVideoElement | null>,
  screenShareError: null as string | null,
};

vi.mock("@/lib/livekitLabApi", () => ({
  createLiveKitLabSession: (...args: unknown[]) => createLiveKitLabSession(...args),
  endLiveKitLabSession: (...args: unknown[]) => endLiveKitLabSession(...args),
  getLiveKitLabScreenContext: vi.fn().mockResolvedValue({ context: null }),
}));

vi.mock("@/lib/aiVideoInterviewApi", () => ({
  joinAiVideoSession: (...args: unknown[]) => joinAiVideoSession(...args),
}));

vi.mock("@/components/ai-video/useScreenShare", () => ({
  useScreenShare: () => screenShareState,
}));

vi.mock("@livekit/components-react", () => ({
  LiveKitRoom: ({ children }: { children: React.ReactNode }) => <div data-testid="livekit-room">{children}</div>,
  RoomAudioRenderer: () => <div data-testid="room-audio" />,
  useConnectionState: () => "connected",
  useLocalParticipant: () => ({
    localParticipant: { setCameraEnabled },
    isCameraEnabled: false,
  }),
  useRoomContext: () => ({ disconnect }),
}));

const sessionResponse = {
  success: true,
  sessionId: "lksession-1",
  roomName: "lab-screen-1",
  candidate: { identity: "candidate-1", token: "candidate-token", wsUrl: "wss://livekit.example" },
  session: { sessionId: "lksession-1", roomName: "lab-screen-1", candidateName: "Lab Candidate", jobTitle: "Screen Share Test" },
  sessionControlKey: "ctrl-key-1",
};

async function renderReady() {
  render(<LiveKitLabPage />);
  fireEvent.click(screen.getByRole("button", { name: "Create independent LiveKit lab session" }));
  await waitFor(() => {
    expect(screen.getByTestId("livekit-room")).toBeTruthy();
  });
}

describe("LiveKitLabPage", () => {
  beforeEach(() => {
    createLiveKitLabSession.mockReset();
    endLiveKitLabSession.mockReset();
    joinAiVideoSession.mockReset();
    startScreenShare.mockReset();
    stopScreenShare.mockReset();
    disconnect.mockReset();
    setCameraEnabled.mockClear();
    screenShareState = {
      startScreenShare,
      stopScreenShare,
      isScreenSharing: false,
      screenShareStatus: "idle",
      screenVideoRef: vi.fn(),
      screenVideoElementRef: { current: null },
      screenShareError: null,
    };
    createLiveKitLabSession.mockResolvedValue(sessionResponse);
  });
  afterEach(() => cleanup());

  it("creates an independent lab session without calling VoiceKit join", async () => {
    await renderReady();

    expect(createLiveKitLabSession).toHaveBeenCalledTimes(1);
    expect(joinAiVideoSession).not.toHaveBeenCalled();
    expect(screen.getByText(/Independent LiveKit Lab \(Screen Share Test\)/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Share Screen" })).toBeTruthy();
    expect(screen.getByTestId("lab-camera-toggle")).toBeTruthy();
  });

  it("calls startScreenShare when Share Screen is clicked", async () => {
    await renderReady();
    fireEvent.click(screen.getByRole("button", { name: "Share Screen" }));
    expect(startScreenShare).toHaveBeenCalledTimes(1);
    expect(stopScreenShare).not.toHaveBeenCalled();
  });

  it("shows Stop Sharing when active and calls stopScreenShare on click", async () => {
    screenShareState = { ...screenShareState, isScreenSharing: true, screenShareStatus: "active" };
    await renderReady();
    const btn = screen.getByRole("button", { name: "Stop Sharing" });
    expect(btn).toBeTruthy();
    expect(screen.getByText("Screen share: active")).toBeTruthy();
    fireEvent.click(btn);
    expect(stopScreenShare).toHaveBeenCalledTimes(1);
  });

  it("shows screen share error when present", async () => {
    screenShareState = { ...screenShareState, screenShareStatus: "error", screenShareError: "Screen sharing permission was denied or cancelled." };
    await renderReady();
    expect(screen.getByRole("alert").textContent).toContain("permission was denied");
  });
});
