// Runs index.js against a local mock of the check API: no network, no GitHub calls.
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const ACTION = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "index.js");
const URL_ = "https://example.test/mcp";
const step = (status = "pass") => ({ id: "reach", name: "Reach", status, detail: "answered", fix: status === "pass" ? "" : "Fix it" });
const client = (id, name, verdict) => ({ id, name, verdict });
const healthy = {
  ok: true, target: URL_, verdict: "healthy", report_id: "abc123", steps: [step()],
  clients: [client("claude", "Claude", "healthy"), client("chatgpt", "ChatGPT", "healthy"), client("copilot", "GitHub Copilot", "healthy"), client("gemini", "Gemini", "healthy")],
};
const geminiBroken = { ...healthy, clients: healthy.clients.map(c => c.id === "gemini" ? { ...c, verdict: "broken" } : c) };

async function run(answer, inputs = {}, extraEnv = {}) {
  const posted = [], seen = [];
  // One server plays both the check API (/api/check) and the GitHub API (everything else).
  const server = http.createServer((req, res) => {
    let data = "";
    req.on("data", c => { data += c; });
    req.on("end", () => {
      res.writeHead(200, { "content-type": "application/json" });
      if (req.url.startsWith("/api/check")) { seen.push(req.headers); return res.end(JSON.stringify(answer)); }
      if (req.method === "POST") posted.push(JSON.parse(data));
      res.end(req.method === "GET" ? "[]" : "{}");
    });
  });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  const api = `http://127.0.0.1:${server.address().port}/`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cv-action-"));
  const files = { GITHUB_OUTPUT: path.join(dir, "out"), GITHUB_STEP_SUMMARY: path.join(dir, "summary") };
  for (const f of Object.values(files)) fs.writeFileSync(f, "");
  const env = { PATH: process.env.PATH, ...files, INPUT_URL: URL_, INPUT_API: api, INPUT_COMMENT: "never", INPUT_RETRIES: "0" };
  for (const [k, v] of Object.entries(inputs)) env[`INPUT_${k.toUpperCase()}`] = v;
  for (const [k, v] of Object.entries(extraEnv)) env[k] = v === "$API" ? api : v;
  const code = await new Promise(r => { const p = spawn(process.execPath, [ACTION], { env, stdio: "ignore" }); p.on("exit", r); });
  server.close();
  const outputs = {};
  const raw = fs.readFileSync(files.GITHUB_OUTPUT, "utf8");
  for (const m of raw.matchAll(/^([\w-]+)<<(CV_\w+)\n([\s\S]*?)\n\2$/gm)) outputs[m[1]] = m[3];
  return { code, outputs, posted, seen, summary: fs.readFileSync(files.GITHUB_STEP_SUMMARY, "utf8"), api: api.replace(/\/$/, "") };
}

test("healthy: badge-markdown output, report-url, and the badge offer in the summary", async () => {
  const { code, outputs, summary, api } = await run(healthy);
  const enc = encodeURIComponent(URL_);
  const badge = `[![connectorvet](${api}/badge.svg?url=${enc})](${api}/latest?url=${enc})`;
  assert.equal(code, 0);
  assert.equal(outputs["badge-markdown"], badge);
  assert.equal(outputs["report-url"], "https://connectorvet.ai/r/abc123");
  assert.equal(outputs.verdict, "healthy");
  assert.match(summary, /Add this badge to your README:/);
  assert.ok(summary.includes("```md\n" + badge + "\n```"));
  assert.match(summary, /by \[connectorvet\]\(https:\/\/connectorvet\.ai\)/);
});

test("the summary links the report with ref=gh-action and says how to hear about a break between deploys", async () => {
  const { summary, outputs } = await run(geminiBroken);
  assert.equal(outputs["report-url"], "https://connectorvet.ai/r/abc123", "the output stays the plain report URL");
  assert.match(summary, /\[Shareable report\]\(https:\/\/connectorvet\.ai\/r\/abc123\?ref=gh-action\)/);
  assert.match(summary, /This check runs when your workflow runs\. To hear when the server breaks between deploys, the \[report\]\(https:\/\/connectorvet\.ai\/r\/abc123\?ref=gh-action\) offers a free email alert or the Solo plan, \$9\/month\./);
  assert.doesNotMatch(summary, /Builder pass|—/);
});

test("one agent can't connect: no badge offer, output still set, job fails", async () => {
  const { code, outputs, summary } = await run(geminiBroken);
  assert.equal(code, 1);
  assert.ok(outputs["badge-markdown"].startsWith("[![connectorvet]("));
  assert.equal(outputs["gemini-verdict"], "broken");
  assert.doesNotMatch(summary, /Add this badge/);
});

test("existing outputs keep their names and defaults", async () => {
  const { outputs } = await run(healthy);
  for (const k of ["verdict", "claude-verdict", "chatgpt-verdict", "copilot-verdict", "gemini-verdict", "assistants", "report-url", "fix-prompt", "readiness-grade", "readiness-score"]) assert.ok(k in outputs, k);
});

test("action.yml declares every output index.js sets", () => {
  const yml = fs.readFileSync(path.join(path.dirname(ACTION), "action.yml"), "utf8");
  const js = fs.readFileSync(ACTION, "utf8");
  const set = new Set([...js.matchAll(/out\("([\w-]+)"/g)].map(m => m[1]));
  for (const id of ["claude", "chatgpt", "copilot", "gemini"]) set.add(`${id}-verdict`);
  for (const k of set) assert.match(yml, new RegExp(`^  ${k}:`, "m"), k);
});

const prEnv = { GITHUB_API_URL: "$API", GITHUB_REPOSITORY: "acme/server", "INPUT_GITHUB-TOKEN": "t" };

test("pull request comment offers the badge when every agent connects, keeps the footer", async () => {
  const { posted, outputs } = await run(healthy, { comment: "always", "pr-number": "7" }, prEnv);
  assert.equal(posted.length, 1);
  assert.ok(posted[0].body.includes("Add this badge to your README:\n\n```md\n" + outputs["badge-markdown"] + "\n```"));
  assert.match(posted[0].body, /by \[connectorvet\]\(https:\/\/connectorvet\.ai\)/);
});

test("pull request comment has no badge offer when an agent can't connect", async () => {
  const { posted } = await run(geminiBroken, { comment: "always", "pr-number": "7" }, prEnv);
  assert.equal(posted.length, 1);
  assert.doesNotMatch(posted[0].body, /Add this badge/);
});

test("CONNECTORVET_TEST marks the check request as test traffic; unset, it doesn't", async () => {
  const a = await run(healthy, {}, { CONNECTORVET_TEST: "1" });
  assert.equal(a.seen[0]["x-connectorvet-test"], "1");
  const b = await run(healthy);
  assert.equal(b.seen[0]["x-connectorvet-test"], undefined);
});

test("every agent broken: the headline says no agent can connect, not only Claude", async () => {
  const all = { ...healthy, verdict: "broken", steps: [step("fail")], clients: healthy.clients.map(c => ({ ...c, verdict: "broken" })) };
  const { code, summary } = await run(all);
  assert.equal(code, 1);
  assert.match(summary, /No agent can connect/);
  assert.doesNotMatch(summary, /Claude can't connect/);
});

test("an ungraded result doesn't repeat the grade sentence", async () => {
  const r = { ...healthy, verdict: "broken", steps: [step("fail")], clients: healthy.clients.map(c => ({ ...c, verdict: "broken" })), readiness: { state: "signin", text: "Agent-readiness grade: needs sign-in. This server lists its tools only after sign-in." } };
  const { summary } = await run(r);
  assert.match(summary, /\*\*Agent-readiness grade:\*\* sign-in needed\. This server lists its tools only after sign-in\./);
  assert.equal((summary.match(/Agent-readiness grade/g) || []).length, 1);
});

test("no file in this public repo names an account workers.dev address (example.workers.dev placeholders are fine)", () => {
  const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
  const bad = [];
  const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.name === ".git" || e.name === "node_modules") continue; const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else if (/[a-z0-9-]+\.(?!example\.)[a-z0-9-]+\.workers\.dev\b/i.test(fs.readFileSync(f, "utf8"))) bad.push(path.relative(root, f)); } };
  walk(root);
  assert.deepEqual(bad, [], "use a connectorvet.ai hostname instead");
});

test("pull request comment: tagged report link and the between-deploys line, no Builder pitch", async () => {
  const { posted } = await run(geminiBroken, { comment: "always", "pr-number": "7" }, prEnv);
  assert.equal(posted.length, 1);
  assert.match(posted[0].body, /\[Full report\]\(https:\/\/connectorvet\.ai\/r\/abc123\?ref=gh-action\)/);
  assert.match(posted[0].body, /To hear when the server breaks between deploys, the \[report\]\(https:\/\/connectorvet\.ai\/r\/abc123\?ref=gh-action\) offers a free email alert or the Solo plan, \$9\/month\./);
  assert.doesNotMatch(posted[0].body, /Builder pass/);
});
