import { ARTIFACT_MAP } from '@crown/data';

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

  public update(pendingDraft: string[] | null, visible: boolean): void {
    if (!visible || !pendingDraft || pendingDraft.length === 0) {
      this.el.style.display = 'none';
      this.lastKey = '';
      return;
    }
    const key = pendingDraft.join(',');
    this.el.style.display = 'flex';
    if (key === this.lastKey) return;
    this.lastKey = key;

    this.el.innerHTML = `
      <div class="panel modal-card">
        <div style="text-align:center;">
          <h2 style="color:var(--gold);font-size:22px;">Выберите артефакт (1 из 3)</h2>
          <p style="font-size:13px;color:var(--text-muted);margin-top:4px;">Глобальные реликвии работают на всю армию. Артефакты-ауры вешаются на Командира (выключаются при его смерти).</p>
        </div>
        <div class="draft-grid">
          ${pendingDraft
            .map((id) => {
              const def = ARTIFACT_MAP[id];
              if (!def) return '';
              const badgeCls = def.kind === 'global' ? 'badge-global' : 'badge-commander';
              const badgeTxt = def.kind === 'global' ? 'Глобальная реликвия' : 'Аура на Командира';
              return `
                <button class="draft-card" data-art-id="${def.id}">
                  <span class="badge ${badgeCls}">${badgeTxt}</span>
                  <div style="font-size:16px;font-weight:700;color:${def.color};">${def.name}</div>
                  <div style="font-size:12px;color:var(--text-muted);line-height:1.4;">${def.description}</div>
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
