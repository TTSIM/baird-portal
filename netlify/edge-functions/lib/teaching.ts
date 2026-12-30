export type TeachingFile = { file: string; bytes: number; hash: string };
type ReadChunk = (key: string) => Promise<ArrayBuffer | null>;

// v1 keys store fixed-size blocks with a short final block. Avoid reading an
// entire recording when the browser probes the header or seeks to a timestamp.
const chunkSize = 3 * 1024 * 1024;

export function serveTeaching(request: Request, resource: TeachingFile, read: ReadChunk) {
  const { bytes, file, hash } = resource;
  const headers = new Headers({
    "Accept-Ranges": "bytes",
    "Content-Type": file.endsWith(".mp4") ? "video/mp4" : "application/pdf",
    "Content-Disposition": 'inline; filename="' + file.split("/").pop() + '"',
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Referrer-Policy": "no-referrer",
    ETag: '"' + hash + '"'
  });
  if (!["GET", "HEAD"].includes(request.method)) {
    return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
  }
  const validator = request.headers.get("if-range");
  const range = !validator || validator === headers.get("etag") ? request.headers.get("range") : null;
  let start = 0;
  let end = bytes - 1;
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (match?.[1]) {
      start = Number(match[1]);
      if (match[2]) end = Math.min(end, Number(match[2]));
    } else if (match?.[2]) {
      start = Math.max(0, bytes - Number(match[2]));
    }
    if (!match || (!match[1] && !match[2]) || start > end) {
      headers.set("Content-Range", "bytes */" + bytes);
      return new Response(null, { status: 416, headers });
    }
    headers.set("Content-Range", "bytes " + start + "-" + end + "/" + bytes);
  }
  headers.set("Content-Length", String(end - start + 1));
  const init = { status: range ? 206 : 200, headers };
  if (request.method === "HEAD") return new Response(null, init);

  let cancelled = false;
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const index = Math.floor(start / chunkSize);
      const block = await read("v1/" + hash + "/" + index);
      if (cancelled) return;
      if (!block || block.byteLength !== Math.min(bytes - index * chunkSize, chunkSize)) {
        throw new Error("Incomplete teaching resource");
      }
      const offset = start % chunkSize;
      const count = Math.min(block.byteLength - offset, end - start + 1);
      controller.enqueue(new Uint8Array(block, offset, count));
      start += count;
      if (start > end) controller.close();
    },
    cancel() { cancelled = true; }
  });
  return new Response(stream, init);
}
