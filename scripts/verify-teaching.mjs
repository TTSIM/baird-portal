// Read-only release check. Reads use the same private store as the edge function.
import { getStore } from "@netlify/blobs";
import { teachingSources } from "../netlify/functions/_shared/teaching-sources.ts";
import { serveTeaching } from "../netlify/edge-functions/lib/teaching.ts";
import resources from "../data/teaching-materials.json" with { type: "json" };

const store = getStore({
  name: "baird-teaching", siteID: process.env.NETLIFY_SITE_ID, token: process.env.NETLIFY_AUTH_TOKEN,
  consistency: "strong"
});
const sources = await teachingSources(key => store.get(key, { type: "text" }));
console.log("Verified private search text for", sources.length, "resources");
for (const file of resources.filter(row => row.duration || row.file.endsWith("/denture-consultation.pdf"))) {
  for (const range of ["bytes=0-31", "bytes=-32"]) {
    const req = new Request("https://example.org/" + file.file, { headers: { range } });
    const response = serveTeaching(req, file, key => store.get(key, { type: "arrayBuffer" }));
    const block = Buffer.from(await response.arrayBuffer());
    if (block.length !== 32 || response.status !== 206 ||
        (range === "bytes=0-31" && !block.includes(file.duration ? "ftyp" : "%PDF"))) {
      throw new Error("Could not serve " + file.file);
    }
  }
  console.log("Read first and last range of", file.label);
}
