import express from 'express';
import { z } from 'zod';
import { sap, SapError, odataString } from './sap.js';
import { requireUser, requireEditor } from './auth.js';
import { canSeePlant, allPlants } from './roles.js';
import { audit, logError } from './audit.js';

export const api = express.Router();
api.use(requireUser);

// ---------- Validation ----------
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const amount = z
  .number()
  .positive('Price must be greater than zero')
  .max(9_999_999_999_999)
  .refine((v) => v <= 0 || /^\d+(\.\d{1,2})?$/.test(String(v)), 'Price can have at most 2 decimals');
const fields = {
  material: z.string().trim().toUpperCase().regex(/^[A-Z0-9_\-/.]{1,40}$/, 'Material: 1-40 letters, digits or - _ / .'),
  plant: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{4}$/, 'Plant must be 4 characters'),
  description: z.string().trim().min(1, 'Description is required').max(60, 'Description: max 60 characters'),
  price: amount,
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, 'Currency must be a 3-letter code'),
  validFrom: z.iso.date('Valid from must be a date (YYYY-MM-DD)'),
};
const CreateBody = z.strictObject(fields);
const UpdateBody = z
  .strictObject({
    description: fields.description.optional(),
    price: fields.price.optional(),
    currency: fields.currency.optional(),
    validFrom: fields.validFrom.optional(),
  })
  .refine((o) => Object.keys(o).length > 0, 'Nothing to change');
const SORT = { material: 'Material', plant: 'Plant', description: 'Description', price: 'Price', validFrom: 'ValidFrom', lastChangedAt: 'LastChangedAt' };
const ListQuery = z.object({
  search: z.string().trim().max(40).regex(/^[\p{L}\p{N} .\-_/]*$/u, 'Search contains unsupported characters').default(''),
  plant: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{4}$/).optional(),
  sort: z.enum(Object.keys(SORT)).default('material'),
  dir: z.enum(['asc', 'desc']).default('asc'),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(5).max(100).default(25),
});

const parse = (schema, data) => {
  const r = schema.safeParse(data);
  if (!r.success) throw new SapError(400, r.error.issues.map((i) => i.message).join('; '));
  return r.data;
};

// ---------- Mapping between the web app and SAP field names ----------
const SELECT = 'PriceUuid,Material,Plant,Description,Price,Currency,ValidFrom,AppUser,CreatedAt,LastChangedAt';
const fromSap = (r) => ({
  id: r.PriceUuid,
  material: r.Material,
  plant: r.Plant,
  description: r.Description,
  price: Number(r.Price),
  currency: r.Currency,
  validFrom: r.ValidFrom,
  lastChangedBy: r.AppUser,
  createdAt: r.CreatedAt,
  lastChangedAt: r.LastChangedAt,
  etag: r['@odata.etag'],
});
const toSap = (b) => {
  const out = {};
  if (b.material !== undefined) out.Material = b.material;
  if (b.plant !== undefined) out.Plant = b.plant;
  if (b.description !== undefined) out.Description = b.description;
  if (b.price !== undefined) out.Price = b.price;
  if (b.currency !== undefined) out.Currency = b.currency;
  if (b.validFrom !== undefined) out.ValidFrom = b.validFrom;
  return out;
};
const key = (id) => {
  if (!UUID.test(id)) throw new SapError(400, 'Invalid id');
  return `/MatPrice(PriceUuid=${id.toLowerCase()})`;
};
const etagOf = (req) => {
  const e = req.get('If-Match');
  if (!e || e.length > 200) throw new SapError(428, 'Missing version information. Reload and try again.');
  return e;
};

async function loadOwned(req, id) {
  const { data } = await sap.request('GET', key(id), { query: { $select: SELECT } });
  if (!canSeePlant(req.user, data.Plant)) throw new SapError(404, 'Entry not found');
  return data;
}

const wrap = (fn) => (req, res, next) => fn(req, res).catch(next);

// ---------- Endpoints ----------
api.get('/me', (req, res) => {
  res.json({ email: req.user.email, name: req.user.name, role: req.user.role, plants: req.user.plants });
});

api.get(
  '/prices',
  wrap(async (req, res) => {
    const q = parse(ListQuery, req.query);
    const filters = [];
    if (q.plant) {
      if (!canSeePlant(req.user, q.plant)) throw new SapError(403, `You have no access to plant ${q.plant}`);
      filters.push(`Plant eq ${odataString(q.plant)}`);
    } else if (!allPlants(req.user)) {
      if (!req.user.plants.length) return res.json({ items: [], total: 0, page: 1, pageSize: q.pageSize });
      filters.push('(' + req.user.plants.map((p) => `Plant eq ${odataString(p)}`).join(' or ') + ')');
    }
    if (q.search) {
      filters.push(`(contains(Material,${odataString(q.search.toUpperCase())}) or contains(Description,${odataString(q.search)}))`);
    }
    const query = {
      $select: SELECT,
      $orderby: `${SORT[q.sort]} ${q.dir}`,
      $top: String(q.pageSize),
      $skip: String((q.page - 1) * q.pageSize),
      $count: 'true',
    };
    if (filters.length) query.$filter = filters.join(' and ');
    const { data } = await sap.request('GET', '/MatPrice', { query });
    res.json({ items: (data.value || []).map(fromSap), total: data['@odata.count'] ?? 0, page: q.page, pageSize: q.pageSize });
  }),
);

api.post(
  '/prices',
  requireEditor,
  wrap(async (req, res) => {
    const body = parse(CreateBody, req.body);
    if (!canSeePlant(req.user, body.plant)) throw new SapError(403, `You have no access to plant ${body.plant}`);
    const record = `${body.material} / ${body.plant}`;
    try {
      const { data } = await sap.request('POST', '/MatPrice', { body: { ...toSap(body), AppUser: req.user.email } });
      audit({ action: 'create', result: 'ok', user: req.user.email, ip: req.ip, record, id: data.PriceUuid, values: body });
      res.status(201).json(fromSap(data));
    } catch (err) {
      audit({ action: 'create', result: 'failed', user: req.user.email, ip: req.ip, record, status: err.status, reason: err.message });
      throw err;
    }
  }),
);

api.patch(
  '/prices/:id',
  requireEditor,
  wrap(async (req, res) => {
    const body = parse(UpdateBody, req.body);
    const etag = etagOf(req);
    const current = await loadOwned(req, req.params.id);
    const record = `${current.Material} / ${current.Plant}`;
    const changes = Object.fromEntries(
      Object.entries(toSap(body)).map(([k, v]) => [k, { from: current[k], to: v }]),
    );
    try {
      const { data } = await sap.request('PATCH', key(req.params.id), {
        body: { ...toSap(body), AppUser: req.user.email },
        etag,
      });
      audit({ action: 'update', result: 'ok', user: req.user.email, ip: req.ip, record, id: req.params.id, changes });
      // Some SAP releases answer PATCH with 204: read the fresh record in that case.
      const fresh = data || (await loadOwned(req, req.params.id));
      res.json(fromSap(fresh));
    } catch (err) {
      audit({ action: 'update', result: 'failed', user: req.user.email, ip: req.ip, record, id: req.params.id, status: err.status, reason: err.message });
      throw err;
    }
  }),
);

api.delete(
  '/prices/:id',
  requireEditor,
  wrap(async (req, res) => {
    const etag = etagOf(req);
    const current = await loadOwned(req, req.params.id);
    const record = `${current.Material} / ${current.Plant}`;
    try {
      // Stamp who is deleting (checks the version too), then delete.
      const stamped = await sap.request('PATCH', key(req.params.id), { body: { AppUser: req.user.email }, etag });
      const newEtag = stamped.data?.['@odata.etag'] || stamped.etag || (await sap.request('GET', key(req.params.id), { query: { $select: 'PriceUuid' } })).data['@odata.etag'];
      await sap.request('DELETE', key(req.params.id), { etag: newEtag });
      audit({ action: 'delete', result: 'ok', user: req.user.email, ip: req.ip, record, id: req.params.id, values: fromSap(current) });
      res.status(204).end();
    } catch (err) {
      audit({ action: 'delete', result: 'failed', user: req.user.email, ip: req.ip, record, id: req.params.id, status: err.status, reason: err.message });
      throw err;
    }
  }),
);

api.get(
  '/prices/:id/history',
  wrap(async (req, res) => {
    await loadOwned(req, req.params.id);
    const { data } = await sap.request('GET', '/MatPriceLog', {
      query: {
        $filter: `PriceUuid eq ${req.params.id.toLowerCase()}`,
        $orderby: 'ChangedAt desc',
        $top: '100',
        $select: 'Action,Details,AppUser,ChangedAt',
      },
    });
    const label = { C: 'Created', U: 'Changed', D: 'Deleted' };
    res.json(
      (data.value || []).map((l) => ({ action: label[l.Action] || l.Action, details: l.Details, user: l.AppUser, at: l.ChangedAt })),
    );
  }),
);

// ---------- Errors: friendly message to the user, details only in server logs ----------
api.use((err, req, res, _next) => {
  const s = err.status;
  if (s === 400 || s === 409) return res.status(400).json({ message: err.message });
  if (s === 403 && !err.details) return res.status(403).json({ message: err.message });
  if (s === 404) return res.status(404).json({ message: 'Entry not found. It may have been deleted.' });
  if (s === 412) return res.status(412).json({ message: 'Someone else changed this entry after you opened it. It has been reloaded; please check and try again.' });
  if (s === 428) return res.status(428).json({ message: err.message });
  logError('request failed', err, { path: req.path, method: req.method, user: req.user?.email });
  if (s === 401 || s === 403) return res.status(502).json({ message: 'The connection to SAP is not authorised. Contact IT.' });
  if (s === 504) return res.status(504).json({ message: 'SAP is not responding. Please try again shortly.' });
  return res.status(502).json({ message: 'Something went wrong talking to SAP. Please try again.' });
});
