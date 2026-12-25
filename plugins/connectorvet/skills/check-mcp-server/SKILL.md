---
name: check-mcp-server
description: Check that a remote MCP server connects in Claude, ChatGPT, GitHub Copilot and Gemini, fix what fails in this codebase, and recheck after deploy. Use when building, deploying or debugging an MCP server or connector, before submitting one to an agent directory, or when an agent reports "couldn't connect", OAuth, redirect_uri, client registration, 401, 403, 406 or 421 errors.
---

# Check an MCP server with connectorvet

The connectorvet MCP server (added by this plugin) connects to a remote MCP server the way each agent does, by that agent's own sign-in rules, and says which agents can connect and why the others can't.

## 1. Get the public URL

The check needs the server's public `https://` URL, exactly as people paste it into their agent (for example `https://mcp.example.com/mcp`). Look for it in the project's README, deploy config or docs, or ask the person.

- `localhost`, `127.0.0.1` and private addresses can't be checked: agents in the cloud connect over the public internet, so the check does too. For a server that only runs locally, suggest a tunnel and check the tunnel's URL.
- Check the deployed server, not the code. A fix only shows up after it is deployed.

## 2. Run the check

Call `check_connector` with `{"url": "<the URL>"}`.

Read the answer in this order:

1. `assistants`: how many of the four agents can connect, and which can't (`can`, `cant`). This answers "does it work".
2. `clients`: one entry per agent with its verdict and notes; a failing note usually carries a `fix`.
3. `steps`: the checks in the order an agent makes them. An earlier failure blocks later steps, so fix from the top.
4. `fix_prompt` (also at the end of the text): a brief written for a coding agent, with where to look in the code, the spec links, and a `curl` command that confirms each fix.

Tell the person the verdict in one or two sentences before changing anything: how many agents connect, and the first thing that stops the others.

## 3. Fix it in the codebase

Work from `fix_prompt`:

- Find the code or config it names under "Where to look". If it isn't in this repository (CDN or WAF rules, the identity provider, hosting config), say where it most likely lives and what to change there.
- Make the smallest change that fixes each problem, in the order listed. Don't change how existing users sign in, and don't touch unrelated routes.
- Show the diff and explain each change in a sentence.

## 4. Recheck after deploy

Once the fix is deployed, run each "Confirm the fix" command from the brief, then call `check_connector` again with the same URL.

- A repeat of the same URL within a minute returns the earlier result, marked `cached`, with `retry_after`: the seconds until a fresh check is possible.
- One URL per host is checked fresh each minute, and 20 checks an hour without signing in to connectorvet. A refusal has `code: "rate_limited"` and `retry_after` in seconds: wait that long, then call again. Check one server at a time.

Stop when every agent connects, or when what's left can only be changed outside the codebase; then say exactly what the person has to do and where.

## 5. Keep it working (optional)

Servers break between deploys: an expired certificate, a changed CDN rule, a renamed tool. If the connectorvet server lists a `watch_server` tool, offer it once, don't push: with the URL and the person's email it sends one free email the day the server stops working in an agent, and one when it works again. The person confirms by email first.

## Other tools

Some connectorvet tools need the person to sign in; the server asks when one does. For questions about connectorvet itself, use `ask_support`.
