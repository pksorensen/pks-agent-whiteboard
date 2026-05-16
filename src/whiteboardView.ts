import * as vscode from 'vscode';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { Card } from './types';
import { DEFAULT_SIZES } from './types';

export class WhiteboardViewProvider implements vscode.WebviewViewProvider {
  private view: vscode.WebviewView | undefined;
  private cards: Card[] = [];
  private cascade = { x: 40, y: 40 };

  constructor(private readonly extensionUri: vscode.Uri) {}

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    view.webview.options = {
      enableScripts: true,
      localResourceRoots: [
        vscode.Uri.joinPath(this.extensionUri, 'media'),
        vscode.Uri.file('/'),
      ],
    };
    view.webview.html = this.renderHtml(view.webview);
    view.webview.onDidReceiveMessage((msg) => this.onMessage(msg));
    this.post({ type: 'reset', cards: this.cards.map((c) => this.toWire(c)) });
  }

  addCard(card: Card): void {
    this.cards.push(card);
    if (this.cards.length > 500) this.cards.shift();
    this.post({ type: 'card', card: this.toWire(card) });
  }

  clear(): void {
    this.cards = [];
    this.cascade = { x: 40, y: 40 };
    this.post({ type: 'reset', cards: [] });
  }

  listCards(): Card[] {
    return this.cards.slice();
  }

  moveCard(id: string, geom: { x: number; y: number; w?: number; h?: number }): boolean {
    const c = this.cards.find((x) => x.id === id);
    if (!c) return false;
    c.x = geom.x;
    c.y = geom.y;
    if (geom.w !== undefined) c.w = geom.w;
    if (geom.h !== undefined) c.h = geom.h;
    this.post({ type: 'moved', id, x: c.x, y: c.y, w: c.w, h: c.h });
    return true;
  }

  updateCard(id: string, patch: Partial<Card>): boolean {
    const c = this.cards.find((x) => x.id === id);
    if (!c) return false;
    Object.assign(c, patch);
    this.post({ type: 'card', card: this.toWire(c), replace: true });
    return true;
  }

  pickNextSlot(kind: Card['kind']): { x: number; y: number } {
    const slot = { x: this.cascade.x, y: this.cascade.y };
    this.cascade.x += 36;
    this.cascade.y += 28;
    if (this.cascade.x > 360) this.cascade = { x: 40, y: 40 + (this.cascade.y % 60) };
    void kind;
    return slot;
  }

  private toWire(card: Card): Card & { src?: string } {
    if (card.kind !== 'image' || !this.view) return card;
    const fileUri = vscode.Uri.file(path.resolve(card.path));
    const src = this.view.webview.asWebviewUri(fileUri).toString();
    return { ...card, src };
  }

  private onMessage(msg: { type: string; [k: string]: unknown }): void {
    if (msg.type === 'open' && typeof msg.path === 'string') {
      const target = path.resolve(msg.path);
      if (fs.existsSync(target)) {
        vscode.commands.executeCommand('vscode.open', vscode.Uri.file(target));
      } else {
        vscode.window.showWarningMessage(`Whiteboard: file not found — ${target}`);
      }
      return;
    }
    if (
      msg.type === 'move' &&
      typeof msg.id === 'string' &&
      typeof msg.x === 'number' &&
      typeof msg.y === 'number'
    ) {
      this.moveCard(msg.id, {
        x: msg.x,
        y: msg.y,
        w: typeof msg.w === 'number' ? msg.w : undefined,
        h: typeof msg.h === 'number' ? msg.h : undefined,
      });
      return;
    }
    if (msg.type === 'remove' && typeof msg.id === 'string') {
      this.cards = this.cards.filter((c) => c.id !== msg.id);
      this.post({ type: 'removed', id: msg.id });
    }
    if (msg.type === 'edit' && typeof msg.id === 'string') {
      // Patch text / xml back from webview editors (postit, drawio).
      const patch: Partial<Card> = {};
      if (typeof msg.text === 'string') (patch as { text: string }).text = msg.text;
      if (typeof msg.xml === 'string') (patch as { xml: string }).xml = msg.xml;
      if (Object.keys(patch).length) this.updateCard(msg.id, patch);
    }
  }

  private post(msg: unknown): void {
    this.view?.webview.postMessage(msg);
  }

  private renderHtml(webview: vscode.Webview): string {
    const mediaRoot = vscode.Uri.joinPath(this.extensionUri, 'media');
    const cssUri = webview.asWebviewUri(vscode.Uri.joinPath(mediaRoot, 'whiteboard.css'));
    const jsUri = webview.asWebviewUri(vscode.Uri.joinPath(mediaRoot, 'whiteboard.js'));
    const nonce = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString('hex');
    const csp = [
      `default-src 'none'`,
      `img-src ${webview.cspSource} data: blob:`,
      `style-src ${webview.cspSource} 'unsafe-inline'`,
      `script-src 'nonce-${nonce}'`,
      `font-src ${webview.cspSource}`,
      `frame-src https://embed.diagrams.net https://viewer.diagrams.net`,
    ].join('; ');
    const defaults = JSON.stringify(DEFAULT_SIZES);
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta http-equiv="Content-Security-Policy" content="${csp}" />
<link rel="stylesheet" href="${cssUri}" />
<title>Whiteboard</title>
</head>
<body>
<div id="hint" class="hint">
  Empty whiteboard.<br/>
  <small>Ask the agent to call <code>whiteboard_post_image</code>, <code>whiteboard_post_postit</code>, or <code>whiteboard_post_drawio</code>.</small><br/>
  <small>Pan: drag empty space. Zoom: ctrl/cmd + scroll. Drag cards by their header.</small>
</div>
<div id="viewport" class="viewport">
  <div id="world" class="world"></div>
</div>
<div id="zoom-readout" class="zoom-readout">100%</div>
<script nonce="${nonce}">window.WHITEBOARD_DEFAULTS = ${defaults};</script>
<script nonce="${nonce}" src="${jsUri}"></script>
</body>
</html>`;
  }
}
