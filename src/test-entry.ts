// Test bootstrap — exposes pure-Node modules (no vscode imports) so node:test
// files in ESM can import the real implementation.
export { startIpcServer, stopIpcServer, getEndpoint } from './ipcServer';
export type { Card, ImageCard, PostitCard, DrawioCard, PostitColor } from './types';
export { DEFAULT_SIZES } from './types';
