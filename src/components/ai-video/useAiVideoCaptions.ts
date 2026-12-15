import { useEffect, useRef, useState } from "react";
import { RoomEvent, type Participant, type Room } from "livekit-client";
export type TranscriptEntry = { id: string; sender: 'ai' | 'candidate'; text: string; timestamp: string };
import { isFinalSegment, newFinalSegments, segmentText, type TranscriptSegmentLike } from "./transcriptSegments";

export type CaptionBatchSegment = TranscriptSegmentLike;

export interface CaptionState {
  entries: TranscriptEntry[];
  seenIds: string[];
}

/**
 * The room has exactly two parties: the local candidate and the remote agent.
 * Anything remote (or unattributed server-side agent transcription) is the AI.
 */
export function resolveCaptionSender(participant?: Participant | null): "ai" | "candidate" {
  if (participant?.isLocal) return "candidate";
  return "ai";
}

/**
 * Pure batch merge so resume/reconnect stays testable: interim segments only
 * drive the streaming preview, final segments are committed once (by id).
 * "Final" is the recorder's definition (see transcriptSegments), so what is
 * captioned is what is recorded as evidence.
 */
export function mergeCaptionBatch(
  prev: CaptionState,
  segments: CaptionBatchSegment[],
  sender: "ai" | "candidate",
  timestamp: string,
): { state: CaptionState; interimText: string } {
  const interimText = segments
    .filter((s) => s && !isFinalSegment(s) && segmentText(s))
    .map(segmentText)
    .join(" ");
  const seen = new Set(prev.seenIds);
  const entries = [...prev.entries];
  newFinalSegments(segments, seen).forEach((seg, i) => {
    entries.push({ id: seg.id || `${timestamp}-${prev.entries.length + i}`, sender, text: seg.text, timestamp });
  });
  return { state: { entries: entries.slice(-50), seenIds: [...seen] }, interimText };
}

/**
 * Subscribes to LiveKit agent transcription and exposes reactive caption
 * state. Interim results stream; only final segments are committed.
 */
export function useAiVideoCaptions(room?: Room | null) {
  const [entries, setEntries] = useState<TranscriptEntry[]>([]);
  const [liveAiText, setLiveAiText] = useState("");
  const [liveCandidateText, setLiveCandidateText] = useState("");
  const stateRef = useRef<CaptionState>({ entries: [], seenIds: [] });

  useEffect(() => {
    if (!room) return;
    const onTranscription = (segments: CaptionBatchSegment[], participant?: Participant) => {
      if (!Array.isArray(segments) || segments.length === 0) return;
      const sender = resolveCaptionSender(participant);
      const timestamp = new Date().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
      const { state, interimText } = mergeCaptionBatch(stateRef.current, segments, sender, timestamp);
      const committed = state.entries.length !== stateRef.current.entries.length || state.seenIds.length !== stateRef.current.seenIds.length;
      stateRef.current = state;
      const setLive = sender === "ai" ? setLiveAiText : setLiveCandidateText;
      setLive(committed ? "" : interimText);
      if (committed) setEntries(state.entries);
    };
    room.on(RoomEvent.TranscriptionReceived, onTranscription);
    return () => {
      room.off(RoomEvent.TranscriptionReceived, onTranscription);
    };
  }, [room]);

  const lastAiText = entries.filter((e) => e.sender === "ai").at(-1)?.text ?? "";

  return { entries, liveAiText, liveCandidateText, lastAiText };
}

