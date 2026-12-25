// connectorvet GitHub Action: no dependencies, Node 24's fetch. Calls the free check API and writes a job summary.
const fs = require("node:fs");

const input = (name, def = "") => (process.env[`INPUT_${name.replace(/ /g, "_").toUpperCase()}`] || def).trim();
// Random heredoc delimiter, so text from the checked server can't end the value early and set other outputs.
const out = (k, v) => { if (!process.env.GITHUB_OUTPUT) return; const d = "CV_" + require("node:crypto").randomBytes(16).toString("hex"); fs.appendFileSync(process.env.GITHUB_OUTPUT, `${k}<<${d}\n${v}\n${d}\n`); };
// Server text printed to the log: one line, and never starting with "::" (a workflow command).
const say = s => console.log(String(s ?? "").replace(/\r?\n/g, " ").replace(/^\s*::/, ": :"));
const summary = md => { if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, md + "\n"); };
// Text from the checked server goes into the job summary, which renders Markdown and HTML: escape both, on one line.
const esc = s => String(s ?? "").replace(/\r?\n/g, " ").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/[\\`*_[\]|~#!]/g, "\\$&");
// A fence longer than any backtick run inside, so a fix brief can't close its own code block.
const fence = s => "`".repeat(Math.max(3, ...(String(s).match(/`+/g) || []).map(x => x.length + 1)));
const VERDICT_TEXT = { healthy: "Claude can connect", "needs attention": "Claude can connect, with warnings", broken: "Claude can't connect" };
const ann = s => String(s ?? "").replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
const ICON = { pass: "✅", warn: "⚠️", fail: "❌", skip: "⏭️" };
const sleep = ms => new Promise(r => setTimeout(r, ms));
// The check API answers repeats of a URL within 60 seconds from cache, so retries wait past that.
const RETRY_MS = 65000;

// CONNECTORVET_TEST set (our own self-test): mark the request, so connectorvet's stats don't count it as a real check.
async function check(api, url) {
  // grade=1 adds the agent-readiness grade (readiness) to the answer.
  const q = new URLSearchParams({ url, src: "github-action", ref: process.env.GITHUB_REPOSITORY || "", grade: "1" });
  const res = await fetch(`${api.replace(/\/$/, "")}/api/check?${q}`, { headers: { accept: "application/json", "user-agent": "connectorvet-action/2", ...(process.env.CONNECTORVET_TEST ? { "x-connectorvet-test": "1" } : {}) } });
  const body = await res.json().catch(() => null);
  if (!body) throw new Error(`The check API answered ${res.status} without JSON.`);
  if (body.ok === false) {
    const e = new Error(body.error || `The check API answered ${res.status}.`);
    // busy and rate_limited (429) are worth waiting for; a refused URL or option is not.
    e.fatal = res.status >= 400 && res.status < 500 && res.status !== 429;
    e.wait = res.status === 429 ? (Number(res.headers.get("retry-after")) || body.retry_after || 60) * 1000 : 0;
    throw e;
  }
  return body;
}

// ---- Pull request comment ----
// One comment per checked URL, found again by a hidden marker and edited in place, so a PR never collects a pile of them.
const gh = async (method, path, body) => {
  const token = input("github-token");
  const res = await fetch(`${(process.env.GITHUB_API_URL || "https://api.github.com").replace(/\/$/, "")}${path}`, {
    method, body: body ? JSON.stringify(body) : undefined,
    headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "user-agent": "connectorvet-action/2", ...(body ? { "content-type": "application/json" } : {}) },
  });
  if (!res.ok) {
    const e = new Error(res.status === 403 || res.status === 404
      ? `GitHub answered ${res.status}. Give the job "permissions: pull-requests: write" (pull requests from forks only get a read-only token).`
      : `GitHub answered ${res.status}.`);
    throw e;
  }
  return res.status === 204 ? null : res.json();
};

async function prNumbers() {
  const n = Number(input("pr-number"));
  if (n > 0) return [n];
  let ev = {};
  try { ev = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, "utf8")); } catch {}
  const pr = ev.pull_request || (ev.issue && ev.issue.pull_request ? ev.issue : null);
  if (pr && pr.number) return [pr.number];
  // A preview deploy (Vercel, Netlify, Cloudflare...) reports deployment_status: comment on the open PRs of that commit.
  const sha = ev.deployment && ev.deployment.sha;
  if (sha && process.env.GITHUB_REPOSITORY) {
    const prs = await gh("GET", `/repos/${process.env.GITHUB_REPOSITORY}/commits/${sha}/pulls`);
    return (prs || []).filter(p => p.state === "open").map(p => p.number).slice(0, 5);
  }
  return [];
}

// One line with each agent's verdict, from the check's clients list (absent on older API answers).
function assistantsLine(r) {
  const c = Array.isArray(r.clients) ? r.clients : [];
  if (!c.length) return "";
  const mark = v => v === "broken" ? "❌" : v === "healthy" ? "✅" : "⚠️";
  // Named, not counted: "4 of 4" reads like a low score. The API's assistants.text says it in words.
  const words = r.assistants && typeof r.assistants.text === "string" && !/\d of \d/.test(r.assistants.text) ? ` (${esc(r.assistants.text)})` : "";
  return `**Agents:** ${c.map(x => `${mark(x.verdict)} ${esc(x.name)}`).join(" · ")}${words}`;
}

// ---- Agent-readiness grade ----
// readiness: graded (A-F, score), signin (tools only listed after sign-in), pending (not done in time), or absent.
// README badge for the checked URL: shows the latest result and links to the full report.
const badgeMarkdown = (api, url) => {
  const base = String(api).replace(/\/+$/, ""), enc = encodeURIComponent(url);
  return `[![connectorvet](${base}/badge.svg?url=${enc})](${base}/latest?url=${enc})`;
};
// Offered in the summary and the comment only when every agent connects (no per-agent list: Claude's verdict decides).
const allHealthy = r => r.verdict === "healthy" && (Array.isArray(r.clients) ? r.clients : []).every(c => c.verdict === "healthy");
const badgeLines = (r, badge) => badge && allHealthy(r) ? ["Add this badge to your README:", "", fence(badge) + "md", badge, fence(badge), ""] : [];
const METHOD_URL = "https://connectorvet.ai/guides/readiness-grade";
// Links a person opens from a run carry ref=gh-action, so connectorvet's visit counts can tell them apart.
const tagged = u => u + (u.includes("?") ? "&" : "?") + "ref=gh-action";
// This runs at deploy time only. One plain line on how to hear about a break between deploys (the report page offers both).
const BETWEEN = report => `This check runs when your workflow runs. To hear when the server breaks between deploys, the [report](${encodeURI(tagged(report))}) offers a free email alert or the Solo plan, $9/month.`;
const gradeOf = r => {
  const rd = r.readiness;
  if (!rd || typeof rd !== "object") return "none";
  if (rd.state === "graded" && /^[A-F]$/.test(String(rd.grade))) return String(rd.grade);
  return { signin: "sign-in needed", pending: "pending" }[rd.state] || "none";
};
// rd.text on an ungraded result can open with its own "Agent-readiness grade: needs sign-in." sentence: drop it, the line already says the grade.
const gradeNote = t => String(t || "").replace(/^Agent-readiness grade:?[^.]*\.\s*/i, "");
// Lines for the summary and the comment: the grade, up to 5 fixes, and how the grade works. Empty when there is no grade.
function readinessLines(r) {
  const rd = r.readiness, g = gradeOf(r);
  if (g === "none") return [];
  const method = rd.method && /^https:\/\//.test(rd.method) ? rd.method : METHOD_URL;
  if (!/^[A-F]$/.test(g)) { const t = gradeNote(rd.text); return [`**Agent-readiness grade:** ${g}${t ? `. ${esc(t)}` : ""} ([how it works](${encodeURI(method)}))`, ""]; }
  const fixes = Array.isArray(rd.fixes) ? rd.fixes : [];
  const more = fixes.length - Math.min(5, fixes.length) + (Number(rd.more) || 0);
  // rd.text repeats the grade ("Agent-readiness grade B (87/100).") on graded results: don't print it twice.
  const extra = rd.text && !/^Agent-readiness grade [A-F]\b/.test(rd.text) ? `. ${esc(rd.text)}` : "";
  return [`**Agent-readiness grade: ${g}${rd.score != null && rd.score !== "" ? ` (${Number(rd.score)}/100)` : ""}**${extra}`,
    ...(fixes.length ? ["", ...fixes.slice(0, 5).map(f => `- ${esc(f.tool)}: ${esc(f.line)}`), ...(more > 0 ? [`- and ${more} more in the report`] : [])] : []),
    "", `[How the grade works](${encodeURI(method)})`, ""];
}

function commentBody(r, report, verdictText, marker, badge) {
  const head = { healthy: "✅", "needs attention": "⚠️", broken: "❌" }[r.head || r.verdict] || "";
  const bad = r.steps.filter(s => s.status === "fail" || s.status === "warn");
  const lines = [marker,
    `### ${head} ${esc(verdictText)}: \`${String(r.target).replace(/`/g, "")}\``, "",
    r.head && !bad.length ? "Claude's path passes, but another agent can't rely on this server. See the agents line and the report." : bad.length ? `${bad.length} step${bad.length > 1 ? "s" : ""} need${bad.length > 1 ? "" : "s"} a fix before users can rely on this server.` : (Array.isArray(r.clients) && r.clients.length ? "Every step passed." : "Every step of Claude's path passed."), "",
    ...(assistantsLine(r) ? [assistantsLine(r), ""] : []),
    ...readinessLines(r),
    "| | Step | Result | Fix |", "|---|---|---|---|",
    ...r.steps.map(s => `| ${ICON[s.status] || ""} | ${esc(s.name)} | ${esc(s.detail)}${s.ms != null ? ` (${s.ms} ms)` : ""} | ${s.status === "pass" ? "" : esc(s.fix)} |`),
    "",
  ];
  if (r.fix_prompt) {
    // GitHub caps a comment at 65,536 characters; the table rarely passes a few thousand.
    const fp = r.fix_prompt.length > 50000 ? r.fix_prompt.slice(0, 50000) + "\n[cut: open the report for the rest]" : r.fix_prompt;
    lines.push("<details><summary><b>Fix prompt</b>: paste it into your coding agent</summary>", "", fence(fp) + "text", fp, fence(fp), "</details>", "");
  }
  lines.push(...badgeLines(r, badge));
  const sha = (process.env.GITHUB_SHA || "").slice(0, 7);
  const okReport = report && /^https:\/\//.test(report);
  lines.push((okReport ? `[Full report](${encodeURI(tagged(report))}) · ` : "") +
    `Checked${sha ? ` at ${sha}` : ""} the way AI agents connect, by [connectorvet](https://connectorvet.ai).` + (okReport ? " " + BETWEEN(report) : ""));
  return lines.join("\n");
}

async function prComment(r, report, verdictText, badge) {
  const mode = input("comment", "changes").toLowerCase();
  if (mode === "never" || !input("github-token")) return;
  const repo = process.env.GITHUB_REPOSITORY;
  if (!repo) return;
  const nums = await prNumbers();
  if (!nums.length) return;
  const marker = `<!-- connectorvet-action ${require("node:crypto").createHash("sha256").update(String(r.target)).digest("hex").slice(0, 16)} -->`;
  const body = commentBody(r, report, verdictText, marker, badge);
  for (const n of nums) {
    let found = null;
    for (let page = 1; page <= 10 && !found; page++) {
      const list = await gh("GET", `/repos/${repo}/issues/${n}/comments?per_page=100&page=${page}`);
      found = (list || []).find(c => typeof c.body === "string" && c.body.startsWith(marker));
      if (!list || list.length < 100) break;
    }
    // changes: a healthy check posts nothing new, but still turns an earlier warning comment green.
    if (found) { await gh("PATCH", `/repos/${repo}/issues/comments/${found.id}`, { body }); say(`Updated the check comment on PR #${n}.`); }
    else if (mode === "always" || r.verdict !== "healthy" || (r.worst && r.worst !== "healthy") || r.head || r.gradeFail || (r.clients || []).some(c => c.verdict === "broken")) { await gh("POST", `/repos/${repo}/issues/${n}/comments`, { body }); say(`Commented on PR #${n}.`); }
  }
}

(async () => {
  const url = input("url"), failOn = input("fail-on", "fail").toLowerCase(), api = input("api", "https://mcp.connectorvet.ai");
  const retries = Math.max(0, Math.min(5, Number(input("retries", "1")) || 0));
  if (!url) { console.log("::error::Set the url input to your MCP endpoint."); process.exit(1); }
  if (!["fail", "warn", "never"].includes(failOn)) { console.log("::error::fail-on must be fail, warn or never."); process.exit(1); }
  // Which agents gate the job: all (default), or any of claude, chatgpt, copilot, gemini.
  const IDS = ["claude", "chatgpt", "copilot", "gemini"];
  const raw = input("assistants", "all").toLowerCase().split(/[\s,]+/).filter(Boolean);
  const gate = raw.includes("all") ? IDS : raw;
  if (!gate.length || gate.some(x => !IDS.includes(x))) { console.log("::error::assistants must be all, or a list of claude, chatgpt, copilot, gemini."); process.exit(1); }
  // fail-under: fail the job when the agent-readiness grade is worse than this letter (empty: the grade never fails it).
  const failUnder = input("fail-under").toUpperCase();
  if (failUnder && !/^[A-F]$/.test(failUnder)) { console.log(`::error::fail-under must be one letter from A to F (got "${ann(failUnder)}"), or empty to never fail on the grade.`); process.exit(1); }
  // r is the newest check result. A later attempt that the API refuses (rate limit) never throws it away.
  let r = null, err = null, waits = 0;
  for (let i = 0; ; i++) {
    let wait = RETRY_MS;
    try { r = await check(api, url); err = null; }
    catch (e) {
      err = e;
      // A 429 gets up to two extra waits of its own, so a busy API doesn't use up the deploy retries.
      if (e.wait && waits < 2) { waits++; i--; wait = e.wait + 1000; }
      else if (r || i >= retries || e.fatal) break;
    }
    // Just-deployed servers can take a few seconds to answer: retry a failed reach before failing the build.
    const reach = !err && r && r.steps && r.steps.find(s => s.id === "reach");
    if (!err && !(reach && reach.status === "fail" && i < retries)) break;
    say(err ? `${err.message} Retrying in ${Math.round(wait / 1000)} s.` : `Not answering yet, retrying in ${Math.round(wait / 1000)} s (${i + 1}/${retries}).`);
    await sleep(wait);
  }
  if (!r) { console.log(`::error::${ann(err ? err.message : "The check did not run.")}`); process.exit(1); }
  if (err) say(`The last retry did not run (${err.message}). Using the previous result.`);
  let verdictText = r.verdict_text || VERDICT_TEXT[r.verdict] || r.verdict;
  // Claude's verdict is the top-level one; the others come from clients[]. An older API answer without clients gates on Claude only.
  const cl = Array.isArray(r.clients) ? r.clients : [];
  if (!cl.length && gate.some(id => id !== "claude")) console.log("::warning::The check API returned no per-agent verdicts, so Claude's verdict gated this run.");
  // Claude's verdict is always known; another agent's only when the API listed it (else null: "unknown", and it can't gate).
  const verdictOf = id => id === "claude" ? r.verdict : ((cl.find(c => c.id === id) || {}).verdict || null);
  for (const id of gate) if (cl.length && !verdictOf(id)) console.log(`::warning::The check API returned no verdict for ${id}, so it did not gate this run.`);
  const nameOf = id => (cl.find(c => c.id === id) || {}).name || (id === "claude" ? "Claude" : id);
  const bad = gate.map(id => [id, verdictOf(id)]).filter(([, v]) => v && ((failOn === "fail" && v === "broken") || (failOn === "warn" && v !== "healthy")));
  // The headline follows the gate (whatever fail-on says): a gated agent worse off than Claude leads with its own verdict.
  const rank = v => ({ healthy: 0, "needs attention": 1, broken: 2 })[v] ?? 0;
  const lead = gate.includes("claude") && rank(r.verdict) === 2 ? null : gate.filter(id => id !== "claude").map(id => [id, verdictOf(id)]).filter(([, v]) => v).sort((x, y) => rank(y[1]) - rank(x[1])).find(([, v]) => rank(v) > (gate.includes("claude") ? rank(r.verdict) : -1) && rank(v) > 0);
  const leadClient = lead && cl.find(c => c.id === lead[0]);
  if (leadClient) { verdictText = leadClient.text || `${leadClient.name} can't connect`; r.head = leadClient.verdict === "broken" ? "broken" : "needs attention"; }
  // Every gated agent healthy: say so for all of them, not only Claude.
  if (!leadClient && gate.length > 1 && cl.length && gate.every(id => verdictOf(id) === "healthy")) verdictText = "Ready for every major agent";
  // All four agents gated and broken: say so, not just "Claude can't connect".
  if (!leadClient && gate.length === 4 && cl.length && gate.every(id => verdictOf(id) === "broken")) verdictText = "No agent can connect";
  // AI-led: once the API has graded the tools, the headline leads with what the grade means ("Agent-ready, grade A").
  const hl = r.headline && typeof r.headline.title === "string" && /^[A-F]$/.test(r.headline.grade || "") ? r.headline : null;
  // Only when nothing needs fixing: warnings or agents that can't connect keep their own words, with the grade after them.
  const clean = r.verdict === "healthy" && !(r.assistants && Array.isArray(r.assistants.cant) && r.assistants.cant.length);
  if (hl) verdictText = !leadClient && clean ? `${hl.title}, grade ${hl.grade}` : `${verdictText} (agent-readiness grade ${hl.grade})`;
  const report = r.report_url || (r.report_id ? `https://connectorvet.ai/r/${r.report_id}` : "");
  say(r.summary);
  if (r.cached) say(`Cached: ${r.note || "this URL was checked less than a minute ago, so this is that result."}`);
  for (const s of r.steps) {
    const line = `${s.status.toUpperCase().padEnd(4)} ${s.name}: ${s.detail}`;
    if (s.status === "fail") console.log(`::error title=${ann(s.name)}::${ann(s.detail)}${s.fix ? " Fix: " + ann(s.fix) : ""}`);
    else if (s.status === "warn") console.log(`::warning title=${ann(s.name)}::${ann(s.detail)}${s.fix ? " Fix: " + ann(s.fix) : ""}`);
    else say(line);
  }
  if (report) say(`Report: ${report}`);
  // Agent-readiness grade: log it, and gate on it only when it is a letter.
  const grade = gradeOf(r), rd = r.readiness || {};
  const graded = /^[A-F]$/.test(grade);
  if (graded) {
    say(`Agent-readiness grade: ${grade}${rd.score != null && rd.score !== "" ? ` (${Number(rd.score)}/100)` : ""}${rd.text ? `. ${rd.text}` : ""}`);
    for (const f of (Array.isArray(rd.fixes) ? rd.fixes : []).slice(0, 5)) say(`  ${f.tool}: ${f.line}`);
  } else if (grade !== "none") { const t = gradeNote(rd.text); say(`Agent-readiness grade: ${grade}${t ? `. ${t}` : ""}`); }
  const gradeFail = !!(failUnder && graded && grade > failUnder);
  if (failUnder && !graded) {
    const why = { "sign-in needed": "the server lists its tools only after sign-in, which the free check can't do", pending: "grading didn't finish in time" }[grade] || "the check returned no grade";
    console.log(`::warning title=Agent-readiness grade::Not graded: ${ann(why)}, so fail-under: ${failUnder} did not gate this run.`);
  }
  r.gradeFail = gradeFail;
  const badge = badgeMarkdown(api, url);
  summary([
    `### ${esc(verdictText)}: ${esc(r.target)}`, "",
    ...(assistantsLine(r) ? [assistantsLine(r), ""] : []),
    ...readinessLines(r),
    "| | Step | Result | Fix |", "|---|---|---|---|",
    ...r.steps.map(s => `| ${ICON[s.status] || ""} | ${esc(s.name)} | ${esc(s.detail)}${s.ms != null ? ` (${s.ms} ms)` : ""} | ${s.status === "pass" ? "" : esc(s.fix)} |`),
    "", (report && /^https:\/\//.test(report) ? `[Shareable report](${encodeURI(tagged(report))}) · ` : "") + "Checked the way AI agents connect, by [connectorvet](https://connectorvet.ai)." + (r.cached ? " Cached result from the last minute." : ""),
    ...(report && /^https:\/\//.test(report) ? ["", BETWEEN(report)] : []),
    ...(r.fix_prompt ? ["", "<details><summary>Fix brief for a coding agent</summary>", "", fence(r.fix_prompt) + "text", r.fix_prompt, fence(r.fix_prompt), "</details>"] : []),
    ...(allHealthy(r) ? ["", ...badgeLines(r, badge)] : []),
  ].join("\n"));
  // verdict: the worst verdict among the gated agents. Per agent: <id>-verdict, plus all of them as JSON in assistants.
  const each = Object.fromEntries(IDS.map(id => [id, verdictOf(id) || "unknown"]));
  const worst = gate.map(id => each[id]).filter(v => v !== "unknown").sort((x, y) => rank(y) - rank(x))[0] || r.verdict;
  out("verdict", worst);
  for (const id of IDS) out(`${id}-verdict`, each[id]);
  out("assistants", JSON.stringify(each));
  out("report-url", report); out("fix-prompt", r.fix_prompt || "");
  out("badge-markdown", badge);
  out("readiness-grade", grade); out("readiness-score", graded && rd.score != null && rd.score !== "" ? String(Number(rd.score)) : "");
  r.worst = worst;
  await prComment(r, report, verdictText, badge).catch(e => say(`Pull request comment skipped: ${e.message}`));
  // Claude's verdict is the top-level one; the others come from clients[] (older API answers have none: Claude only).
  if (bad.length) {
    const names = bad.map(([id, v]) => `${nameOf(id)}: ${v}`).join(", ");
    console.log(`::error::${ann(names)}: ${ann(r.target)} (fail-on: ${failOn}).${report ? " Report: " + ann(report) : ""}`);
  }
  if (gradeFail) console.log(`::error title=Agent-readiness grade::Agent-readiness grade ${grade} is worse than ${failUnder}: ${ann(r.target)} (fail-under: ${failUnder}).${report ? " Report: " + ann(report) : ""}`);
  if (bad.length || gradeFail) process.exit(1);
})().catch(e => { console.log(`::error::${ann(e.message || e)}`); process.exit(1); });
