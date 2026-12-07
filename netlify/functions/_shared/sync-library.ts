import { File as NodeFile } from "node:buffer";
import { toFile } from "openai";
import type OpenAI from "openai";
import type { VectorStoreFile } from "openai/resources/vector-stores/files";

export type Source = {
  filename: string;
  buffer: Buffer;
  attributes: Record<string, string>;
};

export async function syncLibrary(client: OpenAI, store: string, sources: Source[],
  progress: (message: string) => void | Promise<void>, includeAdditional = false) {
  const target = new Map(sources.map(source => [source.attributes.source_path, source]));
  if (!target.size || target.size !== sources.length || sources.some(({ attributes: a }) =>
    !a.source_path || !a.content_sha256 || a.managed_by !== "ask_dr_hassan" || !a.course_id ||
    !(a.scope === "module" && a.module_id && a.source_visibility === "course_material" ||
      includeAdditional && a.scope === "course" && a.source_visibility === "private_ai_only"))) {
    throw new Error("Invalid source metadata");
  }

  const files = client.vectorStores.files;
  const managed = async () => {
    const result: VectorStoreFile[] = [];
    for await (const file of files.list(store, { limit: 100 })) {
      const a = file.attributes;
      if (a?.managed_by !== "ask_dr_hassan" || !a.source_path) continue;
      if (includeAdditional || (a.scope === "module" && String(a.source_path).startsWith("materials/"))) result.push(file);
    }
    return result;
  };
  const matches = (file: VectorStoreFile, source: Source) =>
    Object.entries(source.attributes).every(([key, value]) => file.attributes?.[key] === value);
  await progress("Checking the existing search library…");
  const current = await managed();
  const pending: Source[] = [];
  let updated = 0;
  for (const source of sources) {
    const existing = current.find(f => f.status === "completed" &&
      f.attributes?.source_path === source.attributes.source_path &&
      f.attributes.content_sha256 === source.attributes.content_sha256);
    if (!existing) pending.push(source);
    else if (!matches(existing, source)) {
      await files.update(existing.id, { vector_store_id: store, attributes: source.attributes });
      updated++;
    }
  }

  // Attach each small batch before starting the next so a retry can reuse completed files.
  // Node 18 exposes File on node:buffer but the OpenAI SDK checks the global.
  if (!globalThis.File) Object.assign(globalThis, { File: NodeFile });
  for (let i = 0; i < pending.length; i += 5) {
    const group = pending.slice(i, i + 5);
    await progress(`Indexing changes · ${i} of ${pending.length} complete`);
    const uploads = await Promise.allSettled(group.map(async source => {
      const file = await client.files.create({
        purpose: "assistants", file: await toFile(source.buffer, source.filename)
      });
      return { file_id: file.id, attributes: source.attributes };
    }));
    const failed = uploads.find(u => u.status === "rejected");
    if (failed) {
      await Promise.allSettled(uploads.map(u => u.status === "fulfilled" && client.files.delete(u.value.file_id)));
      throw failed.reason;
    }
    const batch = await client.vectorStores.fileBatches.createAndPoll(store, {
      files: uploads.flatMap(u => u.status === "fulfilled" ? [u.value] : [])
    }, { pollIntervalMs: 1500, signal: AbortSignal.timeout(120000) });
    if (batch.status !== "completed" || batch.file_counts.completed !== group.length) {
      throw new Error("Incomplete indexing batch");
    }
  }

  await progress("Verifying indexed files and module access…");
  const indexed = await managed();
  const keep = new Set<string>();
  for (const source of sources) {
    const file = indexed.find(f => f.status === "completed" && matches(f, source));
    if (!file) throw new Error("Incomplete library");
    keep.add(file.id);
  }
  // Only detach superseded managed entries after verifying every replacement.
  // Files may also belong to other stores, so don't delete them account-wide.
  let removed = 0;
  for (const file of indexed) {
    if (!keep.has(file.id) && file.status !== "in_progress") {
      await files.delete(file.id, { vector_store_id: store });
      removed++;
    }
  }
  return { total: sources.length, uploaded: pending.length, updated, removed };
}
