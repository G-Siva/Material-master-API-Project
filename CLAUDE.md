# Project context for Claude Code

## What this is
A production web app that lets internal staff view, search, create, edit and delete
entries in a custom SAP table (`ZMAT_PRICE`) in **S/4HANA Private Cloud**.
Currently uses a sample table structure; the real Z-table fields may replace it.

## Decisions already made (do not change without asking)
- **No SAP BTP** (no access). The app runs on our own infrastructure in Docker; hosting is not decided yet.
- **Frontend:** React 19 + Vite (`frontend/`), plain CSS, no UI library. Built into `backend/public`.
- **Backend:** Node.js 22+ / Express 5, ES modules (`backend/src/`). The browser never talks to SAP.
- **Sign-in:** Google Workspace OpenID Connect (PKCE, state, nonce, `hd` domain check), implemented by hand with `jose`.
- **Authorisation:** `roles.json` allow-list (email -> `editor` | `viewer` + plants), re-read on every request.
- **SAP connection:** OData V4 **Web API** binding `ZAPI_MATPRICE_O4` (RAP, managed, no draft),
  path `/sap/opu/odata4/sap/zapi_matprice_o4/srvd_a2x/sap/zapi_matprice/0001`,
  one **technical system user** `ZMATPRICE_API` (Basic auth or X.509 client cert), CSRF token + cookie handling, ETag/If-Match on PATCH and DELETE.
- **Real-user tracking:** because SAP sees the technical user, the backend stamps the person's email in field `AppUser`
  on every create/update; before a delete it PATCHes `AppUser` then DELETEs. SAP writes `ZMAT_PRICE_LOG` in `save_modified`.
  The backend also writes a JSON-lines audit log.
- **SAP side** is built in Eclipse ADT (files in `sap/`, numbered in creation order). The ABAP has NOT been compiled against the real system yet.

## Security rules to keep
- Validate all input with zod `strictObject`; never pass browser query strings through to SAP. Build OData `$filter` server-side and escape strings with `odataString()`.
- Mutating requests need header `X-Requested-With: zmatprice` and a matching Origin.
- Keep helmet CSP strict (`'self'` only, no inline scripts), session cookie `__Host-` + HttpOnly + Secure in production.
- Never log or return secrets; users get friendly errors, details go to server logs only.
- `config.js` must keep refusing to start in production with `DEV_LOGIN_EMAIL` set or non-HTTPS URLs.

## Running locally (no SAP, no Google)
```bash
cd backend && npm install && npm run mock-sap     # terminal 1: fake SAP on :4004
cd backend && npm run dev                          # terminal 2: backend on :8080 (uses .env.local-dev, auto login)
cd frontend && npm install && npm run dev          # terminal 3: app on http://localhost:5173
```
`backend/dev/mock-sap.js` imitates the SAP service (CSRF, basic auth, ETags, validations, change log).
Test helper: `POST http://localhost:4004/__mock/touch/<MATERIAL>` simulates someone changing a row in SAP.

## When the SAP table changes
Update together: `sap/*` objects, `SELECT` / `fromSap` / `toSap` / zod `fields` in `backend/src/routes.js`,
the mock in `backend/dev/mock-sap.js`, and the form + table columns in `frontend/src/App.jsx`.

## Step-by-step deployment guide
See `README.md` (phases A to F).
