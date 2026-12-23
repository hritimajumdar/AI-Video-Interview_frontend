import { afterEach, expect, it, vi } from "vitest";
import {
  abortAiVideoUpload,
  finalizeAiVideoChunkUpload,
  getAiVideoUploadStatus,
  initAiVideoChunkUpload,
  putAiVideoChunk,
} from "./aiVideoInterviewApi";

afterEach(() => vi.unstubAllGlobals());

// These paths must match src/routes/aiVideoInterview.routes.js in the backend.
it("calls the upload routes the backend serves", async () => {
  const calls: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    calls.push(`${init.method} ${url.split("/upload/")[1]}`);
    return new Response("{}");
  });
  await initAiVideoChunkUpload("tok", { totalBytes: 1, mimeType: "video/webm", recordingId: "r" });
  await putAiVideoChunk("tok", "up", 3, new Blob(["x"]));
  await getAiVideoUploadStatus("tok", "up");
  await finalizeAiVideoChunkUpload("tok", "up", { transcriptText: "" });
  await abortAiVideoUpload("tok", "up");
  expect(calls).toEqual(["POST init/tok", "PUT chunk/tok/up/3", "GET status/tok/up", "POST finalize/tok/up", "DELETE tok/up"]);
});
