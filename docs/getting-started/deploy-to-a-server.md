# Deploy to a Server

## Introduction

This guide takes a generated Plinth app from your repository to a Linux server, with HTTPS, a database, Redis, a queue worker and the scheduler. At the end, one command releases a new version, and one brings the last one back.

It uses Ubuntu 24.04, PostgreSQL, systemd and [Caddy](https://caddyserver.com). Any server you can log in to works, from any provider. To run the app in containers instead, see [Deploy with Docker](/getting-started/deploy-with-docker). The settings used here are explained in [Deployment](/getting-started/deployment).

The examples call the app `blog` and serve it at `blog.example.com`. Replace both with your own.

You need:

- a server with at least 1 GB of memory, and an account on it that may use `sudo`
- a domain name whose DNS record points at the server
- your app in a Git repository, with its lockfile (`package-lock.json`)

The commands use npm. With pnpm, replace `npm ci` with `pnpm install --frozen-lockfile` and `npm prune --omit=dev` with `pnpm prune --prod`.

## What runs on the server

| Service          | What it does                                                          |
| ---------------- | --------------------------------------------------------------------- |
| `caddy`          | answers on ports 80 and 443, gets the certificate, passes requests on |
| `blog-web`       | your app, on port 3000                                                |
| `blog-worker`    | runs queued jobs, such as emails (`plinth jobs run`)                  |
| `blog-scheduler` | starts scheduled tasks when they are due (`plinth schedule watch`)    |
| PostgreSQL       | stores your data                                                      |
| Redis            | stores the queue and the cache                                        |

Each release gets its own folder. A link called `current` points at the one in use, and what must survive a release lives in `shared`:

```
/srv/blog
├── current -> releases/20260131093000
├── releases
├── shared
│   ├── .env
│   └── storage
├── deploy.sh
└── rollback.sh
```

## Preparing the server

Install Node.js, PostgreSQL, Redis and Caddy:

```bash [install]
sudo apt-get update
sudo apt-get install -y ca-certificates curl git gnupg postgresql redis-server
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
sudo apt-get install -y nodejs

curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/gpg.key |
  sudo gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt |
  sudo tee /etc/apt/sources.list.d/caddy-stable.list
sudo chmod o+r /usr/share/keyrings/caddy-stable-archive-keyring.gpg /etc/apt/sources.list.d/caddy-stable.list
sudo apt-get update
sudo apt-get install -y caddy

sudo systemctl enable --now postgresql redis-server
```

Create a user that owns the app and cannot use `sudo`, so a fault in the app cannot take over the server:

```bash [user]
sudo useradd --system --create-home --shell /bin/bash blog
sudo mkdir -p /srv/blog/releases /srv/blog/shared
sudo mkdir -p /srv/blog/shared/storage/app /srv/blog/shared/storage/logs
sudo mkdir -p /srv/blog/shared/storage/framework/{cache,sessions,views}
sudo chown -R blog:blog /srv/blog
```

Let only SSH and web traffic in. The app listens on port 3000 on every network interface, so this step also keeps visitors from going around Caddy:

```bash
sudo ufw allow OpenSSH
sudo ufw allow 80,443/tcp
sudo ufw enable
```

### The database

Create a database and a user for it. Pick a long password of letters and digits, for example from `openssl rand -hex 24`:

```bash [database]
sudo -u postgres psql -c "create user blog with password 'YOUR_DB_PASSWORD'"
sudo -u postgres createdb --owner=blog blog
```

SQLite works too if the app stays on one server: set `DB_CONNECTION=sqlite` and `DB_DATABASE=storage/database.sqlite`. The file is then in `shared/storage`.

### Access to a private repository

The server needs to read your repository. For a private one, create a key as the `blog` user and add the public half to the repository as a read-only deploy key:

```bash
sudo -u blog ssh-keygen -t ed25519 -N '' -f /home/blog/.ssh/id_ed25519
sudo cat /home/blog/.ssh/id_ed25519.pub
```

Then connect once, so the server knows the host. Compare the fingerprint it shows with the one your Git provider publishes, and answer `yes`:

```bash
sudo -u blog ssh -T git@github.com
```

## Settings

Create `/srv/blog/shared/.env` with `sudo -u blog nano /srv/blog/shared/.env`:

```ini [.env]
APP_NAME=Blog
APP_ENV=production
APP_DEBUG=false
APP_KEY=YOUR_APP_KEY
APP_URL=https://blog.example.com
PORT=3000
TRUSTED_PROXIES=127.0.0.1

LOG_CHANNEL=stack
LOG_STACK=daily
LOG_LEVEL=warning

DB_CONNECTION=pgsql
DB_HOST=127.0.0.1
DB_PORT=5432
DB_DATABASE=blog
DB_USERNAME=blog
DB_PASSWORD=YOUR_DB_PASSWORD

SESSION_DRIVER=database
SESSION_SECURE_COOKIE=true
CACHE_STORE=redis
QUEUE_CONNECTION=redis
REDIS_HOST=127.0.0.1
REDIS_PORT=6379

MAIL_MAILER=smtp
MAIL_HOST=smtp.example.com
MAIL_PORT=587
MAIL_USERNAME=
MAIL_PASSWORD=
MAIL_FROM_ADDRESS=hello@example.com
```

Generate `APP_KEY` on the server, and do not reuse the one from your computer:

```bash
echo "base64:$(openssl rand -base64 32)"
```

Then keep other users of the server from reading the file:

```bash
sudo chmod 600 /srv/blog/shared/.env
```

Keep a copy of `APP_KEY` in your password manager. Without it, encrypted data such as two-factor secrets cannot be read again, not even from a backup.

## The services

Create three files. systemd starts them when the server boots, and again if they stop.

```ini [/etc/systemd/system/blog-web.service]
[Unit]
Description=Blog web server
After=network-online.target postgresql.service redis-server.service
Wants=network-online.target

[Service]
User=blog
WorkingDirectory=/srv/blog/current
ExecStart=/usr/bin/node --enable-source-maps dist/server.js
Restart=always
RestartSec=2
TimeoutStopSec=20
NoNewPrivileges=true

[Install]
WantedBy=multi-user.target
```

```ini [/etc/systemd/system/blog-worker.service]
[Unit]
Description=Blog queue worker
After=network-online.target postgresql.service redis-server.service
Wants=network-online.target

[Service]
User=blog
WorkingDirectory=/srv/blog/current
ExecStart=/srv/blog/current/node_modules/.bin/plinth jobs run
Restart=always
RestartSec=2
KillMode=mixed
TimeoutStopSec=90
NoNewPrivileges=true

[Install]
WantedBy=multi-user.target
```

```ini [/etc/systemd/system/blog-scheduler.service]
[Unit]
Description=Blog scheduler
After=network-online.target postgresql.service redis-server.service
Wants=network-online.target

[Service]
User=blog
WorkingDirectory=/srv/blog/current
ExecStart=/srv/blog/current/node_modules/.bin/plinth schedule watch
Restart=always
RestartSec=2
KillMode=mixed
TimeoutStopSec=90
NoNewPrivileges=true

[Install]
WantedBy=multi-user.target
```

A worker that is told to stop finishes its job first. `TimeoutStopSec` is how long it gets, so make it longer than your slowest job. To run more jobs at the same time, add another worker service. Run only one scheduler, or every task runs twice.

Enable the services. They cannot start until the first release is there:

```bash [enable]
sudo systemctl daemon-reload
sudo systemctl enable blog-web blog-worker blog-scheduler
```

The `blog` user has to restart them when it deploys. Allow that and nothing else, with `sudo visudo -f /etc/sudoers.d/blog`:

```text [/etc/sudoers.d/blog]
blog ALL=(root) NOPASSWD: /usr/bin/systemctl restart blog-web blog-worker blog-scheduler
```

## The deploy script

Create `/srv/blog/deploy.sh`, with the address of your own repository:

```bash [/srv/blog/deploy.sh]
#!/usr/bin/env bash
# Release the newest code: /srv/blog/deploy.sh [branch]
set -euo pipefail

repository=git@github.com:you/blog.git
branch=${1:-main}
root=/srv/blog
release=$root/releases/$(date +%Y%m%d%H%M%S)

git clone --quiet --depth 1 --branch "$branch" "$repository" "$release"
rm -rf "$release/storage"
ln -s "$root/shared/storage" "$release/storage"
ln -s "$root/shared/.env" "$release/.env"

cd "$release"
npm ci
npm run build
if grep -q '"frontend:build"' package.json; then npm run frontend:build; fi
npm prune --omit=dev
./node_modules/.bin/plinth db migrate

previous=$(readlink "$root/current" || true)
switch_to() {
  ln -sfn "$1" "$root/current"
  sudo systemctl restart blog-web blog-worker blog-scheduler
}
switch_to "$release"

# Go back if the new version does not answer.
if ! curl --silent --fail --output /dev/null --retry 15 --retry-delay 1 --retry-all-errors http://127.0.0.1:3000/up; then
  echo "The new release does not answer. See: sudo journalctl -u blog-web -n 50" >&2
  if [ -n "$previous" ]; then switch_to "$previous"; fi
  exit 1
fi

# Keep the five newest releases.
ls -1d "$root"/releases/* | head -n -5 | xargs -r rm -rf
echo "Released $(basename "$release")."
```

Everything that can go wrong early (the install, the build, the migrations) happens before `current` changes, so visitors keep the old version until the new one is ready. Visitors may wait a moment while the web service restarts.

Make it executable and run it:

```bash [first release]
sudo chown blog:blog /srv/blog/deploy.sh
sudo chmod +x /srv/blog/deploy.sh
sudo -u blog /srv/blog/deploy.sh
```

Check that the app answers and that all three services are running:

```bash [check]
curl -i http://127.0.0.1:3000/up
systemctl status blog-web blog-worker blog-scheduler --no-pager
```

## HTTPS

Replace `/etc/caddy/Caddyfile`. Caddy gets a certificate for the domain and renews it by itself:

```text [/etc/caddy/Caddyfile]
blog.example.com {
	encode zstd gzip
	root * /srv/blog/current/public

	@files {
		file
		not path */
	}
	handle @files {
		file_server
	}
	handle {
		reverse_proxy 127.0.0.1:3000
	}
}
```

```bash [caddy]
sudo systemctl reload caddy
```

Caddy sends the files in `public` itself and passes the rest to the app. It replaces any `X-Forwarded-For` a visitor sends with the real address, and `TRUSTED_PROXIES=127.0.0.1` tells the app to believe it.

Open `https://blog.example.com`. Then send yourself an email, to check the mail settings:

```bash
cd /srv/blog/current && sudo -u blog ./node_modules/.bin/plinth mail try you@example.com
```

## Releasing a new version

Push to your repository, then run the script again:

```bash
ssh you@blog.example.com sudo -u blog /srv/blog/deploy.sh
```

### From GitHub Actions

To release every push to `main` once its tests pass, give the `blog` user a key that can only deploy. Create a pair on your computer with `ssh-keygen -t ed25519 -N '' -f deploy_key`, and add the public half to `/home/blog/.ssh/authorized_keys` on one line, like this:

```text
command="/srv/blog/deploy.sh",restrict ssh-ed25519 AAAA... deploy
```

Add three secrets to the repository: `DEPLOY_KEY` (the private half), `DEPLOY_HOST` (the domain) and `DEPLOY_KNOWN_HOSTS` (what `ssh-keyscan blog.example.com` prints). Then create `.github/workflows/deploy.yml`:

```yaml
name: Deploy

on:
  push:
    branches: [main]

concurrency: deploy

jobs:
  deploy:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 24
          cache: npm
      - run: npm ci
      - run: npm run typecheck
      - run: npm test
      - name: Release
        env:
          DEPLOY_KEY: ${{ secrets.DEPLOY_KEY }}
          DEPLOY_HOST: ${{ secrets.DEPLOY_HOST }}
          DEPLOY_KNOWN_HOSTS: ${{ secrets.DEPLOY_KNOWN_HOSTS }}
        run: |
          mkdir -p ~/.ssh
          echo "$DEPLOY_KNOWN_HOSTS" > ~/.ssh/known_hosts
          install -m 600 /dev/null ~/.ssh/id_ed25519
          echo "$DEPLOY_KEY" > ~/.ssh/id_ed25519
          ssh "blog@$DEPLOY_HOST"
```

## Going back

Create `/srv/blog/rollback.sh`, which returns to the release before the current one:

```bash [/srv/blog/rollback.sh]
#!/usr/bin/env bash
set -euo pipefail
root=/srv/blog
current=$(readlink "$root/current")
previous=$(ls -1d "$root"/releases/* | grep -B1 -Fx "$current" | head -n 1)
if [ "$previous" = "$current" ]; then
  echo "There is no older release." >&2
  exit 1
fi
ln -sfn "$previous" "$root/current"
sudo systemctl restart blog-web blog-worker blog-scheduler
echo "Back on $(basename "$previous")."
```

```bash [rollback]
sudo chown blog:blog /srv/blog/rollback.sh
sudo chmod +x /srv/blog/rollback.sh
sudo -u blog /srv/blog/rollback.sh
```

It does not undo migrations, so write migrations that the previous version can live with. To remove a column, first release code that no longer uses it, and drop it in a later release.

## Backups

Back up three things: the database, `shared/storage/app` (uploads) and `shared/.env`. This script keeps two weeks of them:

```bash [/srv/blog/backup.sh]
#!/usr/bin/env bash
set -euo pipefail
umask 077
folder=/var/backups/blog
stamp=$(date +%Y%m%d%H%M%S)
mkdir -p "$folder"
runuser -u postgres -- pg_dump --format=custom blog > "$folder/$stamp.dump"
tar -czf "$folder/$stamp.tar.gz" -C /srv/blog/shared .env storage/app
find "$folder" -type f -mtime +14 -delete
```

It runs as root, so root must own it. Start it every night:

```bash [backup]
sudo chown root:root /srv/blog/backup.sh
sudo chmod 700 /srv/blog/backup.sh
echo '30 2 * * * root /srv/blog/backup.sh' | sudo tee /etc/cron.d/blog-backup
```

A backup on the same server is lost with the server, so also copy `/var/backups/blog` somewhere else, for example with `rclone` or your provider's snapshots. Try a restore before you need one:

```bash [restore]
sudo -u postgres createdb blog_restored
sudo cat /var/backups/blog/NEWEST.dump | sudo -u postgres pg_restore --dbname=blog_restored
```

With SQLite, use `sqlite3 storage/database.sqlite ".backup 'copy.sqlite'"` instead of copying the file, which may be half written.

## Looking after it

| To                                  | Run                                                |
| ----------------------------------- | -------------------------------------------------- |
| see why the app does not start      | `sudo journalctl -u blog-web -n 100`               |
| follow the jobs as they run         | `sudo journalctl -u blog-worker -f`                |
| read the app's own log              | the newest file in `/srv/blog/shared/storage/logs` |
| see waiting and failed jobs         | `plinth jobs status` and `plinth jobs failed`      |
| show a maintenance page, and end it | `plinth app pause` and `plinth app resume`         |

Run `plinth` commands from `/srv/blog/current`, as the `blog` user: `sudo -u blog ./node_modules/.bin/plinth jobs status`. After a change to `.env`, restart the three services.

Have a monitoring service request `https://blog.example.com/up` every minute, and install security updates automatically with `sudo apt-get install unattended-upgrades`.

## More than one server

Give each server the same `APP_KEY`, and let them share what one server keeps on its own disk:

- **Database and Redis** move to their own server or a managed service. Hosted PostgreSQL usually needs `DB_SSL=true`.
- **Sessions** need `SESSION_DRIVER=database` or `redis`, and the cache `CACHE_STORE=redis`.
- **Uploads** need shared storage instead of the local disk. See [File Storage](/digging-deeper/filesystem).
- **Migrations** run once per release, from one server.
- **The scheduler** runs on one server only. Workers can run on all of them.
- **A load balancer** goes in front, checks `/up`, and its address goes in `TRUSTED_PROXIES`.

## When something is wrong

| What you see                                        | Usual cause                                                                                          |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `502 Bad Gateway`                                   | The app is not running: read `journalctl -u blog-web`                                                |
| `APP_KEY is not set`                                | `APP_KEY` is empty in `shared/.env`, or the release has no link to it                                |
| Login works, but the next page asks to log in again | `SESSION_SECURE_COOKIE=true` while the site is opened over `http://`                                 |
| Everybody shares one login limit                    | `TRUSTED_PROXIES` does not have the proxy's address                                                  |
| Emails do not arrive                                | The worker is not running, or `plinth jobs failed` shows why the mail server refused them            |
| Links in emails point at `localhost`                | `APP_URL` is wrong                                                                                   |
| `413 Payload Too Large`                             | The app takes 1 MiB by default. See [Deployment](/getting-started/deployment#running-behind-a-proxy) |
