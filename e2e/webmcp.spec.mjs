import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";

// Chromium in CI has no WebMCP agent, so record the tools the page registers.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.__tools = {};
    document.modelContext = { registerTool: tool => { window.__tools[tool.name] = tool; } };
  });
  await page.goto("/");
  await page.waitForFunction(() => window.__tools?.download_rules);
});

test("agent finds rules and downloads them as a local ruleset file", async ({ page }, testInfo) => {
  const download = page.waitForEvent("download");
  const found = await page.evaluate(async () => {
    const result = await window.__tools.search_rules.execute({ query: "workspace", limit: 2 });
    await window.__tools.download_rules.execute({ rules: result.rules.map(rule => rule.ref), name: "My Rules" });
    return result;
  });
  expect(found.returned).toBe(2);

  const file = await download;
  expect(file.suggestedFilename()).toBe("my-rules.json");
  const target = testInfo.outputPath("my-rules.json");
  await file.saveAs(target);
  const ruleset = JSON.parse(await readFile(target, "utf8"));
  expect(ruleset.name).toBe("My Rules");
  expect(ruleset.rules.map(rule => rule.id).sort()).toEqual(found.rules.map(rule => rule.id).sort());
});

test("agent can show and select rules for the user to review", async ({ page }) => {
  const rule = await page.evaluate(async () => {
    const result = await window.__tools.search_rules.execute({ query: "workspace", limit: 1 });
    await window.__tools.show_in_library.execute({ query: "workspace", view: "rules" });
    await window.__tools.select_in_library.execute({ rules: [result.rules[0].ref] });
    return result.rules[0];
  });
  expect(rule.ref.ruleset).toBeTruthy();
  await expect(page.locator("#search")).toHaveValue("workspace");
  await expect(page.locator("#rules-view")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#rule-selection-summary")).toHaveText("1 rule selected");
  await expect(page.locator("#download-ruleset")).toBeEnabled();
});

test("agent gets an original ruleset file to write into a project", async ({ page }) => {
  const ruleset = await page.evaluate(async () => {
    const [first] = (await window.__tools.search_rulesets.execute({ limit: 1 })).rulesets;
    return window.__tools.get_ruleset.execute({ path: first.path });
  });
  expect(ruleset.filename).toMatch(/\.json$/i);
  expect(Array.isArray(ruleset.content.rules)).toBe(true);
  expect(ruleset.urls.commit).toMatch(/^https:\/\/raw\.githubusercontent\.com\/.+\/[a-f0-9]{40}\/rulesets\//);
});
