import * as esbuild from 'esbuild';
import crypto from 'node:crypto';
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
  version: '1.1.0',
  buildId,
  builtAt: new Date().toISOString(),
  notes: 'Latest KinWeave Web, Windows & Android OTA update',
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

// Generate SHA-256 OTA manifest for Windows (Electron) and Android (Capacitor) clients
function collectOtaFiles(dir, baseDir = dir) {
  const entries = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      entries.push(...collectOtaFiles(full, baseDir));
    } else if (entry.isFile()) {
      const rel = path.relative(baseDir, full).split(path.sep).join('/');
      // Skip sourcemaps and the manifest itself to keep OTA downloads small and fast
      if (rel.endsWith('.map') || rel === 'ota-manifest.json') continue;
      const buf = fs.readFileSync(full);
      const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
      entries.push({ path: rel, url: `/${rel}`, sha256, size: buf.length });
    }
  }
  return entries.sort((a, b) => a.path.localeCompare(b.path));
}

const otaFiles = collectOtaFiles(outDir);
const otaManifest = {
  ...versionInfo,
  otaSchema: 1,
  totalBytes: otaFiles.reduce((sum, f) => sum + f.size, 0),
  files: otaFiles,
};
fs.writeFileSync(path.join(outDir, 'ota-manifest.json'), JSON.stringify(otaManifest, null, 2));

console.log(`Web bundle built successfully -> dist/web (${buildId}, ${otaFiles.length} OTA files)`);
