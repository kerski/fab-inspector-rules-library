export function rulesetURL(set, source, mode) {
  const ref = mode === "commit" ? source.commitSha : source.headRef;
  const path = ["rulesets", ...set.path.split("/")].map(encodeURIComponent).join("/");
  return `https://raw.githubusercontent.com/${source.repository}/${encodeURIComponent(ref)}/${path}`;
}

export function createCatalog(rulesets, selected, source, mode, name) {
  return {
    name: name.trim() || "Fab Inspector Rules Catalog",
    ruleSets: rulesets.filter(set => selected.has(set.path)).map(set => ({
      name: set.name,
      type: "url",
      path: rulesetURL(set, source, mode),
    })),
  };
}

export function ruleKey(path, index) {
  return JSON.stringify([path, index]);
}

export function createRuleset(rulesets, selected, name) {
  return {
    name: name.trim() || "Fab Inspector Ruleset",
    rules: rulesets.flatMap(set => set.rules.filter((rule, index) => selected.has(ruleKey(set.path, index)))),
  };
}

export function ruleName(rule, index) {
  return typeof rule.name === "string" && rule.name ? rule.name
    : typeof rule.id === "string" && rule.id ? rule.id : `Rule ${index + 1}`;
}

export function itemTypes(rule) {
  const values = Array.isArray(rule.itemType) ? rule.itemType : [rule.itemType];
  return values.filter(value => typeof value === "string" && value);
}

export function matchCollection(collection, { query = "", type = "", ruleset = "", tags = "" } = {}) {
  query = query.trim().toLocaleLowerCase();
  const tagQuery = tags.trim().toLocaleLowerCase();
  const matchesRule = rule => (!type || itemTypes(rule).includes(type))
    && (!tagQuery || Array.isArray(rule.tags)
      && rule.tags.some(tag => typeof tag === "string" && tag.toLocaleLowerCase().includes(tagQuery)));
  const matchesSearch = value => JSON.stringify(value).toLocaleLowerCase().includes(query);
  const rules = [];
  const rulesets = [];
  for (const set of collection) {
    if (ruleset && set.path !== ruleset) continue;
    if ((!type && !tagQuery || set.rules.some(matchesRule)) && matchesSearch(set)) {
      rulesets.push({ set, name: set.name });
    }
    set.rules.forEach((rule, index) => {
      if (matchesRule(rule) && matchesSearch([rule, set.name, set.description, set.path])) {
        rules.push({ set, rule, index, name: ruleName(rule, index) });
      }
    });
  }
  return { rules, rulesets };
}
