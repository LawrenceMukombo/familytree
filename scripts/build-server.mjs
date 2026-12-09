import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const outDir = path.join(root, 'dist', 'server');
fs.mkdirSync(outDir, { recursive: true });

await esbuild.build({
  entryPoints: [
    path.join(root, 'server', 'index.ts'),
    path.join(root, 'server', 'db', 'migrateCli.ts'),
  ],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  sourcemap: true,
  outdir: outDir,
  packages: 'external',
  alias: {
    '@shared': path.join(root, 'shared'),
  },
});

// Copy SQL migrations alongside compiled server
const migrationsSrc = path.join(root, 'server', 'db', 'migrations');
const migrationsDest = path.join(outDir, 'db', 'migrations');
fs.mkdirSync(migrationsDest, { recursive: true });
fs.cpSync(migrationsSrc, migrationsDest, { recursive: true });

console.log('Server bundle built successfully -> dist/server');
