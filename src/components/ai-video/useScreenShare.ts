import { useCallback, useEffect, useRef, useState } from "react";
import { useRoomContext } from "@livekit/components-react";
import { LocalTrack, RoomEvent, Track } from "livekit-client";

export type ScreenShareStatus = "idle" | "starting" | "active" | "error";

export interface UseScreenShareResult {
  startScreenShare: () => Promise<void>;
  stopScreenShare: () => Promise<void>;
  isScreenSharing: boolean;
  screenShareStatus: ScreenShareStatus;
  /** Callback ref to attach to the screen-share <video> element. */
  screenVideoRef: React.RefCallback<HTMLVideoElement>;
  /** The underlying screen-share video element ref (for compositor access). */
  screenVideoElementRef: React.RefObject<HTMLVideoElement | null>;
  screenShareError: string | null;
}

function getErrorMessage(err: unknown): string {
  if (err instanceof Error && err.message) return err.message;
  if (typeof err === "string" && err) return err;
  return "Screen sharing failed.";
}

function isUserCancelledScreenShare(err: unknown): boolean {
  if (!(err instanceof DOMException)) return false;
  return err.name === "NotAllowedError" || err.name === "AbortError";
}

function userScreenShareMessage(err: unknown): string {
  if (err instanceof DOMException) {
    if (err.name === "NotAllowedError") {
      return "Screen sharing permission was denied or cancelled.";
    }
    if (err.name === "AbortError") {
      return "Screen sharing was cancelled.";
    }
    if (err.name === "NotSupportedError") {
      return "Screen sharing is not supported in this browser.";
    }
    if (err.name === "NotFoundError") {
      return "No screen or window was available to share.";
    }
  }
  return getErrorMessage(err);
}

export function isScreenShareSupported(): boolean {
  return typeof navigator !== "undefined" && !!navigator.mediaDevices?.getDisplayMedia;
}

/**
 * Manages a candidate screen-share track published to the existing LiveKit room.
 *
 * The hook only touches the screen-share track. It never modifies the existing
 * webcam/mic tracks or the room connection.
 */
export function useScreenShare(): UseScreenShareResult {
  const room = useRoomContext();
  const [screenShareStatus, setScreenShareStatus] = useState<ScreenShareStatus>("idle");
  const [screenShareError, setScreenShareError] = useState<string | null>(null);
  const screenVideoElRef = useRef<HTMLVideoElement | null>(null);

  const publishedTrackRef = useRef<LocalTrack | null>(null);
  const mediaTrackRef = useRef<MediaStreamTrack | null>(null);
  const endedHandlerRef = useRef<(() => void) | null>(null);
  const cleanupInFlightRef = useRef<Promise<void> | null>(null);
  const statusRef = useRef<ScreenShareStatus>("idle");
  // Guards against a stale start completing after an explicit stop/unmount.
  const startTokenRef = useRef(0);

  const setStatus = useCallback((next: ScreenShareStatus) => {
    statusRef.current = next;
    setScreenShareStatus(next);
  }, []);

  const detachPreview = useCallback(() => {
    const el = screenVideoElRef.current;
    if (el) {
      try {
        el.srcObject = null;
      } catch {
        // ignore
      }
    }
  }, []);

  const attachPreview = useCallback((track: MediaStreamTrack) => {
    const el = screenVideoElRef.current;
    if (!el) return;
    try {
      el.srcObject = new MediaStream([track]);
      // Best-effort; the element is also muted/autoPlay in JSX.
      void el.play?.().catch(() => {});
    } catch {
      // Preview failure must not fail the interview or the published track.
    }
  }, []);

  const screenVideoRef = useCallback((node: HTMLVideoElement | null) => {
    screenVideoElRef.current = node;
    if (node && mediaTrackRef.current && statusRef.current === "active") {
      try {
        node.srcObject = new MediaStream([mediaTrackRef.current]);
        void node.play?.().catch(() => {});
      } catch {
        // ignore
      }
    } else if (!node) {
      // element unmounted; nothing to clean up beyond ref
    }
  }, []);

  const cleanup = useCallback(async () => {
    if (cleanupInFlightRef.current) {
      return cleanupInFlightRef.current;
    }

    const run = (async () => {
      const track = publishedTrackRef.current;
      const mediaTrack = mediaTrackRef.current;
      const endedHandler = endedHandlerRef.current;

      // Clear refs first so concurrent/duplicate calls become no-ops.
      publishedTrackRef.current = null;
      mediaTrackRef.current = null;
      endedHandlerRef.current = null;

      if (mediaTrack && endedHandler) {
        try {
          mediaTrack.removeEventListener("ended", endedHandler);
        } catch {
          // ignore
        }
      }

      detachPreview();

      // Unpublish first (so the room stops advertising it), then stop the local track.
      if (track) {
        try {
          const lp = room?.localParticipant;
          // Only unpublish if this exact track is still the published screen share.
          const published = lp?.getTrackPublication(Track.Source.ScreenShare);
          if (lp && published?.track === track) {
            await lp.unpublishTrack(track, true);
          } else {
            // If it wasn't published (or already replaced), still stop it locally.
            try {
              track.stop();
            } catch {
              // ignore
            }
          }
        } catch {
          // Best-effort: still stop the underlying media track below.
          try {
            track.stop();
          } catch {
            // ignore
          }
        }
      }

      // Ensure the underlying MediaStreamTrack is stopped (idempotent).
      if (mediaTrack) {
        try {
          if (mediaTrack.readyState !== "ended") {
            mediaTrack.stop();
          }
        } catch {
          // ignore
        }
      }

      // If we had no LocalTrack reference but still had a media track, it is stopped above.
      if (!track && mediaTrack) {
        // nothing else to do
      }

      // Only reset status when we are not in the middle of a new start.
      // The start flow owns status transitions while active.
      if (statusRef.current !== "starting") {
        setStatus("idle");
      }
    })();

    cleanupInFlightRef.current = run;
    try {
      await run;
    } finally {
      if (cleanupInFlightRef.current === run) {
        cleanupInFlightRef.current = null;
      }
    }
  }, [detachPreview, room, setStatus]);

  const stopScreenShare = useCallback(async () => {
    startTokenRef.current += 1; // invalidate any in-flight start
    await cleanup();
    setScreenShareError(null);
    setStatus("idle");
  }, [cleanup, setStatus]);

  const startScreenShare = useCallback(async () => {
    if (statusRef.current === "starting" || statusRef.current === "active") {
      return;
    }
    if (!isScreenShareSupported()) {
      setScreenShareError("Screen sharing is not supported in this browser.");
      setStatus("error");
      return;
    }

    const lp = room?.localParticipant;
    if (!room || !lp) {
      setScreenShareError("Interview room is not connected yet.");
      setStatus("error");
      return;
    }

    // Defensive: avoid duplicate screen-share publications.
    const existing = lp.getTrackPublication(Track.Source.ScreenShare);
    if (existing?.track) {
      const existingTrack = existing.track as LocalTrack;
      const existingMedia = existingTrack.mediaStreamTrack;

      // Reuse the already-published track so cleanup can unpublish/stop it.
      publishedTrackRef.current = existingTrack;
      mediaTrackRef.current = existingMedia ?? null;

      // Attach native "Stop sharing" handler (avoid duplicates).
      if (existingMedia) {
        if (endedHandlerRef.current) {
          try {
            existingMedia.removeEventListener("ended", endedHandlerRef.current);
          } catch {
            // ignore
          }
        }
        const onEnded = () => {
          void cleanup().finally(() => {
            setScreenShareError(null);
            setStatus("idle");
          });
        };
        endedHandlerRef.current = onEnded;
        existingMedia.addEventListener("ended", onEnded);
        attachPreview(existingMedia);
      }

      setScreenShareError(null);
      setStatus("active");
      return;
    }

    const token = startTokenRef.current + 1;
    startTokenRef.current = token;
    setScreenShareError(null);
    setStatus("starting");

    let createdTracks: LocalTrack[] | undefined;
    try {
      createdTracks = await lp.createScreenTracks({ audio: false });
      if (startTokenRef.current !== token) {
        // Stopped/unmounted while picker was open.
        for (const t of createdTracks) {
          try { t.stop(); } catch { /* ignore */ }
        }
        return;
      }

      const screenTrack = createdTracks.find((t) => t.kind === Track.Kind.Video) ?? createdTracks[0];
      if (!screenTrack) {
        throw new Error("No screen video track was created.");
      }

      // Stop any extra tracks we didn't ask for (defensive).
      for (const t of createdTracks) {
        if (t !== screenTrack) {
          try { t.stop(); } catch { /* ignore */ }
        }
      }

      const mediaTrack = screenTrack.mediaStreamTrack;
      if (!mediaTrack) {
        throw new Error("Screen share track is missing a media stream track.");
      }

      const onEnded = () => {
        // Browser-native "Stop sharing" button.
        void cleanup().finally(() => {
          setScreenShareError(null);
          setStatus("idle");
        });
      };
      endedHandlerRef.current = onEnded;
      mediaTrack.addEventListener("ended", onEnded);

      await lp.publishTrack(screenTrack, { source: Track.Source.ScreenShare });
      if (startTokenRef.current !== token) {
        // Stopped while publishing; clean up the published track.
        publishedTrackRef.current = screenTrack;
        mediaTrackRef.current = mediaTrack;
        await cleanup();
        setStatus("idle");
        return;
      }

      publishedTrackRef.current = screenTrack;
      mediaTrackRef.current = mediaTrack;
      attachPreview(mediaTrack);
      setStatus("active");
    } catch (err) {
      // Cleanup any partially-created tracks.
      if (createdTracks) {
        for (const t of createdTracks) {
          try {
            // If it was published, unpublish; otherwise just stop.
            const published = lp.getTrackPublication(Track.Source.ScreenShare);
            if (published?.track === t) {
              await lp.unpublishTrack(t, true);
            } else {
              t.stop();
            }
          } catch {
            try { t.stop(); } catch { /* ignore */ }
          }
        }
      }
      detachPreview();
      mediaTrackRef.current = null;
      publishedTrackRef.current = null;
      if (endedHandlerRef.current && createdTracks) {
        // no mediaTrack ref to remove from; best-effort ignored
      }
      endedHandlerRef.current = null;

      if (startTokenRef.current !== token) {
        // A newer start/stop owns the state.
        return;
      }

      // User-cancelled picker is not a scary error; keep interview normal.
      if (isUserCancelledScreenShare(err)) {
        setScreenShareError(null);
        setStatus("idle");
        return;
      }

      console.error("[useScreenShare] Failed to start screen sharing:", err);
      setScreenShareError(userScreenShareMessage(err));
      setStatus("error");
    }
  }, [attachPreview, cleanup, detachPreview, room, setStatus]);

  // Cleanup on room disconnect. Do not touch webcam/mic/connection.
  useEffect(() => {
    if (!room) return;
    const onDisconnected = () => {
      void cleanup().finally(() => {
        setStatus("idle");
      });
    };
    room.on(RoomEvent.Disconnected, onDisconnected);
    return () => {
      room.off(RoomEvent.Disconnected, onDisconnected);
    };
  }, [cleanup, room, setStatus]);

  // Handle LiveKit-side local screen-share unpublish/end (e.g. browser stop-share
  // surfaces as track end/unpublish without our explicit stop button). This keeps
  // the UI in sync and allows restart. Guarded to avoid touching camera/mic tracks.
  useEffect(() => {
    if (!room) return;
    const onLocalTrackUnpublished = (publication: { source?: Track.Source; track?: LocalTrack }) => {
      if (publication?.source !== Track.Source.ScreenShare) return;

      // Ignore unrelated publications. If we know the published track, require a match;
      // otherwise only react while a screen-share flow is active/starting.
      const knownTrack = publishedTrackRef.current;
      if (knownTrack && publication?.track && publication.track !== knownTrack) return;
      if (!knownTrack && statusRef.current !== "active" && statusRef.current !== "starting") return;

      // Invalidate any in-flight start so a stale publish can't resurrect state.
      startTokenRef.current += 1;
      void cleanup().finally(() => {
        // A browser/LiveKit-initiated end should return to share-ready state.
        setScreenShareError(null);
        setStatus("idle");
      });
    };

    room.on(RoomEvent.LocalTrackUnpublished, onLocalTrackUnpublished);
    return () => {
      room.off(RoomEvent.LocalTrackUnpublished, onLocalTrackUnpublished);
    };
  }, [cleanup, room, setStatus]);

  // Cleanup on unmount.
  useEffect(() => {
    return () => {
      startTokenRef.current += 1;
      // Fire-and-forget; cleanup is idempotent.
      void cleanup();
    };
  }, [cleanup]);

  // If the video element mounts after the track becomes active, attach it.
  useEffect(() => {
    if (screenShareStatus === "active" && mediaTrackRef.current) {
      attachPreview(mediaTrackRef.current);
    }
  }, [screenShareStatus, attachPreview]);

  return {
    startScreenShare,
    stopScreenShare,
    isScreenSharing: screenShareStatus === "active",
    screenShareStatus,
    screenVideoRef,
    screenVideoElementRef: screenVideoElRef,
    screenShareError,
  };
}


