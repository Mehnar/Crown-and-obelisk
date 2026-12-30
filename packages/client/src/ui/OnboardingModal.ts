import { BALANCE, CITADELS, CITADEL_FACTION_NAMES, MAP_OBJECTS, SPELLS } from '@crown/data';

interface OnboardingStep {
  title: string;
  icon: string;
  bullets: string[];
  highlightSelectors: string[];
  cardPlacement: 'center' | 'top' | 'right-of-left';
}

export type GuideTab = 'map' | 'combat' | 'skills' | 'economy';

const GUIDE_TABS: Array<{ id: GuideTab; label: string }> = [
  { id: 'map', label: '🗺 Карта и объекты' },
  { id: 'combat', label: '⚔ Бой и ИИ' },
  { id: 'skills', label: '🎺 Рог и магия' },
  { id: 'economy', label: '🪙 Экономика и клавиши' },
];

const ONBOARDING_STEPS: OnboardingStep[] = [
  {
    title: 'Карта, мосты, Обелиск и объекты',
    icon: '👑',
    bullets: [
      `В углу — <strong>Замок (${BALANCE.startingHp} HP)</strong> и <strong>Башни</strong> (<strong>×2.5</strong> урона по призывам). Река отделяет сектора: <strong>N</strong> больших каменных мостов ведут к Обелиску (в сторону каждого замка) и ровно <strong>по 2 малых деревянных моста</strong> — к каждому объекту от соседних замков.`,
      `<strong>Обелиск в центре</strong> сбрасывается каждый раунд: захват и перезахват с нуля (0%→100%) ${BALANCE.obeliskCaptureSec}с (откат чужого прогресса ×1.4), <strong>+${BALANCE.obeliskStrikeGold}g</strong> при захвате и каждые ${BALANCE.obeliskStrikeIntervalSec}с (до ${BALANCE.obeliskMaxGoldPerRound}g), <strong>-${BALANCE.obeliskStrikeDamage} HP</strong> молнии и бафф <strong>+${Math.round(BALANCE.obeliskDmgBonus * 100)}% урон / +${Math.round(BALANCE.obeliskSpeedBonus * 100)}% скор. / +${Math.round(BALANCE.obeliskSiegeBonus * 100)}% осада</strong>.`,
      `На реке генерируются уникальные объекты (${MAP_OBJECTS.map((o) => o.shortName).join(', ')}) — захват ${BALANCE.mapObjectCaptureSec}с, контроль <strong>сохраняется между раундами</strong>!`,
    ],
    highlightSelectors: [],
    cardPlacement: 'center',
  },
  {
    title: 'Магазин, слияние 3-в-1 и Ратуша',
    icon: '🪙',
    bullets: [
      '<strong>🥾 Пешие</strong> ходят только по мостам и сильнее в лоб; <strong>🪽 Летающие</strong> перелетают реки, скалы и деревья (чуть меньше HP/брони).',
      '<strong>3 одинаковых героя</strong> → <strong>★★</strong>, <strong>3× ★★</strong> → <strong>★★★</strong> с бесплатным выбором <strong>ветки эволюции</strong>!',
      `Качайте <strong>Ратушу [F]</strong>, чтобы ставить от ${BALANCE.townHall.maxUnits[1]} до ${BALANCE.townHall.maxUnits[BALANCE.townHall.maxLevel]} героев на сетке 5×3 и открывать редких героев (3g–5g).`,
    ],
    highlightSelectors: ['.shop-area', '.castle-upgrades'],
    cardPlacement: 'top',
  },
  {
    title: 'Синергии и объекты на карте',
    icon: '⚡',
    bullets: [
      'Синергии слева считаются только по <strong>уникальным</strong> героям (повторные копии не дают +1 к счётчику).',
      'Над синергиями показаны активные <strong>Объекты карты</strong> — кликайте по ним при выделенном отряде, чтобы быстро задать цель!',
      'Наводите мышь на синергию, объект или героя (в планировании и в бою), чтобы увидеть актуальные эффекты и статы.',
    ],
    highlightSelectors: ['.syn-panel'],
    cardPlacement: 'right-of-left',
  },
  {
    title: 'Постоянные отряды (1–4), маршруты и ИИ в бою',
    icon: '🧭',
    bullets: [
      `<strong>Постоянные отряды 1–4:</strong> кликните на чип отряда над магазином (или нажмите <code>1–4</code>) — справа откроется состав с кнопками <strong>«+» / «✕»</strong> и общим маршрутом. Выделение рамкой или <code>Ctrl/⌘+ЛКМ</code> позволяет сохранить отряд через <code>Ctrl/⌘+1–4</code> или быстро добавить через <code>+</code> на чипе. <strong>ПКМ</strong> по чипу расформирует отряд.`,
      `<strong>ПКМ</strong> ставит <strong>точку ①</strong>, <strong>Shift + ПКМ</strong> (или <strong>+ Точка</strong>) добавляет точки <strong>②–④</strong> (до ${BALANCE.maxWaypoints}). Если поменять маршрут одному герою, он открепляется от отряда. Все приказы <strong>бесплатны</strong>.`,
      'После всех точек отряд идёт к <strong>ближайшему незащищённому замку</strong> (с дорожным агром и помощью союзникам), затем — к следующему замку.',
    ],
    highlightSelectors: ['.bench-strip-panel'],
    cardPlacement: 'top',
  },
  {
    title: 'Боевой рог [1], магия [2] и клавиши',
    icon: '⚔',
    bullets: [
      `В бою (до ${BALANCE.battleDurationSec}с) жмите <code>[1] Боевой рог</code>: клик по <strong>объекту/Обелиску</strong> переключает отряд на захват до 100% с возвратом к маршруту; <strong>башня/замок</strong> — Прорыв (+${Math.round(BALANCE.hornSiegeDmgBonus * 100)}% урон); <strong>враг</strong> — Фокус (+${Math.round(BALANCE.hornFocusDmgBonus * 100)}% урон); <strong>земля</strong> — Сбор.`,
      `<code>[2] Глобальная магия</code> усиливается уровнем Гильдии и Башней магов (+${Math.round(BALANCE.mageTowerGlobalSpellMult * 100)}%). Доктрины — на раундах <strong>${BALANCE.doctrineDraftRounds.join(', ')}</strong>, предметы — на <strong>${BALANCE.itemDraftRounds.join(', ')}</strong>.`,
      'Камера: <strong>WASD</strong> / стрелки / <strong>СКМ</strong> / <strong>ПКМ-драг</strong>, поворот <strong>Q/E</strong>. Справочник правил всегда открывается на <code>H</code> или кнопку <strong>? Правила</strong>!',
    ],
    highlightSelectors: ['.top-bar'],
    cardPlacement: 'center',
  },
];

/**
 * Live data-driven Rules Guide (4 tabs), quick Offer popup at match start,
 * and 5-step interactive spotlight Onboarding Tour — powered directly by @crown/data.
 */
export class OnboardingModal {
  private el: HTMLElement;
  private mode: 'hidden' | 'offer' | 'guide' | 'tour' = 'hidden';
  private activeTab: GuideTab = 'map';
  private stepIndex = 0;
  private highlightedEls: HTMLElement[] = [];
  private onClose: () => void;

  constructor(onClose: () => void) {
    this.onClose = onClose;
    this.el = document.createElement('div');
    this.el.className = 'onb-backdrop';
    this.el.style.display = 'none';

    window.addEventListener('keydown', (e) => {
      if (this.mode === 'hidden') return;
      if (e.code === 'Escape') {
        e.preventDefault();
        this.close();
      } else if (this.mode === 'tour') {
        if (e.code === 'ArrowRight' || e.code === 'Enter') {
          e.preventDefault();
          if (this.stepIndex < ONBOARDING_STEPS.length - 1) {
            this.stepIndex += 1;
            this.renderTour();
          } else {
            this.close();
          }
        } else if (e.code === 'ArrowLeft' && this.stepIndex > 0) {
          e.preventDefault();
          this.stepIndex -= 1;
          this.renderTour();
        }
      }
    });
  }

  public getElement(): HTMLElement {
    return this.el;
  }

  public isOpen(): boolean {
    return this.mode !== 'hidden';
  }

  public showOffer(): void {
    this.clearHighlights();
    this.mode = 'offer';
    this.el.className = 'onb-backdrop onb-offer';
    this.el.style.display = 'flex';
    this.el.innerHTML = `
      <div class="panel onb-card onb-offer-card">
        <div class="onb-icon-big">👑</div>
        <h2 class="onb-title">Добро пожаловать в Crown &amp; Obelisk!</h2>
        <p class="onb-sub">Правила обновились: новые мосты, 6 объектов (включая Зал левитации), бой до смерти, помощь союзникам и умный Боевой рог [1].</p>
        <div class="onb-offer-actions">
          <button id="onb-guide" class="btn btn-gold" style="padding:12px 18px;font-size:15px;font-weight:800;">📖 Актуальные правила</button>
          <button id="onb-start" class="btn" style="padding:10px 16px;font-size:14px;font-weight:700;">▶ Тур по интерфейсу (5 шагов)</button>
          <button id="onb-skip" class="btn" style="padding:9px 16px;font-size:13px;color:var(--text-muted);">Пропустить — я уже умею</button>
        </div>
      </div>
    `;
    this.el.querySelector('#onb-guide')?.addEventListener('click', () => this.showGuide('map'));
    this.el.querySelector('#onb-start')?.addEventListener('click', () => this.showTour(0));
    this.el.querySelector('#onb-skip')?.addEventListener('click', () => this.close());
  }

  public showGuide(tab: GuideTab = this.activeTab): void {
    this.clearHighlights();
    this.mode = 'guide';
    this.activeTab = tab;
    this.el.className = 'onb-backdrop onb-offer';
    this.el.style.display = 'flex';
    this.renderGuide();
  }

  public toggleGuide(): void {
    if (this.mode === 'guide') this.close();
    else this.showGuide(this.activeTab);
  }

  public showTour(startStep = 0): void {
    this.mode = 'tour';
    this.stepIndex = Math.max(0, Math.min(ONBOARDING_STEPS.length - 1, startStep));
    this.el.className = 'onb-backdrop onb-tour';
    this.el.style.display = 'flex';
    this.renderTour();
  }

  public close(): void {
    if (this.mode === 'hidden') return;
    this.clearHighlights();
    this.mode = 'hidden';
    this.el.style.display = 'none';
    this.el.innerHTML = '';
    this.onClose();
  }

  private clearHighlights(): void {
    for (const h of this.highlightedEls) {
      h.classList.remove('onb-highlight');
    }
    this.highlightedEls = [];
  }

  private renderGuideBody(tab: GuideTab): string {
    if (tab === 'map') {
      return `
        <div class="guide-section">
          <h4>🏰 Замок, башни и рельеф</h4>
          <ul class="onb-list">
            <li>У каждого игрока в углу — <strong>Замок (${BALANCE.startingHp} HP)</strong> и защитные <strong>Башни</strong> (<strong>×2.5</strong> урона по призывам; <strong>пока стоит башня, юниты не бьют замок</strong>). Щит ограничивает урон по замку за раунд (от <strong>10 HP</strong> в начале до <strong>${BALANCE.maxRoundCastleDamage} HP</strong>).</li>
            <li><strong>Река и мосты:</strong> от центрального Обелиска к каждому замку ведёт ровно <strong>1 большой каменный мост</strong> (всего <strong>N</strong> по числу игроков на старте, с небольшим случайным углом). К каждому объекту на реке ведут строго <strong>2 малых деревянных моста</strong> — по одному от двух соседних замков.</li>
            <li><strong>Скалы и деревья:</strong> генерируются на каждую сессию в каждом секторе; проход к мостам и объектам всегда открыт.</li>
            <li><strong>🥾 Пешие</strong> ходят только по мостам (сильнее в лоб); <strong>🪽 Летающие</strong> игнорируют реку, скалы и деревья (чуть меньше HP и брони).</li>
          </ul>
        </div>
        <div class="guide-section">
          <h4>🔷 Главный Обелиск (центр)</h4>
          <ul class="onb-list">
            <li>Сбрасывается каждый раунд. Захват: <strong>${BALANCE.obeliskCaptureSec}с</strong> (присутствие врага ставит захват в <em>спорный</em>). Перезахват чужого Обелиска идёт с нуля (<strong>0% → 100%</strong>); прежний владелец сохраняет контроль, бафф и молнии до 100%. Откат чужого прогресса идёт в <strong>×1.4</strong> быстрее.</li>
            <li>Приносит <strong>+${BALANCE.obeliskStrikeGold}g</strong> при захвате и каждые <strong>${BALANCE.obeliskStrikeIntervalSec}с</strong> (до <strong>${BALANCE.obeliskMaxGoldPerRound}g</strong> за раунд), бьёт молнией по вражеским замкам (<strong>-${BALANCE.obeliskStrikeDamage} HP</strong>).</li>
            <li>Бафф армии: <strong>+${Math.round(BALANCE.obeliskDmgBonus * 100)}% урон</strong>, <strong>+${Math.round(BALANCE.obeliskSpeedBonus * 100)}% скорость</strong>, <strong>+${Math.round(BALANCE.obeliskSiegeBonus * 100)}% осада</strong>.</li>
          </ul>
        </div>
        <div class="guide-section">
          <h4>📍 Нейтральные объекты (захват ${BALANCE.mapObjectCaptureSec}с, сохраняется между раундами!)</h4>
          <p class="guide-note">На матч случайно выпадает по 1 уникальному объекту между каждой парой соседних замков (всего <strong>${MAP_OBJECTS.length}</strong> типов в пуле):</p>
          <div class="guide-obj-grid">
            ${MAP_OBJECTS.map(
              (o) => `
              <div class="guide-obj-card" style="border-color:${o.color}66;">
                <div class="guide-obj-head" style="color:${o.color};">${o.icon} <strong>${o.name}</strong></div>
                <div class="guide-obj-desc">${o.description}</div>
              </div>
            `,
            ).join('')}
          </div>
        </div>
      `;
    }

    if (tab === 'combat') {
      return `
        <div class="guide-section">
          <h4>🧭 Цикл раунда и бесплатные приказы</h4>
          <ul class="onb-list">
            <li><strong>${BALANCE.planningDurationSec}с планирование → ${BALANCE.battleDurationSec}с бой</strong> (итоги раунда: ${BALANCE.roundSummarySec}с).</li>
            <li><strong>Ctrl/⌘ + ЛКМ</strong> (на macOS — <code>⌘</code> или <code>Ctrl</code>, также <code>Shift + ЛКМ</code>) или <strong>ЛКМ-рамка</strong> выделяют отряд. <strong>ПКМ</strong> по объекту/Обелиску/замку врага (или своему замку — <strong>🛡 Охрана</strong>) ставит <strong>точку ①</strong>, <strong>Shift + ПКМ</strong> (или кнопка <strong>+ Точка</strong>) последовательно добавляет точки <strong>②–④</strong> (до ${BALANCE.maxWaypoints}). В инспекторе любую точку можно удалить кнопкой <code>✕</code>.</li>
            <li><strong>Постоянные отряды (<code>1–4</code> в планировании):</strong> выделение <strong>2+</strong> героев с приказом маршрута (<strong>ПКМ</strong> по карте) <strong>автоматически</strong> собирает их в свободный отряд! Также <code>1–4</code> открывает отряд, <code>Ctrl/⌘ + 1–4</code> перезаписывает его выделением, <code>Shift + 1–4</code> добавляет выделенных (при открытом отряде <code>Ctrl/⌘ + ЛКМ</code> меняет состав на лету), <strong>ПКМ</strong> по чипу расформирует отряд. Добавленный в непустой отряд герой автоматически перенимает его маршрут; изменение маршрута одному герою или уход на скамейку открепляет его от отряда; слияние <code>3-в-1</code> сохраняет отряд на поле.</li>
            <li>Все перестановки и назначение маршрутов <strong>полностью бесплатны</strong>.</li>
          </ul>
        </div>
        <div class="guide-section">
          <h4>⚔ Поведение юнитов в бою</h4>
          <ul class="onb-list">
            <li><strong>1. Строгий коридор и короткий поводок:</strong> на марше к точке юнит бьёт только врагов прямо на пути (<strong>5.5</strong> / <strong>7.0</strong>) или атакующих его лично и не гонится за проходящими дальше <strong>10 ед.</strong> После захвата точки отряд сначала добивает врагов в её кольце и синхронно идёт дальше.</li>
            <li><strong>2. Бой в отряде и изоляция:</strong> пока у отряда активна точка маршрута, он защищает <strong>своих</strong> соотрядников (быстрые ждут медленных), но не сворачивает в драки чужих отрядов с другим маршрутом.</li>
            <li><strong>3. Честный приказ по башням/замкам:</strong> авто-побег стрелков от башен убран — юнит всегда выполняет приказ (при наличии живого танка рядом стрелки мягко пропускают его вперёд).</li>
            <li><strong>4. Приоритет достижимых целей:</strong> пешие бойцы ближнего боя не залипают на летунах над водой/скалами, пока есть достижимые цели.</li>
            <li><strong>5. После точек:</strong> когда все точки выполнены, весь отряд выбирает <strong>один общий</strong> ближайший незащищённый вражеский замок (сначала башни, потом замок), затем — следующий; если все замки под щитом, добивает оставшихся врагов.</li>
            <li><strong>6. 🛡 Охрана:</strong> юнит держит позицию перед своим замком (агро в радиусе <strong>15</strong>, поводок <strong>26</strong>). Если рядом с замком нет врагов, охрана автоматически снимается через <strong>14 сек</strong> боя или при захвате Обелиска противником — после чего юнит идёт к следующей точке или в атаку.</li>
          </ul>
        </div>
      `;
    }

    if (tab === 'skills') {
      return `
        <div class="guide-section">
          <h4>🎺 Боевой рог <code>[1]</code> (1 раз за раунд, до ${BALANCE.hornMaxHeroes} героев + призывы)</h4>
          <div class="guide-obj-grid">
            <div class="guide-obj-card" style="border-color:#fbbf2488;">
              <div class="guide-obj-head" style="color:#fbbf24;">🚩 Объект / Обелиск</div>
              <div class="guide-obj-desc">+25% скорости, атака-марш. Переключает отряд на <strong>захват цели до 100%</strong>, после чего юниты автоматически возвращаются к прежнему маршруту!</div>
            </div>
            <div class="guide-obj-card" style="border-color:#f9731688;">
              <div class="guide-obj-head" style="color:#f97316;">🏰 Башня / Замок (Прорыв)</div>
              <div class="guide-obj-desc">+30% скорости, <strong>+${Math.round(BALANCE.hornSiegeDmgBonus * 100)}% урона</strong> по строениям на ${BALANCE.hornSiegeDurationSec}с, игнорирует отряды на пути.</div>
            </div>
            <div class="guide-obj-card" style="border-color:#ef444488;">
              <div class="guide-obj-head" style="color:#ef4444;">🎯 Вражеский юнит (Фокус)</div>
              <div class="guide-obj-desc">+30% скорости, <strong>+${Math.round(BALANCE.hornFocusDmgBonus * 100)}% урона</strong> по выбранной цели на ${BALANCE.hornFocusDurationSec}с.</div>
            </div>
            <div class="guide-obj-card" style="border-color:#94a3b888;">
              <div class="guide-obj-head" style="color:#e2e8f0;">🚩 Земля (Сбор)</div>
              <div class="guide-obj-desc">+25% скорости на ${BALANCE.hornDurationSec}с, атака-марш к точке с боем против встречных врагов.</div>
            </div>
          </div>
        </div>
        <div class="guide-section">
          <h4>🏰 Цитадели (выбор стороны в лобби)</h4>
          <p class="guide-note">Каждая из 4 Цитаделей даёт уникальную пассивку, эмблему <strong>+1</strong> (если на поле есть ≥1 подходящий герой) и привязанное заклинание <code>[2]</code>. Общий пул героев в магазине не ограничен:</p>
          <div class="guide-obj-grid">
            ${CITADELS.map(
              (c) => `
              <div class="guide-obj-card" style="border-color:${c.color}77;">
                <div class="guide-obj-head" style="color:${c.color};"><strong>${c.name}</strong></div>
                <div class="guide-obj-desc"><strong>Эмблема:</strong> ${c.emblemSummary}<br/><strong>Пассивка:</strong> ${c.passiveSummary}</div>
              </div>
            `,
            ).join('')}
          </div>
        </div>
        <div class="guide-section">
          <h4>✨ Глобальная магия <code>[2]</code> (привязана к вашей Цитадели)</h4>
          <p class="guide-note">Заклинание всегда определяется выбранной в лобби Цитаделью и усиливается уровнем <strong>Гильдии магов</strong> (×${BALANCE.guild.spellPowerMult[1]} / ×${BALANCE.guild.spellPowerMult[2]} / ×${BALANCE.guild.spellPowerMult[3]}), синергией <strong>Маг (3)/(5)</strong> и <strong>Башней магов</strong> (<strong>+${Math.round(BALANCE.mageTowerGlobalSpellMult * 100)}%</strong>):</p>
          <div class="guide-obj-grid" style="grid-template-columns:1fr;">
            ${SPELLS.map(
              (sp) => `
              <div class="guide-obj-card" style="border-color:${sp.color}77;">
                <div class="guide-obj-head" style="color:${sp.color};">
                  <strong>${sp.name}</strong>
                  <span class="guide-spell-meta">${CITADEL_FACTION_NAMES[sp.faction]} • R=${sp.radius}${sp.damageBase > 0 ? ` • ${sp.damageBase} ур.` : ''}${sp.healBase > 0 ? ` • +${sp.healBase} хил` : ''}${sp.dotDps > 0 ? ` • ${sp.dotDps}/с×${sp.dotDuration}с` : ''}${sp.stunDuration > 0 ? ` • заморозка/стан ${sp.stunDuration}с` : ''}${sp.armorDebuff ? ` • -${sp.armorDebuff} брони` : ''}</span>
                </div>
                <div class="guide-obj-desc">${sp.description}</div>
              </div>
            `,
            ).join('')}
          </div>
        </div>
      `;
    }

    return `
      <div class="guide-section">
        <h4>🪙 Развитие, слияние и синергии</h4>
        <ul class="onb-list">
          <li><strong>Экономика:</strong> базово <strong>+${BALANCE.roundBaseGold}g</strong> за раунд, бонус за уровень Ратуши, серия поражений (до <strong>+${BALANCE.loseStreakGoldMax}g</strong>), Обелиск и Золотая шахта. Реролл магазина <code>[R]</code>: <strong>${BALANCE.rerollCost}g</strong>.</li>
          <li><strong>Ратуша <code>[F]</code>:</strong> от ${BALANCE.townHall.maxUnits[1]} до ${BALANCE.townHall.maxUnits[BALANCE.townHall.maxLevel]} героев на поле (сетка 5×3) + шанс на тиры 3–5. <strong>Укрепления:</strong> башни (R=${BALANCE.fortifications.towerRange} + ответный огонь по стрелкам/осадникам, ур. 2 — замедление, ур. 3 — сплеш; осадники пробивают ${Math.round(BALANCE.fortifications.siegeTowerArmorIgnore * 100)}% брони). <strong>Гильдия:</strong> сила магии <code>[2]</code>.</li>
          <li><strong>Слияние:</strong> <strong>3 одинаковых героя</strong> → <strong>★★</strong>, <strong>3× ★★</strong> → <strong>★★★</strong> с бесплатным выбором ветки эволюции (при слиянии 3× ★★ с разными ветками 2★ ветка 2★ выбирается заново; <code>Tab</code> переключает героев, ожидающих эволюцию).</li>
          <li><strong>Синергии</strong> считаются только по <strong>уникальным</strong> героям (+1 от эмблемы вашей Цитадели при наличии ≥1 подходящего героя). <strong>Маг (3)/(5)</strong> усиливает магию, лечение, поджоги, даёт пробитие брони 25%/45% и снижает кд лечения и призыва. <strong>Доктрины</strong> — на раундах <strong>${BALANCE.doctrineDraftRounds.join(', ')}</strong>, <strong>Предметы</strong> — на <strong>${BALANCE.itemDraftRounds.join(', ')}</strong> (Аркана выбирает 1 из 4).</li>
        </ul>
      </div>
      <div class="guide-section">
        <h4>⌨ Горячие клавиши и управление</h4>
        <div class="guide-kbd-grid">
          <div class="guide-kbd-row"><code>ЛКМ-драг</code><span>Выделить отряд рамкой (<code>Shift+ЛКМ</code> добавить)</span></div>
          <div class="guide-kbd-row"><code>ПКМ / Shift+ПКМ</code><span>Точка ① / +Точка ②–④ (до ${BALANCE.maxWaypoints}, бесплатно)</span></div>
          <div class="guide-kbd-row"><code>ПКМ по герою / B</code><span>Убрать героя в резерв</span></div>
          <div class="guide-kbd-row"><code>WASD / ПКМ-драг / СКМ</code><span>Двигать камеру (<code>Q/E</code> — поворот)</span></div>
          <div class="guide-kbd-row"><code>C / Space</code><span>Фокус на замок / на Обелиск</span></div>
          <div class="guide-kbd-row"><code>R / F / G</code><span>Реролл / Ратуша / Готов к бою</span></div>
          <div class="guide-kbd-row"><code>X / Delete / Tab</code><span>Продать героя / след. эволюция</span></div>
          <div class="guide-kbd-row"><code>1 / 2</code><span>В бою: Боевой рог / Глобальная магия</span></div>
          <div class="guide-kbd-row"><code>H / Esc</code><span>Открыть/закрыть правила / отмена</span></div>
        </div>
      </div>
    `;
  }

  private renderGuide(): void {
    this.el.innerHTML = `
      <div class="panel onb-card onb-guide-card">
        <div class="onb-head" style="gap:8px;flex-wrap:wrap;">
          <div style="display:flex;align-items:center;gap:8px;">
            <span style="font-size:20px;">📖</span>
            <h3 class="onb-step-title" style="color:var(--gold);">Правила Crown &amp; Obelisk</h3>
          </div>
          <div style="display:flex;gap:6px;align-items:center;">
            <button id="guide-open-tour" class="btn btn-sm" title="Запустить интерактивный тур">▶ Тур (5 шагов)</button>
            <button id="onb-close-x" class="btn btn-sm" title="Закрыть (Esc / H)">✕</button>
          </div>
        </div>
        <div class="guide-tabs">
          ${GUIDE_TABS.map(
            (t) =>
              `<button class="guide-tab ${t.id === this.activeTab ? 'active' : ''}" data-guide-tab="${t.id}">${t.label}</button>`,
          ).join('')}
        </div>
        <div class="guide-body">
          ${this.renderGuideBody(this.activeTab)}
        </div>
        <div class="onb-actions" style="justify-content:flex-end;">
          <span style="margin-right:auto;font-size:11px;color:var(--text-muted);">Цифры подтягиваются напрямую из текущего баланса</span>
          <button id="guide-close-done" class="btn btn-gold btn-sm" style="font-weight:800;">Понятно</button>
        </div>
      </div>
    `;

    this.el.querySelector('#onb-close-x')?.addEventListener('click', () => this.close());
    this.el.querySelector('#guide-close-done')?.addEventListener('click', () => this.close());
    this.el.querySelector('#guide-open-tour')?.addEventListener('click', () => this.showTour(0));
    this.el.querySelectorAll<HTMLButtonElement>('[data-guide-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.activeTab = btn.dataset.guideTab as GuideTab;
        this.renderGuide();
      });
    });
  }

  private renderTour(): void {
    this.clearHighlights();
    const step = ONBOARDING_STEPS[this.stepIndex];
    for (const sel of step.highlightSelectors) {
      const target = document.querySelector<HTMLElement>(sel);
      if (target && target.offsetParent !== null) {
        target.classList.add('onb-highlight');
        this.highlightedEls.push(target);
      }
    }

    const placementCls =
      step.cardPlacement === 'top'
        ? 'onb-pos-top'
        : step.cardPlacement === 'right-of-left'
          ? 'onb-pos-right'
          : 'onb-pos-center';
    const isFirst = this.stepIndex === 0;
    const isLast = this.stepIndex === ONBOARDING_STEPS.length - 1;

    this.el.className = `onb-backdrop onb-tour ${placementCls}`;
    this.el.innerHTML = `
      <div class="panel onb-card onb-tour-card">
        <div class="onb-head">
          <span class="onb-step-label">Шаг ${this.stepIndex + 1} из ${ONBOARDING_STEPS.length}</span>
          <div style="display:flex;gap:6px;align-items:center;">
            <button id="tour-open-guide" class="btn btn-sm" title="Открыть справочник правил">📖 Полные правила</button>
            <button id="onb-close-x" class="btn btn-sm" title="Закрыть (Esc)">✕</button>
          </div>
        </div>
        <div class="onb-title-row">
          <span class="onb-step-icon">${step.icon}</span>
          <h3 class="onb-step-title">${step.title}</h3>
        </div>
        <ul class="onb-list">
          ${step.bullets.map((b) => `<li>${b}</li>`).join('')}
        </ul>
        <div class="onb-step-dots">
          ${ONBOARDING_STEPS.map((_, i) => `<button class="onb-dot ${i === this.stepIndex ? 'active' : i < this.stepIndex ? 'done' : ''}" data-onb-step="${i}" title="Шаг ${i + 1}"></button>`).join('')}
        </div>
        <div class="onb-actions">
          <button id="onb-prev" class="btn btn-sm" ${isFirst ? 'disabled' : ''}>◀ Назад</button>
          <button id="onb-skip-tour" class="btn btn-sm" style="color:var(--text-muted);">Пропустить</button>
          <button id="onb-next" class="btn ${isLast ? 'btn-gold' : ''} btn-sm" style="font-weight:800;">
            ${isLast ? 'Понятно, в бой!' : 'Далее ▶'}
          </button>
        </div>
      </div>
    `;

    this.el.querySelector('#tour-open-guide')?.addEventListener('click', () => this.showGuide('map'));
    this.el.querySelector('#onb-close-x')?.addEventListener('click', () => this.close());
    this.el.querySelector('#onb-skip-tour')?.addEventListener('click', () => this.close());
    this.el.querySelector('#onb-prev')?.addEventListener('click', () => {
      if (this.stepIndex > 0) {
        this.stepIndex -= 1;
        this.renderTour();
      }
    });
    this.el.querySelector('#onb-next')?.addEventListener('click', () => {
      if (isLast) this.close();
      else {
        this.stepIndex += 1;
        this.renderTour();
      }
    });
    this.el.querySelectorAll<HTMLButtonElement>('[data-onb-step]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.stepIndex = Number(btn.dataset.onbStep);
        this.renderTour();
      });
    });
  }
}
