import { PLAYER_COLORS } from '@crown/data';
import type { LobbyState } from '../clientTypes.js';

export interface LobbyCallbacks {
  onCreateRoom: (name: string, playerCount: 2 | 3 | 4) => void;
  onQuickPlay: (name: string, playerCount: 2 | 3 | 4) => void;
  onJoinRoom: (code: string, name: string) => void;
  onToggleBot: (slotIndex: number) => void;
  onStartMatch: () => void;
  onLeaveRoom?: () => void;
}

export class LobbyUI {
  private el: HTMLElement;
  private cb: LobbyCallbacks;
  private savedName: string;
  private initialCode: string;

  constructor(cb: LobbyCallbacks) {
    this.cb = cb;
    this.el = document.createElement('div');
    this.el.className = 'lobby-overlay';
    this.savedName = localStorage.getItem('co_player_name') || 'Командир';
    this.initialCode = new URLSearchParams(window.location.search).get('room')?.toUpperCase() || '';
    this.renderJoin();
  }

  public getElement(): HTMLElement {
    return this.el;
  }

  public show(): void {
    this.el.style.display = 'flex';
  }

  public hide(): void {
    this.el.style.display = 'none';
  }

  public renderJoin(): void {
    this.el.innerHTML = `
      <div class="panel lobby-card">
        <div class="lobby-title">
          <h1>CROWN &amp; OBELISK</h1>
          <p>3D тактический автобаттлер • 1v1v1 • Свет • Тьма • Нежить</p>
        </div>

        <div class="lobby-row">
          <input id="co-name" class="lobby-input" maxlength="18" placeholder="Ваш никнейм" value="${escapeAttr(this.savedName)}" />
        </div>

        <div class="quick-modes-row">
          <button class="btn quick-mode-btn" data-quick="2">⚔ 1 vs 1 бот</button>
          <button class="btn btn-gold quick-mode-btn" data-quick="3">⚔ 1 vs 2 бота</button>
          <button class="btn quick-mode-btn" data-quick="4">⚔ 1 vs 3 бота</button>
        </div>

        <div class="lobby-row">
          <select id="co-count" class="lobby-select">
            <option value="3" selected>3 игрока (основной)</option>
            <option value="2">2 игрока (дуэль)</option>
            <option value="4">4 игрока (квартет)</option>
          </select>
          <button id="co-create" class="btn" style="flex:1">Создать комнату с друзьями</button>
        </div>

        <div class="lobby-row">
          <input id="co-code" class="lobby-input" maxlength="4" placeholder="Код комнаты (напр. ABCD)" value="${escapeAttr(this.initialCode)}" style="text-transform:uppercase; letter-spacing:0.15em;" />
          <button id="co-join" class="btn">Войти</button>
        </div>

        <div class="rules-box">
          <strong>Как играть:</strong> 75с планирование → 60с бой. В углу — <strong>Замок (100 HP)</strong> и <strong>Башни</strong> (×2.5 урона по призывам). В центре — <strong>Обелиск</strong> (+2g, бафф армии и молния -2 HP). Лимит урона по замку растёт от -10 до -25 HP за раунд. Камера: <code>WASD / ЛКМ / стрелки</code>, поворот <code>Q/E</code>, зум <code>колесо</code>. При выбранном герое: <code>WASD</code> — маршрут, <code>ПКМ по герою</code> — в резерв, в бою: <code>[1] Рог</code> и <code>[2] Магия</code>.
        </div>
      </div>
    `;

    const nameInput = this.el.querySelector<HTMLInputElement>('#co-name')!;
    const countSelect = this.el.querySelector<HTMLSelectElement>('#co-count')!;
    const codeInput = this.el.querySelector<HTMLInputElement>('#co-code')!;

    this.el.querySelectorAll<HTMLButtonElement>('[data-quick]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const name = nameInput.value.trim() || 'Командир';
        const count = Number(btn.dataset.quick) as 2 | 3 | 4;
        localStorage.setItem('co_player_name', name);
        this.savedName = name;
        this.cb.onQuickPlay(name, count);
      });
    });

    this.el.querySelector('#co-create')!.addEventListener('click', () => {
      const name = nameInput.value.trim() || 'Командир';
      localStorage.setItem('co_player_name', name);
      this.savedName = name;
      this.cb.onCreateRoom(name, Number(countSelect.value) as 2 | 3 | 4);
    });

    this.el.querySelector('#co-join')!.addEventListener('click', () => {
      const name = nameInput.value.trim() || 'Командир';
      const code = codeInput.value.trim().toUpperCase();
      if (!code) return;
      localStorage.setItem('co_player_name', name);
      this.savedName = name;
      this.cb.onJoinRoom(code, name);
    });
  }

  public renderRoom(lobby: LobbyState, myPlayerId: string | null): void {
    const isHost = lobby.hostPlayerId === myPlayerId;
    const inviteUrl = `${window.location.origin}/?room=${lobby.roomCode}`;

    this.el.innerHTML = `
      <div class="panel lobby-card">
        <div class="lobby-title">
          <h1>КОМНАТА: <span style="letter-spacing:0.16em">${lobby.roomCode}</span></h1>
          <p>Отправьте ссылку друзьям или добавьте ботов для теста</p>
        </div>

        <div class="lobby-row">
          <input class="lobby-input" readonly value="${escapeAttr(inviteUrl)}" />
          <button id="co-copy" class="btn">Копировать</button>
        </div>

        <div class="slot-list">
          ${lobby.slots
            .map((s) => {
              const color = PLAYER_COLORS[s.slotIndex] ?? '#3b82f6';
              const status = s.isBot
                ? 'БОТ'
                : s.playerId
                  ? s.connected
                    ? s.isHost
                      ? 'ХОСТ'
                      : 'В СЕТИ'
                    : 'ОФЛАЙН'
                  : 'Свободно';
              const botBtn =
                isHost && !s.isHost && (!s.playerId || s.isBot)
                  ? `<button class="btn btn-sm" data-toggle-bot="${s.slotIndex}">${s.isBot ? 'Убрать бота' : '+ Бот'}</button>`
                  : `<span style="color:var(--text-muted);font-size:11px">${status}</span>`;

              return `
                <div class="slot-item">
                  <div>
                    <span class="color-dot" style="background:${color}"></span>
                    <strong>${escapeHtml(s.name)}</strong>
                    ${s.playerId && s.isBot ? `<span style="margin-left:6px;font-size:11px;color:var(--gold)">(ИИ)</span>` : ''}
                  </div>
                  ${botBtn}
                </div>
              `;
            })
            .join('')}
        </div>

        ${
          isHost
            ? `<button id="co-start" class="btn btn-gold" style="padding:11px;font-size:15px;">Начать матч (${lobby.playerCount} игроков)</button>`
            : `<div style="text-align:center;color:var(--text-muted);font-size:13px;">Ожидаем, пока хост начнёт матч...</div>`
        }
        <button id="co-leave-room" class="btn" style="padding:9px;font-size:13px;">← Выйти в главное меню</button>
      </div>
    `;

    this.el.querySelector('#co-copy')?.addEventListener('click', (e) => {
      navigator.clipboard?.writeText(inviteUrl).catch(() => {});
      (e.currentTarget as HTMLButtonElement).textContent = 'Скопировано!';
    });

    this.el.querySelectorAll<HTMLButtonElement>('[data-toggle-bot]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.cb.onToggleBot(Number(btn.dataset.toggleBot));
      });
    });

    this.el.querySelector('#co-start')?.addEventListener('click', () => {
      this.cb.onStartMatch();
    });

    this.el.querySelector('#co-leave-room')?.addEventListener('click', () => {
      this.cb.onLeaveRoom?.();
    });
  }
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
function escapeAttr(s: string): string {
  return escapeHtml(s);
}
