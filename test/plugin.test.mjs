// The Claude Code / Codex plugin in plugins/connectorvet: marketplace entries point at it, names agree,
// every path it names exists, the MCP server is the public https one, and the skill has its frontmatter.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const json = p => JSON.parse(fs.readFileSync(path.join(ROOT, p), "utf8"));
const PLUGIN = "plugins/connectorvet";

test("Claude Code marketplace lists the plugin by the manifest's name", () => {
  const m = json(".claude-plugin/marketplace.json");
  assert.equal(m.name, "connectorvet");
  assert.ok(m.owner && m.owner.name);
  const e = m.plugins.find(p => p.name === "connectorvet");
  assert.ok(e, "entry");
  assert.equal(e.source, "./" + PLUGIN);
  assert.equal(json(`${PLUGIN}/.claude-plugin/plugin.json`).name, e.name);
});

test("Codex marketplace points at the same folder on main", () => {
  const e = json(".agents/plugins/marketplace.json").plugins[0];
  assert.equal(e.name, "connectorvet");
  assert.equal(e.source.path, "./" + PLUGIN);
  assert.equal(e.source.url, "https://github.com/connectorvet/mcp-check.git");
  assert.ok(e.policy && e.category);
  assert.equal(json(`${PLUGIN}/.codex-plugin/plugin.json`).name, e.name);
});

test("manifests name only files that exist, and agree on the version", () => {
  const c = json(`${PLUGIN}/.claude-plugin/plugin.json`), x = json(`${PLUGIN}/.codex-plugin/plugin.json`);
  assert.equal(c.version, x.version);
  for (const p of [c.icon, x.skills, x.mcpServers, x.interface.logo]) assert.ok(fs.existsSync(path.join(ROOT, PLUGIN, p)), p);
  for (const k of ["homepage", "documentationUrl", "supportUrl", "privacyPolicyUrl", "termsOfServiceUrl"]) assert.match(c[k], /^https:\/\/connectorvet\.ai\//, k);
});

test("the plugin's MCP server is connectorvet's public endpoint, no keys or headers", () => {
  const s = json(`${PLUGIN}/.mcp.json`).mcpServers.connectorvet;
  assert.deepEqual(s, { type: "http", url: "https://connectorvet.ai/mcp" });
});

test("skill frontmatter: name matches its folder, description says when to use it", () => {
  const dir = path.join(ROOT, PLUGIN, "skills");
  const names = fs.readdirSync(dir);
  assert.ok(names.length >= 1);
  for (const n of names) {
    const md = fs.readFileSync(path.join(dir, n, "SKILL.md"), "utf8");
    const fm = /^---\n([\s\S]*?)\n---\n/.exec(md);
    assert.ok(fm, `${n}: frontmatter`);
    assert.match(fm[1], new RegExp(`^name: ${n}$`, "m"));
    const d = /^description: (.+)$/m.exec(fm[1]);
    assert.ok(d && d[1].length > 40 && d[1].length <= 1024, `${n}: description`);
    assert.match(d[1], /\bUse when\b/);
    // Copy rules: agents, not assistants (the API field `assistants` keeps its name); no em dashes; no workers.dev hosts.
    assert.doesNotMatch(md.replace(/`assistants`/g, ""), /assistants?\b|\u2014|workers\.dev/i);
  }
});

// GitHub's MCP registry shows this README for ai.connectorvet/check, so it has to describe the server, not only the Action.
test("README explains the MCP server before the Action: what it does, how to set it up, how to use it", () => {
  const md = fs.readFileSync(path.join(ROOT, "README.md"), "utf8");
  const start = md.indexOf("\n## MCP server\n"), end = md.indexOf("\n## GitHub Action\n");
  assert.ok(start > 0 && end > start, "MCP server section comes first");
  const s = md.slice(start, end);
  for (const h of ["What it does", "Set it up", "Use it"]) assert.ok(s.includes(`\n### ${h}\n`), h);
  assert.ok(s.includes("ai.connectorvet/check") && s.includes("`check_connector`"));
  const cfg = JSON.parse(/```json\n([\s\S]*?)\n```/.exec(s)[1]);
  assert.deepEqual(cfg, { servers: { connectorvet: { type: "http", url: "https://mcp.connectorvet.ai/mcp" } } });
  const link = new URL(/\((https:\/\/vscode\.dev\/redirect\/mcp\/install[^)]*)\)/.exec(s)[1]);
  assert.equal(link.searchParams.get("name"), "connectorvet");
  assert.deepEqual(JSON.parse(link.searchParams.get("config")), cfg.servers.connectorvet);
  const heads = new Set([...md.matchAll(/^#{2,3} (.+)$/gm)].map(m => m[1].toLowerCase().replace(/[^\w\- ]/g, "").replace(/ /g, "-")));
  for (const m of md.matchAll(/\]\(#([^)]+)\)/g)) assert.ok(heads.has(m[1]), `#${m[1]}`);
  assert.doesNotMatch(md, /\u2014/);
});
