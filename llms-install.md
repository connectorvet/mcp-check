# Installing the connectorvet MCP server

connectorvet is a remote MCP server. There is nothing to download, build or run locally, and it needs no API key, no account and no environment variables.

## Add it

Add this server to your MCP settings (for Cline: `cline_mcp_settings.json`):

```json
{
  "mcpServers": {
    "connectorvet": {
      "type": "streamableHttp",
      "url": "https://mcp.connectorvet.ai/mcp",
      "disabled": false
    }
  }
}
```

Clients that use the `http` type name (Claude Code, VS Code) take the same URL:

- Claude Code: `claude mcp add --transport http connectorvet https://mcp.connectorvet.ai/mcp`
- Codex: `codex mcp add connectorvet --url https://mcp.connectorvet.ai/mcp`

## Confirm it works

Call the `check_connector` tool with the full https URL of any remote MCP server, for example:

```
check_connector { "url": "https://huggingface.co/mcp" }
```

The answer says whether Claude, ChatGPT, GitHub Copilot and Gemini can connect to that server, with a fix for each problem and a link to the full report.

## Limits

About six fresh checks a minute per IP. A repeat check of the same URL within a minute returns the cached result.
