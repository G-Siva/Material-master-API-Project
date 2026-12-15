import crypto from 'node:crypto';
import express from 'express';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { config } from './config.js';
import { lookup } from './roles.js';
import { audit, logError } from './audit.js';

const GOOGLE_AUTH = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN = 'https://oauth2.googleapis.com/token';
const GOOGLE_JWKS = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));

const b64url = (buf) => buf.toString('base64url');
const random = () => b64url(crypto.randomBytes(32));
const redirectUri = () => new URL('/auth/callback', config.publicUrl).toString();
const safeEqual = (a, b) =>
  typeof a === 'string' && typeof b === 'string' && a.length === b.length &&
  crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

function startSession(req, user) {
  return new Promise((resolve, reject) => {
    // New session id after login (prevents session fixation).
    req.session.regenerate((err) => {
      if (err) return reject(err);
      req.session.user = user;
      req.session.save((e) => (e ? reject(e) : resolve()));
    });
  });
}

export const authRouter = express.Router();

authRouter.get('/login', async (req, res, next) => {
  try {
    if (config.devLoginEmail) {
      // Local development only (blocked in production by config.js).
      await startSession(req, { email: config.devLoginEmail, name: 'Developer' });
      return res.redirect('/');
    }
    const state = random();
    const nonce = random();
    const verifier = random();
    req.session.oidc = { state, nonce, verifier };
    const params = new URLSearchParams({
      client_id: config.google.clientId,
      redirect_uri: redirectUri(),
      response_type: 'code',
      scope: 'openid email profile',
      state,
      nonce,
      hd: config.google.allowedDomain,
      prompt: 'select_account',
      code_challenge: b64url(crypto.createHash('sha256').update(verifier).digest()),
      code_challenge_method: 'S256',
    });
    req.session.save(() => res.redirect(`${GOOGLE_AUTH}?${params}`));
  } catch (err) {
    next(err);
  }
});

authRouter.get('/callback', async (req, res) => {
  const pending = req.session.oidc;
  delete req.session.oidc;
  const fail = (reason, email) => {
    audit({ action: 'login', result: 'denied', reason, user: email, ip: req.ip });
    res.status(403).type('text/plain').send('Sign-in was not allowed. Contact your administrator if you need access.');
  };
  try {
    if (!pending || !safeEqual(String(req.query.state || ''), pending.state) || !req.query.code) {
      return fail('invalid state');
    }
    const tokenRes = await fetch(GOOGLE_TOKEN, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code: String(req.query.code),
        client_id: config.google.clientId,
        client_secret: config.google.clientSecret,
        redirect_uri: redirectUri(),
        grant_type: 'authorization_code',
        code_verifier: pending.verifier,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    const tokens = await tokenRes.json();
    if (!tokenRes.ok || !tokens.id_token) return fail('token exchange failed');

    const { payload } = await jwtVerify(tokens.id_token, GOOGLE_JWKS, {
      issuer: ['https://accounts.google.com', 'accounts.google.com'],
      audience: config.google.clientId,
    });
    const email = String(payload.email || '').toLowerCase();
    if (payload.nonce !== pending.nonce) return fail('nonce mismatch', email);
    if (payload.email_verified !== true) return fail('email not verified', email);
    if (String(payload.hd || '').toLowerCase() !== config.google.allowedDomain) return fail('wrong domain', email);
    if (!lookup(email)) return fail('not in roles file', email);

    await startSession(req, { email, name: String(payload.name || email) });
    audit({ action: 'login', result: 'ok', user: email, ip: req.ip });
    res.redirect('/');
  } catch (err) {
    logError('login failed', err);
    fail('error');
  }
});

authRouter.post('/logout', (req, res) => {
  const email = req.session.user?.email;
  req.session.destroy(() => {
    if (email) audit({ action: 'logout', result: 'ok', user: email, ip: req.ip });
    res.clearCookie(config.isProd ? '__Host-zmp' : 'zmp', { path: '/' });
    res.status(204).end();
  });
});

/** Requires a signed-in user who is still listed in roles.json. */
export function requireUser(req, res, next) {
  const user = req.session?.user;
  if (!user) return res.status(401).json({ message: 'Please sign in' });
  const access = lookup(user.email);
  if (!access) {
    req.session.destroy(() => res.status(401).json({ message: 'Your access has been removed' }));
    return;
  }
  req.user = { ...user, ...access };
  next();
}

export function requireEditor(req, res, next) {
  if (req.user.role !== 'editor') {
    audit({ action: req.method, path: req.path, result: 'forbidden', reason: 'viewer role', user: req.user.email, ip: req.ip });
    return res.status(403).json({ message: 'You have read-only access' });
  }
  next();
}
