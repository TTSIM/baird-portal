import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";

const data = async name => JSON.parse(await readFile(new URL("../../data/" + name + ".json", import.meta.url), "utf8"));
const catalog = await data("course-catalog");
const attachments = await data("teaching-materials");
const course = catalog.courses.find(c => c.id === "implant-dentistry-2026");
const modules = catalog.modules.filter(m => course.moduleIds.includes(m.id));
for (const resource of attachments) {
  const module = modules.find(m => m.id === resource.moduleId);
  const lecture = module.days[resource.day - 1].lectures[resource.lecture - 1];
  (lecture.materials ||= []).push(resource);
}
for (const width of [390, 1280]) {
  test("find PDFs and video summaries at " + width + " pixels", async ({ page }) => {
    await page.setViewportSize({ width, height: 840 });
    await page.route("**/api/me", route => route.fulfill({ json: {
      user: { id: "test", name: "Delegate", role: "delegate", profileComplete: true },
      features: { community: false },
      portal: { ...catalog, modules, stats: { materials: attachments.length },
        courses: [{ ...course, enrolled: true, availableItems: modules.length, totalItems: modules.length }] }
    }}));
    await page.route("**/api/progress", route => route.fulfill({ json: { account: "test", allowed: [], state: {} } }));
    await page.goto("/baird_implant_portal.html?course=" + course.id);
    const search = page.getByRole("searchbox");
    for (const [query, name, day] of [
      ["Denture consultation", "denture-consultation.pdf", "7-day-2"],
      ["shimstock checks", "occlusion-in-implant-dentistry.mp4", "6-day-2"],
      ["Implant size matters", "implant-size-matters.pdf", "1-day-2"]
    ]) {
      await search.fill(query);
      const link = page.locator('#implant-module-' + day + ' a[href$="/' + name + '"]');
      await expect(link).toBeVisible();
      await expect(link).toContainText(/(KB|MB)/);
      if (name === "implant-size-matters.pdf") await expect(link).toContainText("Further reading · October 2025");
      expect(await link.evaluate(node => node.getBoundingClientRect().right)).toBeLessThanOrEqual(width);
    }
    await search.fill("");
  });
}
