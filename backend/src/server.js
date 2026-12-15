import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import helmet from 'helmet';
import session from 'express-session';
import createMemoryStore from 'memorystore';
import { rateLimit } from 'express-rate-limit';
import { config } from './config.js';
import { authRouter } from './auth.js';
import { api } from './routes.js';
import { logError } from './audit.js';

const app = express();
const MemoryStore = createMemoryStore(session);
const staticDir = process.env.STATIC_DIR || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../public');

app.disable('x-powered-by');
if (config.trustProxy) app.set('trust proxy', 1);

app.use(
  helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        imgSrc: ["'self'", 'data:'],
        fontSrc: ["'self'"],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'none'"],
        formAction: ["'self'", 'https://accounts.google.com'],
        frameAncestors: ["'none'"],
        ...(config.isProd ? { upgradeInsecureRequests: [] } : {}),
      },
    },
    strictTransportSecurity: config.isProd ? { maxAge: 31536000, includeSubDomains: true } : false,
    referrerPolicy: { policy: 'no-referrer' },
    crossOriginEmbedderPolicy: false,
    frameguard: { action: 'deny' },
  }),
);

app.get('/healthz', (_req, res) => res.json({ ok: true }));

app.use(
  session({
    name: config.isProd ? '__Host-zmp' : 'zmp',
    secret: config.sessionSecret,
    store: new MemoryStore({ checkPeriod: 10 * 60 * 1000 }),
    resave: false,
    saveUninitialized: false,
    rolling: true, // idle timeout: every request extends the session
    cookie: { httpOnly: true, secure: config.isProd, sameSite: 'lax', path: '/', maxAge: config.sessionIdleMs },
  }),
);

const limiter = (limit) => rateLimit({ windowMs: 60_000, limit, standardHeaders: 'draft-8', legacyHeaders: false });

// Blocks cross-site requests that try to change data (CSRF).
function sameOriginOnly(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origin = req.get('Origin');
  if (req.get('X-Requested-With') !== 'zmatprice' || (origin && origin !== config.publicUrl.origin)) {
    return res.status(403).json({ message: 'Request blocked' });
  }
  next();
}

app.use('/auth', limiter(30), sameOriginOnly, authRouter);
app.use('/api', limiter(300), express.json({ limit: '20kb', strict: true }), sameOriginOnly, api);
app.use('/api', (_req, res) => res.status(404).json({ message: 'Not found' }));

// The React app (built files).
app.use(express.static(staticDir, { index: false, maxAge: '1h', setHeaders: (res, p) => { if (p.includes(`${path.sep}assets${path.sep}`)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable'); } }));
app.get(/^\/(?!api|auth).*/, (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(path.join(staticDir, 'index.html'));
});

app.use((err, _req, res, _next) => {
  if (err.type === 'entity.parse.failed' || err.type === 'entity.too.large') {
    return res.status(400).json({ message: 'Invalid request body' });
  }
  logError('unhandled error', err);
  res.status(500).json({ message: 'Unexpected error' });
});

app.listen(config.port, () => {
  process.stdout.write(JSON.stringify({ ts: new Date().toISOString(), type: 'info', message: `Listening on port ${config.port}` }) + '\n');
});
