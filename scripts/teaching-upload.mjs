// Run against the reviewed private directory. Only metadata belongs in the repository.
import { getStore } from "@netlify/blobs";
import { createHash } from "node:crypto";
import { open, readFile, stat } from "node:fs/promises";
import { createReadStream } from "node:fs";
import path from "node:path";

const [dir, ...ids] = process.argv.slice(2);
if (!dir || !ids.length || !process.env.NETLIFY_SITE_ID || !process.env.NETLIFY_AUTH_TOKEN) {
  throw new Error("Provide private directory, source IDs and Netlify site credentials");
}
const store = getStore({ name: "baird-teaching", consistency: "strong",
  siteID: process.env.NETLIFY_SITE_ID, token: process.env.NETLIFY_AUTH_TOKEN });
const chunkSize = 3 * 1024 * 1024;
async function put(key, data) {
  for (let attempt = 0; ; attempt++) {
    try {
      await store.set(key, data, { onlyIfNew: true });
      const stored = await store.get(key, { type: "arrayBuffer" });
      if (!stored || !Buffer.from(stored).equals(data)) throw new Error("Stored bytes do not match");
      return;
    } catch (error) {
      if (attempt >= 3) throw error;
      await new Promise(resolve => setTimeout(resolve, 1500 * (attempt + 1)));
    }
  }
}
async function upload(id) {
  if (!/^[a-z0-9-]+$/.test(id)) throw new Error("Invalid ID");
  const text = await readFile(path.join(dir, "text", id + ".txt"));
  if (!text.toString().trim()) throw new Error("Empty source");
  const textHash = createHash("sha256").update(text).digest("hex");
  const base = path.join(dir, "ready", id);
  const file = await stat(base + ".pdf").then(() => base + ".pdf", () => base + ".mp4");
  const bytes = (await stat(file)).size;
  const digest = createHash("sha256");
  for await (const block of createReadStream(file)) digest.update(block);
  const hash = digest.digest("hex");
  const key = "v1/" + hash;
  const handle = await open(file);
  let index = 0;
  async function worker() {
    while (index * chunkSize < bytes) {
      const n = index++;
      const data = Buffer.alloc(Math.min(chunkSize, bytes - n * chunkSize));
      const result = await handle.read(data, 0, data.length, n * chunkSize);
      if (result.bytesRead !== data.length) throw new Error("Incomplete read");
      await put(key + "/" + n, data);
    }
  }
  try {
    await Promise.all([worker(), worker(), worker(), put("text/" + textHash, text)]);
  } finally {
    await handle.close();
  }
  console.log(JSON.stringify({id, hash, bytes, textHash}));
}
for (const id of ids) await upload(id);
