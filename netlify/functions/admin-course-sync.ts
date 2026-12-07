import { randomUUID } from "node:crypto";
import type { Config, Context } from "@netlify/functions";
import { requireStaff, HttpError, jsonError } from "./_shared/auth.js";
import { requireSameOrigin } from "./_shared/community.js";
import { jobView, readJob, saveJob, type CourseJob } from "./_shared/course-job.js";
import { requiredEnv } from "./_shared/env.js";

export default async function handler(request: Request, context: Context) {
  try {
    await requireStaff(request);
    const headers = { "Cache-Control": "no-store" };
    if (request.method === "GET") return Response.json(jobView((await readJob())?.job), { headers });
    if (request.method !== "POST") throw new HttpError(405, "Method not allowed.");
    requireSameOrigin(request);
    const site = new URL(requiredEnv("URL"));
    if (new URL(request.url).origin !== site.origin || context.deploy.context !== "production") {
      throw new HttpError(403, "Run the sync from the live portal.");
    }
    const current = await readJob();
    if (current && ["running", "queued"].includes(current.job.status)) {
      return Response.json(jobView(current.job), { headers });
    }
    const job: CourseJob = {
      id: randomUUID(), deploy: context.deploy.id, status: "queued",
      message: "Waiting for the course sync to start…", updatedAt: Date.now()
    };
    const saved = await saveJob(job, current?.etag);
    if (!saved.modified) return Response.json(jobView((await readJob())?.job), { headers });
    try {
      const response = await fetch(new URL("/api/internal/course-sync", site), {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(12000),
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: job.id })
      });
      if (response.status !== 202) throw new Error("Worker unavailable");
    } catch {
      await saveJob({ ...job, status: "failed", message: "Could not start the sync. Please retry." }, saved.etag);
      return Response.json(jobView((await readJob())?.job), { headers });
    }
    return Response.json(jobView(job), { status: 202, headers });
  } catch (error) {
    return jsonError(error instanceof HttpError ? error : new HttpError(503, "Course sync unavailable. Refresh to retry."));
  }
}

export const config: Config = { path: "/api/admin/course-sync", method: ["GET", "POST"] };
