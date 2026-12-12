# connectorvet MCP check

[![Self-test](https://github.com/connectorvet/mcp-check/actions/workflows/test.yml/badge.svg)](https://github.com/connectorvet/mcp-check/actions/workflows/test.yml)

Fail the build when your remote MCP server would break in an AI assistant, and get the report and a fix prompt right on the pull request.

The action runs [connectorvet](https://connectorvet.ai)'s free check the way Claude, ChatGPT, GitHub Copilot and Gemini
connect: reach and CDN rules, OAuth protected resource metadata (RFC 9728), authorization server metadata, client
registration with each assistant's callbacks, and for servers without sign-in, `tools/list` plus a directory readiness
lint. Every failing step comes with a fix, and each assistant gets its own verdict. No API key.

## Check every pull request's preview deploy

Vercel, Netlify, Cloudflare and most hosts report a `deployment_status` when a preview is up. Check it and comment on the
pull request:

```yaml
name: MCP check
on: deployment_status
permissions:
  pull-requests: write
jobs:
  check:
    if: github.event.deployment_status.state == 'success'
    runs-on: ubuntu-latest
    steps:
      - uses: connectorvet/mcp-check@v1
        with:
          url: ${{ github.event.deployment_status.environment_url }}/mcp
```

When something needs fixing, the pull request gets one comment with a verdict for each assistant, every step, the fix for each, and a
ready-to-paste prompt for Claude Code, Cursor, Codex or any coding agent. Later runs edit that same comment, and it turns
green once the server passes.

## Check production on a schedule

```yaml
name: MCP check
on:
  schedule: [{ cron: "0 * * * *" }]
  workflow_dispatch:
jobs:
  check:
    runs-on: ubuntu-latest
    steps:
      - uses: connectorvet/mcp-check@v1
        with:
          url: https://your-app.com/mcp
          fail-on: warn       # fail, warn or never
          assistants: all     # claude (default), chatgpt, copilot, gemini or all
```

## Inputs

| Input | Default | |
|---|---|---|
| `url` | (required) | Full https URL of the MCP endpoint |
| `fail-on` | `fail` | `fail`: fail the job when one of the `assistants` can't connect. `warn`: also when anything needs attention. `never`: report only |
| `assistants` | `claude` | Assistants that gate the job: `claude`, a list such as `claude,chatgpt`, or `all` (Claude, ChatGPT, GitHub Copilot and Gemini). Every verdict is in the comment either way |
| `comment` | `changes` | Pull request comment. `changes`: comment when something needs fixing and keep that comment current. `always`: on every run. `never`: no comment |
| `pr-number` | | Pull request to comment on, when the event doesn't name one. `pull_request` and `deployment_status` events find it themselves |
| `github-token` | `${{ github.token }}` | Token for the comment. The job needs `permissions: pull-requests: write` |
| `retries` | `1` | Extra attempts, 65 s apart, while a fresh deploy doesn't answer yet |
| `api` | `https://mcp.connectorvet.ai` | Check API |

## Outputs

| Output | |
|---|---|
| `verdict` | Claude's path: `healthy` (Claude can connect), `needs attention` (Claude can connect, with warnings) or `broken` (Claude can't connect). The comment and summary also show ChatGPT, GitHub Copilot and Gemini |
| `report-url` | Shareable report for this check, also printed in the log |
| `fix-prompt` | Ready-to-paste prompt for a coding agent, empty when nothing needs fixing |

The job summary always has the full table and the fix prompt. If you pass outputs to a script, use `env`, never inline
`${{ }}`, since the fix prompt quotes text from the checked server.

Pull requests from forks get a read-only token, so the action skips the comment there and keeps the job summary.

## Add the badge to your README

```md
[![connectorvet](https://mcp.connectorvet.ai/badge.svg?url=https%3A%2F%2Fyour-app.com%2Fmcp)](https://mcp.connectorvet.ai/latest?url=https%3A%2F%2Fyour-app.com%2Fmcp)
```

It shows the latest result and links to the full report. Add `&client=chatgpt`, `copilot`, `gemini` or `all` for other
assistants. The URL must have been checked at least once.

## Limits and privacy

The free check allows one check per server URL a minute (a repeat gets that result) and 12 checks a minute per runner.
If the API is busy or rate limits the runner, the action waits as long as it asks. The check only talks to the public
endpoints an assistant would reach; it never signs in. Reports are kept for 90 days. Anyone with a report link can open it, so a comment on a public repo shows it to everyone.

Without the action:

```sh
curl --fail "https://mcp.connectorvet.ai/api/check?url=https://your-app.com/mcp&fail_on=fail&format=text"
```

## Watch it between deploys

The [Builder pass](https://connectorvet.ai/#pricing) runs a quick check every 5 minutes and the full check for every
assistant hourly, with sign-in tests, tool-call tests, alerts and a status page, for up to 3 servers. The Agency plan
covers 25 servers with a quick check every minute.

Claude is a trademark of Anthropic. ChatGPT is a trademark of OpenAI. GitHub Copilot is a trademark of the Microsoft
group of companies. Gemini is a trademark of Google LLC.
