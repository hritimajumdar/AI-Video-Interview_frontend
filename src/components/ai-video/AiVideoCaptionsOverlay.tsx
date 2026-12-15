import { Bot } from "lucide-react";

interface AiVideoCaptionsOverlayProps {
  caption: string;
  streaming: boolean;
}

/**
 * Bottom caption bar for the AI interviewer's live speech. Renders nothing
 * until the first transcription arrives, so rooms without transcription
 * support look exactly as before.
 */
export function AiVideoCaptionsOverlay({ caption, streaming }: AiVideoCaptionsOverlayProps) {
  if (!caption) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      style={{
        position: "absolute",
        left: 16,
        bottom: 20,
        maxWidth: "min(640px, calc(100% - clamp(160px, 22vw, 260px)))",
        width: "max-content",
        background: "rgba(0,0,0,0.65)",
        backdropFilter: "blur(6px)",
        border: "1px solid #00c9a722",
        borderRadius: 12,
        padding: "8px 14px",
        display: "flex",
        alignItems: "flex-start",
        gap: 8,
        zIndex: 2,
      }}
    >
      <Bot size={14} color="#00c9a7" style={{ flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
      <p
        style={{
          color: "#e2e8f0",
          fontSize: "0.85rem",
          lineHeight: 1.45,
          margin: 0,
          opacity: streaming ? 0.85 : 1,
        }}
      >
        {caption}
      </p>
    </div>
  );
}
