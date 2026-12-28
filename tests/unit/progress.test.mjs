import assert from "node:assert/strict";
import test from "node:test";
import { progress, accessibleFiles } from "../../netlify/functions/progress.ts";
import { buildPortalView, courseCatalog } from "../../netlify/functions/_shared/course-catalog.ts";

const delegate = { id: "a", role: "delegate", grants: ["implant-module-3"], profileCompletedAt: "2026" };
const day = courseCatalog.modules.find(m => m.id === delegate.grants[0]).days[0];
const [lecture, quiz] = day.lectures[3].materials.map(m => m.file);
const exam = "materials/implant-revision.html";

function fixture() {
  const entries = new Map();
  let writes = 0;
  const store = {
    getWithMetadata: async key => structuredClone(entries.get(key)),
    async setJSON(key, data, options) {
      if (options.onlyIfNew ? entries.has(key) : entries.get(key)?.etag !== options.onlyIfMatch) return { modified: false };
      const etag = String(++writes);
      entries.set(key, { data, etag });
      return { modified: true, etag };
    }
  };
  return async (file, body, user = delegate) => {
    const request = new Request("https://test/api/progress?file=" + file, !body ? {} : {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ account: user.id, ...body })
    });
    return (await progress(request, user, store)).json();
  };
}

test("revision is available on any implant grant and absent from Oral Surgery alone", async () => {
  const oral = { ...delegate, grants: ["oral-surgery-day"] };
  assert.equal(day.lectures.length, 4);
  assert.equal(accessibleFiles({ ...delegate, role: "admin" }).length, 118);
  assert.ok(accessibleFiles(delegate).includes(exam));
  assert.equal(accessibleFiles(oral).includes(exam), false);
  assert.equal(buildPortalView(oral).courses.some(course => course.revision), false);
  const call = fixture();
  await assert.rejects(call(exam, null, oral), { status: 403 });
  await assert.rejects(call(quiz, { state: {} }, oral), { status: 403 });
  await assert.rejects(call("materials/module3-day1/quiz-1.html"), { status: 403 });
});

test("slide history merges across simultaneous saves and hides revoked grants", async () => {
  const call = fixture();
  const write = at => call(lecture, { state: { n: 30, at, seen: [0, at] } });
  await Promise.all([write(2), write(3)]);
  await write(2);
  const history = (await call("")).state;
  assert.deepEqual(new Set(history[lecture].seen), new Set([0, 2, 3]));
  assert.equal(history[lecture].at, 2);
  assert.deepEqual((await call("", null, { ...delegate, grants: [] })).state, {});
  await assert.rejects(write(-1), { status: 400 });
});

test("stale attempts and changed accounts cannot overwrite a newer result", async () => {
  const call = fixture();
  const a = await call(quiz, { version: "", state: { answers: [1] } });
  await call(quiz, { version: a.version, state: { answers: [1, 2] } });
  await assert.rejects(call(quiz, { version: a.version, state: {} }), { status: 409 });
  await assert.rejects(call(quiz, { version: "", state: {}, account: "other" }), { status: 409 });
  assert.equal((await call(quiz, null, { ...delegate, id: "b" })).state, null);
  assert.deepEqual((await call(quiz)).state.answers, [1, 2]);
});
