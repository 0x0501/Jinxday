# Jinx Day

Rest-day scheduling for teams on [Feishu (Lark)](https://www.feishu.cn) attendance.

Staff on flexible schedules pick their own rest days inside Feishu, swap days with colleagues, and
Jinx Day keeps Feishu Attendance in sync, so clock-in reminders always match the real schedule.

- **Employees** open Jinx Day from the Feishu workbench (signed in automatically), see their month,
  take a day off within their rule, and request swaps; colleagues accept or decline from a bot card.
- **Admins** get a schedule board (drag to edit, save & notify), people and rules management,
  minimum-on-duty checks per department and weekday, and a rest-owed ledger.
- **Rules**: _Two-day weekend_ (read-only, Mon–Fri) or _Flexible_ with a weekly cycle
  (6 on · 1 off, 5 on · 2 off, 4 on · 3 off), allowed rest weekdays and a rolling horizon that is
  filled automatically.
- English and Chinese, light and dark themes, desktop and mobile.

## Deploy

You need:

- a server with Docker and Docker Compose
- a domain on Cloudflare
- a Feishu custom app (set up in [Feishu app setup](#feishu-app-setup))

Everything else (Postgres, migrations, the web app, the background worker, TLS) runs from one
compose file.

```sh
git clone <this repo> jinx-day && cd jinx-day
cp .env.example .env    # fill it in (below)
docker compose up -d
```

Pick how traffic reaches Jinx Day with `COMPOSE_PROFILES` in `.env`.

### Option A: Caddy (`COMPOSE_PROFILES=caddy`)

Caddy listens on ports 80 and 443, gets a TLS certificate for your domain through Cloudflare DNS,
and proxies to Jinx Day.

1. In Cloudflare DNS, add an `A` (or `AAAA`) record for your hostname pointing to the server. It can
   be proxied (orange cloud) or DNS only.
2. Create an API token: Cloudflare dashboard → My Profile → API Tokens → Create Token → template
   **Edit zone DNS**, limited to your zone.
3. In `.env`: `COMPOSE_PROFILES=caddy`, `DOMAIN`, `CLOUDFLARE_API_TOKEN`.
4. Open ports 80 and 443 on the server's firewall.

If the record is proxied, set Cloudflare SSL/TLS mode to **Full (strict)**.

### Option B: Cloudflare Tunnel (`COMPOSE_PROFILES=tunnel`)

No open ports and no certificates on the server: Cloudflare terminates TLS and forwards requests
through an outbound tunnel.

1. Cloudflare dashboard → Zero Trust → Networks → Tunnels → **Create a tunnel** (Cloudflared).
2. Copy the tunnel token (the long value after `--token` in the install command).
3. Add a **public hostname** for your domain with service `http://web:3000`.
4. In `.env`: `COMPOSE_PROFILES=tunnel`, `DOMAIN`, `TUNNEL_TOKEN`.

Running `cloudflared` yourself on the host instead? Leave `COMPOSE_PROFILES` empty and point the
tunnel at `http://localhost:3000`. The web service listens on `127.0.0.1:3000` only (change it with
`WEB_PORT`).

### `.env`

| Variable                                  |                                                          |
| ----------------------------------------- | -------------------------------------------------------- |
| `COMPOSE_PROFILES`                        | `caddy` or `tunnel`                                      |
| `DOMAIN`                                  | Public hostname, e.g. `punch.example.com`                |
| `CLOUDFLARE_API_TOKEN`                    | Option A only                                            |
| `TUNNEL_TOKEN`                            | Option B only                                            |
| `POSTGRES_PASSWORD`, `BETTER_AUTH_SECRET` | Random secrets: `openssl rand -base64 32`                |
| `FEISHU_APP_ID`, `FEISHU_APP_SECRET`      | Feishu app → 凭证与基础信息                              |
| `FEISHU_VERIFICATION_TOKEN`               | Feishu app → 事件与回调 → 加密策略. Required             |
| `FEISHU_ENCRYPT_KEY`                      | Optional, same page                                      |
| `FEISHU_DOMAIN`                           | `feishu` (default) or `lark`                             |
| `FEISHU_ATTENDANCE_OPERATOR_ID`           | Only if API access is off in the attendance console      |
| `ADMIN_FEISHU_USER_IDS`                   | Comma-separated Feishu `user_id`s that are always admins |
| `TZ_COMPANY`                              | Time zone for schedules, default `Asia/Shanghai`         |

The app refuses to start without a real `BETTER_AUTH_SECRET`, and the Feishu webhook rejects every
request until `FEISHU_VERIFICATION_TOKEN` is set.

### Feishu app setup

In the [Feishu developer console](https://open.feishu.cn/app), create a custom app (企业自建应用),
then, with `https://<DOMAIN>` as your address:

1. **Capabilities**: add **Web app** (网页应用) and **Bot** (机器人).
2. **Web app** → desktop and mobile homepage: `https://<DOMAIN>/app`.
3. **Security** (安全设置):
   - Redirect URLs: `https://<DOMAIN>/api/auth/callback/feishu` and `https://<DOMAIN>/login`
   - H5 trusted domain: `<DOMAIN>`
4. **Events & callbacks** (事件与回调) → callback URL: `https://<DOMAIN>/api/feishu/webhook`,
   subscribe to `card.action.trigger`.
5. **Permissions**:
   - `contact:user.employee_id:readonly`
   - `contact:user.base:readonly` (names)
   - directory read (通讯录)
   - attendance: shifts, groups, approvals
   - `im:message:send_as_bot`

   Set the contacts access scope (通讯录权限范围) to everyone who should use Jinx Day.

6. **Attendance console** (考勤管理后台): enable **API access** (API 接入), or set
   `FEISHU_ATTENDANCE_OPERATOR_ID` to an attendance admin's `user_id`.
7. **Publish** a version and set who can use the app.

The admin console's **Feishu sync** page shows the same checklist with copyable URLs.

### First run

1. Open Jinx Day from the Feishu workbench and sign in. Your account must be in
   `ADMIN_FEISHU_USER_IDS`.
2. **Feishu sync → Sync Feishu** imports departments and people.
3. **Rules → New rule**: link each Feishu attendance group (flexible rules need a shift-based group
   and a workday shift). Sync again: people are assigned to rules by their Feishu group.
4. **Rules → Minimum on duty**: set how many people must work per department.
5. **Feishu sync → Fill schedule** writes the coming weeks to Feishu. After that, the worker keeps
   the horizon filled on its own.

### Operating

```sh
docker compose logs -f web worker                     # logs
git pull && docker compose up -d --build              # update (migrations run automatically)
docker compose exec postgres pg_dump -U jinx jinx_day > backup.sql   # back up
```

Data lives in the `pgdata` volume. The worker runs scheduled tasks on start and every 15 minutes:
filling each rule's horizon, expiring past swap requests and deleting finished jobs older than
30 days. Jobs survive restarts and are retried with backoff.

## Develop

Requires [Bun](https://bun.sh) and Docker.

```sh
bun install
bun run db:up                          # Postgres on localhost:5433 (docker-compose.dev.yml)
cp apps/web/.env.example apps/web/.env
bun run db:migrate && bun run db:seed  # schema and sample data
bun run dev                            # web on :3000 + worker
```

With `DEV_LOGIN=1` the sign-in page lets you pick any seeded employee, without Feishu. To test
inside Feishu, expose port 3000 over HTTPS (`bun run tunnel:quick` gives a temporary
`trycloudflare.com` URL) and set `APP_URL` to it.

| Command                                            |                                                      |
| -------------------------------------------------- | ---------------------------------------------------- |
| `bun run typecheck`, `bun run lint`, `bun run fmt` | Checks and formatting                                |
| `bun run test`                                     | Unit tests (packages)                                |
| `bun run e2e`                                      | Playwright, desktop and mobile. Reseeds the database |
| `bun run serve`                                    | Production build on :3000 + worker                   |

```text
apps/web          TanStack Start app: routes, server functions, worker
packages/core     Scheduling rules: rest quotas, ledger, staffing, swaps
packages/db       Drizzle schema, migrations, seed
packages/feishu   Feishu API client: auth, contacts, attendance, bot cards, webhook
deploy/caddy      Caddy image with the Cloudflare DNS module
```
