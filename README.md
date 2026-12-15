# Material price web app: React + Node.js, connected to SAP S/4HANA

A company web app where signed-in staff can view, search, create, edit and delete entries in a custom SAP table (`ZMAT_PRICE`). It runs on your own servers in Docker, with no SAP BTP. Staff sign in with their Google Workspace account.

## How it works

```
Browser (React app)
   │  HTTPS · Google Workspace sign-in · session cookie (HttpOnly, Secure)
   ▼
Node.js backend  (your server, in Docker, behind an HTTPS load balancer)
   - checks who you are (Google) and what you may do (roles.json)
   - validates every input, blocks cross-site requests, rate-limits
   - writes an audit log line for every change
   │  HTTPS · technical SAP user · CSRF token · ETag (no lost updates)
   ▼
S/4HANA Private Cloud: OData V4 API ZAPI_MATPRICE_O4 (RAP)
   - SAP's own checks: required fields, price > 0, plant and currency exist, no duplicates
   - record locking and version check
   - change log table ZMAT_PRICE_LOG, stamped with the person's email
   ▼
ZMAT_PRICE
```

The browser never talks to SAP, and the SAP password or certificate never leaves the backend.

## Folders

| Folder | What it is |
|---|---|
| `sap/` | SAP objects, numbered in the order you create them in Eclipse |
| `backend/` | Node.js server: sign-in, security, SAP connection, audit log |
| `backend/dev/mock-sap.js` | A fake SAP system for local testing |
| `frontend/` | React web app |
| `Dockerfile`, `docker-compose.yml` | Run it on any server |

---

# Step-by-step guide

Do the steps in order. Each one has a "Done when" check.

## Phase A: Try it on your laptop (no SAP or Google needed), about 15 minutes

**A1. Install Node.js 22.19 or newer** from nodejs.org.

**A2. Start the fake SAP system.** In terminal 1:
```bash
cd backend
npm install
npm run mock-sap
```

**A3. Start the backend.** In terminal 2:
```bash
cd backend
npm run dev
```

**A4. Start the web app.** In terminal 3:
```bash
cd frontend
npm install
npm run dev
```

**A5. Try it.** Open http://localhost:5173 and click Sign in. In this mode you're signed in automatically as a test user. Then:
- Create, edit and delete an entry
- Search
- Open the History of an entry
- Try plant `9999` (SAP rejects it) and price `0` (rejected)

**Done when:** all of this works. This is the same app you'll deploy; only the SAP system is fake.

## Phase B: SAP side in Eclipse, about half a day

**B1. Install Eclipse with ADT.** Download "Eclipse IDE for Java Developers", then Help → Install New Software → `https://tools.hana.ondemand.com/latest` → ABAP Development Tools. Create an ABAP project for your **development** system.

**B2. Create a package.** Right-click the system → New → ABAP Package → `ZMATPRICE`, and assign a transport request.

**B3. Tables.** New → Other ABAP Repository Object → Database Table:
- `ZMAT_PRICE`: paste `sap/01_zmat_price.tabl.txt`
- `ZMAT_PRICE_LOG`: paste `sap/02_zmat_price_log.tabl.txt`

Activate each one (Ctrl+F3).

**B4. CDS views.** New → Other → Core Data Services → Data Definition, in this order:
- `ZI_MATPRICELOG`: paste file 03
- `ZI_MATPRICE`: paste file 04
- `ZC_MATPRICE`: paste file 05

Activate each one. Warnings about access control are fine at this stage.

**B5. Authorisation field and object.** Follow points 1 and 2 of `sap/11_authorization_setup.txt`.

**B6. Access controls.** New → Core Data Services → Access Control. Create three, named `ZI_MATPRICE`, `ZC_MATPRICE` and `ZI_MATPRICELOG`, from `sap/06_access_controls.dcls.txt`. Activate them.

**B7. Behaviour definition.**
- Right-click `ZI_MATPRICE` → New Behavior Definition (Managed) and paste file 07.
- Put the cursor on `zbp_i_matprice` and press **Ctrl+1** to create the class.
- In the class, open the **Local Types** tab and paste file 10.
- Activate the class first, then the behaviour definition.

**B8. Projection behaviour.** Right-click `ZC_MATPRICE` → New Behavior Definition, paste file 08 and activate.

**B9. Service.**
- New → Business Services → Service Definition `ZAPI_MATPRICE`. Paste file 09 and activate.
- Then follow `sap/12_service_binding.txt`: create binding `ZAPI_MATPRICE_O4` of type **OData V4 – Web API**, activate it and **Publish** it.

**Done when:** opening the test URL from file 12 in a browser, logged in to SAP, returns JSON.

If activation fails, run a syntax check (Ctrl+F2) and send the error. The most common cause is a released view name (`I_Plant`, `I_Currency`) that differs on your release.

## Phase C: Technical user and network (Basis team)

**C1. Create the role.** In PFCG, create `Z_MATPRICE_API` as described in point 3 of `sap/11_authorization_setup.txt`.

**C2. Create the technical user.** Create `ZMATPRICE_API` as a **System** user with only that role, following `sap/13_technical_user.txt`. Choose password or certificate authentication; a certificate is recommended.

**C3. Open the network path.** Allow HTTPS from the web app server's IP to S/4 (with RISE, ask SAP ECS or your network team).

**Done when:** from the future web app server, this returns JSON:
`curl -u ZMATPRICE_API:<password> "https://<s4-host>/sap/opu/odata4/sap/zapi_matprice_o4/srvd_a2x/sap/zapi_matprice/0001/MatPrice?sap-client=100&$top=1"`

## Phase D: Google sign-in (Google Workspace admin), about 20 minutes

**D1. Create a project.** Go to console.cloud.google.com and create a project such as "Material prices app", under your company organisation.

**D2. Set up the consent screen.** APIs & Services → OAuth consent screen. User type: **Internal**, so only your company accounts can sign in. Scopes: `openid`, `email`, `profile`.

**D3. Create the credentials.** APIs & Services → Credentials → Create credentials → OAuth client ID:
- Type: Web application
- Authorised redirect URI: `https://<your app address>/auth/callback`

**D4. Store the client ID and secret.** Copy them. They go into `backend/.env` in Phase E.

## Phase E: Deploy on a server, about 1 hour

**E1. Prepare a server.** Any Linux server or VM with Docker, reachable by staff and able to reach S/4. An HTTPS address such as `prices.yourcompany.com` must point to it through a reverse proxy or load balancer that handles the certificate (nginx, Azure Application Gateway, AWS ALB, and so on).

**E2. Copy the project and create the settings files.**
```bash
cp backend/.env.example backend/.env
cp backend/roles.example.json backend/roles.json
```

**E3. Fill in `backend/.env`.**
- `PUBLIC_URL`
- `SESSION_SECRET` (generate it with the command shown in the file)
- The three `GOOGLE_*` values
- The `SAP_*` values

Keep this file readable only by the admin (`chmod 600`). If your company has a secrets manager, store the secrets there instead.

**E4. Fill in `backend/roles.json`** with each user's email, role (`editor` or `viewer`) and plants. Anyone not listed can't use the app.

**E5. Start the app.**
```bash
docker compose up -d --build
```

**E6. Route the proxy to the app.** Point the HTTPS reverse proxy at `127.0.0.1:8080`, and make sure it forwards the `X-Forwarded-Proto` header.

**Done when:** `https://<your app address>/healthz` shows `{"ok":true}`, and signing in with an editor account shows the SAP data.

## Phase F: Go-live checks

- [ ] An editor can create, edit and delete; each change appears in History with their email
- [ ] A viewer sees no New, Edit or Delete buttons, and the backend refuses those actions anyway
- [ ] Users only see their own plants
- [ ] Removing someone from `roles.json` logs them out on their next click
- [ ] A personal Gmail account, or an account from another domain, is refused
- [ ] Two people editing the same entry: the second gets a "changed by someone else" message, and nothing is overwritten
- [ ] `docker compose logs` and the audit volume show a JSON line for every change
- [ ] `SESSION_SECRET`, `SAP_PASSWORD` and `GOOGLE_CLIENT_SECRET` aren't stored in git or shared chats
- [ ] SAP transport moved DEV → QAS → PRD; a separate app instance and `.env` for QAS and PRD

---

## Security in place

| Area | Control |
|---|---|
| Sign-in | Google Workspace OpenID Connect with PKCE, state and nonce. ID token signature, issuer, audience, verified email and company domain (`hd`) are all checked |
| Who may use it | Allow-list in `roles.json` (editor or viewer, plus plants), checked on **every** request, so removing a user takes effect immediately |
| Sessions | HttpOnly, Secure, `__Host-` cookie, SameSite=Lax, new session ID at login, 30-minute idle timeout |
| Cross-site attacks | Changes need a custom header and a matching Origin; strict Content-Security-Policy; no framing; nosniff; no referrer; HSTS |
| Input | Strict validation of every field; unknown fields rejected; 20 KB body limit; OData queries built server-side, never passed through from the browser |
| Abuse | Rate limits (300/min API, 30/min sign-in) |
| SAP connection | HTTPS with certificate checking, a technical user with only this one service, client certificate supported, CSRF token handling, 20-second timeout |
| Data integrity | ETag version check on edit and delete (no lost updates); SAP-side validations and locks |
| Audit | Backend: one JSON line per sign-in, change and refusal (who, what, old → new, IP). SAP: `ZMAT_PRICE_LOG` with the person's email, written in the same transaction |
| Errors | Users see friendly messages; technical details go only to server logs |
| Container | Non-root user, read-only filesystem, no Linux capabilities, port bound to localhost behind the proxy |
| Production guards | The app refuses to start in production with the test login switched on, or with non-HTTPS addresses |

## Good to know

- **Scaling to more than one server:** sessions are kept in memory, so run one container, or add Redis (`connect-redis`) before running several behind a load balancer.
- **Google groups instead of `roles.json`:** possible later, but it needs a Google service account with directory read access. `roles.json` is simpler and needs no extra Google permissions.
- **Search** matches material codes in any case. Description search is case-sensitive, because SAP compares text exactly.
- **What has been tested:** the backend and React app were tested end to end against the included fake SAP system. That covered sign-in, list, search, sort, create, edit, delete, validation errors, plant restrictions, viewer restrictions, access removal, edit conflicts, history and audit lines.
- **What hasn't:** the ABAP has not been compiled against your system; check it in Eclipse.
