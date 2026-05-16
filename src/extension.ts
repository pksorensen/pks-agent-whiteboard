import * as vscode from 'vscode';
import { WhiteboardViewProvider } from './whiteboardView';
import { startIpcServer, stopIpcServer, getEndpoint } from './ipcServer';

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const view = new WhiteboardViewProvider(context.extensionUri);

  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(
      'pks-agent-whiteboard.boardView',
      view,
      { webviewOptions: { retainContextWhenHidden: true } },
    ),
  );

  const ipc = await startIpcServer({
    onCard: (card) => view.addCard(card),
    onClear: () => view.clear(),
    onList: () => view.listCards(),
    onMove: (id, geom) => view.moveCard(id, geom),
    onUpdate: (id, patch) => view.updateCard(id, patch),
    pickNextSlot: (kind) => view.pickNextSlot(kind),
  });
  context.subscriptions.push({ dispose: () => stopIpcServer() });

  context.subscriptions.push(
    vscode.commands.registerCommand('pks-agent-whiteboard.clear', () => view.clear()),
    vscode.commands.registerCommand('pks-agent-whiteboard.showEndpoint', () => {
      const ep = getEndpoint();
      if (!ep) {
        vscode.window.showWarningMessage('Whiteboard IPC not running.');
        return;
      }
      vscode.window.showInformationMessage(
        `Whiteboard IPC: ${ep.url} (token at ${ep.endpointFile})`,
      );
    }),
    vscode.commands.registerCommand('pks-agent-whiteboard.copyMcpConfig', async () => {
      const serverPath = vscode.Uri.joinPath(
        context.extensionUri,
        'mcp-server',
        'dist',
        'server.mjs',
      ).fsPath;
      const cmd = `claude mcp add whiteboard -- node ${serverPath}`;
      await vscode.env.clipboard.writeText(cmd);
      vscode.window.showInformationMessage(
        'Copied: claude mcp add whiteboard -- node <path> (paste in a terminal)',
      );
    }),
  );

  console.log(`[whiteboard] IPC listening on ${ipc.url}`);
}

export function deactivate(): void {
  stopIpcServer();
}
