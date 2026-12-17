# Smart POS — Deployment Guide

**Project status:** [docs/CODEBASE_GUIDE.md](./docs/CODEBASE_GUIDE.md)

Deploy the full stack (PostgreSQL + backend + frontend + mock VSDC) to **GitHub** and the **Numzlab server**.

| Service      | Port (default) | URL (local)                    |
|--------------|----------------|--------------------------------|
| Frontend     | 8080           | http://localhost:8080          |
| Backend API  | 4000           | http://localhost:4000/api/health |
| Mock VSDC    | 8090           | http://localhost:8090/health   |
| PostgreSQL   | 5432           | localhost:5432                 |

**Numzlab note:** the `docker-compose.numzlab.yml` override maps Postgres to host port **5434** (see [README.md](./README.md)). Local default compose uses **5432**.

**Default seed users** (created on first boot only):

| Email                  | Password   | Role    |
|------------------------|------------|---------|
| admin@smartpos.com     | admin123   | ADMIN   |
| cashier@smartpos.com   | cashier123 | CASHIER |

---

## 1. Push to GitHub

Repository: **https://github.com/Numzn/SMARTPOS.git**

### One-time setup (if not already cloned on the server)

```bash
git remote -v
# should show: origin  https://github.com/Numzn/SMARTPOS.git
```

### Before you commit

1. **Never commit secrets** — `.env` files are gitignored. Use `.env.docker.example` as the template.
2. **Review changes** — the repo is a monorepo (`smart-pos-backend`, `smart-pos-frontend`, root `docker-compose.yml`).
3. **Install dependencies** (root lockfile covers both workspaces):

   ```bash
   npm install
   ```

### Commit and push

```bash
# From repo root (POSPROJECT/)
git add .
git status   # confirm no .env or node_modules staged
git commit -m "Prepare Smart POS for Docker deployment to Numzlab"
git push origin main
```

---

## 2. Deploy to Numzlab server

### Server requirements

- Linux (Ubuntu 22.04+ recommended)
- Docker Engine 24+ and Docker Compose v2
- Git
- Ports **80** or **8080** (frontend), **4000** (API, optional if using nginx proxy only)

### First-time server setup

```bash
# SSH into the Numzlab server, then:
sudo apt update && sudo apt install -y git docker.io docker-compose-v2
sudo usermod -aG docker $USER
# log out and back in so docker group applies

sudo mkdir -p /opt/smartpos
sudo chown $USER:$USER /opt/smartpos
cd /opt/smartpos

git clone https://github.com/Numzn/SMARTPOS.git .
```

### Configure production environment

```bash
cp .env.docker.example .env
nano .env   # set strong values — see checklist below
```

**Production checklist** (edit `.env` next to `docker-compose.yml`):

| Variable           | Action |
|--------------------|--------|
| `POSTGRES_PASSWORD`| Set a long random password |
| `JWT_SECRET`       | Set a long random secret (64+ chars) |
| `SEED_ON_BOOT`     | `true` for first deploy, then `false` |
| `VSDC_URL`         | Point to real ZRA VSDC in production, or keep mock for testing |
| `BUSINESS_TPIN`    | Your registered TPIN |
| `BRANCH_ID`        | Your branch code |

### Deploy (manual)

```bash
cd /opt/smartpos
git pull origin main
docker compose pull          # if using pre-built images (optional)
docker compose up -d --build
docker compose ps
docker compose logs -f backend
```

### Deploy (automated script)

```bash
chmod +x scripts/deploy-numzlab.sh
./scripts/deploy-numzlab.sh
```

Options:

```bash
./scripts/deploy-numzlab.sh --pull          # git pull before build
./scripts/deploy-numzlab.sh --no-seed       # set SEED_ON_BOOT=false for updates
```

### Verify deployment

```bash
curl -s http://localhost:8080/api/health
curl -s http://localhost:4000/api/health
curl -s http://localhost:8090/health
```

Open the frontend in a browser: `http://<server-ip>:8080`

Login with `admin@smartpos.com` / `admin123`, then **change passwords immediately**.

### Post-deploy validation

Run the end-to-end fiscal validation suite (expects **24/24 PASS** against mock VSDC):

```bash
docker exec smart-pos-backend node scripts/validate-system.js
```

On numzlab:

```bash
./scripts/compose-numzlab.sh exec backend node scripts/validate-system.js
```

---

## 3. Operations

### Database accounts

Set `APP_DB_PASSWORD` (16+ random characters) in `.env` before the first start:

```bash
openssl rand -hex 24
```

`docker compose up` first runs the one-off `migrate` service as the database owner (migrations, then
`scripts/setup-app-db-role.js`), and only then starts the backend, which signs in as `smartpos_app`
and can read and write rows but not change the schema. After adding a migration, run
`docker compose up -d backend`; a plain `docker restart` does not apply it.

### Backups

`scripts/scheduled-backup.sh` writes a dump to `~/smartpos-backups/nightly` and keeps 14. It runs
from cron at 02:15. Set `BACKUP_REMOTE=user@host:/path` (SSH key login) to copy each one off the server.
Restore with `pg_restore --clean --if-exists -d <database> <file>`.

### Sign-in

A platform owner can turn on two-step sign-in under **My account**. If the phone is lost and the
recovery codes are gone: `docker exec smart-pos-backend node scripts/reset-mfa.js --email <address>`.


### View logs

```bash
docker compose logs -f backend
docker compose logs -f frontend
docker compose logs -f postgres
```

### Restart a service

```bash
docker compose restart backend
```

### Update after a GitHub push

```bash
cd /opt/smartpos
git pull origin main
docker compose up -d --build
```

### Backup PostgreSQL

Manual, one-off:

```bash
docker compose exec postgres pg_dump -U smartpos smartpos > backup-$(date +%F).sql
```

Scripted, gzip'd, with retention pruning and an audit trail (`BACKUP_CREATE`), via
`smart-pos-backend/lib/backup.js`:

```bash
node smart-pos-backend/scripts/backup-database.js       # writes to smart-pos-backend/backups/
BACKUP_RETENTION=14 node smart-pos-backend/scripts/backup-database.js
```

An ADMIN can also trigger this on demand via `POST /api/settings/backup`.

**Not scheduled by default.** Set `BACKUP_ENABLED=true` (and optionally
`BACKUP_INTERVAL_MS`, default 24h) on the backend service to run it on an
interval inside the Node process — or drive `scripts/backup-database.js` from
host cron/systemd-timer instead, which survives a container restart. Backups
are written to local disk (`BACKUP_DIR`, default `smart-pos-backend/backups/`);
copy them off-host, this repo does not do that for you.

### Restore

```bash
cat backup-2026-06-08.sql | docker compose exec -T postgres psql -U smartpos smartpos
# or, for a gzip'd dump from the scripted path:
gunzip -c smart-pos-backend/backups/smartpos-<timestamp>.sql.gz | docker compose exec -T postgres psql -U smartpos smartpos
```


### Stop / reset

```bash
docker compose down          # stop containers
docker compose down -v       # stop + delete database volume (destructive)
```

---

## 4. Reverse proxy (optional)

For HTTPS on a domain (e.g. `pos.numzlab.com`), put **Caddy** or **nginx** in front of port 8080:

```nginx
server {
    listen 443 ssl;
    server_name pos.numzlab.com;

    location / {
        proxy_pass http://127.0.0.1:8080;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

The frontend nginx container already proxies `/api/*` to the backend — no extra API routing needed.

---

## 5. Sandbox UAT (ZRA official VSDC)

Use when you have **sandbox credentials from the ZRA portal** (TPIN, branch ID, device serial). **Never commit secrets** to the repository.

### Prerequisites

| Variable | Description |
|----------|-------------|
| `VSDC_MODE` | Set to `official` |
| `VSDC_URL` | Sandbox base URL from ZRA |
| `VSDC_BASE_PATH` | Optional path prefix (e.g. `/zrasandboxvsdc`) |
| `TPIN` / `ZRA_TPIN` | Taxpayer PIN |
| `BHF_ID` / `ZRA_BHF_ID` | Branch ID (3 digits) |
| `DVC_SRL_NO` / `ZRA_DEVICE_SERIAL` | Device serial from portal |

### Smoke test

```bash
cd smart-pos-backend
VSDC_MODE=official \
VSDC_URL=https://your-sandbox-host \
VSDC_BASE_PATH=/zrasandboxvsdc \
TPIN=your-tpin \
BHF_ID=000 \
DVC_SRL_NO=your-device-serial \
node scripts/sandbox-smoke.js
```

Runs: initialize → codes → classifications → test item → `saveSales`; expects `resultCd === '000'` with `rcptNo` / QR.

Keep `VSDC_MODE=mock` (default) for local dev and `validate-system.js` (26/26).

---

## 6. Local development (reference)

```bash
# Full Docker stack
npm run docker:up

# Or backend only with local Postgres
cd smart-pos-backend
npm run db:up
npm run setup-db
npm run dev
```

See `DEV_GUIDE.md` for full local workflow.
