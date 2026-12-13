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
compose file, using prebuilt images from `ghcr.io/0x0501/jinx-day`. You don't need the source code,
only two files:

```sh
mkdir jinx-day && cd jinx-day
curl -fsSLO https://raw.githubusercontent.com/0x0501/jinx-day/main/docker-compose.yml
curl -fsSL https://raw.githubusercontent.com/0x0501/jinx-day/main/.env.example -o .env
# fill in .env (below), then:
docker compose up -d
```

Pick how traffic reaches Jinx Day: Caddy on the server, or a Cloudflare Worker in front of a tunnel.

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

### Option B: Cloudflare Worker + your own tunnel (`COMPOSE_PROFILES` empty)

No open ports and no certificates on the server. Requests go:

```text
user → Cloudflare Worker (apps/edge) → Workers VPC → cloudflared on your server → Jinx Day
```

The compose file doesn't run `cloudflared`; you install it on the server yourself.

1. **Start Jinx Day** with `COMPOSE_PROFILES=` (empty) and `DOMAIN` set to the hostname the Worker
   will serve. The app listens on `127.0.0.1:3000` (change it with `WEB_PORT`).
2. **Create a tunnel**: Cloudflare dashboard → **Zero Trust** → **Networks** → **Tunnels** →
   **Create a tunnel** → **Cloudflared**. Follow the install command it shows for your server's OS,
   so `cloudflared` runs on the host as a service. No public hostname is needed.
3. **Create a VPC service**: Cloudflare dashboard → **Workers VPC** → **Services** → **Create**.
   Pick the tunnel from step 2, host `127.0.0.1`, type **HTTP**, HTTP port `3000`. Copy the
   **Service ID**. Use the IP, not `localhost`: `localhost` can resolve to IPv6 `::1`, where the
   app isn't listening.
4. **Deploy the Worker** from a checkout of this repo:

   ```sh
   bun install
   cd apps/edge
   # in wrangler.jsonc: paste the Service ID (keep the binding name ORIGIN),
   # and set the route pattern to your hostname
   bunx wrangler login
   bun run deploy
   ```

   The route uses a Workers custom domain, so Cloudflare creates the DNS record and certificate.

The Worker forwards each request unchanged, so Jinx Day sees your public hostname. If the tunnel is
down, visitors get a short 502 page.

### `.env`

| Variable                                  |                                                          |
| ----------------------------------------- | -------------------------------------------------------- |
| `COMPOSE_PROFILES`                        | `caddy`, or empty for Option B                           |
| `DOMAIN`                                  | Public hostname, e.g. `punch.example.com`                |
| `CLOUDFLARE_API_TOKEN`                    | Option A only                                            |
| `POSTGRES_PASSWORD`, `BETTER_AUTH_SECRET` | Random secrets: `openssl rand -hex 32`                   |
| `FEISHU_APP_ID`, `FEISHU_APP_SECRET`      | Feishu app → 凭证与基础信息                              |
| `FEISHU_VERIFICATION_TOKEN`               | Feishu app → 事件与回调 → 加密策略. Required             |
| `FEISHU_ENCRYPT_KEY`                      | Optional, same page                                      |
| `FEISHU_DOMAIN`                           | `feishu` (default) or `lark`                             |
| `FEISHU_ATTENDANCE_OPERATOR_ID`           | Only if API access is off in the attendance console      |
| `ADMIN_FEISHU_USER_IDS`                   | Comma-separated Feishu `user_id`s that are always admins |
| `TZ_COMPANY`                              | Time zone for schedules, default `Asia/Shanghai`         |
| `JINX_TAG`                                | Image version to run, default `latest`                   |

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

### Feishu approval (optional)

Jinx Day can send requests through workflows in Feishu Approval (审批) instead of applying
them right away:

| Action       | With approval                                                                          |
| ------------ | -------------------------------------------------------------------------------------- |
| Take a break | The day stays a workday until the request is approved                                  |
| Free Day     | Nobody gets the day off until it is approved; the admin is the submitter               |
| Swap         | Applied as soon as both people agree, then filed as a notice that passes automatically |

1. In the Feishu approval admin (审批管理后台), create one workflow for all of them:
   - Form: add a required single-choice field (单选) named 申请类型 with the options 休息, 福利假 and
     换休 (labels such as `休息 (rest)` work too). Jinx Day ticks the right one. Other fields may be
     **date**, **date range** or **text**; Jinx Day fills those in as well.
   - Flow: add a condition branch (条件分支) for 申请类型 = 换休 whose approval step is set to
     自动通过 (pass automatically), with the officers as CC. The other branch goes to your approvers.
   - More settings: turn on 允许撤销审批中的申请 so employees can withdraw.
2. Copy the workflow's code from its address (`definitionCode=…`).
3. In the developer console: add the `approval:approval` scope, and under 事件配置 add the event
   审批实例状态变更 (`approval_instance`) with request URL `https://<DOMAIN>/api/feishu/webhook`.
   Publish a new version.
4. In Jinx Day: **Feishu sync → Feishu approval**, tick **Use Feishu approval**, paste the code, tick
   the actions that should go through it and save. The workflow is checked against Feishu before
   it's saved.

Results arrive through the event right away; the worker also checks pending requests every five
minutes in case an event is missed. A request approved after its date has passed changes nothing,
and an approval revoked later (撤销) undoes the change.

### Public holidays

Jinx Day reads China's public holiday calendar from [chinese-days](https://github.com/vsme/chinese-days)
once a day. Fixed-schedule staff follow it automatically: they count as off on holidays and on duty
on 补班 days when checking the minimum on duty. Each flexible rule chooses how its members take
holidays (**Rules → Edit → Public holidays**):

| Mode      | What happens                                                                                                                                                                                                                                                                                                               |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ignore    | Holidays are ordinary days.                                                                                                                                                                                                                                                                                                |
| Days off  | Holiday breaks become rest days, and the statutory days (元旦 1, 春节 4, 劳动节 2, 国庆节 3, others 1) are added to the 排班调休 balance. Break days first cover that week's rest, then use the statutory days; any beyond that are taken early, so the balance can dip below 0 until later weeks without rest make it up. |
| Bank them | People work as scheduled, and the statutory days are added to their 排班调休 balance to take on other days.                                                                                                                                                                                                                |

Both modes give everyone exactly the statutory days extra, the same as fixed-schedule staff; they
differ only in when the days are taken. Credits arrive when a break enters the rule's pre-scheduled
weeks, with a Feishu message, and the employee's balance card shows how each break counted.

排班调休 balances start from 0 each year, but days taken early carry over until worked off. A year
starts with the week of its 元旦 break (or of 1 January), so a 元旦 break and its credit always count
in the same year. Under PRC
labour law, work on a statutory holiday is paid at 300%, so check with HR before using Bank them.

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
docker compose pull && docker compose up -d          # update (migrations run automatically)
docker compose exec postgres pg_dump -U jinx jinx_day > backup.sql   # back up
```

Pin a release with `JINX_TAG` in `.env` (e.g. `1.2.0`) instead of `latest`. To build the images
from a checkout instead of pulling them:
`docker compose -f docker-compose.yml -f docker-compose.build.yml up -d --build`.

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
apps/edge         Cloudflare Worker that forwards to the server through Workers VPC
deploy/caddy      Caddy image with the Cloudflare DNS module
```

Pushes to `main` publish `ghcr.io/0x0501/jinx-day` and `ghcr.io/0x0501/jinx-day-caddy` (`latest`
and the commit SHA, for amd64 and arm64); tags like `v1.2.0` also publish `1.2.0` and `1.2`. See
`.github/workflows/docker.yml`.
