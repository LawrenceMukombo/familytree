import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const outDir = path.join(root, 'dist', 'web');
fs.mkdirSync(outDir, { recursive: true });

// Copy static PWA assets
const publicDir = path.join(root, 'web', 'public');
if (fs.existsSync(publicDir)) {
  fs.cpSync(publicDir, outDir, { recursive: true });
}
fs.copyFileSync(path.join(root, 'web', 'index.html'), path.join(outDir, 'index.html'));

const buildId = `build_${Date.now()}`;
const versionInfo = {
  version: '1.0.0',
  buildId,
  builtAt: new Date().toISOString(),
  notes: 'Latest KinWeave Web, Windows & Android update',
};
fs.writeFileSync(path.join(outDir, 'version.json'), JSON.stringify(versionInfo, null, 2));

// Bundle React + TypeScript + CSS with esbuild (no Vite)
await esbuild.build({
  entryPoints: [path.join(root, 'web', 'src', 'main.tsx')],
  bundle: true,
  minify: process.env.NODE_ENV === 'production',
  sourcemap: true,
  format: 'esm',
  target: ['es2022', 'chrome100', 'edge100', 'firefox100', 'safari15'],
  outfile: path.join(outDir, 'assets', 'app.js'),
  loader: {
    '.css': 'css',
    '.svg': 'dataurl',
    '.png': 'dataurl',
  },
  define: {
    'process.env.NODE_ENV': JSON.stringify(process.env.NODE_ENV || 'development'),
    '__KINWEAVE_BUILD_ID__': JSON.stringify(buildId),
  },
  alias: {
    '@shared': path.join(root, 'shared'),
  },
});

console.log(`Web bundle built successfully -> dist/web (${buildId})`);
