import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { config } from './config.ts';
import { runMigrations } from './db/migrate.ts';
import { requireAuth, type AuthenticatedRequest } from './middleware/auth.ts';
import { broadcastAppUpdate } from './services/syncBroadcaster.ts';
import authRoutes from './routes/auth.ts';
import treeRoutes from './routes/trees.ts';
import treeDataRoutes from './routes/treeData.ts';
import mediaRoutes from './routes/media.ts';
import collabRoutes from './routes/collab.ts';
import adminRoutes from './routes/admin.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export function createApp() {
  const app = express();

  if (config.trustProxy) {
    app.set('trust proxy', 1);
  }

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:', 'blob:', 'http:', 'https:'],
          connectSrc: ["'self'", 'http:', 'https:'],
          manifestSrc: ["'self'"],
          workerSrc: ["'self'"],
        },
      },
    })
  );

  // Cross-platform CORS for Web, Windows (Electron), and Android (Capacitor) clients
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin) {
      const allowed =
        origin === config.appOrigin ||
        origin === 'https://familytree.lamtoninvestments.com' ||
        origin === 'http://familytree.lamtoninvestments.com' ||
        origin.startsWith('http://localhost') ||
        origin.startsWith('https://localhost') ||
        origin.startsWith('http://127.0.0.1') ||
        origin.startsWith('http://192.168.') ||
        origin.startsWith('http://10.') ||
        origin === 'capacitor://localhost' ||
        origin === 'file://';
      if (allowed) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Access-Control-Allow-Credentials', 'true');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, PUT, DELETE, OPTIONS');
      }
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  // Prevent search engines from indexing private family data
  app.use((_req, res, next) => {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    next();
  });

  app.use(express.json({ limit: '10mb' }));
  app.use(cookieParser());

  // Health & OTA App Update Version endpoints
  app.get('/api/health', (_req, res) => {
    res.json({
      success: true,
      message: 'KinWeave Family Tree API is running.',
      data: { status: 'ok', version: '1.0.0' },
    });
  });

  const readVersionManifest = () => {
    const versionFile = path.resolve(process.cwd(), 'dist', 'web', 'version.json');
    if (fs.existsSync(versionFile)) {
      try {
        return JSON.parse(fs.readFileSync(versionFile, 'utf8')) as {
          version: string;
          buildId: string;
          builtAt: string;
          notes: string;
        };
      } catch {
        // fallback below
      }
    }
    return {
      version: '1.0.0',
      buildId: 'dev',
      builtAt: new Date().toISOString(),
      notes: 'KinWeave Family Tree',
    };
  };

  app.get('/api/app-version', (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    res.json({
      success: true,
      message: 'Current app version retrieved.',
      data: readVersionManifest(),
    });
  });

  app.get('/api/ota/manifest', (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    const manifestFile = path.resolve(process.cwd(), 'dist', 'web', 'ota-manifest.json');
    if (fs.existsSync(manifestFile)) {
      try {
        const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
        res.json({
          success: true,
          message: 'OTA bundle manifest retrieved.',
          data: manifest,
        });
        return;
      } catch {
        // fall through to 404
      }
    }
    res.status(404).json({
      success: false,
      message: 'OTA manifest not available yet.',
      code: 'OTA_MANIFEST_UNAVAILABLE',
    });
  });

  app.post('/api/app-update/notify', requireAuth, (req: AuthenticatedRequest, res) => {
    const manifest = readVersionManifest();
    const notes = typeof req.body?.notes === 'string' && req.body.notes.trim()
      ? req.body.notes.trim().slice(0, 300)
      : manifest.notes;
    const notifiedClients = broadcastAppUpdate({
      version: manifest.version,
      buildId: manifest.buildId,
      notes,
    });
    res.json({
      success: true,
      message: `Update notification pushed to ${notifiedClients} connected device(s).`,
      data: { ...manifest, notes, notifiedClients },
    });
  });

  // API routes
  app.use('/api/auth', authRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api/trees', treeRoutes);
  app.use('/api/trees/:treeId', treeDataRoutes);
  app.use('/api/trees/:treeId', mediaRoutes);
  app.use('/api/trees/:treeId', collabRoutes);

  // Serve built first-class Web / PWA client
  const webDistDir = path.resolve(process.cwd(), 'dist', 'web');
  if (fs.existsSync(webDistDir)) {
    app.use(
      express.static(webDistDir, {
        setHeaders(res, filePath) {
          if (filePath.endsWith('sw.js') || filePath.endsWith('index.html') || filePath.endsWith('app.js') || filePath.endsWith('app.css')) {
            res.setHeader('Cache-Control', 'no-cache');
          }
          if (filePath.endsWith('sw.js')) {
            res.setHeader('Service-Worker-Allowed', '/');
          } else if (filePath.endsWith('manifest.webmanifest')) {
            res.setHeader('Content-Type', 'application/manifest+json');
          }
        },
      })
    );

    // SPA fallback for client routes (never swallows /api/*)
    app.get(/^(?!\/api\/).*/, (_req, res) => {
      res.sendFile(path.join(webDistDir, 'index.html'));
    });
  }

  // Centralized safe error handler (never leaks raw stack traces)
  app.use((_err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.status(500).json({
      success: false,
      message: 'An unexpected error occurred. Please try again.',
      code: 'INTERNAL_ERROR',
    });
  });

  return app;
}

// Start server when run directly
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
  runMigrations()
    .then(() => {
      const app = createApp();
      const host = process.env.HOST || '0.0.0.0';
      app.listen(config.port, host, () => {
        console.log(`KinWeave Family Tree server listening on http://${host === '0.0.0.0' ? 'localhost' : host}:${config.port}`);
      });
    })
    .catch((err) => {
      console.error('Failed to start server:', err);
      process.exit(1);
    });
}
