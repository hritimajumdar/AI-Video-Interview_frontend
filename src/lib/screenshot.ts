export async function screenshot(video: HTMLVideoElement, canvas: HTMLCanvasElement) {
  const scale = Math.min(1, 1920 / video.videoWidth, 1200 / video.videoHeight);
  canvas.width = Math.round(video.videoWidth * scale);
  canvas.height = Math.round(video.videoHeight * scale);
  canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
  const jpeg = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.84));
  if (!jpeg) throw new Error('Could not capture the shared window.');
  const digest = await crypto.subtle.digest('SHA-256', await jpeg.arrayBuffer());
  return { jpeg, hash: new Uint8Array(digest).join('.') };
}
