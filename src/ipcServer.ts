import * as http from 'node:http';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import * as crypto from 'node:crypto';
import type { Card, PostitColor } from './types';
import { DEFAULT_SIZES } from './types';

export interface IpcHooks {
  onCard: (card: Card) => void;
  onClear: () => void;
  onList: () => Card[];
  onMove: (id: string, geom: { x: number; y: number; w?: number; h?: number }) => boolean;
  onUpdate: (id: string, patch: Partial<Card>) => boolean;
  pickNextSlot: (kind: Card['kind']) => { x: number; y: number };
}

export interface Endpoint {
  url: string;
  token: string;
  endpointFile: string;
  pid: number;
}

let server: http.Server | undefined;
let endpoint: Endpoint | undefined;

const ENDPOINT_FILE =
  process.env.WHITEBOARD_ENDPOINT_FILE ??
  path.join(os.homedir(), '.pks-agent-whiteboard', 'endpoint.json');
const ENDPOINT_DIR = path.dirname(ENDPOINT_FILE);

const POSTIT_COLORS: PostitColor[] = ['yellow', 'pink', 'blue', 'green', 'purple', 'orange'];

export async function startIpcServer(hooks: IpcHooks): Promise<Endpoint> {
  const token = crypto.randomBytes(24).toString('hex');

  server = http.createServer((req, res) => handle(req, res, token, hooks));

  await new Promise<void>((resolve, reject) => {
    server!.once('error', reject);
    server!.listen(0, '127.0.0.1', () => resolve());
  });

  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('Failed to bind IPC port');
  const url = `http://127.0.0.1:${addr.port}`;

  fs.mkdirSync(ENDPOINT_DIR, { recursive: true, mode: 0o700 });
  const payload = { url, token, pid: process.pid, startedAt: new Date().toISOString() };
  fs.writeFileSync(ENDPOINT_FILE, JSON.stringify(payload, null, 2), { mode: 0o600 });

  endpoint = { url, token, endpointFile: ENDPOINT_FILE, pid: process.pid };
  return endpoint;
}

export function stopIpcServer(): void {
  if (server) {
    server.close();
    server = undefined;
  }
  if (endpoint && fs.existsSync(ENDPOINT_FILE)) {
    try {
      const current = JSON.parse(fs.readFileSync(ENDPOINT_FILE, 'utf8'));
      if (current.pid === endpoint.pid) fs.unlinkSync(ENDPOINT_FILE);
    } catch {
      // ignore
    }
  }
  endpoint = undefined;
}

export function getEndpoint(): Endpoint | undefined {
  return endpoint;
}

function handle(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  token: string,
  hooks: IpcHooks,
): void {
  if (req.headers['authorization'] !== `Bearer ${token}`) {
    return json(res, 401, { error: 'unauthorized' });
  }

  const url = new URL(req.url ?? '/', 'http://localhost');

  if (req.method === 'POST' && url.pathname === '/cards') {
    readJson(req)
      .then((body) => {
        const card = normalizeCard(body, hooks);
        hooks.onCard(card);
        json(res, 200, { ok: true, id: card.id });
      })
      .catch((err: Error) => json(res, 400, { error: err.message }));
    return;
  }

  if (req.method === 'POST' && url.pathname === '/move') {
    readJson(req)
      .then((body) => {
        const obj = asObject(body);
        const id = requireString(obj, 'id');
        const x = requireNumber(obj, 'x');
        const y = requireNumber(obj, 'y');
        const w = optionalNumber(obj, 'w');
        const h = optionalNumber(obj, 'h');
        const ok = hooks.onMove(id, { x, y, w, h });
        json(res, ok ? 200 : 404, { ok });
      })
      .catch((err: Error) => json(res, 400, { error: err.message }));
    return;
  }

  if (req.method === 'POST' && url.pathname === '/update') {
    readJson(req)
      .then((body) => {
        const obj = asObject(body);
        const id = requireString(obj, 'id');
        const ok = hooks.onUpdate(id, obj as Partial<Card>);
        json(res, ok ? 200 : 404, { ok });
      })
      .catch((err: Error) => json(res, 400, { error: err.message }));
    return;
  }

  if (req.method === 'POST' && url.pathname === '/clear') {
    hooks.onClear();
    return json(res, 200, { ok: true });
  }

  if (req.method === 'GET' && url.pathname === '/cards') {
    return json(res, 200, { cards: hooks.onList() });
  }

  json(res, 404, { error: 'not found' });
}

function normalizeCard(raw: unknown, hooks: IpcHooks): Card {
  const obj = asObject(raw);
  const kind = obj.kind;
  if (kind !== 'image' && kind !== 'postit' && kind !== 'drawio') {
    throw new Error('kind must be "image" | "postit" | "drawio"');
  }
  const id = typeof obj.id === 'string' ? obj.id : crypto.randomUUID();
  const createdAt = new Date().toISOString();

  const slot = hooks.pickNextSlot(kind);
  const size = DEFAULT_SIZES[kind];
  const x = optionalNumber(obj, 'x') ?? slot.x;
  const y = optionalNumber(obj, 'y') ?? slot.y;
  const w = optionalNumber(obj, 'w') ?? size.w;
  const h = optionalNumber(obj, 'h') ?? size.h;

  if (kind === 'image') {
    const p = requireString(obj, 'path');
    return {
      kind,
      id,
      createdAt,
      x,
      y,
      w,
      h,
      path: p,
      caption: typeof obj.caption === 'string' ? obj.caption : undefined,
    };
  }
  if (kind === 'postit') {
    const text = requireString(obj, 'text');
    const rawColor = typeof obj.color === 'string' ? obj.color : 'yellow';
    const color = (POSTIT_COLORS as string[]).includes(rawColor)
      ? (rawColor as PostitColor)
      : 'yellow';
    return {
      kind,
      id,
      createdAt,
      x,
      y,
      w,
      h,
      text,
      color,
      title: typeof obj.title === 'string' ? obj.title : undefined,
    };
  }
  const xml = requireString(obj, 'xml');
  return {
    kind,
    id,
    createdAt,
    x,
    y,
    w,
    h,
    xml,
    title: typeof obj.title === 'string' ? obj.title : undefined,
  };
}

function asObject(raw: unknown): Record<string, unknown> {
  if (typeof raw !== 'object' || raw === null) throw new Error('body must be an object');
  return raw as Record<string, unknown>;
}

function requireString(obj: Record<string, unknown>, key: string): string {
  const v = obj[key];
  if (typeof v !== 'string' || v.length === 0) throw new Error(`${key} is required`);
  return v;
}

function requireNumber(obj: Record<string, unknown>, key: string): number {
  const v = obj[key];
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`${key} is required (number)`);
  return v;
}

function optionalNumber(obj: Record<string, unknown>, key: string): number | undefined {
  const v = obj[key];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`${key} must be a number`);
  return v;
}

function json(res: http.ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

function readJson(req: http.IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch (e) {
        reject(e instanceof Error ? e : new Error(String(e)));
      }
    });
    req.on('error', reject);
  });
}
