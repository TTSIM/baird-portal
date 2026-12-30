import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { serveTeaching } from "../../netlify/edge-functions/lib/teaching.ts";
import { buildPortalView, courseCatalog, resolveKnowledgeAccess, userCanAccessModule } from "../../netlify/functions/_shared/course-catalog.ts";
import { collectCitations } from "../../netlify/functions/_shared/ask-dr-hassan-core.ts";
import { teachingSources } from "../../netlify/functions/_shared/teaching-sources.ts";

const files = JSON.parse(await readFile("data/teaching-materials.json"));
const get = (name) => files.find(r => r.file.endsWith("/" + name));
const delegate = grants => ({ role: "delegate", grants, active: true, profileCompletedAt: "2026-03-01" });

test("teaching manifest has unique private resources and real curriculum positions", async () => {
  assert.ok(files.length);
  for (const key of ["file", "hash", "label"]) {
    assert.equal(new Set(files.map(row => row[key])).size, files.length, key);
  }
  for (const row of files) {
    assert.equal(row.courseId, "implant-dentistry-2026");
    assert.match(row.file, /^materials\/teaching\/[a-z0-9-]+\.(pdf|mp4)$/);
    assert.match(row.hash, /^[a-f0-9]{64}$/);
    assert.match(row.textHash, /^[a-f0-9]{64}$/);
    assert.ok(row.bytes > 0 && (row.duration > 0) !== (row.pages > 0));
    assert.equal(Boolean(row.duration), row.file.endsWith(".mp4"));
    const module = courseCatalog.modules.find(m => m.id === row.moduleId);
    assert.equal(module.courseId, row.courseId);
    assert.ok(!("day" in row) && !("lecture" in row));
    assert.deepEqual(resolveKnowledgeAccess(row.file), { courseId: row.courseId, moduleId: row.moduleId });
    await assert.rejects(readFile(row.file), { code: "ENOENT" });
  }
  await assert.rejects(teachingSources(async () => "changed"), /Missing or changed/);
});

test("all supplementary files are module-level, with unmodified day activities", () => {
  const view = buildPortalView(delegate([...new Set(files.map(file => file.moduleId))]));
  for (const module of view.modules) {
    assert.deepEqual(module.days, module.locked ? undefined : courseCatalog.modules.find(m => m.id === module.id).days);
    const materials = module.supplementaryMaterials || [];
    assert.deepEqual(materials.map(row => row.file), files.filter(row => row.moduleId === module.id).map(row => row.file));
    assert.ok(materials.every(row => !("day" in row || "lecture" in row || "searchTopic" in row)));
  }
});

test("only granted modules expose attachments and revocation applies on the next view", () => {
  const row = get("denture-consultation.pdf");
  const user = delegate(["implant-module-1", row.moduleId]);
  const before = buildPortalView(user);
  const module = before.modules.find(m => m.id === row.moduleId);
  const entry = module.supplementaryMaterials.find(r => r.file === row.file);
  assert.equal(entry.label, "Denture consultation");
  assert.ok(!("hash" in entry) && !("textHash" in entry));
  assert.equal(userCanAccessModule(user, row.moduleId), true);
  user.grants.pop();
  assert.equal(userCanAccessModule(user, row.moduleId), false);
  const after = buildPortalView(user);
  assert.ok(!JSON.stringify(after).includes(row.file));
  assert.equal(after.modules.find(m => m.id === row.moduleId).locked, true);
  assert.ok(after.stats.materials < before.stats.materials);
});

test("protected playback supports HEAD, suffixes, crossing chunk boundaries and unsatisfiable ranges", async () => {
  const bytes = 3 * 1024 * 1024 + 5;
  const item = { bytes, hash: "video", file: "materials/teaching/test.mp4" };
  const read = async key => key === "v1/video/0" ? new ArrayBuffer(bytes - 5) :
    new Uint8Array([1, 2, 3, 4, 5]).buffer;
  const getResponse = (range, method = "GET") => serveTeaching(new Request("https://example.org", {
    method, headers: range ? { range } : {}
  }), item, read);
  const head = getResponse(null, "HEAD");
  assert.equal(head.status, 200);
  assert.equal(head.headers.get("content-length"), String(bytes));
  assert.equal(head.headers.get("cache-control"), "private, no-store");
  assert.equal(head.headers.get("content-type"), "video/mp4");
  const slice = getResponse("bytes=" + (bytes - 6) + "-" + (bytes - 4));
  assert.equal(slice.status, 206);
  assert.deepEqual([...new Uint8Array(await slice.arrayBuffer())], [0, 1, 2]);
  assert.equal(getResponse("bytes=" + bytes + "-").status, 416);
  assert.equal(getResponse("bytes=-0").status, 416);
  assert.equal(getResponse("bytes=3-2").status, 416);
  assert.equal(getResponse(null, "POST").status, 405);
  const suffix = getResponse("bytes=-2");
  assert.equal(suffix.headers.get("content-range"), "bytes " + (bytes - 2) + "-" + (bytes - 1) + "/" + bytes);
  assert.deepEqual([...new Uint8Array(await suffix.arrayBuffer())], [4, 5]);
});

test("citations use validated locations from the strongest excerpt or open the whole resource", () => {
  function cite(file, text) {
    const hit = { file_id: "id", attributes: { source_title: file.label, source_href: "/" + file.file }, text };
    return collectCitations({ output: [
      { type: "file_search_call", results: [hit, { ...hit, text: "second result" }] },
      { type: "message", content: [{ type: "output_text", annotations: [{ type: "file_citation", file_id: "id" }] }] }
    ] })[0];
  }
  const pdf = get("denture-consultation.pdf");
  const video = get("occlusion-in-implant-dentistry.mp4");
  assert.equal(cite(pdf, "[Page 2] history [Page 3] examination").href, "/" + pdf.file + "#page=2");
  assert.equal(cite(video, "[Time 93s] contact").href, "/" + video.file + "#t=93");
  assert.equal(cite(video, "[Time 999999s]").href, "/" + video.file);
  assert.equal(cite(pdf, "no marker").href, "/" + pdf.file);
});
