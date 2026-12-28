# AGENTS.md — Правила работы с репозиторием Crown & Obelisk

## Политика веток (Обязательно)

- **`main`** — единственная ветка для общей игровой логики, баланса, ИИ, поиска пути, сервера, общего UI и документации.
- **`feat/update-0.01-map-rts`** — визуальная 2D-ветка (HD-2D спрайты).
- **`release/3d`** — визуальная 3D-ветка (Three.js 3D-модели, `/Users/mehnar/Documents/Game-3d-map`).

### Куда вносить изменения

1. **Общие пути — править ТОЛЬКО в `main`**, не расходиться в 2D/3D:
   - `packages/data/**`
   - `packages/core/**`
   - `packages/server/**`
   - `packages/client/src/main.ts`
   - `packages/client/src/net.ts`
   - `packages/client/src/audio.ts`
   - `packages/client/src/clientTypes.ts`
   - `packages/client/src/ui/**` *(включая `styles.css` — без цветов темы)*
   - `packages/client/src/scene/hexPathPreview.ts`
   - `README.md`, `AGENTS.md`, `GAME_RULES.md`
2. **Пути рендера — править только в соответствующей визуальной ветке (2D или 3D)**, не мержить обратно в `main`:
   - `packages/client/src/scene/*` *(кроме `hexPathPreview.ts`)* — включая `visualBootstrap.ts` и `theme.css`
   - `packages/client/public/sprites/hd2d/*` (2D)
   - `packages/client/public/models/*` (3D)
   - `assets_src/*`, `scripts/sync-models.mjs` (3D)

### Перенос логики

- Не использовать `cherry-pick` для ручной синхронизации логики между 2D и 3D.
- Любая правка логики/баланса/ИИ/сервера/общего UI сначала коммитится в `main`, проверяется, затем подливается в 2D и 3D командой:
  ```bash
  git checkout feat/update-0.01-map-rts && git merge main
  git -C /Users/mehnar/Documents/Game-3d-map merge main
  ```
- Если нужны новые визуальные отличия в точке входа клиента или цветах UI, выносите их за интерфейс `packages/client/src/scene/visualBootstrap.ts` и переменные `packages/client/src/scene/theme.css`.

### Проверка перед коммитом

```bash
npm run build && npm test
```

## Актуальность документации (Обязательно)

- **`GAME_RULES.md`** — канонический источник правды обо всех механиках, формулах, поведении ИИ, объектах, приказах, заклинаниях и экономике игры.
- Любой коммит, меняющий игровые правила, баланс (`packages/data/**`), боевую логику/ИИ/экономику/матч (`packages/core/**`) или управление и приказы игрока, **обязан обновить `GAME_RULES.md` в том же коммите**.
- Если правка меняет видимые игроку правила, обновите также `packages/client/src/ui/OnboardingModal.ts` и соответствующие тултипы в UI.

*(Не коммитьте неотслеживаемый `GAME_SPEC_FOR_FEEDBACK.md`.)*
