# pks-agent-whiteboard

A VS Code side-panel **whiteboard** — a 2D pan/zoom canvas where an agent (Claude Code, or anything that speaks MCP) can drop **images, postits, and drawio diagrams** while you vibecode in the terminal next to your editor.

Give Claude a `whiteboard_post_image` tool and it can finally **show** you something — a screenshot, a rendered chart, a UI mock — pinned next to your code. Add `whiteboard_post_postit` and it can build a mindmap of what it understands about the task. Add `whiteboard_post_drawio` and it can sketch architecture diagrams you can pick up and edit.

> Inspired by Agentic Live's asset-pinning flow — when an Assembly-Line run posts screenshots, it's the most convincing "look, it works" moment in the product. This is the local-IDE equivalent.

## How it works

```
┌──────────────────────────────┐         stdio          ┌─────────────────────┐
│  Claude Code (in terminal)   │ ─── MCP tool calls ──▶ │  mcp-server/        │
└──────────────────────────────┘                        │  server.mjs         │
                                                        └──────────┬──────────┘
                                                                   │  HTTP (loopback + bearer)
                                                                   ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│  VS Code extension                                                           │
│  ├── IPC server (127.0.0.1, random port, ~/.pks-agent-whiteboard/endpoint.json) │
│  └── Webview canvas (left activity bar — pan, zoom, drag, drawio iframes)    │
└──────────────────────────────────────────────────────────────────────────────┘
```

The extension binds a random loopback port on activation, writes URL + per-session bearer token to `~/.pks-agent-whiteboard/endpoint.json` (mode `0600`), and renders a webview in the activity bar. The MCP server is a separate stdio process spawned by Claude Code (or any MCP client) — so multiple parallel agent sessions can all push to the same canvas.

## Canvas controls

| Action          | Gesture                                           |
|-----------------|---------------------------------------------------|
| Pan             | Drag empty space                                  |
| Zoom            | Ctrl/Cmd + scroll                                 |
| Move card       | Drag card header                                  |
| Resize card     | Drag bottom-right corner                          |
| Open image      | Click an image card (opens in main editor tab)    |
| Image lightbox  | Shift-click an image card                         |
| Edit drawio     | Click the ⛶ button on a drawio card               |
| Edit postit     | Type in the postit                                |
| Remove card     | × in card header                                  |

## Install (dev)

```bash
cd projects/pks-agent-whiteboard
npm install
npm run build
# Launch with F5 from VS Code, or:
code --extensionDevelopmentPath="$PWD"
```

Open the Whiteboard view from the activity bar (the layout-panel icon). The IPC server starts on activation.

## Register with Claude Code

In the Whiteboard panel header click **Whiteboard: Copy MCP Install Command**, then paste in a terminal:

```bash
claude mcp add whiteboard -- node /abs/path/to/projects/pks-agent-whiteboard/mcp-server/server.mjs
```

Then in your Claude Code session the tools below appear automatically.

## Tool reference

| Tool                       | Args                                                              | What it does                                                          |
|----------------------------|-------------------------------------------------------------------|-----------------------------------------------------------------------|
| `whiteboard_post_image`    | `path` (abs), `caption?`, `x?`, `y?`, `w?`, `h?`                  | Pins an image card. Click → opens in main editor; shift-click → lightbox. |
| `whiteboard_post_postit`   | `text`, `title?`, `color?` (yellow/pink/blue/green/purple/orange), `x?`, `y?`, `w?`, `h?` | Pins an editable sticky note. Six colors.                            |
| `whiteboard_post_drawio`   | `xml`, `title?`, `x?`, `y?`, `w?`, `h?`                           | Pins a live drawio diagram (embed.diagrams.net iframe). ⛶ opens full editor. |
| `whiteboard_move`          | `id`, `x`, `y`, `w?`, `h?`                                        | Moves/resizes a card — useful for laying out a mindmap after posting.  |
| `whiteboard_clear`         | —                                                                 | Clears all cards.                                                     |
| `whiteboard_list`          | —                                                                 | Returns the current cards (id, kind, position, size) as JSON.         |

Coordinates are in **world** pixels (the unscaled canvas). Auto-placement cascades from `(40, 40)` with a small per-card offset, so calls without `x`/`y` still look reasonable.

## Roadmap

- Drag-and-drop image files from the OS onto the canvas
- Connectors between cards (mindmap edges)
- Persist cards per workspace (currently in-memory only; cleared on reload)
- Per-workspace endpoint files so two VS Code windows don't clobber each other
- Optional `mcpServerDefinitionProvider` contribution for Copilot agent-mode discovery
- Capture user edits to drawio (postMessage `save`/`autosave` → `/update`)

## Status

v0.1 / scaffold. IPC contract, MCP tool names, and webview message shape may change. See `docs/adr/0001-architecture.md` for the trade-offs behind the current shape.

## License

MIT.
