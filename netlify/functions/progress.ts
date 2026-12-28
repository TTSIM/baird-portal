import type { Config } from "@netlify/functions";
import { getStore } from "@netlify/blobs";
import { HttpError, jsonError, requireUser } from "./_shared/auth.js";
import { courseCatalog, userCanAccessModule } from "./_shared/course-catalog.js";
import type { UserRecord } from "./_shared/models.js";
import revision from "../../data/revision.json" with { type: "json" };

type Slides = { n: number; seen: number[]; at: number; when: number };
type History = Record<string, Slides>;
const activities = new Map<string, { moduleId: string; lecture: boolean }>();
for (const module of courseCatalog.modules) {
  for (const day of module.days || []) {
    for (const lecture of day.lectures) {
      for (const resource of lecture.materials || []) {
        activities.set(resource.file, { moduleId: module.id, lecture: resource.type === "Lecture" });
      }
    }
  }
}
activities.set(revision.file, { moduleId: revision.moduleId, lecture: false });

export function accessibleFiles(user: UserRecord) {
  return [...activities].filter(([, activity]) => userCanAccessModule(user, activity.moduleId)).map(([file]) => file);
}

export function mergeSlides(previous: Slides | undefined, value: Slides, now: number): Slides {
  const valid = (i: number) => Number.isInteger(i) && i >= 0 && i < value.n;
  if (!value || !Number.isInteger(value.n) || value.n < 1 || value.n > 2000 || !valid(value.at) ||
      !Array.isArray(value.seen) || value.seen.length > value.n || !value.seen.every(valid)) {
    throw new HttpError(400, "Invalid slide position");
  }
  const viewed = [...(previous?.seen || []).filter(valid), ...value.seen, value.at];
  return { n: value.n, at: value.at, seen: [...new Set(viewed)], when: now };
}

function reply(value: unknown) {
  return Response.json(value, { headers: { "Cache-Control": "private, no-store" } });
}

// One compact lecture map per account for course home. Keep larger quiz
// attempts separate so changing slides never rewrites answers.
export async function progress(request: Request, user: UserRecord, store: ReturnType<typeof getStore>) {
  if (!user.profileCompletedAt) throw new HttpError(403, "Complete your profile first");
  const file = new URL(request.url).searchParams.get("file") || "";
  const allowed = accessibleFiles(user);
  if (file && !allowed.includes(file)) throw new HttpError(403, "Material unavailable");
  const lecture = !file || activities.get(file)?.lecture;
  const key = user.id + "/" + (lecture ? "slides" : file);
  if (request.method === "GET") {
    const entry = await store.getWithMetadata(key, { type: "json" });
    const data = entry?.data || {};
    const state = !file ? Object.fromEntries(Object.entries(data).filter(([id]) => allowed.includes(id)))
      : lecture ? data[file] : data.state;
    return reply({ account: user.id, allowed, state: state ?? null, version: entry?.etag || "" });
  }
  if (!file || request.method !== "POST" || !request.headers.get("content-type")?.startsWith("application/json"))
    throw new HttpError(400, "Expected an activity and JSON");
  const raw = await request.text();
  if (raw.length > 60000) throw new HttpError(413, "Progress record too large");
  const body = JSON.parse(raw);
  if (body?.account !== user.id) throw new HttpError(409, "Account changed. Reload to continue.");
  if (!body.state || typeof body.state !== "object" || Array.isArray(body.state))
    throw new HttpError(400, "Invalid progress");
  if (!lecture) {
    // A stale tab must never replace a newer attempt, including after a reset.
    const entry = await store.getWithMetadata(key, { type: "json" });
    if ((entry?.etag || "") !== body.version) throw new HttpError(409, "Newer attempt available");
    const result = await store.setJSON(key, { state: body.state },
      entry ? { onlyIfMatch: entry.etag } : { onlyIfNew: true });
    if (!result.modified) throw new HttpError(409, "Newer attempt available");
    return reply({ version: result.etag });
  }
  const now = Date.now();
  for (let retry = 0; retry < 5; retry++) {
    const entry = await store.getWithMetadata(key, { type: "json" });
    const history: History = entry?.data || {};
    const previous = history[file];
    const merged = mergeSlides(previous, body.state, now);
    if (previous?.when > now) history[file] = { ...previous, seen: merged.seen };
    else history[file] = merged;
    const result = await store.setJSON(key, history, entry ? { onlyIfMatch: entry.etag } : { onlyIfNew: true });
    if (result.modified) return reply({ version: result.etag });
  }
  throw new HttpError(503, "Please retry");
}

export default async function handler(request: Request) {
  try {
    return await progress(request, await requireUser(request), getStore({ name: "baird-study", consistency: "strong" }));
  } catch (error) {
    return jsonError(error instanceof SyntaxError ? new HttpError(400, "Invalid JSON") : error);
  }
}
export const config: Config = { path: "/api/progress", method: ["GET", "POST"] };
