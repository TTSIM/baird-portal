import { expect, test } from "@playwright/test";
import { buildPortalView, courseCatalog } from "../../netlify/functions/_shared/course-catalog.ts";

const course = courseCatalog.courses.find(c => c.id === "implant-dentistry-2026");
const user = { id: "test", name: "Delegate", role: "delegate", profileComplete: true, grants: course.moduleIds };
const portal = buildPortalView(user);

for (const width of [320, 390, 1280]) {
  test("browse and search module supplements at " + width + " pixels", async ({ page }) => {
    await page.setViewportSize({ width, height: 840 });
    await page.route("**/api/me", route => route.fulfill({ json: { user, features: { community: false }, portal } }));
    await page.route("**/api/progress", route => route.fulfill({ json: { account: "test", allowed: [], state: {} } }));
    await page.goto("/baird_implant_portal.html?course=" + course.id + "#implant-module-2-materials");
    await expect(page.locator(".day-card a[href*='materials/teaching/']")).toHaveCount(0);
    await expect(page.locator(".supplements")).toHaveCount(8);
    await expect(page.locator(".supplement-link")).toHaveCount(87);
    const library = page.locator("#implant-module-2-materials");
    await expect(library).toBeVisible();
    await expect(library.locator(".supplement-heading")).toHaveText([
      "Lecture slides", "Reading material", "Guides and handouts", "Forms and templates", "Videos"
    ]);
    await expect(library.locator(".supplement-count")).toHaveText(["5 files", "11 files", "2 files", "2 files", "2 files"]);
    await expect(library.locator(".supplement-link:visible")).toHaveCount(0);
    await library.locator('[data-type="Slides"] summary').press("Enter");
    await expect(library.locator(".supplement-link:visible")).toHaveCount(5);
    const search = page.getByRole("searchbox");
    for (const [query, name, moduleId, category] of [
      ["Denture consultation", "denture-consultation.pdf", 7, "Template"],
      ["shimstock checks", "occlusion-in-implant-dentistry.mp4", 6, "Video"],
      ["Implant size matters", "implant-size-matters.pdf", 1, "Slides"]
    ]) {
      await search.fill(query);
      const group = page.locator('#implant-module-' + moduleId + '-materials [data-type="' + category + '"]');
      const link = group.locator('a[href$="/' + name + '"]');
      await expect(link).toBeVisible();
      await expect(link).toContainText(/(KB|MB)/);
      await expect(group.locator(".supplement-count")).toHaveText("1 file");
      await expect(page.locator(".supplement-link:visible")).toHaveCount(1);
      if (name === "implant-size-matters.pdf") await expect(link).toContainText("Previous cohort · October 2025");
      expect(await link.evaluate(node => node.getBoundingClientRect().right)).toBeLessThanOrEqual(width);
    }
    await search.fill("Lecture slides");
    await expect(page.locator('.supplement-group[data-type="Slides"]:visible')).toHaveCount(7);
    await expect(page.locator('.supplement-group[data-type="Slides"] a:visible')).toHaveCount(36);
    await search.fill("Previous cohort");
    await expect(page.locator(".supplement-link:visible")).toHaveCount(12);
    await expect(page.locator(".supplement-cohort:visible")).toHaveCount(12);
    await search.fill("");
    await expect(library.locator(".supplements-total")).toHaveText("22 files");
    await expect(page.locator(".supplement-link:visible")).toHaveCount(5);
    expect(await library.evaluate(node => node.scrollWidth)).toBeLessThanOrEqual(await library.evaluate(node => node.clientWidth));
  });
}
