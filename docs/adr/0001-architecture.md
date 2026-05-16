# 0001 — Whiteboard: extension + stdio MCP server + loopback IPC

- **Status**: Accepted (v0)
- **Date**: 2026-05-15
- **Project**: pks-agent-whiteboard

## Context

The user vibecodes in a terminal inside VS Code. Claude Code is running in that terminal and frequently needs to show the user an image (screenshot, rendered chart, mocked UI). Today the user clicks the file path in the agent's output to open it in a side editor — workable, but every image needs a click, and there is no persistent "scrapbook" the agent can build over the course of a session.

The Agentic Live platform already proves this pattern: when an Assembly-Line run posts screenshots, the user immediately sees them in the run timeline, and it is by far the most-trusted "look, it actually worked" signal in the product.

We want the equivalent in the IDE: a panel the agent can draw on.

## Decision

Three pieces, deliberately decoupled:

1. **VS Code extension** — owns the webview view in the activity bar and a loopback IPC server. Activates on startup, writes endpoint info to `~/.pks-agent-whiteboard/endpoint.json`.
2. **stdio MCP server** (`mcp-server/server.mjs`) — separate process, spawned by the MCP client (Claude Code, Copilot agent mode, anything). Reads the endpoint file and forwards tool calls as HTTP POSTs.
3. **Webview** — renders cards, sends `open`/`remove` messages back to the extension.

## Alternatives considered

### A0. Vertical stack of cards (rejected after v0)

Initial v0 rendered cards as a vertical list — quick to build, but felt like a feed, not a whiteboard. The user explicitly asked for a 2D canvas where they can put postits and images "like a mindmap." Pivoted to a pan/zoom canvas with positioned cards before any external use. The IPC contract was extended with `x/y/w/h` on cards and a `/move` endpoint; no MCP tool names changed beyond dropping markdown/mermaid in favor of postit/drawio.

### A. MCP server inside the extension process

Could expose MCP directly from the extension by calling `vscode.lm.registerMcpServerDefinitionProvider`. **Rejected for v0** because:

- That API is Copilot-agent-oriented and the discovery story for Claude Code in the terminal is unclear — Claude Code looks at `.mcp.json` and the `claude mcp add` registry, not VS Code's MCP registry.
- Tying tool availability to the extension's lifecycle means tools disappear if you reload the window — annoying for long-running terminal sessions.
- The stdio MCP server is reusable from other MCP clients (Cursor, Claude Desktop, etc.) without VS Code being open.

We may add the `mcpServerDefinitionProvider` contribution **in addition** later — it costs nothing once the stdio server exists.

### B. WebSocket instead of HTTP

WebSocket would let the extension push events to the MCP server (e.g., "user closed card X"). For v0 the data flow is one-directional (MCP → extension → webview), so HTTP keeps the surface smaller. Revisit when we want bidirectional features (e.g., agent reads back annotations the user drew).

### C. Filesystem watch instead of HTTP IPC

Simple to implement (MCP server drops a JSON file into a watched directory, extension reads it). **Rejected** because it requires polling or chokidar, has no acknowledgement channel (the MCP server cannot tell whether the card was actually displayed), and races badly with concurrent MCP clients. HTTP is the right primitive for request/response.

### D. Reuse the Agentic Live ws-relay

Agentic Live already has a WebSocket relay that does almost exactly this for streaming sessions. **Rejected for v0** because that relay assumes per-stream IDs and authenticated viewers — overkill for a local single-user panel, and would tightly couple this project to that one. The IPC contract here is small enough that lifting-and-shifting to ws-relay later is a one-day port if it ever matters.

## Consequences

**Good:**

- Works in any MCP client without VS Code being open (the MCP server is just a node process).
- The extension owns no MCP code — it speaks only HTTP, easy to test.
- Bearer-token + loopback-only IPC keeps other workstation users from posting to your whiteboard.

**Acceptable:**

- One global IPC endpoint, so two open VS Code windows would race. v0 punts on this; the second window's IPC server will fail to bind a fixed port — but we use a random port, so it will succeed and overwrite the endpoint file, which **is** a real issue. Tracked as roadmap item "per-workspace boards".

**Future work:**

- drawio editor roundtrip: capture `save`/`autosave` postMessage events from the embed iframe and POST `/update` so user edits persist.
- Connectors between cards (mindmap edges) drawn in SVG over the world.
- Drag-drop image files from the OS onto the canvas (probably via a webview `dragover`/`drop` + reading the path via clipboard fallback).
- Persist cards per workspace (current state is in-memory only; cleared on reload).
- Per-workspace endpoint files (e.g., keyed by workspace hash).
- Optional `mcpServerDefinitionProvider` contribution for Copilot agent mode.

### drawio specifically

Chose drawio over mermaid because the user prefers it and because it produces XML the user can pick up and edit later — mermaid is good for one-shot diagrams agents emit, but a real whiteboard wants editable content. The v0.1 implementation embeds `embed.diagrams.net` in an iframe (CSP: `frame-src https://embed.diagrams.net https://viewer.diagrams.net`) and loads XML via the documented postMessage protocol (`{action:'load', xml}`). The card shows the diagram with chrome stripped; clicking ⛶ opens a modal with the full editor. Capturing user edits (the `save` event) is on the roadmap but not yet wired to `/update`.
