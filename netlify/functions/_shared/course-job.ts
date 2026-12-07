import { getStore } from "@netlify/blobs";

export type CourseJob = {
  id: string;
  deploy: string;
  status: "queued" | "running" | "ready" | "failed";
  message: string;
  updatedAt: number;
};

const store = () => getStore({ name: "baird-course-sync", consistency: "strong" });

export async function readJob() {
  const entry = await store().getWithMetadata("latest", { type: "json" });
  if (!entry) return null;
  const job: CourseJob = entry.data;
  const age = Date.now() - job.updatedAt;
  if ((job.status === "queued" && age > 120000) || (job.status === "running" && age > 960000)) {
    job.status = "failed";
    job.message = "The sync timed out. Retry to resume from indexed files.";
  }
  return { job, etag: entry.etag };
}

export function saveJob(job: CourseJob, etag?: string) {
  return store().setJSON("latest", { ...job, updatedAt: Date.now() },
    etag ? { onlyIfMatch: etag } : { onlyIfNew: true });
}

export function jobView(job?: CourseJob) {
  // The queued ID is a one-use worker credential. Never send it to the browser.
  return job ? { status: job.status, message: job.message, updatedAt: job.updatedAt } :
    { status: "idle", message: "No course sync recorded yet." };
}
