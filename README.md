# connectorvet MCP check

[![Self-test](https://github.com/connectorvet/mcp-check/actions/workflows/test.yml/badge.svg)](https://github.com/connectorvet/mcp-check/actions/workflows/test.yml) [![GitHub Marketplace](https://img.shields.io/badge/Marketplace-connectorvet%20MCP%20check-black?logo=github)](https://github.com/marketplace/actions/connectorvet-mcp-check) [![MCP Registry](https://img.shields.io/badge/MCP%20Registry-ai.connectorvet%2Fcheck-black)](https://registry.modelcontextprotocol.io/v0/servers?search=ai.connectorvet)

connectorvet checks whether a remote MCP server works in Claude, ChatGPT, GitHub Copilot and Gemini, and says how to fix what doesn't. Use it two ways, both free, with no API key and no sign-up:

- **[MCP server](#mcp-server)**: your agent runs the check when you ask, at `https://mcp.connectorvet.ai/mcp`.
- **[GitHub Action](#github-action)**: the build fails when your MCP server would break in an agent, with the report and a fix prompt on the pull request.

## MCP server

`ai.connectorvet/check` in the [MCP Registry](https://registry.modelcontextprotocol.io/v0/servers?search=ai.connectorvet). It is a remote server (streamable HTTP): nothing to install or run, and no sign-in. connectorvet hosts it;
this repo holds its docs, the agent plugins and the GitHub Action.

### What it does

It has one tool, `check_connector`. Give it the URL of any remote MCP server and it connects the way each agent does:

- **Reach**: the address, and CDN or firewall rules that block agent traffic.
- **Sign-in**: OAuth metadata, PKCE, and client registration with each agent's callback URLs.
- **Tools**: for servers without sign-in, the tool list and what agent directories look for.

You get a verdict for each agent, a fix for every failing step, a brief your coding agent can work from, and a link to the full report.

### Set it up

[Install in VS Code](https://vscode.dev/redirect/mcp/install?name=connectorvet&config=%7B%22type%22%3A%22http%22%2C%22url%22%3A%22https%3A%2F%2Fmcp.connectorvet.ai%2Fmcp%22%7D), or add it to `.vscode/mcp.json` for GitHub Copilot:

```json
{
  "servers": {
    "connectorvet": {
      "type": "http",
      "url": "https://mcp.connectorvet.ai/mcp"
    }
  }
}
```

- Claude Code: `claude mcp add --transport http connectorvet https://mcp.connectorvet.ai/mcp`
- Codex: `codex mcp add connectorvet --url https://mcp.connectorvet.ai/mcp`
- Gemini CLI: `gemini mcp add --transport http connectorvet https://mcp.connectorvet.ai/mcp`
- Any other agent: add `https://mcp.connectorvet.ai/mcp` as a remote (HTTP) MCP server, with no authentication

### Use it

Ask your agent, in Agent mode in VS Code:

- "Check whether https://your-app.com/mcp works in every agent."
- "Why can't ChatGPT sign in to https://your-app.com/mcp? Fix it in this repo."
- "Is https://your-app.com/mcp ready to submit to an agent directory?"

The tool takes one argument:

| Argument | |
|---|---|
| `url` (required) | Full https URL of the MCP endpoint, for example `https://your-app.com/mcp`. It must be reachable from the internet, so `localhost` can't be checked |

### What it does to the server it checks

The check never signs in and never calls the server's tools. If the server offers dynamic client registration, each fresh
check registers one or more OAuth clients on it, as agents do when they first connect: usually one or two, up to four when
the server refuses a shared registration. Their names start with "connectorvet check". A repeat check of the same URL
within a minute returns the earlier result. See [Limits and privacy](#limits-and-privacy).

Questions: support@connectorvet.ai

## GitHub Action

Fail the build when your remote MCP server would break in an AI agent, and get the report and a fix prompt right on the pull request.

### Quick start

Save this as `.github/workflows/mcp-check.yml`, set `url`, and push. That's it: no API key, no sign-up.

```yaml
name: MCP check
on:
  push:
    branches: [main]
  pull_request:
  schedule:
    - cron: "17 3 * * *"   # nightly, catches breakage that isn't from your code
  workflow_dispatch:
permissions:
  contents: read
  pull-requests: write     # for the pull request comment
jobs:
  check:
    runs-on: ubuntu-latest
    steps:
      - uses: connectorvet/mcp-check@v2
        with:
          url: https://your-app.com/mcp
          fail-on: fail      # fail when an agent can't connect; warn is stricter, never only reports
```

The job fails when Claude, ChatGPT, GitHub Copilot or Gemini can't connect. The job summary shows each agent's
verdict, every step with its fix, and a fix prompt for your coding agent. When something needs fixing on a pull
request, it also gets one comment with all of that; later runs edit the same comment, and it turns green once the
server passes.

The action runs [connectorvet](https://connectorvet.ai)'s free check the way Claude, ChatGPT, GitHub Copilot and Gemini
connect: reach and CDN rules, OAuth protected resource metadata (RFC 9728), authorization server metadata, client
registration with each agent's callbacks, and for servers without sign-in, `tools/list` plus a directory readiness
lint. Every failing step comes with a fix, and each agent gets its own verdict. No API key.

## Recipes

Ready-to-copy files are in [`examples/`](examples).

**Check right after a deploy.** Point `url` at the URL your deploy step outputs
([after-deploy.yml](examples/after-deploy.yml)):

```yaml
      - id: deploy
        uses: cloudflare/wrangler-action@v3   # or any deploy step that outputs the URL
        with:
          apiToken: ${{ secrets.CLOUDFLARE_API_TOKEN }}
      - uses: connectorvet/mcp-check@v2
        with:
          url: ${{ steps.deploy.outputs.deployment-url }}/mcp
          retries: 2         # a fresh deploy can take a moment to answer
```

**Check each pull request's preview.** Vercel, Netlify, Cloudflare and most hosts report a `deployment_status` when a
preview is up ([preview-per-pr.yml](examples/preview-per-pr.yml)):

```yaml
on: deployment_status
permissions:
  pull-requests: write
jobs:
  check:
    if: github.event.deployment_status.state == 'success'
    runs-on: ubuntu-latest
    steps:
      - uses: connectorvet/mcp-check@v2
        with:
          url: ${{ github.event.deployment_status.environment_url }}/mcp
```

**Open an issue when the nightly check fails.** Add a step with `if: failure()` that runs `gh issue create`, with
`permissions: issues: write`. [nightly-issue.yml](examples/nightly-issue.yml) does it and skips the issue when one is
already open.

## Add the badge

Paste this into your README, with your URL encoded after `url=`:

```md
[![connectorvet](https://mcp.connectorvet.ai/badge.svg?url=https%3A%2F%2Fyour-app.com%2Fmcp)](https://mcp.connectorvet.ai/latest?url=https%3A%2F%2Fyour-app.com%2Fmcp)
```

Or skip the encoding: once every agent connects, the job summary and the pull request comment give you the snippet for
your URL, and the `badge-markdown` output has it on every run. The badge shows the latest result and links to the full
report. Add `&client=chatgpt`, `copilot`, `gemini` or `all` for other agents. The URL must have been checked at least once.

## Inputs

| Input | Default | |
|---|---|---|
| `url` | (required) | Full https URL of the MCP endpoint |
| `fail-on` | `fail` | `fail`: fail the job when one of the `assistants` can't connect. `warn`: also when anything needs attention. `never`: report only |
| `assistants` | `all` | Agents that gate the job: `all` (Claude, ChatGPT, GitHub Copilot and Gemini) or a list such as `claude,chatgpt`. Every verdict is in the comment, summary and outputs either way |
| `comment` | `changes` | Pull request comment. `changes`: comment when something needs fixing and keep that comment current. `always`: on every run. `never`: no comment |
| `pr-number` | | Pull request to comment on, when the event doesn't name one. `pull_request` and `deployment_status` events find it themselves |
| `github-token` | `${{ github.token }}` | Token for the comment. The job needs `permissions: pull-requests: write` |
| `fail-under` | | Fail the job when the agent-readiness grade is worse than this letter, `A` to `F` (`C` fails on `D` or `F`). Empty: the grade never fails the job |
| `retries` | `1` | Extra attempts, 65 s apart, while a fresh deploy doesn't answer yet |
| `api` | `https://mcp.connectorvet.ai` | Check API |

## Outputs

| Output | |
|---|---|
| `verdict` | Worst verdict among the gated `assistants`: `healthy`, `needs attention` or `broken` |
| `claude-verdict`, `chatgpt-verdict`, `copilot-verdict`, `gemini-verdict` | Each agent's own verdict (`unknown` if the API gave none) |
| `assistants` | All four as JSON, for example `{"claude":"healthy","chatgpt":"healthy","copilot":"broken","gemini":"broken"}` |
| `report-url` | Shareable report for this check, also printed in the log |
| `fix-prompt` | Ready-to-paste prompt for a coding agent, empty when nothing needs fixing |
| `badge-markdown` | README badge Markdown for the checked URL, linking to its latest report |
| `readiness-grade` | Agent-readiness grade `A` to `F`, or `sign-in needed`, `pending` or `none` |
| `readiness-score` | Agent-readiness score, 0 to 100, empty when not graded |

The job summary always has the full table and the fix prompt. If you pass outputs to a script, use `env`, never inline
`${{ }}`, since the fix prompt quotes text from the checked server.

For example, run a step only when Gemini can't connect:

```yaml
      - if: steps.mcp.outputs.gemini-verdict == 'broken'
        run: echo "Gemini can't connect yet"
```

Pull requests from forks get a read-only token, so the action skips the comment there and keeps the job summary.

## Agent-readiness grade

Connecting is only half of it: agents also have to understand your tools to pick the right one. The check grades
that from A to F, with a score out of 100: tool descriptions, parameter docs, read and write hints, and tools that are
easy to confuse. The grade, up to 5 fixes and a link to [how the grade works](https://connectorvet.ai/guides/readiness-grade)
are in the job summary and the pull request comment.

The grade doesn't fail the job unless you set `fail-under`:

```yaml
      - uses: connectorvet/mcp-check@v2
        id: mcp
        with:
          url: https://your-app.com/mcp
          fail-under: C       # fails on D or F
      - if: always()
        env:
          GRADE: ${{ steps.mcp.outputs.readiness-grade }}
          SCORE: ${{ steps.mcp.outputs.readiness-score }}
        run: echo "Agent-readiness grade: $GRADE ($SCORE/100)"
```

Servers that list their tools only after sign-in (OAuth) can't be graded by the free check, so `readiness-grade` is
`sign-in needed`. When grading takes too long it is `pending`, and the full grade shows up in the report. In both
cases `fail-under` doesn't fail the job; the run gets a warning that says why.

## Upgrading from v1

v2 checks every agent by default. In v1, only Claude gated the job and `verdict` was Claude's. In v2, the job
fails when any of Claude, ChatGPT, GitHub Copilot or Gemini can't connect, and `verdict` is the worst of the gated
agents. To keep v1's behaviour, set `assistants: claude` (then `verdict` is Claude's again). With `fail-on: warn`, any gated agent's warnings fail
the job too. `@v1` keeps working and does not change.

## Limits and privacy

The free check allows one check per server URL a minute (a repeat gets that result) and 12 checks a minute per network.
If the API is busy or rate limits the runner, the action waits as long as it asks. The check only talks to the public
endpoints an agent would reach; it never signs in. Reports are kept for 90 days. Anyone with a report link can open it, so a comment on a public repo shows it to everyone.

Without the action:

```sh
curl --fail "https://mcp.connectorvet.ai/api/check?url=https://your-app.com/mcp&fail_on=fail&format=text"
```

## Watch it between deploys

The Action checks at deploy time. A CDN rule, an expired certificate or an identity provider's change can break a
server between deploys. Every run's report offers a free email alert the day it breaks. The
[Solo plan](https://connectorvet.ai/#pricing) ($9/month) runs a quick check every 15 minutes and the full check for
every agent hourly, with sign-in tests and alerts, for one server; the Builder pass covers 3 servers every 5 minutes and
the Agency plan 25 servers every minute.

## Plugins for coding agents

Install connectorvet as a plugin, with a skill that checks the deployed server, fixes what fails in your code and rechecks after the deploy:

- Claude Code: `/plugin install connectorvet --marketplace connectorvet/mcp-check`
  (before Claude Code 2.1.275: `/plugin marketplace add connectorvet/mcp-check`, then `/plugin install connectorvet@connectorvet`)
- Codex: `codex plugin marketplace add connectorvet/mcp-check`, then install connectorvet from the plugin list
- Gemini CLI, as an extension: `gemini extensions install https://github.com/connectorvet/mcp-check`

These add `https://connectorvet.ai/mcp`, which runs the same check and, after you sign in, also shows your connectorvet
passes, reports and tests. For the check alone, with no sign-in, use the [MCP server](#mcp-server) above. Cline and other
agents that install from a repo: see [llms-install.md](llms-install.md).

## What each check means

The checks in the report each have a page, with what they test, which agents need them and how to fix them:

- [All checks, one page each](https://connectorvet.ai/checks)
- [MCP server rules for every agent, in one table](https://connectorvet.ai/guides/mcp-server-rules-every-agent)
- [Callback URLs each agent signs in with](https://connectorvet.ai/guides/mcp-oauth-redirect-uri-not-allowed)
- [What each agent directory checks before listing a server](https://connectorvet.ai/directories)
- [Every guide](https://connectorvet.ai/guides)

Claude is a trademark of Anthropic. ChatGPT is a trademark of OpenAI. GitHub Copilot is a trademark of the Microsoft
group of companies. Gemini is a trademark of Google LLC.
