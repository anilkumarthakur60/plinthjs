# Deploy with Docker

## Introduction

This guide packs a generated Plinth app into one image and runs it with a database, Redis, a queue worker, the scheduler and HTTPS. The same image also works on platforms that run containers, such as Railway, Render, Fly.io or Kubernetes. To install everything on a server yourself, see [Deploy to a Server](/getting-started/deploy-to-a-server).

## The image

Create `Dockerfile` in the project root:

```dockerfile [Dockerfile]
FROM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build
RUN if grep -q '"frontend:build"' package.json; then npm run frontend:build; fi
RUN npm prune --omit=dev

FROM node:24-slim
ENV APP_ENV=production
WORKDIR /app
COPY --from=build --chown=node:node /app ./
USER node
EXPOSE 3000
CMD ["node", "--enable-source-maps", "dist/server.js"]
```

The image keeps `src`, because the views and the `plinth` command are read from it. It runs as the `node` user, not as root.

With pnpm, copy `pnpm-lock.yaml` and `pnpm-workspace.yaml` instead of `package-lock.json`, start with `RUN corepack enable`, and use `pnpm install --frozen-lockfile` and `pnpm prune --prod`.

Create `.dockerignore`, so your own settings and data stay out of the image:

```text [.dockerignore]
.git
.env
.env.*
node_modules
dist
public/build
storage/app/*
storage/logs/*
storage/framework/*/*
storage/*.sqlite*
!storage/**/.gitignore
```

## Running it with Docker Compose

Create `compose.yaml`. The web server, the worker and the scheduler are the same image with a different command:

```yaml [compose.yaml]
x-app: &app
  build: .
  image: blog
  init: true
  restart: unless-stopped
  env_file: .env.production
  volumes:
    - storage:/app/storage
  depends_on:
    migrate:
      condition: service_completed_successfully

services:
  web:
    <<: *app
    healthcheck:
      test:
        [
          'CMD',
          'node',
          '-e',
          "fetch('http://127.0.0.1:3000/up').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))",
        ]
      interval: 10s
      start_period: 20s

  worker:
    <<: *app
    command: ['node_modules/.bin/plinth', 'jobs', 'run']
    stop_grace_period: 90s

  scheduler:
    <<: *app
    command: ['node_modules/.bin/plinth', 'schedule', 'watch']
    stop_grace_period: 90s

  migrate:
    <<: *app
    command: ['node_modules/.bin/plinth', 'db', 'migrate']
    restart: 'no'
    depends_on:
      database:
        condition: service_healthy
      redis:
        condition: service_healthy

  database:
    image: postgres:17
    restart: unless-stopped
    environment:
      POSTGRES_USER: blog
      POSTGRES_DB: blog
      POSTGRES_PASSWORD: ${DB_PASSWORD:?Set DB_PASSWORD}
    volumes:
      - database:/var/lib/postgresql/data
    healthcheck:
      test: ['CMD', 'pg_isready', '-U', 'blog']
      interval: 5s
      retries: 10

  redis:
    image: redis:8
    restart: unless-stopped
    command: ['redis-server', '--appendonly', 'yes']
    volumes:
      - redis:/data
    healthcheck:
      test: ['CMD', 'redis-cli', 'ping']
      interval: 5s
      retries: 10

  caddy:
    image: caddy:2
    restart: unless-stopped
    ports: ['80:80', '443:443']
    command: ['caddy', 'reverse-proxy', '--from', 'blog.example.com', '--to', 'web:3000']
    volumes:
      - caddy:/data
    depends_on:
      web:
        condition: service_healthy

volumes:
  storage:
  database:
  redis:
  caddy:
```

Only Caddy is reachable from outside. It gets a certificate for the domain, so the domain's DNS record must point at the server.

Create `.env.production` next to it. Do not commit this file:

```ini [.env.production]
APP_NAME=Blog
APP_ENV=production
APP_DEBUG=false
APP_KEY=YOUR_APP_KEY
APP_URL=https://blog.example.com
PORT=3000
TRUSTED_PROXIES=*

LOG_CHANNEL=stderr
LOG_LEVEL=warning

DB_CONNECTION=pgsql
DB_HOST=database
DB_PORT=5432
DB_DATABASE=blog
DB_USERNAME=blog
DB_PASSWORD=YOUR_DB_PASSWORD

SESSION_DRIVER=database
SESSION_SECURE_COOKIE=true
CACHE_STORE=redis
QUEUE_CONNECTION=redis
REDIS_HOST=redis
REDIS_PORT=6379

MAIL_MAILER=smtp
MAIL_HOST=smtp.example.com
MAIL_PORT=587
MAIL_USERNAME=
MAIL_PASSWORD=
MAIL_FROM_ADDRESS=hello@example.com
```

- `APP_KEY`: run `echo "base64:$(openssl rand -base64 32)"`, and keep a copy in your password manager.
- `DB_PASSWORD`: run `openssl rand -hex 24`.
- `TRUSTED_PROXIES=*` is safe here because only Caddy can reach the app. Do not publish port 3000.
- `LOG_CHANNEL=stderr` sends the app's log to `docker compose logs`.

Start everything:

```bash [start]
docker compose --env-file .env.production up --detach --build --wait web worker scheduler
docker compose --env-file .env.production up --detach caddy
```

The migrations run first, and the other containers wait for them. See how it goes with `docker compose --env-file .env.production logs --follow web worker`.

To release a new version, pull your code and run the same commands again.

### Running commands

```bash [commands]
docker compose --env-file .env.production exec web node_modules/.bin/plinth jobs status
```

### Backups

```bash [backup]
docker compose --env-file .env.production exec -T database pg_dump --format=custom -U blog blog > blog.dump
```

Uploads are in the `storage` volume. Copy both to another machine, and keep `.env.production` somewhere safe.

## On a container platform

Railway, Render, Fly.io and similar services build the `Dockerfile` for you and take care of HTTPS. Set up:

| What        | Setting                                                                                                         |
| ----------- | --------------------------------------------------------------------------------------------------------------- |
| Web service | the image's own command. Health check: `/up`. The platform usually sets `PORT`                                  |
| Worker      | the same image, with the command `node_modules/.bin/plinth jobs run`                                            |
| Scheduler   | the same image, with the command `node_modules/.bin/plinth schedule watch`, one instance only                   |
| Migrations  | `node_modules/.bin/plinth db migrate`, as the release or pre-deploy command                                     |
| Database    | the platform's PostgreSQL. Fill in the `DB_*` variables from its connection details, usually with `DB_SSL=true` |
| Redis       | the platform's Redis, in the `REDIS_*` variables                                                                |
| Variables   | the ones in `.env.production` above, as the platform's environment variables or secrets                         |

- **Files are lost on every release**, unless you attach a volume at `/app/storage`. Without one, use `SESSION_DRIVER=database`, `CACHE_STORE=redis` and shared storage for uploads.
- **`TRUSTED_PROXIES=*`** is right only where visitors cannot reach the container except through the platform's proxy.
- **Give containers time to stop.** The web server needs about 10 seconds to finish its requests, and a worker as long as your slowest job.
- **Do not run on a platform for functions** (such as Vercel or Lambda). The app is a server that keeps running.
