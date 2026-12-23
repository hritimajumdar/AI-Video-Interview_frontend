// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { afterEach } from "vitest";
import { AiVideoLiveRoom } from "./AiVideoLiveRoom";

const startScreenShare = vi.fn();
const stopScreenShare = vi.fn();
const sendText = vi.fn(async () => {});
let ready = false;
let describeRequest = 0;
let screenView = "";
vi.mock("./useAnalysisControl", () => ({
  useAnalysisControl: (access: string | null) => ({
    control: access ? { id: "test", questionReady: ready, describeRequest, view: screenView } : null,
  }),
}));
let screenShareState = {
  startScreenShare,
  stopScreenShare,
  isScreenSharing: false,
  screenShareStatus: "idle" as "idle" | "starting" | "active" | "error",
  screenVideoRef: { current: null } as React.RefObject<HTMLVideoElement | null>,
  screenVideoElementRef: { current: null } as React.RefObject<HTMLVideoElement | null>,
  screenShareError: null as string | null,
};

vi.mock("@livekit/components-react", () => ({
  useConnectionState: () => "connected",
  useRoomContext: () => ({ localParticipant: { sendText } }),
}));

vi.mock("@livekit/components-react/prefabs", () => ({
  VoiceAssistantControlBar: (props: any) => <div data-testid="voice-control-bar">{JSON.stringify(props.controls)}</div>,
}));

const mockUseInterviewCompositorRecorder = vi.fn((_args?: unknown) => ({
  isRecording: true,
  stopRecording: vi.fn(async () => ({ transcriptText: "" })),
}));
vi.mock("./useInterviewCompositorRecorder", () => ({
  useInterviewCompositorRecorder: (args: unknown) => mockUseInterviewCompositorRecorder(args),
}));

vi.mock("./useAiVideoCaptions", () => ({
  useAiVideoCaptions: () => ({ liveAiText: "", lastAiText: "Hello there" }),
}));

vi.mock("./useBotAudioVisualizer", () => ({
  useBotAudioVisualizer: () => ({ isSpeaking: false, isAudioAvailable: false, metricsRef: { current: null }, getSnapshot: () => null }),
}));

vi.mock("./useAgentVisualState", () => ({
  useAgentVisualState: () => ({ visualState: "listening", transitionReason: "agent-listening", debug: {} }),
}));

vi.mock("./SiriVoiceOrb", () => ({
  SiriVoiceOrb: (props: any) => <div data-testid="siri-orb" aria-label={props.ariaLabel} />,
}));

vi.mock("./AiVideoCaptionsOverlay", () => ({
  AiVideoCaptionsOverlay: (props: any) => <div data-testid="captions">{props.caption}</div>,
}));

vi.mock("./useScreenShare", () => ({
  useScreenShare: () => screenShareState,
}));

const session = {
  sessionId: "s1",
  token: "t",
  status: "in_progress",
  candidateName: "Jane Doe",
  jobTitle: "Engineer",
  questions: [],
  expiresAt: null,
  completedAt: null,
};

describe("AiVideoLiveRoom screen sharing UI", () => {
  afterEach(() => {
    cleanup();
  });
  beforeEach(() => {
    startScreenShare.mockReset();
    stopScreenShare.mockReset();
    mockUseInterviewCompositorRecorder.mockClear();
    screenShareState = {
      startScreenShare,
      stopScreenShare,
      isScreenSharing: false,
      screenShareStatus: "idle",
      screenVideoRef: { current: null },
      screenVideoElementRef: { current: null },
      screenShareError: null,
    };
  });

  it("starts analysis on sharing without a checkbox and stops on share end", () => {
    const view = () => <AiVideoLiveRoom session={session as any} localStream={null} connecting={false} interviewToken="test" />;
    const { rerender } = render(view());
    expect(sendText).not.toHaveBeenCalled();
    expect(screen.getByText(/Sharing starts AI analysis/)).toBeTruthy();
    screenShareState.isScreenSharing = true;
    rerender(view());
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(sendText).toHaveBeenCalledWith(expect.stringContaining("start_screen_analysis"), { topic: "lk.chat" });
    ready = true;
    rerender(view());
    rerender(view());
    expect(sendText).toHaveBeenLastCalledWith(expect.stringContaining("Call get_screen_question now"), { topic: "lk.chat" });
    screenView = "empty_editor";
    rerender(view());
    expect(sendText).toHaveBeenLastCalledWith(expect.stringContaining("empty_editor. Call get_screen_question"), { topic: "lk.chat" });
    screenView = "editor";
    rerender(view());
    rerender(view());
    expect(sendText).toHaveBeenLastCalledWith(expect.stringContaining("editor. Call get_screen_question"), { topic: "lk.chat" });
    ready = false;
    screenView = "interview";
    rerender(view());
    expect(sendText).toHaveBeenLastCalledWith(expect.stringContaining("interview. Call get_screen_question"), { topic: "lk.chat" });
    describeRequest++;
    rerender(view());
    rerender(view());
    expect(sendText).toHaveBeenLastCalledWith(expect.stringContaining("Answer from the latest observation"), { topic: "lk.chat" });
    describeRequest = 0;
    screenView = "";
    screenShareState.isScreenSharing = false;
    rerender(view());
    expect(sendText).toHaveBeenLastCalledWith(expect.stringContaining("stop analysis"), { topic: "lk.chat" });
    expect(sendText).toHaveBeenCalledTimes(7);
    ready = false;
  });

  it("shows Share Screen control when connected and preserves existing controls/orb/captions", () => {
    render(<AiVideoLiveRoom session={session as any} localStream={null} connecting={false} />);

    expect(screen.getByRole("button", { name: "Share your screen" })).toBeTruthy();
    expect(screen.getByTestId("voice-control-bar").textContent).toContain('"microphone":true');
    expect(screen.getByTestId("voice-control-bar").textContent).toContain('"leave":true');
    expect(screen.getByTestId("siri-orb")).toBeTruthy();
    expect(screen.getByTestId("captions").textContent).toContain("Hello there");
    expect(screen.getByTestId("candidate-camera-video")).toBeTruthy();
    expect(screen.getByText("Jane Doe (You)")).toBeTruthy();
  });

  it("calls startScreenShare when Share Screen is clicked", () => {
    render(<AiVideoLiveRoom session={session as any} localStream={null} connecting={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Share your screen" }));
    expect(startScreenShare).toHaveBeenCalledTimes(1);
  });

  it("shows Stop Sharing and screen layout when active while keeping orb/captions/controls", () => {
    screenShareState = {
      ...screenShareState,
      isScreenSharing: true,
      screenShareStatus: "active",
    };
    render(<AiVideoLiveRoom session={session as any} localStream={null} connecting={false} />);

    expect(screen.getByRole("button", { name: "Stop sharing screen" })).toBeTruthy();
    expect(screen.getByTestId("screen-share-video")).toBeTruthy();
    expect(screen.getByTestId("candidate-camera-video")).toBeTruthy();
    expect(screen.getByText("Shared Screen")).toBeTruthy();
    expect(screen.getByText("Jane Doe (You)")).toBeTruthy();
    // Existing elements still present
    expect(screen.getByTestId("voice-control-bar")).toBeTruthy();
    expect(screen.getByTestId("siri-orb")).toBeTruthy();
    expect(screen.getByTestId("captions")).toBeTruthy();
  });

  it("disables button while starting", () => {
    screenShareState = {
      ...screenShareState,
      isScreenSharing: false,
      screenShareStatus: "starting",
    };
    render(<AiVideoLiveRoom session={session as any} localStream={null} connecting={false} />);
    const btn = screen.getByRole("button", { name: "Share your screen" }) as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    expect(btn.textContent).toContain("Starting share");
  });

  it("shows screen share error", () => {
    screenShareState = {
      ...screenShareState,
      screenShareStatus: "error",
      screenShareError: "publish failed",
    };
    render(<AiVideoLiveRoom session={session as any} localStream={null} connecting={false} />);
    expect(screen.getByRole("alert").textContent).toContain("publish failed");
  });

  it("passes the screen-share video element ref to the compositor recorder", () => {
    const screenVideoElementRef = { current: document.createElement("video") } as React.RefObject<HTMLVideoElement | null>;
    screenShareState = { ...screenShareState, screenVideoElementRef };
    render(<AiVideoLiveRoom session={session as any} localStream={null} connecting={false} />);

    expect(mockUseInterviewCompositorRecorder).toHaveBeenCalled();
    const args = (mockUseInterviewCompositorRecorder.mock.calls[0] as unknown[])[0] as any;
    expect(args.screenShareVideoRef).toBe(screenVideoElementRef);
  });
});

