import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import * as os from 'node:os';
import * as path from 'node:path';
import * as fs from 'node:fs';

const ENDPOINT_FILE = path.join(os.tmpdir(), `whiteboard-test-${process.pid}.json`);
process.env.WHITEBOARD_ENDPOINT_FILE = ENDPOINT_FILE;

const { startIpcServer, stopIpcServer } = await import('../dist/test-entry.mjs');

const state = {
  /** @type {any[]} */ cards: [],
  cleared: 0,
  /** @type {any[]} */ moves: [],
  /** @type {any[]} */ updates: [],
  slot: { x: 10, y: 20 },
};

const hooks = {
  onCard: (c) => state.cards.push(c),
  onClear: () => {
    state.cards = [];
    state.cleared++;
  },
  onList: () => state.cards.slice(),
  onMove: (id, geom) => {
    state.moves.push({ id, ...geom });
    const c = state.cards.find((x) => x.id === id);
    if (!c) return false;
    Object.assign(c, geom);
    return true;
  },
  onUpdate: (id, patch) => {
    state.updates.push({ id, patch });
    const c = state.cards.find((x) => x.id === id);
    if (!c) return false;
    Object.assign(c, patch);
    return true;
  },
  pickNextSlot: () => state.slot,
};

let endpoint;

before(async () => {
  endpoint = await startIpcServer(hooks);
});

after(() => {
  stopIpcServer();
  if (fs.existsSync(ENDPOINT_FILE)) fs.unlinkSync(ENDPOINT_FILE);
});

function call(method, pathname, body) {
  return fetch(`${endpoint.url}${pathname}`, {
    method,
    headers: {
      authorization: `Bearer ${endpoint.token}`,
      'content-type': 'application/json',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

test('binds 127.0.0.1 with random port and writes endpoint file', () => {
  assert.match(endpoint.url, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.equal(endpoint.token.length, 48);
  assert.ok(fs.existsSync(ENDPOINT_FILE));
  const ep = JSON.parse(fs.readFileSync(ENDPOINT_FILE, 'utf8'));
  assert.equal(ep.url, endpoint.url);
  assert.equal(ep.token, endpoint.token);
});

test('rejects requests without bearer token', async () => {
  const res = await fetch(`${endpoint.url}/cards`);
  assert.equal(res.status, 401);
});

test('POST /cards rejects unknown kind', async () => {
  const res = await call('POST', '/cards', { kind: 'whatever' });
  assert.equal(res.status, 400);
});

test('POST /cards (image) requires path', async () => {
  const res = await call('POST', '/cards', { kind: 'image' });
  assert.equal(res.status, 400);
});

test('POST /cards (image) auto-places using pickNextSlot', async () => {
  const res = await call('POST', '/cards', { kind: 'image', path: '/tmp/a.png' });
  assert.equal(res.status, 200);
  const body = await res.json();
  const card = state.cards.find((c) => c.id === body.id);
  assert.ok(card);
  assert.equal(card.kind, 'image');
  assert.equal(card.x, 10);
  assert.equal(card.y, 20);
  assert.equal(card.w, 320);
  assert.equal(card.h, 240);
});

test('POST /cards (postit) accepts color + explicit position', async () => {
  const res = await call('POST', '/cards', {
    kind: 'postit',
    text: 'hello',
    color: 'pink',
    x: 100,
    y: 200,
  });
  assert.equal(res.status, 200);
  const id = (await res.json()).id;
  const card = state.cards.find((c) => c.id === id);
  assert.equal(card.text, 'hello');
  assert.equal(card.color, 'pink');
  assert.equal(card.x, 100);
  assert.equal(card.y, 200);
});

test('POST /cards (drawio) requires xml', async () => {
  const bad = await call('POST', '/cards', { kind: 'drawio' });
  assert.equal(bad.status, 400);
  const ok = await call('POST', '/cards', { kind: 'drawio', xml: '<mxfile/>' });
  assert.equal(ok.status, 200);
});

test('POST /move updates a card', async () => {
  const id = state.cards[0].id;
  const res = await call('POST', '/move', { id, x: 999, y: 888 });
  assert.equal(res.status, 200);
  assert.equal(state.cards[0].x, 999);
  assert.equal(state.cards[0].y, 888);
});

test('POST /move returns 404 for unknown id', async () => {
  // pre-test setup: drain test-only hook so non-existing id reports 404
  const onMove = hooks.onMove;
  hooks.onMove = () => false;
  const res = await call('POST', '/move', { id: 'nope', x: 0, y: 0 });
  hooks.onMove = onMove;
  assert.equal(res.status, 404);
});

test('GET /cards returns list', async () => {
  const res = await call('GET', '/cards');
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.ok(Array.isArray(body.cards));
  assert.equal(body.cards.length, state.cards.length);
});

test('POST /clear empties the board', async () => {
  const before = state.cleared;
  const res = await call('POST', '/clear', {});
  assert.equal(res.status, 200);
  assert.equal(state.cleared, before + 1);
  assert.equal(state.cards.length, 0);
});
