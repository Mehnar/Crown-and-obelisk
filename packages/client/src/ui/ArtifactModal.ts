import { ARTIFACT_MAP } from '@crown/data';
import type { PendingDraft } from '../clientTypes.js';

export class ArtifactModal {
  private el: HTMLElement;
  private onPick: (artifactId: string) => void;
  private lastKey = '';

  constructor(onPick: (artifactId: string) => void) {
    this.onPick = onPick;
    this.el = document.createElement('div');
    this.el.className = 'modal-backdrop';
    this.el.style.display = 'none';
  }

  public getElement(): HTMLElement {
    return this.el;
  }

  public update(pendingDraft: PendingDraft | null, visible: boolean): void {
    if (!visible || !pendingDraft || pendingDraft.options.length === 0) {
      this.el.style.display = 'none';
      this.lastKey = '';
      return;
    }
    const key = `${pendingDraft.kind}:${pendingDraft.options.join(',')}`;
    this.el.style.display = 'flex';
    if (key === this.lastKey) return;
    this.lastKey = key;

    const isDoctrine = pendingDraft.kind === 'doctrine';
    const optCount = pendingDraft.options.length;
    const isWide = optCount >= 4;
    const title = isDoctrine ? `Выберите Доктрину (1 из ${optCount})` : `Выберите Предмет для героя (1 из ${optCount})`;
    const subtitle = isDoctrine
      ? 'Доктрина действует весь матч и меняет правила вашей армии, экономики или синергий.'
      : 'Предмет экипируется на любого героя в инспекторе справа (при продаже героя возвращается в сумку).';

    this.el.innerHTML = `
      <div class="panel modal-card ${isWide ? 'modal-card-wide' : ''}">
        <div style="text-align:center;">
          <h2 style="color:var(--gold);font-size:22px;">${title}</h2>
          <p style="font-size:13px;color:var(--text-muted);margin-top:4px;">${subtitle}</p>
        </div>
        <div class="draft-grid ${isWide ? 'draft-grid-4' : ''}">
          ${pendingDraft.options
            .map((id) => {
              const def = ARTIFACT_MAP[id];
              if (!def) return '';
              const badgeCls = def.kind === 'doctrine' ? 'badge-global' : 'badge-commander';
              const badgeTxt = def.kind === 'doctrine' ? 'Доктрина' : 'Предмет на героя';
              return `
                <button class="draft-card" data-art-id="${def.id}">
                  <span class="badge ${badgeCls}">${badgeTxt}</span>
                  <div style="font-size:16px;font-weight:700;color:${def.color};">${def.name}</div>
                  <div style="font-size:12px;color:var(--text-muted);line-height:1.45;">${def.description}</div>
                </button>
              `;
            })
            .join('')}
        </div>
      </div>
    `;

    this.el.querySelectorAll<HTMLButtonElement>('[data-art-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.onPick(btn.dataset.artId!);
      });
    });
  }
}
