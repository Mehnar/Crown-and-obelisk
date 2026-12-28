interface OnboardingStep {
  title: string;
  icon: string;
  bullets: string[];
  highlightSelectors: string[];
  cardPlacement: 'center' | 'top' | 'right-of-left';
}

const ONBOARDING_STEPS: OnboardingStep[] = [
  {
    title: 'Цель матча, Обелиск и Объекты',
    icon: '👑',
    bullets: [
      'В вашем углу стоят <strong>Замок (100 HP)</strong> и защитные <strong>Башни</strong> (<strong>×2.5</strong> урона по призывам).',
      '<strong>Обелиск в центре</strong> сбрасывается каждый раунд: <strong>+2g</strong> при захвате и каждые 10с (до 4g), <strong>-2 HP</strong> молнии и бафф <strong>+15% урон/скор., +20% осада</strong>.',
      'На реке между замками есть <strong>случайные объекты</strong> (Шахта, Казармы, Конюшни, Башня магов, Осколок, Ковёр-самолет) — их захват сохраняется между раундами!',
    ],
    highlightSelectors: [],
    cardPlacement: 'center',
  },
  {
    title: 'Магазин, слияние 3-в-1 и Ратуша',
    icon: '🪙',
    bullets: [
      'Покупайте героев внизу — <strong>🪽 Летающие</strong> перелетают реки и скалы (но имеют чуть меньше HP/брони), а <strong>🥾 Пешие</strong> идут по мостам и сильнее в лоб.',
      '<strong>3 одинаковых героя</strong> автоматически сливаются в <strong>★★</strong>, а <strong>3× ★★</strong> → в <strong>★★★</strong> с бесплатным выбором <strong>ветки эволюции</strong>!',
      'Качайте <strong>Ратушу [F]</strong>, чтобы ставить больше героев на поле (от 4 до 9 на сетке 5×3) и открывать редких героев (3g–5g).',
    ],
    highlightSelectors: ['.shop-area', '.castle-upgrades'],
    cardPlacement: 'top',
  },
  {
    title: 'Синергии и объекты на карте',
    icon: '⚡',
    bullets: [
      'Комбинации слева считаются только по <strong>уникальным</strong> героям (одинаковые копии не дают +1 к синергии).',
      'Над синергиями показаны активные <strong>Объекты карты</strong> — кликайте по ним при выделенном отряде, чтобы быстро задать цель!',
      'Наводите мышь на любую синергию, объект или героя на карте, чтобы увидеть его статы и бонусы.',
    ],
    highlightSelectors: ['.syn-panel'],
    cardPlacement: 'right-of-left',
  },
  {
    title: 'Рамка выделения и 2 пункта (бесплатно!)',
    icon: '🧭',
    bullets: [
      '<strong>Зажмите ЛКМ и протяните</strong> — выделите группу героев рамкой! <code>Shift + ЛКМ</code> добавляет героя в отряд.',
      '<strong>ПКМ</strong> по объекту/Обелиску/замку ставит <strong>точку ①</strong>, а <strong>Shift + ПКМ</strong> (или кнопка <strong>+2-я точка</strong>) добавляет <strong>точку ②</strong>. Все приказы и перестановки <strong>бесплатны</strong>!',
      'После выполнения обеих точек юниты сами бьют ближайших врагов, затем ближайший замок до щита, а потом — следующий замок!',
    ],
    highlightSelectors: ['.bench-strip-panel'],
    cardPlacement: 'top',
  },
  {
    title: 'Доктрины, предметы и бой',
    icon: '⚔',
    bullets: [
      'На раундах <strong>1, 4, 7</strong> выбирается <strong>Доктрина</strong>, а на <strong>2, 5, 8</strong> — <strong>Предмет</strong> для героя.',
      'В бою (до 75с) жмите <code>[1] Боевой рог</code> (земля/объект — Сбор, башня/замок — Прорыв, враг — Фокус) и <code>[2] Глобальную магию</code>.',
      'Камера всегда двигается на <strong>WASD</strong> / стрелки / <strong>СКМ</strong> / <strong>ПКМ-драг</strong>. Жмите <strong>ГОТОВ [G]</strong>!',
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
