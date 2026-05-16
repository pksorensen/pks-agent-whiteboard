#!/usr/bin/env node
// Bundles the VS Code extension and the stdio MCP server.
// The published VSIX ships zero node_modules — both entry points are fully bundled.

import { build, context } from 'esbuild';
import { existsSync, rmSync } from 'node:fs';

const watch = process.argv.includes('--watch');

const common = {
  bundle: true,
  sourcemap: true,
  target: 'node20',
  logLevel: 'info',
};

const extensionOptions = {
  ...common,
  entryPoints: ['src/extension.ts'],
  outfile: 'dist/extension.js',
  platform: 'node',
  format: 'cjs',
  external: ['vscode'],
};

const mcpOptions = {
  ...common,
  entryPoints: ['mcp-server/server.mjs'],
  outfile: 'mcp-server/dist/server.mjs',
  platform: 'node',
  format: 'esm',
  banner: { js: '#!/usr/bin/env node' },
};

const testEntryOptions = {
  ...common,
  entryPoints: ['src/test-entry.ts'],
  outfile: 'dist/test-entry.mjs',
  platform: 'node',
  format: 'esm',
};

for (const dir of ['dist', 'mcp-server/dist']) {
  if (existsSync(dir)) rmSync(dir, { recursive: true });
}

if (watch) {
  const ctxs = await Promise.all([
    context(extensionOptions),
    context(mcpOptions),
    context(testEntryOptions),
  ]);
  await Promise.all(ctxs.map((c) => c.watch()));
  console.log('[esbuild] watching...');
} else {
  await Promise.all([
    build(extensionOptions),
    build(mcpOptions),
    build(testEntryOptions),
  ]);
  console.log('[esbuild] build done');
}
