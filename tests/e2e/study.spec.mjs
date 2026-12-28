import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
const data = async name => JSON.parse(await readFile(new URL("../../data/" + name + ".json", import.meta.url)));
const catalog = await data("course-catalog");
const revision = await data("revision");
const course = catalog.courses.find(c => c.id === revision.courseId);
const module3 = catalog.modules.find(m => m.id === "implant-module-3");
const lecture = module3.days[0].lectures[3].materials[0].file;
const quiz = "materials/quizzes/module2_day2_quiz1.html";

async function setup(context, history) {
  await context.route("**/api/progress*", route => {
    const request = route.request();
    const file = new URL(request.url()).searchParams.get("file");
    if (request.method() === "POST") history[file] = request.postDataJSON().state;
    return route.fulfill({ json: { account: "student", allowed: [lecture, quiz, revision.file],
      version: "test", state: file ? history[file] || null : history } });
  });
}

test("course search, progress, revision and restored slide on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const history = { [lecture]: { n: 30, seen: [0, 3], at: 3, when: 10 } };
  await setup(page.context(), history);
  await page.route("**/api/me", route => route.fulfill({ json: {
    user: { id: "student", name: "Test", role: "delegate", profileComplete: true },
    portal: { ...catalog, stats: { enrolledCourses: 1, materials: 8, yearsRunning: 18 }, courses: [{ ...course, enrolled: true, availableItems: 1, totalItems: 9, revision }],
      modules: [module3] }, features: {}
  }}));
  await page.goto("/baird_implant_portal.html?course=" + course.id);
  await expect(page.locator(".study-resume")).toContainText("Resume at slide 4");
  await expect(page.getByText("Revision and Mock Exams")).toBeVisible();
  await page.getByRole("searchbox").filter({ visible: true }).fill("advanced flap");
  await expect(page.locator(".lecture-card:visible")).toHaveCount(1);
  await expect(page.locator(".study-progress")).toContainText("2 of 30");
  await page.goto("/" + lecture);
  await expect(page.locator("#baird-nav #ct")).toContainText("4 /");
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => history[lecture].at).toBe(4);
  expect(history[lecture].seen).toEqual([0, 3, 4]);
});

test("mock paper resumes on another device with flags, answers and locked citations", async ({ page, browser }) => {
  const history = {};
  await setup(page.context(), history);
  await page.goto("/" + revision.file);
  await page.locator("#flag").click();
  await page.locator("[onclick^=pick]").first().click();
  await page.locator("#reveal").click();
  await expect(page.locator("#verdict")).toBeVisible();
  await expect(page.getByText(/Locked · M7/).first()).toBeVisible();
  await expect(page.locator("#save")).toHaveText("Progress saved");
  const phone = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await setup(phone.context(), history);
  await phone.goto("/" + revision.file);
  await expect(phone.locator("#verdict")).toBeVisible();
  expect(await phone.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  await expect(phone.locator("#flag")).toHaveAttribute("aria-pressed", "true");
  await phone.close();
});

test("embedded quiz restores both shuffle and a selection before submission", async ({ page }) => {
  const history = {};
  await setup(page.context(), history);
  await page.goto("/" + quiz);
  const frame = page.frameLocator("iframe");
  await frame.locator(".btn-primary").first().click();
  const answers = frame.locator('[onclick^="selectOpt"]');
  await answers.nth(1).click();
  const order = await answers.allTextContents();
  await expect.poll(() => history[quiz]?.actions.length).toBe(2);
  await page.reload();
  await expect(answers).toHaveText(order);
  await expect(frame.locator('[onclick="submitQ()"]')).toBeEnabled();
});

test("failed saves remain retryable and missed-question practice preserves the first attempt", async ({ page }) => {
  const history = {};
  await setup(page.context(), history);
  let fail = true;
  await page.route("**/api/progress*", route => {
    if (fail && route.request().method() === "POST") {
      fail = false;
      return route.fulfill({ status: 503 });
    }
    return route.fallback();
  });
  await page.goto("/" + revision.file);
  await page.locator("[onclick^=pick]").first().click();
  await page.getByRole("button", {name: "Progress not saved · Retry"}).click();
  await expect(page.locator("#save")).toHaveText("Progress saved");
  await page.locator("#reveal").click();
  await expect(page.locator("#verdict")).toBeVisible();
  page.once("dialog", dialog => dialog.accept());
  await page.locator("#retry").click();
  await expect(page.locator("#reveal")).toBeVisible();
  await expect.poll(() => !!history[revision.file].full).toBe(true);
  await page.getByText("Practice · Return to full attempt").click();
  await expect(page.locator("#verdict")).toBeVisible();
  expect(history[revision.file].full).toBeUndefined();
});
