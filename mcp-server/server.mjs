// MCP stdio server for the pks-agent-whiteboard VS Code panel.
// Reads endpoint info from ~/.pks-agent-whiteboard/endpoint.json (written
// by the extension on activate) and forwards tool calls as loopback HTTP.

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const ENDPOINT_FILE =
  process.env.WHITEBOARD_ENDPOINT_FILE ??
  path.join(os.homedir(), '.pks-agent-whiteboard', 'endpoint.json');

function readEndpoint() {
  if (!fs.existsSync(ENDPOINT_FILE)) {
    throw new Error(
      `Whiteboard extension is not running (no ${ENDPOINT_FILE}). ` +
        'Open the Whiteboard panel in VS Code to start it.',
    );
  }
  const raw = JSON.parse(fs.readFileSync(ENDPOINT_FILE, 'utf8'));
  if (!raw.url || !raw.token) throw new Error('Endpoint file missing url/token');
  return raw;
}

async function callExtension(pathname, body) {
  const ep = readEndpoint();
  const res = await fetch(`${ep.url}${pathname}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${ep.token}`,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Whiteboard IPC ${res.status}: ${text}`);
  return text ? JSON.parse(text) : {};
}

const POSTIT_COLORS = ['yellow', 'pink', 'blue', 'green', 'purple', 'orange'];

const tools = [
  {
    name: 'whiteboard_post_image',
    description:
      'Pin an image to the user\'s VS Code Whiteboard panel — a 2D pan/zoom canvas next to their code. Use this whenever you have a screenshot or rendered output the user should see. Path must be absolute. Optional x/y place it on the canvas; if omitted the card is auto-placed in a cascade.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Absolute path to an image file (png/jpg/gif/webp/svg).' },
        caption: { type: 'string', description: 'Optional caption shown under the image.' },
        x: { type: 'number', description: 'Optional world-x position on the canvas.' },
        y: { type: 'number', description: 'Optional world-y position on the canvas.' },
        w: { type: 'number', description: 'Optional width (default 320).' },
        h: { type: 'number', description: 'Optional height (default 240).' },
      },
      required: ['path'],
    },
  },
  {
    name: 'whiteboard_post_postit',
    description:
      'Pin a sticky note (postit) to the Whiteboard panel. Good for short notes, todos, callouts, or labels next to images and diagrams. The user can edit the text in-place.',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'Postit body text (plain text, newlines preserved).' },
        title: { type: 'string', description: 'Optional title in the postit header.' },
        color: {
          type: 'string',
          enum: POSTIT_COLORS,
          description: 'Postit color (default yellow).',
        },
        x: { type: 'number' },
        y: { type: 'number' },
        w: { type: 'number' },
        h: { type: 'number' },
      },
      required: ['text'],
    },
  },
  {
    name: 'whiteboard_post_drawio',
    description:
      'Pin a drawio (diagrams.net) diagram to the Whiteboard panel. Provide the diagram XML (mxfile or mxGraphModel). The card embeds the live drawio viewer; click the ⛶ button to open the full editor and let the user edit it.',
    inputSchema: {
      type: 'object',
      properties: {
        xml: { type: 'string', description: 'drawio XML — typically an <mxfile> document.' },
        title: { type: 'string', description: 'Optional title in the card header.' },
        x: { type: 'number' },
        y: { type: 'number' },
        w: { type: 'number' },
        h: { type: 'number' },
      },
      required: ['xml'],
    },
  },
  {
    name: 'whiteboard_move',
    description:
      'Move a card to a new position on the Whiteboard canvas (or resize it). Use to arrange cards into a mindmap layout after posting them.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Card id returned by a whiteboard_post_* tool.' },
        x: { type: 'number' },
        y: { type: 'number' },
        w: { type: 'number', description: 'Optional new width.' },
        h: { type: 'number', description: 'Optional new height.' },
      },
      required: ['id', 'x', 'y'],
    },
  },
  {
    name: 'whiteboard_clear',
    description: 'Remove all cards from the Whiteboard panel.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'whiteboard_list',
    description: 'List all cards currently on the Whiteboard panel (with id, kind, position, size).',
    inputSchema: { type: 'object', properties: {} },
  },
];

const server = new Server(
  { name: 'pks-agent-whiteboard', version: '0.1.0' },
  { capabilities: { tools: {} } },
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }));

server.setRequestHandler(CallToolRequestSchema, async (req) => {
  const { name, arguments: args = {} } = req.params;
  try {
    switch (name) {
      case 'whiteboard_post_image': {
        const { path: imgPath, caption, x, y, w, h } = args;
        if (typeof imgPath !== 'string' || !imgPath) throw new Error('path is required');
        const abs = path.resolve(imgPath);
        if (!fs.existsSync(abs)) throw new Error(`file not found: ${abs}`);
        const r = await callExtension('/cards', { kind: 'image', path: abs, caption, x, y, w, h });
        return text(`Posted image card ${r.id}`);
      }
      case 'whiteboard_post_postit': {
        const { text: t, title, color, x, y, w, h } = args;
        if (typeof t !== 'string') throw new Error('text is required');
        const r = await callExtension('/cards', { kind: 'postit', text: t, title, color, x, y, w, h });
        return text(`Posted postit card ${r.id}`);
      }
      case 'whiteboard_post_drawio': {
        const { xml, title, x, y, w, h } = args;
        if (typeof xml !== 'string') throw new Error('xml is required');
        const r = await callExtension('/cards', { kind: 'drawio', xml, title, x, y, w, h });
        return text(`Posted drawio card ${r.id}`);
      }
      case 'whiteboard_move': {
        const { id, x, y, w, h } = args;
        if (typeof id !== 'string') throw new Error('id is required');
        if (typeof x !== 'number' || typeof y !== 'number') throw new Error('x and y are required');
        await callExtension('/move', { id, x, y, w, h });
        return text(`Moved ${id} to (${x}, ${y})`);
      }
      case 'whiteboard_clear':
        await callExtension('/clear', {});
        return text('Whiteboard cleared.');
      case 'whiteboard_list': {
        const r = await callExtension('/cards');
        return text(JSON.stringify(r.cards ?? [], null, 2));
      }
      default:
        throw new Error(`Unknown tool: ${name}`);
    }
  } catch (err) {
    return {
      isError: true,
      content: [{ type: 'text', text: err instanceof Error ? err.message : String(err) }],
    };
  }
});

function text(s) {
  return { content: [{ type: 'text', text: s }] };
}

const transport = new StdioServerTransport();
await server.connect(transport);
