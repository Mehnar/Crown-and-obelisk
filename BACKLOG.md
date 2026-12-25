# Бэклог проекта «Корона и Обелиск»

Задачи и решения, отложенные на этап полноценного продакшна / полировки.

---

## 1. Production 3D-моделирование через Tripo 3D (на будущее)

**Статус:** отложено до момента, когда перейдём к полноценному выпуску моделей (после обкатки геймплея с друзьями на бесплатных ассетах).

### Что уже готово в проекте
- Подключён плагин **`tripo-3d`** (Tripo international).
- Выгружены **25 чистых PNG-исходников без фона** в `assets_src/tripo_refs/` (вне `public/`, не попадают в сборку клиента):
  - Свет (6): `light_paladin.png`, `light_archer.png`, `light_cleric.png`, `light_griffin.png`, `light_catapult.png`, `light_archangel.png`
  - Тьма (6): `dark_orc.png`, `dark_imp_master.png`, `dark_bomber.png`, `dark_rider.png`, `dark_warlock.png`, `dark_dragon.png`
  - Нежить (6): `undead_crossbow.png`, `undead_necro.png`, `undead_vampire.png`, `undead_golem.png`, `undead_lich.png`, `undead_dragon.png`
  - Призывы (2): `summon_imp.png`, `summon_skeleton.png`
  - Окружение (5): `castle_light.png`, `castle_dark.png`, `castle_undead.png`, `obelisk.png`, `tower.png`
- Готовый пайплайн на ветке **`visual/v4-dark-3d`**:
  - `packages/client/src/scene/ModelLoader.ts` (`GLTFLoader` + `SkeletonUtils.clone` + `AnimationMixer` + процедурная анимация для статичных `.glb`, автовыравнивание по центру и полу `y = 0`, шаринг геометрии без утечек).
  - PBR IBL-освещение `RoomEnvironment` в сцене и генераторе портретов.
  - `packages/client/public/models/manifest.json` + скрипт `npm run sync-models` (автосинхронизация `.glb` с сохранением правок `scale / rotationY / yOffset`).
  - Автоматический рендер 3D-портретов в `packages/client/src/scene/PortraitRenderer.ts`.
  - Подробный гайд по загрузке: `tripo_3d_guide.md` (в артефактах сессии).

### Ориентиры по кредитам Tripo API (`face_limit: 10000` под мобильную GTX 1650)
> Справочная оценка по `tripo_plan` (Tripo international), не живая котировка. Перед запуском проверять актуальный прайс на https://developers.tripo3d.ai/en/pricing.

| Режим генерации (`pbr: false`) | За 1 модель | 20 юнитов | 25 моделей (с замками/обелиском) | С запасом ~20% на переделки |
| :--- | :---: | :---: | :---: | :---: |
| **`v3.1` (стандарт, оптимально)** | **30 кр** | ~600 кр | ~750 кр | **~750–900 кр** (~8–10 \$ через API) |
| **`v3.1` (`smart_low_poly`) / `H3.5`** | **40 кр** | ~800 кр | ~1 000 кр | **~1 000–1 200 кр** |
| **`P2` (дефолтная P-модель)** | **110 кр** | ~2 200 кр | ~2 750 кр | **~2 700–3 300 кр** |

- **Опционально `tripo_rig` + `tripo_animate`:** ориентировочно **+60–100 кредитов на героя** (в `tripo_plan` — `not estimated`). Для `biped` использовать `model: "v3.0"`, для существ — `model: "v2.5"`.
- **Риски авто-рига:** наши PNG нарисованы в боевой позе `3/4` со щитами и плащами (не T-pose), поэтому авто-риг может «приклеить» щит/плащ к ногам. У `avian` (драконы/грифон) и `light_catapult` готовых пресетов анимации мало или нет.

### Рекомендуемый порядок запуска в будущем
1. Пополнить баланс Tripo API (отдельный от бесплатных веб-кредитов на `studio.tripo3d.ai`).
2. Сначала прогнать **1 тестового героя** (`light_paladin.png`) на `v3.1` без рига (30 кр) → положить в `packages/client/public/models/light_paladin.glb` → `npm run sync-models` → проверить вживую на тёмной арене и сверить реальное списание через `tripo_usage`.
3. Если качество и масштаб устраивают — пакетно сгенерировать остальных 19 юнитов и при желании 5 построек.
4. Для `light_paladin` и сложных моделей поправить `rotationY / scale / yOffset` в `manifest.json`.

---

## 2. Текущие технические заметки / полировка на будущее

- **Камера портретов процедурных 3D-героев (`PortraitRenderer.ts`):** у текущих процедурных 3D-фигурок макушки слегка подрезаются сверху из-за масштаба `×1.28` на ветке `visual/v4-dark-3d`. Для загруженных `.glb` высота нормализуется автоматически.
- **Сжатие `.glb` (`MeshoptDecoder`):** если для оптимизации веса под Steam/веб будем экспортировать модели с `compress: "geometry"`, добавить `MeshoptDecoder` в `ModelLoader.ts`.
- **Подготовка к релизу в Steam:** после обкатки геймплея с друзьями решить — упаковать текущий клиент в обёртку (Electron / Tauri) либо перенести ядро на Godot / другой нативный движок.
