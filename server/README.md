# Backend платформы заказа 3D-печати

REST API, Telegram-бот (уведомления админам **и** магазин для клиентов), Telegram Mini App API с привязкой кошелька (SIWE) и фоновые воркеры для сайта 3D-печати. Frontend сайта и Mini App (React/Vite) размещаются на Vercel и общаются с этим сервером **только по HTTP API**; backend работает на отдельном VPS.

**Цен в системе нет.** Платформа принимает заявки, специалист сам связывается с клиентом. Нет расчёта стоимости, финальных цен, статусов оплаты, валюты, выручки и криптоплатежей. Web3 используется только для подтверждённой привязки кошелька к профилю клиента.

```
 Vercel (сайт + Mini App) ──HTTPS──►  Caddy (TLS) ──► api     (Express + Socket.IO)
                                                       │
 Браузер ──PUT (pre-signed URL)──► Cloudflare R2 (приватный бакет) ◄── bot (файлы из Telegram)
                                                       │
                     PostgreSQL ◄── api / bot / worker ──► Redis (очереди, rate limit, pub/sub, SIWE nonce)
                                                       │
 Telegram ◄──── bot (long polling: админ-команды + клиентский магазин)   worker (уведомления, очистка)
```

**Стек:** Node.js 24 · TypeScript · Express 5 · PostgreSQL 17 + Prisma 7 · Redis + BullMQ · Socket.IO · grammY · Zod (валидация + OpenAPI) · Argon2id · JWT · Pino · AWS SDK v3 (S3/R2) · Docker Compose + Caddy · Vitest.

Три независимых процесса из одного образа: **api**, **bot**, **worker**. Перезапуск любого из них не затрагивает остальные; события из bot/worker доходят до админ-панели через Redis pub/sub → Socket.IO.

---

## Структура проекта

```
server/
  src/
    main.ts  bot.ts  worker.ts      точки входа трёх процессов
    app.ts                          сборка Express-приложения (middleware, роуты)
    config/env.ts                   валидация переменных окружения (Zod)
    common/
      auth/permissions.ts           RBAC: роли → права, ограничения смены статусов
      middleware/                   auth, CSRF, rate limit, request id/логирование, ошибки
      http/                         формат ответов, парсинг входных данных
    database/prisma.ts              Prisma Client (pg adapter)
    lib/                            logger, Redis, ошибки, crypto
    modules/
      auth/        вход, refresh-ротация, logout, /me
      admins/      управление админами + журнал аудита (API)
      orders/      создание, отслеживание, админ-операции, state machine статусов, CSV
      clients/     клиенты
      materials/   каталог материалов и цветов
      uploads/     pre-signed загрузки, проверка содержимого файлов, скачивание
      notifications/ outbox, очередь BullMQ, доставка, ретраи
      telegram/    бот: админ-команды и кнопки, форматирование уведомлений
      telegram-commerce/  клиентский магазин в боте (FSM заказа), Telegram-профили,
                   проверка initData Mini App, API Mini App (/telegram/*)
      web3/        сети (Base), SIWE nonce/verify, кошельки клиентов (/web3/*)
      analytics/   дашборд
      settings/    настройки
      audit/       запись audit log
      health/      /health, /ready
    websocket/     Socket.IO-сервер и публикация событий
    workers/       воркер уведомлений и обслуживающие задачи
    openapi/       реестр OpenAPI и Swagger UI
  prisma/          schema.prisma, migrations/, seed.ts
  tests/           unit + интеграционные тесты (реальные Postgres/Redis/S3)
  deploy/          Caddyfile, backup.sh, init-скрипт тестовой БД
../miniapp/        Telegram Mini App (React + wagmi/viem): Мои заказы, отслеживание, кошелёк
  scripts/         storage-init.ts (бакет + CORS), export-openapi.ts
  Dockerfile  docker-compose.yml (prod)  docker-compose.dev.yml (локальная инфраструктура)
  .env.example
```

---

## Что реализовано

**Заказы**
- Единый конвейер создания заказа (`placeOrder`) для сайта, бота и Mini App. В одной транзакции: клиент (для сайта — поиск по e-mail, существующие данные не перезаписываются), заказ с источником `source` (`WEBSITE` / `TELEGRAM_WEB3`), позиции со снимком материала, привязка файлов, история статусов, outbox-уведомление.
- Защита от дублей через обязательный `Idempotency-Key`. Повтор запроса, в том числе одновременный двойной клик, возвращает тот же ответ, а ключ с другим телом запроса даёт 422.
- State machine статусов `NEW → REVIEWING → IN_PRODUCTION → COMPLETED → SHIPPED` (+ `CANCELLED` из NEW/REVIEWING/IN_PRODUCTION):
  - смена статуса идёт через единый сервис с проверкой перехода и роли;
  - optimistic locking: два одновременных изменения не перетирают друг друга;
  - при смене статуса заказа из Telegram клиент получает сообщение в свой чат (таймлайн, без внутренних комментариев).
- Каждое изменение пишется в `OrderStatusHistory` и `AuditLog`.
- Админ-список: пагинация, поиск (номер `#1024`, имя, e-mail, телефон, Telegram username), фильтры (статус, источник, материал, даты, клиент), сортировка. Также детали, заметки, история, мягкое удаление и потоковый CSV-экспорт с защитой от formula injection.
- Публичное отслеживание по криптостойкому токену (в БД хранится только его хеш). Внутренние комментарии, данные администраторов и внутренние ID не показываются. Ссылку можно перевыпустить.

**Авторизация и безопасность**
- Argon2id; JWT access token (15 мин, только в памяти frontend). Refresh token — непрозрачный, в БД хранится только SHA-256.
- Refresh token лежит в cookie `HttpOnly; Secure; SameSite`, path `/api/v1/auth`. Он ротируется при каждом использовании; повторное использование отозванного токена отзывает всю сессию.
- Защита от brute-force: 5 ошибок на аккаунт или 20 на IP за 15 минут блокируют вход. Ответ при несуществующем e-mail занимает столько же времени, сколько при неверном пароле.
- RBAC на backend (SUPER_ADMIN / ADMIN / MANAGER, расширяемо). Деактивация, смена роли или пароля сразу закрывают HTTP- и WebSocket-сессии.
- CSRF для cookie-эндпоинтов: обязательный заголовок `X-Requested-With` плюс проверка Origin по allow-list.
- Helmet, CORS по allow-list, Redis rate limiting.
- Строгие схемы Zod: неизвестные поля отклоняются, что защищает от массового назначения полей.
- Escaping пользовательского текста в Telegram, единый формат ошибок без stack trace в production, redaction секретов и персональных данных в логах.

**Файлы**
- Pre-signed PUT в приватный S3/R2. Storage key генерирует только сервер; размер зафиксирован подписанным `Content-Length`.
- `confirm` проверяет наличие объекта, его размер и **реальное содержимое** по сигнатурам: STL binary/ASCII, 3MF (ZIP), OBJ, STEP/STP. MIME-тип от браузера игнорируется, неверные файлы удаляются.
- Upload token подтверждает владение загрузкой.
- Лимиты размера, количества файлов на заказ и допустимых расширений задаются в настройках.
- Админам выдаются временные ссылки на скачивание (5 минут, с записью в аудит).
- Незавершённые загрузки удаляются автоматически.

**Telegram-бот: админ-часть**
- Работает отдельным процессом (long polling). Админ-команды и кнопки доступны только `TELEGRAM_ADMIN_IDS`; если Telegram-аккаунт привязан к админу, учитываются его роль и статус активности.
- Уведомление о новом заказе с указанием источника: `🌐 NEW WEBSITE ORDER` или `💎 NEW WEB3 ORDER` (Telegram ID, username, привязанный кошелёк). Кнопки: View, Accept, Reject (с подтверждением), Change Status, Contact Client.
- Команды `/start /help /orders /new /order N /stats /cancel` (у клиентов `/orders` и `/order N` показывают только их собственные заказы).
- Все действия проходят через те же сервисы, что и REST API: история, аудит и real-time обновление дашборда работают одинаково.

**Telegram-бот: магазин для клиентов**
- `/start` → приветствие и меню: Order 3D Print, My Orders, My Wallet, About, Support.
- Пошаговое оформление (FSM в таблице `telegram_sessions`): имя → e-mail → телефон (можно пропустить, телефон — кнопкой «поделиться контактом», только собственный) → загрузка модели **файлом** → материал → цвет → количество / качество / заполнение / постобработка → комментарий → сводка → отправка. Есть «Назад», «Изменить», «Отмена», продолжение черновика, истечение по неактивности (`TELEGRAM_SESSION_TTL`).
- Файл скачивается через Bot API (лимит Telegram — 20 МБ; для больших файлов бот предлагает сайт), проверяется по сигнатурам как на сайте и сохраняется в S3 как `UploadedFile` с владельцем-Telegram-пользователем.
- Каждая кнопка несёт номер ревизии сессии: устаревшие и повторные нажатия отклоняются, двойная отправка заказа невозможна (плюс идемпотентность по ID черновика).
- Профиль клиента создаётся один на Telegram-аккаунт (`telegram_users` → `clients`). Чужой e-mail занять нельзя — профили сайта и Telegram не склеиваются.
- My Orders и отслеживание с таймлайном; уведомления клиенту о смене статуса (отключаются настройкой `notifications.notifyClientsOnStatusChange`).

**Telegram Mini App и кошелёк (Web3)**
- `POST /telegram/auth/verify` проверяет `initData` по алгоритму Telegram (HMAC-SHA256 с ключом из токена бота, constant-time сравнение, срок `auth_date`) и выдаёт короткоживущий токен сессии Mini App (отдельная audience — к админ-API не подходит и наоборот). Токен бота на frontend не попадает.
- Mini App API: создание заказа (те же pre-signed загрузки, `Idempotency-Key` в пространстве конкретного пользователя), список и детали **только своих** заказов (чужие — 404), профиль.
- Привязка кошелька по SIWE (EIP-4361): одноразовый nonce в Redis, привязанный к Telegram-пользователю (10 мин, атомарно погашается); проверяются domain, URI, версия, сеть (Base / Base Sepolia), statement, `issuedAt`, обязательный `expirationTime` (≤ 15 мин), подпись. Обычные кошельки проверяются офлайн, смарт-кошельки (ERC-1271/6492) — через RPC, если он задан.
- Один адрес — один клиент (уникальность без учёта регистра); смена и отключение кошелька пишутся в аудит.
- Приватные ключи и seed-фразы никогда не запрашиваются; транзакции не подписываются.
- Надёжная доставка:
  - transactional outbox + BullMQ;
  - 10 попыток с exponential backoff (5 с → 30 мин), с учётом `retry_after` при ответе 429;
  - постоянные ошибки (403/400) не повторяются;
  - доставка учитывается по каждому чату, поэтому повторов не бывает;
  - sweeper подхватывает уведомления, не попавшие в очередь;
  - ручной retry через API.
- Если Telegram или Redis недоступны, заказ всё равно создаётся.

**Real-time:** Socket.IO, namespace `/admin`, авторизация по access token. Пользователь попадает в комнаты по своим правам, события содержат только сводку. Есть `auth.expired` / `auth.refresh` без переподключения.

**Админ API:** дашборд (итоги по статусам, разбивка по статусам и источникам, количество заказов по дням/неделям/месяцам, популярные материалы, последние заказы; период 7d/30d/90d/365d/all или from/to), клиенты (с Telegram ID и кошельком), материалы (материал, на который ссылаются заказы, архивируется, а не удаляется), настройки, админы, журнал аудита, уведомления.

**Эксплуатация:** `/health` и `/ready` (БД, Redis, хранилище), Swagger UI на `/api/docs` (в production — только с Basic auth, иначе отключён), Docker Compose с автоперезапуском, Caddy с автоматическим HTTPS, ежедневные бэкапы PostgreSQL с ротацией, очистка устаревших данных.

---

## API endpoints

Полная документация со схемами, ошибками и примерами доступна по адресу `/api/docs` (JSON: `/api/docs/openapi.json`). Формат ответа: `{ "success": true, "data": …, "meta"? }`; ошибки: `{ "success": false, "error": { "code", "message", "details"?, "requestId" } }`.

| Метод | Путь | Доступ |
|---|---|---|
| GET | `/health`, `/ready` | публично |
| POST | `/api/v1/auth/login` | публично |
| POST | `/api/v1/auth/refresh`, `/api/v1/auth/logout` | refresh cookie + `X-Requested-With` |
| GET | `/api/v1/auth/me` | Bearer |
| GET | `/api/v1/materials`, `/api/v1/materials/:idOrSlug` | публично |
| POST | `/api/v1/uploads/presign`, `/api/v1/uploads/confirm` | публично (upload token) |
| POST | `/api/v1/orders` | публично, `Idempotency-Key` |
| GET | `/api/v1/orders/track/:token` | публично (токен) |
| POST | `/api/v1/telegram/auth/verify` | публично (`initData` от Telegram) |
| POST/GET | `/api/v1/telegram/orders`, GET `/telegram/orders/:id` | сессия Mini App (свои заказы) |
| GET | `/api/v1/telegram/me` | сессия Mini App |
| GET | `/api/v1/web3/networks` | публично |
| POST | `/api/v1/web3/auth/nonce`, `/api/v1/web3/auth/verify` | сессия Mini App |
| GET/DELETE | `/api/v1/web3/wallet` | сессия Mini App |
| GET | `/api/v1/admin/dashboard` | dashboard:read |
| GET | `/api/v1/admin/orders`, `/admin/orders/:id`, `/admin/orders/:id/history` | orders:read |
| GET | `/api/v1/admin/orders/export` | orders:export |
| PATCH | `/api/v1/admin/orders/:id` | orders:update |
| PATCH | `/api/v1/admin/orders/:id/status` | orders:status (+ ограничения роли) |
| DELETE | `/api/v1/admin/orders/:id` | orders:delete |
| POST | `/api/v1/admin/orders/:id/notes` | orders:notes |
| POST | `/api/v1/admin/orders/:id/tracking-link` | orders:update |
| GET | `/api/v1/admin/uploads/:id/download` | uploads:download |
| GET/PATCH | `/api/v1/admin/clients`, `/:id`, `/:id/orders` | clients:read / clients:update |
| GET/POST/PATCH/DELETE | `/api/v1/admin/materials[/:id]`, `POST /:id/restore` | materials:read / materials:write |
| GET/PATCH | `/api/v1/admin/settings` | settings:read / settings:write |
| GET/POST/PATCH | `/api/v1/admin/admins[/:id]` | admins:manage |
| GET | `/api/v1/admin/audit-logs` | audit:read |
| GET | `/api/v1/admin/notifications`, `POST /:id/retry` | notifications:read / notifications:manage |

**Роли:** SUPER_ADMIN — всё. ADMIN — заказы, клиенты, материалы, уведомления; настройки только на чтение; без управления админами и без аудита. MANAGER — просмотр заказов, клиентов и материалов, заметки, скачивание файлов, статусы `REVIEWING / IN_PRODUCTION / COMPLETED / SHIPPED`. Таблица прав: `src/common/auth/permissions.ts`.

**Socket.IO** (`/admin`): `order.created`, `order.updated`, `order.status.changed`, `order.deleted`, `notification.created`, `dashboard.updated`, служебные `ready`, `auth.expired`.

---

## Локальный запуск

Требуется Node.js ≥ 22.12 и Docker.

```bash
cd server
npm ci
docker compose -f docker-compose.dev.yml up -d   # Postgres :5432, Redis :6379, S3 (RustFS) :9000
cp .env.example .env                              # для локальной разработки см. значения ниже
npx prisma migrate deploy
npm run db:seed                                   # админ из SEED_SUPER_ADMIN_*, материалы PLA/PETG/ABS
npm run storage:init                              # бакет + CORS

npm run dev:api      # http://localhost:4000, документация: http://localhost:4000/api/docs
npm run dev:worker   # отдельный терминал
npm run dev:bot      # отдельный терминал (нужен TELEGRAM_BOT_TOKEN)
```

Значения `.env` для локальной инфраструктуры: `NODE_ENV=development`, `DATABASE_URL=postgresql://printshop:printshop_dev_password@localhost:5432/printshop`, `REDIS_URL=redis://localhost:6379/0`, `S3_ENDPOINT=http://localhost:9000`, `S3_REGION=us-east-1`, `S3_BUCKET=printshop-uploads`, `S3_ACCESS_KEY=s3_dev_access_key`, `S3_SECRET_KEY=s3_dev_secret_key`, `S3_FORCE_PATH_STYLE=true`, `COOKIE_SECURE=false`, `CORS_ORIGINS=http://localhost:5173`.

Тесты (поднимают собственную БД `printshop_test` и используют `.env.test` без реальных секретов):

```bash
npm test
```

---

## Деплой на VPS

Подойдёт Ubuntu 24.04 с 2 vCPU и 2–4 ГБ RAM.

1. **DNS:** A-запись `api.example.com` → IP сервера.
2. **Сервер:**
   ```bash
   sudo apt update && sudo apt install -y docker.io docker-compose-v2 git ufw
   sudo ufw allow OpenSSH && sudo ufw allow 80 && sudo ufw allow 443 && sudo ufw enable
   git clone <repo> /opt/printshop && cd /opt/printshop/server
   cp .env.example .env && chmod 600 .env && nano .env
   ```
   Заполните все `CHANGE_ME`. Секреты генерируются командой `openssl rand -hex 32`. Укажите `API_DOMAIN`, `CORS_ORIGINS` (домены frontend), `SEED_SUPER_ADMIN_*`, данные R2 и Telegram.
3. **Запуск:**
   ```bash
   docker compose up -d --build
   docker compose ps                  # api (healthy), bot, worker, postgres, redis, caddy, backup
   curl https://api.example.com/ready
   ```
   Сервис `migrate` выполняется при каждом запуске: применяет миграции (`prisma migrate deploy`) и выполняет идемпотентный seed. Только после его успешного завершения стартуют api, bot и worker.
   После первого входа удалите `SEED_SUPER_ADMIN_PASSWORD` из `.env`.
4. **Автозапуск:** у всех сервисов `restart: unless-stopped`, а Docker запускается вместе с системой (`systemctl enable docker`). Падения и перезагрузка VPS обрабатываются автоматически.
5. **Логи:** `docker compose logs -f api worker bot` (JSON, ротация 5×20 МБ).

**Обновление без потери данных**
```bash
cd /opt/printshop && git pull
cd server && docker compose up -d --build   # migrate → затем перезапуск api/bot/worker
```
Данные хранятся в volumes `pgdata` и `redisdata`, контейнеры пересоздаются без потери данных. Перед обновлением с новыми миграциями сделайте ручной бэкап (см. ниже). Миграции пишите обратно совместимыми: сначала добавляйте, удаляйте в следующем релизе. Команду `docker compose down -v` на production **не используйте**: она удаляет volumes. Frontend и backend обновляются независимо; API версионирован (`/api/v1`).

**Бэкапы**
- Сервис `backup` делает `pg_dump -Fc` раз в сутки в `server/backups/` и хранит дампы 14 дней.
- Ручной бэкап: `docker compose exec backup pg_dump -Fc -f /backups/manual-$(date +%F).dump`.
- Восстановление: `docker compose exec backup pg_restore --clean --if-exists -d printshop /backups/<файл>.dump`.
- Обязательно копируйте `backups/` за пределы сервера, например через `rclone sync` в отдельный бакет R2 (cron на хосте). Бэкап только на том же диске не защищает от потери VPS.
- Файлы моделей хранятся в R2 (надёжность на стороне провайдера), Redis сохраняется через AOF.

---

## Подключение Telegram-бота

1. В @BotFather выполните `/newbot` и скопируйте токен в `TELEGRAM_BOT_TOKEN`.
2. Узнайте свой числовой ID (например, через @userinfobot) и запишите в `TELEGRAM_ADMIN_IDS`. Для нескольких админов перечислите ID через запятую.
3. Каждый админ один раз открывает бота и нажимает **/start**: бот не может писать пользователю первым.
4. `docker compose up -d bot worker`. Бот (команды, кнопки) и доставка уведомлений — два разных процесса.
5. Необязательно: чтобы действия в боте записывались на конкретного админа (его роль, имя в истории), укажите его Telegram ID через `PATCH /api/v1/admin/admins/:id` с полем `{ "telegramUserId": "123456789" }`.
6. Тексты меню клиента настраиваются в `PATCH /api/v1/admin/settings`: `business.companyName`, `business.about`, `business.supportTelegram` (username поддержки), `business.contactEmail`.

Список команд бот регистрирует сам при запуске: клиентам — `/start /orders /help /cancel`, админам (в их чатах) — полный набор.

**Mini App (необязательно, нужен для привязки кошелька и удобного просмотра заказов)**
1. Задеплойте `miniapp/` на Vercel (см. `miniapp/README.md`) и получите https-адрес, например `https://app.example.com`.
2. На сервере: `MINIAPP_URL=https://app.example.com`, при необходимости `WEB3_CHAIN_IDS`, `WEB3_RPC_URL_BASE`. Перезапустите api и bot.
3. В @BotFather: `/mybots` → бот → **Bot Settings → Configure Mini App → Enable Mini App** и укажите тот же URL. Там же можно настроить **Menu Button** с этим URL.
4. Кнопки «📱 Open in app» и «🪙 Connect Wallet» появятся в боте автоматически.

Для одного токена допускается **только один** процесс бота (особенность long polling в Telegram). Недоставленные уведомления видны в `GET /api/v1/admin/notifications?status=FAILED`, повторная отправка — `POST …/:id/retry`.

---

## Настройка PostgreSQL и Storage

**PostgreSQL** поднимается в составе `docker-compose.yml` (volume `pgdata`, наружу порт не открыт). Для управляемой БД (Neon, Supabase, RDS и т. п.) удалите сервисы `postgres`/`backup` и укажите `DATABASE_URL` в секции `environment` сервисов. Схема и ограничения описаны в `prisma/schema.prisma` и `prisma/migrations/`: внешние ключи с Restrict/Cascade, индексы, уникальные ограничения, CHECK для количеств, CHECK на согласованность источника заказа и Telegram ID, на формат адреса кошелька, уникальный индекс адреса без учёта регистра.

**Cloudflare R2**
1. R2 → Create bucket (например, `printshop-uploads`); публичный доступ **не включайте**.
2. R2 → Manage API tokens → **Object Read & Write**, доступ только к этому бакету. Скопируйте Access Key ID и Secret.
3. В `.env`: `S3_ENDPOINT=https://<ACCOUNT_ID>.r2.cloudflarestorage.com`, `S3_REGION=auto`, `S3_BUCKET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`, `S3_FORCE_PATH_STYLE=false`.
4. **CORS бакета** (нужен для прямой загрузки из браузера): выполните `docker compose run --rm api node dist/scripts/storage-init.js` или задайте в панели R2: AllowedOrigins = домены frontend, AllowedMethods = `PUT, GET`, AllowedHeaders = `content-type`.
5. Проверка: `/ready` должен показывать `storage.ok: true`.

---

## Подключение frontend (Vercel)

- Адрес API задаётся в переменной окружения Vercel, например `VITE_API_URL=https://api.example.com`. Домены frontend добавьте в `CORS_ORIGINS`.
- **Cookie:** если frontend на `example.com`, а API на `api.example.com`, оставьте `COOKIE_SAMESITE=lax`. Если frontend на `*.vercel.app`, а API на своём домене, установите `COOKIE_SAMESITE=none`, иначе браузер не отправит refresh cookie.
- **Заказ:** `POST /uploads/presign` → `PUT` файла на `uploadUrl` с заголовками `headers` → `POST /uploads/confirm` → `POST /orders`. В последнем запросе передайте `{ client, items:[{ materialId:'pla', color:'black', quantity, printQuality }], files:[{ uploadId, uploadToken }], comment }` и заголовок `Idempotency-Key`: UUID, создаваемый один раз при открытии формы. Сохраните `trackingUrl` из ответа и покажите клиенту.
- В текущей форме сайта нет полей имени и e-mail клиента, а backend их требует: их нужно добавить. Коды материалов и цветов из seed совпадают с теми, что использует форма.
- **Админка:** `login` возвращает `accessToken` — храните его только в памяти. Запросы к `/auth/refresh` и `/auth/logout` отправляйте с `credentials: 'include'` и `X-Requested-With: XMLHttpRequest`, по одному, а не параллельно. Socket.IO: `io(API + '/admin', { auth: { token } })`. После переподключения перезапрашивайте данные через REST.

---

## Переменные окружения

Полный список с описанием и примерами форматов — в [`.env.example`](.env.example). Обязательные для production: `NODE_ENV`, `API_BASE_URL`, `FRONTEND_URL`, `CORS_ORIGINS`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `COOKIE_SECURE=true`, `POSTGRES_*`, `REDIS_PASSWORD`, `S3_*`, `API_DOMAIN`, `ACME_EMAIL`. Для Telegram: `TELEGRAM_BOT_TOKEN`, `TELEGRAM_ADMIN_IDS`. Для Mini App и кошельков: `MINIAPP_URL` (+ необязательные `WEB3_*`). Для документации: `DOCS_USERNAME`, `DOCS_PASSWORD`. Приложение не запускается, если конфигурация неверна, и называет проблемную переменную, не выводя её значения.

---

## Ограничения

- Цен и оплаты нет по решению владельца: стоимость обсуждается со специалистом напрямую. Криптоплатежи из спецификации Web3 не реализованы — кошелёк только привязывается.
- Загрузка моделей в боте ограничена 20 МБ (лимит Bot API); большие файлы — через сайт.
- Уведомления клиентам: в Telegram (для заказов из бота/Mini App). E-mail не отправляется; канал уведомлений расширяемый (`NotificationChannel`).
- Оформление заказа внутри Mini App (форма) не сделано: API `POST /telegram/orders` готов, а заказ оформляется в диалоге бота.
- Внешний error-tracker (Sentry и т. п.) не подключён: все необработанные ошибки проходят через `src/lib/error-reporter.ts`, и подключить его можно в одном месте.
