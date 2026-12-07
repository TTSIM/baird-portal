import assert from "node:assert/strict";
import test from "node:test";
import { syncLibrary } from "../../netlify/functions/_shared/sync-library.ts";
import { jobView } from "../../netlify/functions/_shared/course-job.ts";
import admin from "../../netlify/functions/admin-course-sync.ts";

const attributes = {
  managed_by: "ask_dr_hassan", scope: "module", course_id: "implant",
  module_id: "module-7", source_visibility: "course_material",
  source_path: "materials/a.html", content_sha256: "new"
};
const source = { attributes, filename: "a.md", buffer: Buffer.from("lecture") };
const completed = { id: "new", status: "completed", attributes };
const old = { ...completed, id: "old", attributes: { ...attributes, content_sha256: "old" } };
const noop = () => {};

test("sync rejects anonymous access and never exposes the worker credential", async () => {
  for (const method of ["GET", "POST"]) {
    const res = await admin(new Request("https://example.org/api/admin/course-sync", { method }), {});
    assert.equal(res.status, 401);
  }
  assert.equal(jobView({ id: "secret", status: "queued" }).id, undefined);
});

test("sync skips unchanged sources and removes only superseded module entries", async () => {
  const removed = [];
  const records = [old, completed,
    { ...old, id: "extra", attributes: { ...attributes, scope: "course", source_visibility: "private_ai_only" } },
    { ...old, id: "upload", attributes: { ...attributes, managed_by: "ask_dr_hassan_private_upload" } }];
  const files = { list: () => records, delete: async id => removed.push(id) };
  const result = await syncLibrary({ vectorStores: { files } }, "store", [source], noop);
  assert.equal(result.uploaded, 0);
  assert.deepEqual(removed, ["old"]);
});

test("a failed replacement preserves the last searchable copy and sends module access metadata", async () => {
  const removed = [];
  const client = {
    files: { create: async () => ({ id: "upload" }) },
    vectorStores: {
      files: { list: () => [old], delete: async id => removed.push(id) },
      fileBatches: { createAndPoll: async (_, body) => {
        assert.deepEqual(body.files, [{ file_id: "upload", attributes }]);
        return { status: "failed" };
      } }
    }
  };
  await assert.rejects(syncLibrary(client, "store", [source], noop), /Incomplete indexing batch/);
  assert.deepEqual(removed, []);
});
