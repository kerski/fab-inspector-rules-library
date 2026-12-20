import { createCatalog, createRuleset, itemTypes, matchCollection, ruleKey, rulesetURL } from "./catalog.js";

const searchLimit = 100;

export function fileName(name, fallback) {
  const slug = String(name).trim().toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
  return `${slug || fallback}.json`;
}

function findSet(rulesets, path) {
  const set = rulesets.find(entry => entry.path === path);
  if (!set) throw new Error(`Unknown ruleset path "${path}". Use search_rulesets to find valid paths.`);
  return set;
}

function ruleKeys(rulesets, refs) {
  if (!Array.isArray(refs) || !refs.length) throw new Error("Provide at least one rule reference from search_rules.");
  return new Set(refs.map(ref => {
    const set = findSet(rulesets, ref?.ruleset);
    if (!Number.isInteger(ref.index) || !set.rules[ref.index]) {
      throw new Error(`Ruleset "${set.path}" has no rule at index ${ref.index}.`);
    }
    return ruleKey(set.path, ref.index);
  }));
}

function rulesetPaths(rulesets, paths) {
  if (!Array.isArray(paths) || !paths.length) throw new Error("Provide at least one ruleset path from search_rulesets.");
  return new Set(paths.map(path => findSet(rulesets, path).path));
}

function urlMode(mode = "head") {
  if (mode !== "head" && mode !== "commit") throw new Error('URL mode must be "head" or "commit".');
  return mode;
}

function limited(entries, limit = 25) {
  const count = Math.min(Math.max(Number.isInteger(limit) ? limit : 25, 1), searchLimit);
  return { total: entries.length, returned: Math.min(count, entries.length), entries: entries.slice(0, count) };
}

export function createTools(api) {
  const rulesets = api.rulesets();
  const types = [...new Set(rulesets.flatMap(set => set.rules.flatMap(itemTypes)))].sort();
  const paths = rulesets.map(set => set.path);
  const choice = (values, description) => values.length ? { type: "string", enum: values, description } : { type: "string", description };
  const pathSchema = choice(paths, "Ruleset path as returned by search_rulesets.");
  const filters = {
    query: { type: "string", description: "Free text matched against names, IDs, descriptions and rule JSON." },
    itemType: choice(types, "Fabric item type the rule inspects."),
    tags: { type: "string", description: "Partial tag text." },
  };
  const ruleRefs = {
    type: "array",
    minItems: 1,
    description: "Rule references exactly as returned in the ref field of search_rules.",
    items: {
      type: "object",
      properties: { ruleset: pathSchema, index: { type: "integer", minimum: 0, description: "Position of the rule in its ruleset file." } },
      required: ["ruleset", "index"],
    },
  };
  const rulesetList = { type: "array", minItems: 1, items: pathSchema };
  const name = description => ({ type: "string", description });
  const mode = { type: "string", enum: ["head", "commit"], description: "head follows future commits on the main branch; commit pins the build commit." };
  const exportRules = ({ rules, name: setName }) => {
    const ruleset = createRuleset(rulesets, ruleKeys(rulesets, rules), setName ?? "");
    return { filename: fileName(ruleset.name, "fab-inspector-ruleset"), ruleset };
  };
  const exportCatalog = ({ rulesets: selected, name: catalogName, urlMode: chosen }) => {
    const catalog = createCatalog(rulesets, rulesetPaths(rulesets, selected), api.source(), urlMode(chosen), catalogName ?? "");
    return { filename: fileName(catalog.name, "fab-inspector-catalog"), catalog };
  };
  const readOnly = { readOnlyHint: true };
  const changesPage = { readOnlyHint: false };

  return [
    {
      name: "search_rules",
      description: "Find individual Fab Inspector rules for Microsoft Fabric. Use the returned refs with export_rules to get a ruleset file to save locally, or download_rules to save it through the browser.",
      inputSchema: { type: "object", properties: { ...filters, ruleset: pathSchema, limit: { type: "integer", minimum: 1, maximum: searchLimit } } },
      annotations: readOnly,
      execute({ query = "", itemType = "", tags = "", ruleset = "", limit } = {}) {
        const { rules } = matchCollection(rulesets, { query, type: itemType, tags, ruleset });
        const result = limited(rules.sort((a, b) => a.name.localeCompare(b.name)), limit);
        return {
          total: result.total,
          returned: result.returned,
          rules: result.entries.map(({ set, rule, index, name: label }) => ({
            ref: { ruleset: set.path, index },
            id: rule.id ?? null,
            name: label,
            description: rule.description ?? null,
            itemTypes: itemTypes(rule),
            tags: Array.isArray(rule.tags) ? rule.tags : [],
            disabled: rule.disabled === true,
            rulesetName: set.name,
          })),
        };
      },
    },
    {
      name: "search_rulesets",
      description: "Find whole Fab Inspector rulesets. Use get_ruleset to read one, download_ruleset to save it locally, or export_catalog to reference several.",
      inputSchema: { type: "object", properties: { ...filters, limit: { type: "integer", minimum: 1, maximum: searchLimit } } },
      annotations: readOnly,
      execute({ query = "", itemType = "", tags = "", limit } = {}) {
        const { rulesets: matches } = matchCollection(rulesets, { query, type: itemType, tags });
        const result = limited(matches.sort((a, b) => a.name.localeCompare(b.name)), limit);
        return {
          total: result.total,
          returned: result.returned,
          rulesets: result.entries.map(({ set }) => ({
            path: set.path,
            name: set.name,
            description: set.description ?? null,
            ruleCount: set.rules.length,
            itemTypes: [...new Set(set.rules.flatMap(itemTypes))].sort(),
          })),
        };
      },
    },
    {
      name: "get_ruleset",
      description: "Get a complete ruleset file, including disabled rules and metadata, plus raw GitHub URLs for it. Save content to filename to add it to a local project.",
      inputSchema: { type: "object", properties: { path: pathSchema }, required: ["path"] },
      annotations: readOnly,
      async execute({ path }) {
        const set = findSet(rulesets, path);
        return {
          filename: set.path.split("/").at(-1),
          content: await api.readRuleset(set),
          urls: { head: rulesetURL(set, api.source(), "head"), commit: rulesetURL(set, api.source(), "commit") },
        };
      },
    },
    {
      name: "export_rules",
      description: "Combine selected rules into one Fab Inspector ruleset. Write the returned ruleset as JSON to filename in the user's project to use it locally with Fab Inspector.",
      inputSchema: { type: "object", properties: { rules: ruleRefs, name: name("Ruleset name.") }, required: ["rules"] },
      annotations: readOnly,
      execute: exportRules,
    },
    {
      name: "export_catalog",
      description: "Create a Fab Inspector catalog that references whole rulesets by URL. Write the returned catalog as JSON to filename to use it locally.",
      inputSchema: { type: "object", properties: { rulesets: rulesetList, name: name("Catalog name."), urlMode: mode }, required: ["rulesets"] },
      annotations: readOnly,
      execute: exportCatalog,
    },
    {
      name: "download_rules",
      description: "Combine selected rules into one ruleset and save it to the user's computer as a browser download.",
      inputSchema: { type: "object", properties: { rules: ruleRefs, name: name("Ruleset name.") }, required: ["rules"] },
      annotations: changesPage,
      execute(input) {
        const { filename, ruleset } = exportRules(input);
        api.download(ruleset, filename);
        return `Downloaded ${ruleset.rules.length} rule${ruleset.rules.length === 1 ? "" : "s"} as ${filename}.`;
      },
    },
    {
      name: "download_ruleset",
      description: "Save an original ruleset file to the user's computer as a browser download.",
      inputSchema: { type: "object", properties: { path: pathSchema }, required: ["path"] },
      annotations: changesPage,
      execute({ path }) {
        const set = findSet(rulesets, path);
        api.downloadFile(set);
        return `Downloaded ${set.path.split("/").at(-1)}.`;
      },
    },
    {
      name: "download_catalog",
      description: "Create a catalog referencing whole rulesets and save it to the user's computer as a browser download.",
      inputSchema: { type: "object", properties: { rulesets: rulesetList, name: name("Catalog name."), urlMode: mode }, required: ["rulesets"] },
      annotations: changesPage,
      execute(input) {
        const { filename, catalog } = exportCatalog(input);
        api.download(catalog, filename);
        return `Downloaded catalog of ${catalog.ruleSets.length} ruleset${catalog.ruleSets.length === 1 ? "" : "s"} as ${filename}.`;
      },
    },
    {
      name: "show_in_library",
      description: "Update the library page so the user sees matching rules or rulesets. Omitted filters are cleared.",
      inputSchema: { type: "object", properties: { ...filters, ruleset: pathSchema, view: { type: "string", enum: ["rules", "rulesets"] } } },
      annotations: changesPage,
      execute({ query = "", itemType = "", tags = "", ruleset = "", view = "rules" } = {}) {
        if (ruleset) findSet(rulesets, ruleset);
        if (itemType && !types.includes(itemType)) throw new Error(`Unknown item type "${itemType}".`);
        if (view !== "rules" && view !== "rulesets") throw new Error('View must be "rules" or "rulesets".');
        return api.show({ query, itemType, tags, ruleset, view });
      },
    },
    {
      name: "select_in_library",
      description: "Change the page's rule or ruleset selection so the user can review it and download it with the page buttons.",
      inputSchema: {
        type: "object",
        properties: {
          rules: ruleRefs,
          rulesets: rulesetList,
          mode: { type: "string", enum: ["add", "remove", "replace"], description: "Defaults to add." },
        },
      },
      annotations: changesPage,
      execute({ rules, rulesets: sets, mode: action = "add" } = {}) {
        if (!["add", "remove", "replace"].includes(action)) throw new Error('Mode must be "add", "remove" or "replace".');
        if (!rules && !sets) throw new Error("Provide rules, rulesets, or both.");
        const changes = {};
        if (rules) changes.rules = ruleKeys(rulesets, rules);
        if (sets) changes.rulesets = rulesetPaths(rulesets, sets);
        return api.select(changes, action);
      },
    },
  ];
}

export async function registerTools(context, tools, signal) {
  if (typeof context?.registerTool !== "function") return 0;
  let count = 0;
  for (const tool of tools) {
    try {
      await context.registerTool(tool, { signal });
      count++;
    } catch (error) {
      console.warn(`WebMCP tool ${tool.name} was not registered:`, error);
    }
  }
  return count;
}
