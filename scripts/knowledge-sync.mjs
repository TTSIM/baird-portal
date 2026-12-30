import path from "node:path";
import { fileURLToPath } from "node:url";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import OpenAI from "openai";
import {
  buildKnowledgeRecords,
  COURSE_MATERIAL_COUNT,
  formatKnowledgeSummary
} from "./lib/knowledge.mjs";

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const rootDirectory = path.resolve(scriptDirectory, "..");
const checkOnly = process.argv.includes("--check");

const result = await buildKnowledgeRecords(rootDirectory);
console.log(formatKnowledgeSummary(result));

if (result.courseCount !== COURSE_MATERIAL_COUNT) {
  result.errors.push(`expected ${COURSE_MATERIAL_COUNT} course materials but discovered ${result.courseCount}`);
}

const teaching = JSON.parse(await readFile(path.join(rootDirectory, "data/teaching-materials.json"), "utf8"));
const catalog = JSON.parse(await readFile(path.join(rootDirectory, "data/course-catalog.json"), "utf8"));
const paths = new Set();
const hashes = new Set();
for (const row of teaching) {
  const module = catalog.modules.find(m => m.id === row.moduleId && m.courseId === row.courseId);
  const video = row.file?.endsWith(".mp4");
  if (!module || !row.label || !row.summary || !row.searchTopic ||
      !["Slides", "Reading", "Video", "Guide", "Template"].includes(row.type) ||
      video !== (row.type === "Video") ||
      !/^materials\/teaching\/[a-z0-9-]+\.(pdf|mp4)$/.test(row.file) ||
      ![row.hash, row.textHash].every(hash => /^[a-f0-9]{64}$/.test(hash)) ||
      !Number.isSafeInteger(row.bytes) || row.bytes < 1 ||
      !(video ? row.duration > 0 && row.pages === 0 : row.pages > 0 && row.duration === 0) ||
      paths.has(row.file) || hashes.has(row.hash)) {
    result.errors.push("Invalid or duplicate teaching material " + row.file);
  }
  paths.add(row.file);
  hashes.add(row.hash);
}
if (!teaching.length) result.errors.push("Missing teaching manifest");
console.log("Private teaching resources:", teaching.length);

if (result.errors.length) {
  console.error("\nKnowledge validation failed:");
  result.errors.forEach((error) => console.error(`- ${error}`));
  process.exit(1);
}

if (checkOnly) {
  console.log("Knowledge sources are ready to sync.");
  process.exit(0);
}

if (process.argv.includes("--pack")) {
  const directory = path.join(rootDirectory, "generated");
  await mkdir(directory, { recursive: true });
  const files = result.records.filter(r => r.attributes.scope === "module")
    .map(({ filename, attributes, buffer }) => ({ filename, attributes, text: buffer.toString("utf8") }));
  if (files.length !== COURSE_MATERIAL_COUNT) throw new Error("Incomplete course library");
  await writeFile(path.join(directory, "course-library.json"), JSON.stringify(files));
} else {
  const { syncLibrary } = await import("../netlify/functions/_shared/sync-library.ts");
  const { OPENAI_API_KEY: apiKey, OPENAI_VECTOR_STORE_ID: store } = process.env;
  if (!apiKey || !store) throw new Error("OPENAI_API_KEY and OPENAI_VECTOR_STORE_ID are required.");
  const { teachingSources } = await import("../netlify/functions/_shared/teaching-sources.ts");
  const { getStore } = await import("@netlify/blobs");
  const { NETLIFY_SITE_ID: siteID, NETLIFY_AUTH_TOKEN: token } = process.env;
  if (!siteID || !token) throw new Error("Netlify credentials are required for private teaching sources.");
  const blobs = getStore({ name: "baird-teaching", siteID, token });
  const records = [...result.records, ...await teachingSources(key => blobs.get(key, { type: "text" }))];
  console.log(await syncLibrary(new OpenAI({ apiKey }), store, records, console.log, true));
}
