import path from "node:path";
import { fileURLToPath } from "node:url";
import { mkdir, writeFile } from "node:fs/promises";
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
  console.log(await syncLibrary(new OpenAI({ apiKey }), store, result.records, console.log, true));
}
