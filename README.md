# Crown & Obelisk («Корона и Обелиск») — Прототип V1

Рабочий прототип 3D тактического автобаттлера на 2–4 игрока (основной режим `1v1v1` + боты).
Подробное описание всех игровых механик, 12 отрядов, 24 специализаций и 12 артефактов для обсуждения с друзьями лежит в **[GAME_CONCEPT.md](./GAME_CONCEPT.md)**.

---

## Структура проекта

- `packages/data/` — таблицы всех отрядов, веток, синергий, артефактов, заклинаний и баланса.
- `packages/core/` — чистая Headless-симуляция боя (20 Гц), экономики, ИИ ботов и правил (0 зависимостей от браузера и Three.js; покрыта автотестами).
- `packages/server/` — единый Node.js + WebSocket сервер (раздача клиента, комнаты по коду, боты, авторитетный цикл матча).
- `packages/client/` — low-poly 3D клиент на Three.js + тёмно-фэнтезийный HUD + процедурный WebAudio звук.

---

## Локальный запуск (macOS / Linux / Windows)

```bash
npm install
npm run build
npm start
```

После запуска откройте **http://localhost:4080** (порт можно переопределить через `PORT=5555 npm start`).

Для разработки с hot-reload клиента:

```bash
npm run dev
```

*(Сервер слушает `:4080`, Vite dev-клиент открывается на `:5173` и проксирует `/ws` на сервер.)*

### Как играть с друзьями из интернета прямо со своего ПК (без VPS)

Пока игра запущена на вашем Mac (`npm start` на порту `4080`), друзьям вне вашей локальной сети можно дать доступ тремя способами:

1. **Мгновенный SSH-туннель Pinggy (без установки программ):**
   ```bash
   ssh -p 443 -R0:localhost:4080 a.pinggy.io
   ```
   В терминале появится `https://....a.pinggy.link` — просто скиньте ссылку друзьям (WebSocket работает автоматически). Бесплатный туннель живёт 60 минут, потом перезапускается.
2. **Cloudflare Tunnel (стабильнее, без лимита в 60 минут):**
   ```bash
   brew install cloudflared
   cloudflared tunnel --url http://localhost:4080
   ```
   Получите постоянную на время сессии ссылку `https://....trycloudflare.com` (если не режется провайдером).
3. **Виртуальная локалка Tailscale / ZeroTier (лучший пинг, если туннели недоступны):**
   Поставьте [Tailscale](https://tailscale.com) (или ZeroTier) на ваш Mac и Windows-ПК друзей в одну сеть — друзья просто откроют `http://<ваш-Tailscale-IP>:4080` в браузере.

### Запуск автотестов ядра

```bash
npm test
```

---

## Быстрый деплой на Timeweb VPS (Docker)

1. Создайте облачный сервер на Timeweb (Ubuntu 22.04/24.04, хватит минимального тарифа: 1–2 vCPU, 1–2 GB RAM).
2. Установите Docker и Docker Compose (если не установлены):
   ```bash
   curl -fsSL https://get.docker.com | sh
   ```
3. Скопируйте репозиторий на сервер:
   ```bash
   git clone <ваш-репозиторий> crown-and-obelisk
   cd crown-and-obelisk
   ```
4. Запустите сборку и контейнер:
   ```bash
   docker compose up -d --build
   ```
5. Откройте порт `4080` в фаерволе (или привяжите домен через Caddy — просто раскомментируйте секцию `caddy` в `docker-compose.yml` и укажите свой домен в `Caddyfile`, тогда друзья будут заходить по `https://ваш-домен` с авто-SSL и WebSocket).
6. Отправьте друзьям ссылку `http://<IP-VPS>:4080` (или пригласительную ссылку вида `?room=ABCD` прямо из окна комнаты).

---

## Ветвление и перенос правок (`main` → 2D / 3D)

Единый источник правды для всей игровой логики — ветка **`main`**.

- **`main`** — вся игровая логика, баланс, ИИ, поиск пути, сервер и общий UI (плюс базовая 2D-сцена по умолчанию).
- **`feat/update-0.01-map-rts`** — 2D-ветка (HD-2D спрайты и тёплая золотая палитра).
- **`release/3d`** — 3D-ветка (3D-модели, освещение и тёмная палитра).

### Что отличается между 2D и 3D (не трогать в `main` при визуальной работе)
Только файлы рендера, темы и ассетов:
- `packages/client/src/scene/*` *(кроме общего `hexPathPreview.ts`)* — в том числе `visualBootstrap.ts` и `theme.css`
- `packages/client/public/sprites/hd2d/*` (2D) и `packages/client/public/models/*` (3D)
- `assets_src/*`, `scripts/sync-models.mjs` (3D)

### Правило работы
1. **Правки логики, баланса, ИИ, поиска пути, сервера и общего UI делаем ТОЛЬКО в `main`.**
2. После проверки (`npm run build && npm test`) подливаем `main` в обе визуальные ветки командой `git merge main` (без `cherry-pick`):
   ```bash
   # В 2D-ветку (/Users/mehnar/Documents/Game)
   git checkout feat/update-0.01-map-rts && git merge main

   # В 3D-ветку (/Users/mehnar/Documents/Game-3d-map)
   git -C /Users/mehnar/Documents/Game-3d-map merge main
   ```
3. **Визуальные правки** (спрайты, модели, материалы, свет, палитра `theme.css`, `visualBootstrap.ts`, сцена) делаем только в своей ветке (2D или 3D) и **не мержим обратно в `main`**.

---

## Как менять баланс между катками

Все цифры (стоимость героев, HP/урон, цены апгрейдов Замка, урон Обелиска, нейтральные объекты, таймеры раундов) находятся в:
- `packages/data/src/balance.data.ts`
- `packages/data/src/heroes.data.ts`
- `packages/data/src/mapObjects.data.ts`
- `packages/data/src/synergies.data.ts`
- `packages/data/src/artifacts.data.ts`
- `packages/data/src/spells.data.ts`

Правки вносим в ветку **`main`**, проверяем `npm run build && npm test` (и на VPS — `docker compose up -d --build`), затем подливаем `git merge main` в 2D и 3D.
