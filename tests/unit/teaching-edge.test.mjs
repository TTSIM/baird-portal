import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, createHmac } from "node:crypto";
import { setEnvironmentContext, getStore } from "@netlify/blobs";
import portalAuth from "../../netlify/edge-functions/portal-auth.ts";
import files from "../../data/teaching-materials.json" with { type: "json" };

test("direct and range requests require a current grant at the edge", async t => {
  const secret = randomBytes(32).toString("hex");
  globalThis.Netlify = { env: new Map([["SESSION_SECRET", secret]]) };
  setEnvironmentContext({ siteID: "test", token: "local-only" });
  const user = {
    id: "test", googleSub: "test", active: true, profileCompletedAt: "2026-03-01",
    role: "delegate", grants: []
  };
  const claims = { userId: user.id, googleSub: user.googleSub, expiresAt: Math.floor(Date.now() / 1000) + 60 };
  const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
  const cookie = "baird_session=" + payload + "." + createHmac("sha256", secret).update(payload).digest("base64url");
  let reads = 0;
  const row = files[0];
  t.mock.method(Object.getPrototypeOf(getStore("local")), "get", async key => {
    if (key === "records/test") return user;
    assert.equal(key, "v1/" + row.hash + "/0");
    reads++;
    return new ArrayBuffer(Math.min(row.bytes, 3 * 1024 * 1024));
  });
  const request = (headers = {}) => portalAuth(new Request("https://portal.test/" + row.file, { headers }), {});
  assert.equal((await request()).status, 302);
  assert.equal((await request({ cookie })).status, 403);
  assert.equal(reads, 0);
  user.grants = [row.moduleId];
  const range = "bytes=0-15";
  const response = await request({ cookie, range });
  assert.equal(response.status, 206);
  assert.equal((await response.arrayBuffer()).byteLength, 16);
  user.grants = [];
  assert.equal((await request({ cookie, range })).status, 403);
  user.active = false;
  assert.equal((await request({ cookie, range })).status, 302);
  assert.equal(reads, 1);
});
