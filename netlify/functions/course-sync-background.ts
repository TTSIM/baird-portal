import { readFile } from "node:fs/promises";
import type { Config, Context } from "@netlify/functions";
import OpenAI from "openai";
import { readJob, saveJob, type CourseJob } from "./_shared/course-job.js";
import { resolveKnowledgeAccess } from "./_shared/course-catalog.js";
import { env } from "./_shared/env.js";
import { teachingSources } from "./_shared/teaching-sources.js";
import { syncLibrary, type Source } from "./_shared/sync-library.js";

function failureMessage(error: unknown) {
  if (error instanceof OpenAI.APIError) {
    if (error.status === 401) return "OpenAI rejected the production API key. Check the Functions key and redeploy.";
    if (error.status === 403 || error.status === 404) return "Check that the production key can access the configured OpenAI library.";
    if (error.status === 429) return "OpenAI usage limit reached. Check billing or retry later.";
    return "OpenAI could not complete the sync. Retry or check the function logs.";
  }
  return "The sync could not finish. Retry or check the function logs.";
}

export default async function handler(request: Request, context: Context) {
  if (context.deploy.context !== "production" || request.method !== "POST") return;
  const id = (await request.json().catch(() => null))?.id;
  if (typeof id !== "string" || id.length !== 36) return;
  const current = await readJob();
  if (!current || current.job.status !== "queued" || current.job.id !== id ||
      current.job.deploy !== context.deploy.id) return;
  const { job } = current;
  let etag = current.etag;
  async function report(message: string, status: CourseJob["status"] = "running") {
    const write = await saveJob({ ...job, status, message }, etag);
    if (!write.modified || !write.etag) throw new Error("Job already claimed");
    etag = write.etag;
  }
  const claim = await saveJob({ ...job, status: "running", message: "Reading course materials…" }, etag);
  if (!claim.modified || !claim.etag) return;
  etag = claim.etag;
  let stage = "configuration";
  try {
    const apiKey = env("OPENAI_API_KEY")?.trim();
    const store = env("OPENAI_VECTOR_STORE_ID")?.trim();
    if (!apiKey || !store) {
      await report("Configure the OpenAI key and library ID for Netlify Functions and redeploy.", "failed");
      return;
    }
    stage = "reading packaged sources";
    const packed: (Omit<Source, "buffer"> & {text: string})[] =
      JSON.parse(await readFile("generated/course-library.json", "utf8"));
    const sources: Source[] = packed.map(({ text, filename, attributes }) => {
      const access = resolveKnowledgeAccess(attributes.source_path);
      if (!text || !access || access.moduleId !== attributes.module_id || access.courseId !== attributes.course_id) {
        throw new Error("Course assignment mismatch");
      }
      return { filename, attributes, buffer: Buffer.from(text) };
    });
    await report("Checking teaching documents and transcripts…");
    const attachments = await teachingSources();
    sources.push(...attachments);
    const client = new OpenAI({ apiKey, maxRetries: 1, timeout: 45000 });
    const result = await syncLibrary(client, store, sources, async message => {
      stage = message;
      await report(message);
    });
    stage = "verifying search";
    await report("Checking search results for each module…");
    const modules = new Map(sources.map(s => [s.attributes.module_id, s.attributes.source_title]));
    for (const [moduleId, query] of modules) {
      const page = await client.vectorStores.search(store, {
        query, max_num_results: 1, filters: { type: "eq", key: "module_id", value: moduleId }
      });
      if (page.data[0]?.attributes?.module_id !== moduleId) throw new Error("Search verification failed");
    }
    for (const [suffix, query] of [["denture-consultation.pdf", "What concerns are recorded at a denture consultation?"],
      ["occlusion-in-implant-dentistry.mp4", "How does the lecturer check occlusal contacts with shimstock?"]]) {
      const reference = attachments.find(s => s.attributes.source_path.endsWith("/" + suffix));
      if (!reference) throw new Error("Missing verification source");
      const page = await client.vectorStores.search(store, {
        query, max_num_results: 1, filters: { type: "eq", key: "source_path", value: reference.attributes.source_path }
      });
      const hit = page.data[0];
      if (hit?.attributes?.source_href !== reference.attributes.source_href ||
          !hit.content.some(item => /\[(?:Page \d+|Time \d+s)\]/.test(item.text))) {
        throw new Error("Teaching search verification failed");
      }
    }
    await report(`${result.total} materials indexed · ${result.uploaded} uploaded · Search verified for ${modules.size} sections.`, "ready");
  } catch (error) {
    console.error("Course sync failed", stage, error instanceof OpenAI.APIError ?
      { status: error.status, code: error.code, request: error.requestID } : (error as Error)?.name);
    await report(failureMessage(error), "failed");
  }
}

export const config: Config & { background: boolean } = {
  path: "/api/internal/course-sync", method: "POST", background: true
};
