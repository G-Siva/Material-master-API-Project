import fs from 'node:fs';

const env = process.env;
const isProd = env.NODE_ENV === 'production';

function required(name) {
  const v = env[name];
  if (!v || v === 'change-me') throw new Error(`Missing required setting ${name}`);
  return v;
}

const devLoginEmail = (env.DEV_LOGIN_EMAIL || '').trim().toLowerCase();
if (isProd && devLoginEmail) {
  throw new Error('DEV_LOGIN_EMAIL must never be set in production');
}

const sessionSecret = required('SESSION_SECRET');
if (sessionSecret.length < 32) throw new Error('SESSION_SECRET must be at least 32 characters');

const publicUrl = new URL(required('PUBLIC_URL'));
if (isProd && publicUrl.protocol !== 'https:') throw new Error('PUBLIC_URL must use https in production');

const readFile = (name) => (env[name] ? fs.readFileSync(env[name]) : undefined);

const sap = {
  baseUrl: required('SAP_BASE_URL').replace(/\/+$/, ''),
  client: env.SAP_CLIENT || '100',
  servicePath: (env.SAP_SERVICE_PATH || '/sap/opu/odata4/sap/zapi_matprice_o4/srvd_a2x/sap/zapi_matprice/0001').replace(/\/+$/, ''),
  timeoutMs: Number(env.SAP_TIMEOUT_MS || 20000),
  user: env.SAP_USER,
  password: env.SAP_PASSWORD,
  cert: readFile('SAP_CLIENT_CERT_FILE'),
  key: readFile('SAP_CLIENT_KEY_FILE'),
  ca: readFile('SAP_CA_FILE'),
};
if (!(sap.cert && sap.key) && !(sap.user && sap.password && sap.password !== 'change-me')) {
  throw new Error('Configure SAP_USER + SAP_PASSWORD, or SAP_CLIENT_CERT_FILE + SAP_CLIENT_KEY_FILE');
}
if (isProd && !sap.baseUrl.startsWith('https://')) throw new Error('SAP_BASE_URL must use https in production');

export const config = {
  isProd,
  port: Number(env.PORT || 8080),
  publicUrl,
  trustProxy: env.TRUST_PROXY === '1',
  sessionSecret,
  sessionIdleMs: Number(env.SESSION_IDLE_MINUTES || 30) * 60 * 1000,
  devLoginEmail,
  google: devLoginEmail
    ? null
    : {
        clientId: required('GOOGLE_CLIENT_ID'),
        clientSecret: required('GOOGLE_CLIENT_SECRET'),
        allowedDomain: required('GOOGLE_ALLOWED_DOMAIN').toLowerCase(),
      },
  rolesFile: env.ROLES_FILE || './roles.json',
  auditFile: env.AUDIT_LOG_FILE || '',
  sap,
};
