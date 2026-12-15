// LOCAL DEVELOPMENT ONLY: imitates the SAP OData V4 service ZAPI_MATPRICE
// (CSRF tokens, basic auth, ETags, validations, change log) so the web app
// can be run and tested without an SAP system.  npm run mock-sap
import crypto from 'node:crypto';
import express from 'express';

const PORT = Number(process.env.MOCK_SAP_PORT || 4004);
const USER = process.env.SAP_USER || 'ZMATPRICE_API';
const PASS = process.env.SAP_PASSWORD || 'local-dev-password';
const SVC = '/sap/opu/odata4/sap/zapi_matprice_o4/srvd_a2x/sap/zapi_matprice/0001';
const PLANTS = ['1010', '1020', '1710'];
const CURRENCIES = ['INR', 'USD', 'EUR'];

const now = () => new Date().toISOString().replace('Z', '0000Z');
const newEtag = () => `W/"${Date.now()}${crypto.randomInt(1000)}"`;
const rows = [];
const log = [];
const seed = [
  ['TG-1001', '1010', 'Steel rod 12mm', 420, 'INR', '2026-10-01'],
  ['TG-1002', '1010', 'Steel rod 16mm', 515.5, 'INR', '2026-10-01'],
  ['TG-1107', '1020', 'Hex bolt M10', 12.75, 'INR', '2026-11-15'],
  ['TG-1210', '1020', 'Hydraulic hose 1m', 1890, 'INR', '2026-09-01'],
  ['TG-3004', '1710', 'Bearing 6205', 6.4, 'USD', '2026-08-20'],
  ['TG-3010', '1710', 'Control valve DN50', 312, 'USD', '2026-12-01'],
];
for (const [m, p, d, pr, c, v] of seed) {
  rows.push({ PriceUuid: crypto.randomUUID(), Material: m, Plant: p, Description: d, Price: pr, Currency: c, ValidFrom: v, AppUser: 'migration', CreatedBy: USER, CreatedAt: now(), LastChangedBy: USER, LastChangedAt: now(), etag: newEtag() });
}

// --- tiny $filter evaluator for the expressions the backend generates ---
function evaluate(filter, row) {
  const tokens = filter.match(/contains\(\w+,'(?:[^']|'')*'\)|\w+ eq '(?:[^']|'')*'|\w+ eq [0-9a-f-]{36}|\(|\)|\band\b|\bor\b/g) || [];
  let i = 0;
  const unq = (s) => s.slice(1, -1).replace(/''/g, "'");
  const atom = () => {
    const t = tokens[i++];
    if (t === '(') { const v = expr(); i++; return v; }
    let m;
    if ((m = t.match(/^contains\((\w+),('.*')\)$/))) return String(row[m[1]] ?? '').includes(unq(m[2]));
    if ((m = t.match(/^(\w+) eq ('.*')$/))) return String(row[m[1]]) === unq(m[2]);
    if ((m = t.match(/^(\w+) eq ([0-9a-f-]{36})$/))) return String(row[m[1]]) === m[2];
    throw new Error('Unsupported filter: ' + t);
  };
  const and = () => { let v = atom(); while (tokens[i] === 'and') { i++; v = atom() && v; } return v; };
  const expr = () => { let v = and(); while (tokens[i] === 'or') { i++; v = and() || v; } return v; };
  return expr();
}
const pub = (r) => { const { etag, ...rest } = r; return { '@odata.etag': etag, ...rest }; };
const err = (res, status, code, message) => res.status(status).json({ error: { code, message } });
const addLog = (r, action, details) => log.push({ LogUuid: crypto.randomUUID(), PriceUuid: r.PriceUuid, Material: r.Material, Plant: r.Plant, Action: action, Details: details, AppUser: r.AppUser, ChangedBy: USER, ChangedAt: now() });

const app = express();
app.use(express.json());
const tokens = new Set();

app.use(SVC, (req, res, next) => {
  if (req.query['sap-client'] !== '100') return err(res, 400, 'CLIENT', 'sap-client missing or wrong');
  const auth = req.get('Authorization') || '';
  if (auth !== 'Basic ' + Buffer.from(`${USER}:${PASS}`).toString('base64')) return res.status(401).set('WWW-Authenticate', 'Basic').end();
  if (req.get('x-csrf-token') === 'fetch') {
    const t = crypto.randomBytes(12).toString('base64');
    tokens.add(t);
    res.set('x-csrf-token', t).cookie('SAP_SESSIONID_DEV_100', crypto.randomBytes(8).toString('hex'), { httpOnly: true });
  } else if (req.method !== 'GET' && !tokens.has(req.get('x-csrf-token'))) {
    return res.status(403).set('x-csrf-token', 'Required').end();
  }
  next();
});

app.get(`${SVC}/`, (_req, res) => res.json({ value: [{ name: 'MatPrice' }, { name: 'MatPriceLog' }] }));

app.get(`${SVC}/MatPrice`, (req, res) => {
  let list = rows.filter((r) => !req.query.$filter || evaluate(req.query.$filter, r));
  const [field, dir] = String(req.query.$orderby || 'Material asc').split(' ');
  list.sort((a, b) => (a[field] > b[field] ? 1 : a[field] < b[field] ? -1 : 0) * (dir === 'desc' ? -1 : 1));
  const count = list.length;
  const skip = Number(req.query.$skip || 0), top = Number(req.query.$top || 100);
  list = list.slice(skip, skip + top);
  res.json({ '@odata.count': count, value: list.map(pub) });
});

const find = (id) => rows.find((r) => r.PriceUuid === id);
app.get(`${SVC}/MatPrice\\(PriceUuid=:id\\)`, (req, res) => {
  const r = find(req.params.id);
  if (!r) return err(res, 404, '404', 'Resource not found');
  res.set('ETag', r.etag).json(pub(r));
});

function validate(r) {
  if (!r.Material || !r.Plant || !r.Description || !r.Currency || !r.ValidFrom || !r.AppUser) return 'Material, plant, description, currency, valid-from date and app user are required';
  if (!(r.Price > 0)) return 'Price must be greater than zero';
  if (!PLANTS.includes(r.Plant)) return `Plant ${r.Plant} does not exist`;
  if (!CURRENCIES.includes(r.Currency)) return `Currency ${r.Currency} is not valid`;
  if (rows.some((x) => x.PriceUuid !== r.PriceUuid && x.Material === r.Material && x.Plant === r.Plant)) return `Material ${r.Material} already has a price for plant ${r.Plant}`;
  return null;
}

app.post(`${SVC}/MatPrice`, (req, res) => {
  const r = { PriceUuid: crypto.randomUUID(), ...req.body, CreatedBy: USER, CreatedAt: now(), LastChangedBy: USER, LastChangedAt: now(), etag: newEtag() };
  const e = validate(r);
  if (e) return err(res, 400, 'ZMATPRICE', e);
  rows.push(r);
  addLog(r, 'C', `${r.Description}: ${r.Price} ${r.Currency}, valid from ${r.ValidFrom}`);
  res.status(201).set('ETag', r.etag).json(pub(r));
});

app.patch(`${SVC}/MatPrice\\(PriceUuid=:id\\)`, (req, res) => {
  const r = find(req.params.id);
  if (!r) return err(res, 404, '404', 'Resource not found');
  if (!req.get('If-Match')) return err(res, 428, '428', 'Precondition required');
  if (req.get('If-Match') !== r.etag) return err(res, 412, '412', 'Precondition failed');
  for (const k of ['Material', 'Plant']) if (k in req.body && req.body[k] !== r[k]) return err(res, 400, 'RO', `${k} is read-only`);
  const next = { ...r, ...req.body };
  const e = validate(next);
  if (e) return err(res, 400, 'ZMATPRICE', e);
  const details = ['Description', 'Price', 'Currency', 'ValidFrom'].filter((k) => k in req.body).map((k) => `${k}: ${req.body[k]}`).join('; ');
  Object.assign(r, req.body, { LastChangedAt: now(), etag: newEtag() });
  if (details) addLog(r, 'U', details);
  res.set('ETag', r.etag).json(pub(r));
});

app.delete(`${SVC}/MatPrice\\(PriceUuid=:id\\)`, (req, res) => {
  const r = find(req.params.id);
  if (!r) return err(res, 404, '404', 'Resource not found');
  if (req.get('If-Match') !== r.etag) return err(res, 412, '412', 'Precondition failed');
  rows.splice(rows.indexOf(r), 1);
  addLog(r, 'D', 'Entry deleted');
  res.status(204).end();
});

app.get(`${SVC}/MatPriceLog`, (req, res) => {
  const list = log.filter((l) => !req.query.$filter || evaluate(req.query.$filter, l)).sort((a, b) => (a.ChangedAt < b.ChangedAt ? 1 : -1));
  res.json({ value: list });
});

// Test helper: simulate someone changing a row directly in SAP.
app.post('/__mock/touch/:material', (req, res) => {
  const r = rows.find((x) => x.Material === req.params.material);
  if (!r) return res.status(404).end();
  r.Price = Math.round(r.Price * 105) / 100;
  r.etag = newEtag();
  res.json(pub(r));
});

app.listen(PORT, () => console.log(`Mock SAP listening on http://localhost:${PORT}${SVC}`));
