/**
 * One definition of "this transcription segment counts", shared by the
 * recorder (the transcript sent for evaluation) and the live captions (what
 * the candidate sees), so the two can never disagree about what was said.
 *
 * LiveKit marks interim results `final: false`. A segment that does not say
 * (older SDKs, some agents) is treated as final: dropping it from the
 * evidence would lose real speech, and the captions follow the evidence.
 */
export interface TranscriptSegmentLike {
  id?: string;
  text?: string | null;
  final?: boolean;
}

export function isFinalSegment(seg: TranscriptSegmentLike | null | undefined): boolean {
  return Boolean(seg) && seg?.final !== false;
}

/** Trimmed text of a segment, or "" when it is empty. */
export function segmentText(seg: TranscriptSegmentLike | null | undefined): string {
  return typeof seg?.text === "string" ? seg.text.trim() : "";
}

/**
 * The final, non-empty segments of a batch that have not been committed yet.
 * Interim results re-fire for the same id, so each id is returned once;
 * `seen` is updated in place.
 */
export function newFinalSegments<T extends TranscriptSegmentLike>(segments: readonly T[], seen: Set<string>): Array<T & { text: string }> {
  const out: Array<T & { text: string }> = [];
  for (const seg of segments) {
    const text = segmentText(seg);
    if (!text || !isFinalSegment(seg)) continue;
    if (seg.id) {
      if (seen.has(seg.id)) continue;
      seen.add(seg.id);
    }
    out.push({ ...seg, text });
  }
  return out;
}
