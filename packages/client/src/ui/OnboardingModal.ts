interface OnboardingStep {
  title: string;
  icon: string;
  bullets: string[];
  highlightSelectors: string[];
  cardPlacement: 'center' | 'top' | 'right-of-left';
}

const ONBOARDING_STEPS: OnboardingStep[] = [
  {
    title: 'Цель матча и Обелиск',
    icon: '👑',
    bullets: [
      'В вашем углу стоят <strong>Замок (100 HP)</strong> и защитные <strong>Башни</strong> (наносят <strong>×2.5</strong> урона по призванным существам).',
      '<strong>Обелиск в центре</strong> даёт <strong>+2g</strong> при захвате и каждые 8с, усиливает армию (<strong>+20% урон, +30% осада, +20% скорость</strong>) и бьёт молнией по вражеским замкам.',
      'Каждый раунд: <strong>75с планирование</strong> → <strong>60с автобой</strong>. Кто выжил последним — победил!',
    ],
    highlightSelectors: [],
    cardPlacement: 'center',
  },
  {
    title: 'Магазин, слияние 3-в-1 и Ратуша',
    icon: '🪙',
    bullets: [
      'Покупайте героев внизу — они сразу попадают на поле или в <strong>Резерв</strong>.',
      '<strong>3 одинаковых героя</strong> автоматически сливаются в <strong>★★</strong>, а <strong>3× ★★</strong> → в <strong>★★★</strong> с бесплатным выбором <strong>ветки эволюции</strong>!',
      'Качайте <strong>Ратушу [F]</strong>, чтобы ставить больше героев на поле (от 3 до 8) и открывать редких героев (3g–5g).',
    ],
    highlightSelectors: ['.shop-area', '.castle-upgrades'],
    cardPlacement: 'top',
  },
  {
    title: 'Синергии — ключ к победе',
    icon: '⚡',
    bullets: [
      'Комбинации слева считаются только по <strong>уникальным</strong> героям (одинаковые копии не дают +1 к синергии).',
      'Следите за полосками прогресса, плашками <strong>«Ещё 1!»</strong> и бейджем <strong>«⚡ +Комбо!»</strong> на карточках в магазине.',
      'Наводите мышь на любую синергию или героя на карте, чтобы сразу увидеть его имя, статы и бонусы.',
    ],
    highlightSelectors: ['.syn-panel'],
    cardPlacement: 'right-of-left',
  },
  {
    title: 'Расстановка и маршруты (WASD / ПКМ)',
    icon: '🧭',
    bullets: [
      '<strong>ЛКМ по герою</strong> открывает инспектор. Пока он открыт, маршрут задаётся клавишами <code>W</code> (Обелиск), <code>A / D</code> (обход по флангам), <code>S</code> (Охрана замка) — или коротким <strong>ПКМ по карте</strong>.',
      'Перетаскивайте героев мышкой между <strong>полем и резервом</strong> (или <strong>ПКМ по герою</strong> → сразу в резерв).',
      'Стрелок на фланге идёт <strong>за танком</strong>, а если он один — не суицидится под вражеской башней.',
    ],
    highlightSelectors: ['.bench-strip-panel'],
    cardPlacement: 'top',
  },
  {
    title: 'Доктрины, предметы и бой',
    icon: '⚔',
    bullets: [
      'На раундах <strong>1, 4, 7</strong> вы выбираете <strong>Доктрину</strong> на весь матч, а на <strong>2, 5, 8</strong> — <strong>Предмет</strong> для любого героя.',
      'В бою жмите <code>[1] Боевой рог</code> (земля — Сбор, башня/замок — Прорыв мимо драки, враг — Фокус) и <code>[2] Глобальную магию</code> (зависит от вашей главной фракции).',
      'Когда всё готово — жмите <strong>ГОТОВ [G]</strong>! Обучение всегда можно открыть снова кнопкой <strong>?</strong> сверху.',
    ],
    highlightSelectors: ['.top-bar'],
    cardPlacement: 'center',
  },
];

/**
 * Simple 5-step interactive Onboarding offered at the start of every match
 * and re-openable anytime via the `?` button in the top bar.
 */
export class OnboardingModal {
  private el: HTMLElement;
  private mode: 'hidden' | 'offer' | 'tour' = 'hidden';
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
        <p class="onb-sub">Короткая шпаргалка на 30 секунд — разберётесь с целью игры, слияниями, синергиями и маршрутами за 5 шагов.</p>
        <div class="onb-offer-actions">
          <button id="onb-start" class="btn btn-gold" style="padding:12px 18px;font-size:15px;font-weight:800;">▶ Пройти обучение (5 шагов)</button>
          <button id="onb-skip" class="btn" style="padding:10px 16px;font-size:14px;">Пропустить — я уже умею</button>
        </div>
      </div>
    `;
    this.el.querySelector('#onb-start')?.addEventListener('click', () => this.showTour(0));
    this.el.querySelector('#onb-skip')?.addEventListener('click', () => this.close());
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
          <button id="onb-close-x" class="btn btn-sm" title="Закрыть (Esc)">✕</button>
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
