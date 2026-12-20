import { test } from "node:test";
import assert from "node:assert/strict";
import { createTools, registerTools } from "../web/webmcp.js";

const source = { repository: "owner/repo", headRef: "main", commitSha: "a".repeat(40) };
const rulesets = [
  { path: "fabric/reports.json", name: "Report checks", rules: [
    { id: "PAGES", name: "Page count", itemType: "Report", tags: ["usability"], extra: { kept: true } },
    { id: "THEME", name: "Theme", itemType: "Report", disabled: true },
  ] },
  { path: "lakehouse.json", name: "Lakehouse checks", rules: [{ id: "SHORTCUT", itemType: ["Lakehouse"], tags: ["storage"] }] },
];

function tools(overrides = {}) {
  const calls = [];
  const api = {
    rulesets: () => rulesets,
    source: () => source,
    readRuleset: async set => ({ original: set.path }),
    download: (data, filename) => calls.push(["download", data, filename]),
    downloadFile: set => calls.push(["file", set.path]),
    ...overrides,
  };
  return { calls, tool: name => createTools(api).find(entry => entry.name === name) };
}

test("agents can find rules and export them as a ruleset file to save locally", () => {
  const { tool } = tools();
  const found = tool("search_rules").execute({ itemType: "Report", tags: "USAB" });
  assert.equal(found.total, 1);
  assert.deepEqual(found.rules[0].ref, { ruleset: "fabric/reports.json", index: 0 });

  const exported = tool("export_rules").execute({
    rules: [found.rules[0].ref, { ruleset: "lakehouse.json", index: 0 }], name: " My Fabric Rules ",
  });
  assert.equal(exported.filename, "my-fabric-rules.json");
  assert.deepEqual(exported.ruleset, { name: "My Fabric Rules", rules: [rulesets[0].rules[0], rulesets[1].rules[0]] });
  assert.throws(() => tool("export_rules").execute({ rules: [{ ruleset: "lakehouse.json", index: 5 }] }), /no rule at index 5/);
  assert.throws(() => tool("export_rules").execute({ rules: [{ ruleset: "missing.json", index: 0 }] }), /Unknown ruleset path/);
});

test("ruleset and catalog tools return complete files and pinned or head URLs", async () => {
  const { tool } = tools();
  const ruleset = await tool("get_ruleset").execute({ path: "fabric/reports.json" });
  assert.equal(ruleset.filename, "reports.json");
  assert.deepEqual(ruleset.content, { original: "fabric/reports.json" });
  assert.match(ruleset.urls.commit, /\/a{40}\/rulesets\/fabric\/reports\.json$/);

  const { catalog, filename } = tool("export_catalog").execute({ rulesets: ["lakehouse.json"], urlMode: "commit" });
  assert.equal(filename, "fab-inspector-rules-catalog.json");
  assert.match(catalog.ruleSets[0].path, /\/a{40}\/rulesets\/lakehouse\.json$/);
  assert.throws(() => tool("export_catalog").execute({ rulesets: ["lakehouse.json"], urlMode: "tag" }), /URL mode/);
});

test("download tools save the same files through the browser", () => {
  const { tool, calls } = tools();
  tool("download_rules").execute({ rules: [{ ruleset: "fabric/reports.json", index: 1 }] });
  tool("download_ruleset").execute({ path: "lakehouse.json" });
  tool("download_catalog").execute({ rulesets: ["lakehouse.json"], name: "Team" });
  assert.deepEqual(calls[0], ["download", { name: "Fab Inspector Ruleset", rules: [rulesets[0].rules[1]] }, "fab-inspector-ruleset.json"]);
  assert.deepEqual(calls[1], ["file", "lakehouse.json"]);
  assert.equal(calls[2][2], "team.json");
});

test("tools register only when WebMCP is available and failures do not stop other tools", async () => {
  const { tool } = tools();
  assert.equal(await registerTools(undefined, [tool("search_rules")]), 0);
  const registered = [];
  const signal = new AbortController().signal;
  const context = { registerTool(entry, options) {
    if (entry.name === "search_rules") throw new Error("duplicate");
    registered.push([entry.name, options.signal]);
  } };
  const warn = console.warn;
  console.warn = () => {};
  try {
    assert.equal(await registerTools(context, [tool("search_rules"), tool("get_ruleset")], signal), 1);
  } finally {
    console.warn = warn;
  }
  assert.deepEqual(registered, [["get_ruleset", signal]]);
  assert.equal(tool("get_ruleset").annotations.readOnlyHint, true);
  assert.equal(tool("download_rules").annotations.readOnlyHint, false);
});
