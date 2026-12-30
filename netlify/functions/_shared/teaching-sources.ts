import { createHash } from "node:crypto";
import { getStore } from "@netlify/blobs";
import resources from "../../../data/teaching-materials.json" with { type: "json" };
import { courseCatalog } from "./course-catalog.js";
import type { Source } from "./sync-library.js";

const digest = (text: string | Buffer) => createHash("sha256").update(text).digest("hex");

// Fetch the entire approved manifest before touching the live vector store.
// A missing or obsolete transcript must never cause a partial replacement.
export async function teachingSources(
  read = (key: string) => getStore("baird-teaching").get(key, { type: "text" })
): Promise<Source[]> {
  const sources: Source[] = [];
  for (let i = 0; i < resources.length; i += 8) {
    const batch = await Promise.all(resources.slice(i, i + 8).map(async row => {
      const module = courseCatalog.modules.find(m => m.id === row.moduleId && m.courseId === row.courseId);
      const lecture = module?.days?.[row.day - 1]?.lectures[row.lecture - 1];
      if (!module || !lecture) throw new Error("Invalid teaching placement");
      const text = await read("text/" + row.textHash);
      if (!text || digest(text) !== row.textHash) throw new Error("Missing or changed teaching text");
      const title = row.label + (row.older ? " · October 2025" : "");
      const type = row.duration ? "Video transcript" : row.type;
      const buffer = Buffer.from([title, module.title, lecture.title, type, row.summary, "", text].join("\n"));
      return {
        filename: row.file.split("/").pop() + ".txt", buffer,
        attributes: {
          managed_by: "ask_dr_hassan", scope: "module", course_id: row.courseId,
          module_id: row.moduleId, source_visibility: "course_material",
          source_href: "/" + row.file, source_path: row.file, source_type: type,
          source_title: title, content_sha256: digest(buffer)
        }
      };
    }));
    sources.push(...batch);
  }
  return sources;
}
