import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import * as readline from 'node:readline';
import * as os from 'node:os';
import * as path from 'node:path';
import * as fs from 'node:fs';

const ENDPOINT_FILE = path.join(os.tmpdir(), `whiteboard-mcp-test-${process.pid}.json`);
process.env.WHITEBOARD_ENDPOINT_FILE = ENDPOINT_FILE;

const { startIpcServer, stopIpcServer } = await import('../dist/test-entry.mjs');

const state = { cards: [], slot: { x: 0, y: 0 } };
const hooks = {
  onCard: (c) => state.cards.push(c),
  onClear: () => (state.cards = []),
  onList: () => state.cards.slice(),
  onMove: () => true,
  onUpdate: () => true,
  pickNextSlot: () => state.slot,
};

let endpoint;
let mcp;

function startMcp() {
  const child = spawn('node', ['mcp-server/dist/server.mjs'], {
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, WHITEBOARD_ENDPOINT_FILE: ENDPOINT_FILE },
  });

  const rl = readline.createInterface({ input: child.stdout });
  const waiters = new Map();
  let nextId = 1;

  rl.on('line', (line) => {
    const t = line.trim();
    if (!t) return;
    let msg;
    try {
      msg = JSON.parse(t);
    } catch {
      return;
    }
    if (msg.id !== undefined && waiters.has(msg.id)) {
      waiters.get(msg.id)(msg);
      waiters.delete(msg.id);
    }
  });

  // Surface server stderr if anything explodes
  child.stderr.on('data', (b) => process.stderr.write(`[mcp-stderr] ${b}`));

  return {
    child,
    send(method, params) {
      const id = nextId++;
      const p = new Promise((resolve, reject) => {
        const t = setTimeout(() => {
          waiters.delete(id);
          reject(new Error(`Timeout waiting for ${method} id=${id}`));
        }, 5000);
        waiters.set(id, (msg) => {
          clearTimeout(t);
          resolve(msg);
        });
      });
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
      return p;
    },
    notify(method, params) {
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n');
    },
    close() {
      child.kill();
    },
  };
}

before(async () => {
  endpoint = await startIpcServer(hooks);
  mcp = startMcp();
  const init = await mcp.send('initialize', {
    protocolVersion: '2024-11-05',
    capabilities: {},
    clientInfo: { name: 'whiteboard-test', version: '0.0.0' },
  });
  assert.ok(init.result, 'initialize result should exist');
  mcp.notify('notifications/initialized', {});
});

after(() => {
  mcp?.close();
  stopIpcServer();
  if (fs.existsSync(ENDPOINT_FILE)) fs.unlinkSync(ENDPOINT_FILE);
});

test('tools/list returns the six whiteboard tools', async () => {
  const res = await mcp.send('tools/list', {});
  const names = res.result.tools.map((t) => t.name).sort();
  assert.deepEqual(names, [
    'whiteboard_clear',
    'whiteboard_list',
    'whiteboard_move',
    'whiteboard_post_drawio',
    'whiteboard_post_image',
    'whiteboard_post_postit',
  ]);
});

test('tools/call whiteboard_post_postit forwards to IPC', async () => {
  const res = await mcp.send('tools/call', {
    name: 'whiteboard_post_postit',
    arguments: { text: 'hello from test', color: 'green', title: 'note' },
  });
  assert.ok(!res.result.isError, JSON.stringify(res.result));
  const last = state.cards.at(-1);
  assert.equal(last.kind, 'postit');
  assert.equal(last.text, 'hello from test');
  assert.equal(last.color, 'green');
  assert.equal(last.title, 'note');
});

test('tools/call whiteboard_post_image errors on missing file', async () => {
  const res = await mcp.send('tools/call', {
    name: 'whiteboard_post_image',
    arguments: { path: '/tmp/definitely-does-not-exist-1234.png' },
  });
  assert.equal(res.result.isError, true);
});

test('tools/call whiteboard_post_drawio forwards xml', async () => {
  const xml = '<mxfile><diagram>x</diagram></mxfile>';
  const res = await mcp.send('tools/call', {
    name: 'whiteboard_post_drawio',
    arguments: { xml, title: 'arch' },
  });
  assert.ok(!res.result.isError);
  const last = state.cards.at(-1);
  assert.equal(last.kind, 'drawio');
  assert.equal(last.xml, xml);
});

test('tools/call whiteboard_clear empties the board', async () => {
  const res = await mcp.send('tools/call', { name: 'whiteboard_clear', arguments: {} });
  assert.ok(!res.result.isError);
  assert.equal(state.cards.length, 0);
});
