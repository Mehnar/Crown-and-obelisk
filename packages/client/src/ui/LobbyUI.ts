import { BALANCE, FACTION_NAMES, PLAYER_COLORS } from '@crown/data';
import type { FactionId } from '@crown/data';
import type { LobbyState } from '../clientTypes.js';

export interface LobbyCallbacks {
  onCreateRoom: (name: string, playerCount: 2 | 3 | 4, faction: FactionId) => void;
  onQuickPlay: (name: string, playerCount: 2 | 3 | 4, faction: FactionId) => void;
  onJoinRoom: (code: string, name: string, faction: FactionId) => void;
  onSelectFaction?: (faction: FactionId) => void;
  onSetPlayerCount?: (playerCount: 2 | 3 | 4) => void;
  onAddBot?: () => void;
  onSetSlotFaction?: (slotIndex: number, faction: FactionId) => void;
  onToggleBot: (slotIndex: number) => void;
  onStartMatch: () => void;
  onLeaveRoom?: () => void;
  onOpenRules?: () => void;
}

const FACTION_OPTIONS: Array<{ id: FactionId; desc: string }> = [
  { id: 'light', desc: 'Цитадель Света' },
  { id: 'dark', desc: 'Цитадель Падших' },
  { id: 'undead', desc: 'Цитадель Нежити' },
];

function getFactionPortraitUrl(faction: FactionId): string {
  return `/portraits/faction_${faction}.png`;
}

function readSavedFaction(): FactionId {
  const raw = localStorage.getItem('co_player_faction');
  if (raw === 'light' || raw === 'dark' || raw === 'undead') return raw;
  return 'light';
}

export class LobbyUI {
  private el: HTMLElement;
  private cb: LobbyCallbacks;
  private savedName: string;
  private selectedFaction: FactionId;
  private initialCode: string;

  constructor(cb: LobbyCallbacks) {
    this.cb = cb;
    this.el = document.createElement('div');
    this.el.className = 'lobby-overlay';
    this.savedName = localStorage.getItem('co_player_name') || 'Командир';
    this.selectedFaction = readSavedFaction();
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

  private renderFactionPickerHtml(activeFaction: FactionId): string {
    return `
      <div class="faction-picker-wrap">
        <div class="faction-picker-label">
          <span>Выберите сторону</span>
          <span class="faction-picker-note">косметически: портрет и замок, магазин общий для всех</span>
        </div>
        <div class="faction-picker">
          ${FACTION_OPTIONS.map((opt) => {
            const selected = opt.id === activeFaction;
            return `
              <button type="button" class="faction-card faction-${opt.id} ${selected ? 'is-selected' : ''}" data-faction-pick="${opt.id}">
                <div class="faction-portrait-box">
                  <img src="${getFactionPortraitUrl(opt.id)}" alt="${escapeAttr(FACTION_NAMES[opt.id])}" draggable="false" />
                </div>
                <div class="faction-card-name">${escapeHtml(FACTION_NAMES[opt.id])}</div>
                <div class="faction-card-sub">${opt.desc}</div>
              </button>
            `;
          }).join('')}
        </div>
      </div>
    `;
  }

  public renderJoin(): void {
    this.el.innerHTML = `
      <div class="panel lobby-card">
        <div class="lobby-title">
          <h1>CROWN &amp; OBELISK</h1>
          <p>Тактический автобаттлер • ${FACTION_NAMES.light} • ${FACTION_NAMES.dark} • ${FACTION_NAMES.undead}</p>
        </div>

        ${this.renderFactionPickerHtml(this.selectedFaction)}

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
            <option value="3" selected>3 игрока (друзья / + ИИ)</option>
            <option value="2">2 игрока (1 на 1)</option>
            <option value="4">4 игрока (друзья / + ИИ)</option>
          </select>
          <button id="co-create" class="btn" style="flex:1">Создать комнату (PvP / + ИИ)</button>
        </div>

        <div class="lobby-row">
          <input id="co-code" class="lobby-input" maxlength="4" placeholder="Код комнаты (напр. ABCD)" value="${escapeAttr(this.initialCode)}" style="text-transform:uppercase; letter-spacing:0.15em;" />
          <button id="co-join" class="btn">Войти</button>
        </div>

        <div class="rules-box">
          <strong>Как играть:</strong> ${BALANCE.planningDurationSec}с планирование → ${BALANCE.battleDurationSec}с бой. У каждого <strong>Замок (${BALANCE.startingHp} HP)</strong>, <strong>Башни</strong> (×2.5 по призывам), <strong>Обелиск</strong> (+${BALANCE.obeliskStrikeGold}g, бафф и -${BALANCE.obeliskStrikeDamage} HP молния) и <strong>случайные объекты</strong> на реке (по 2 малых моста к объекту, по 1 большому к Обелиску). <strong>🥾 Пешие</strong> идут по мостам, <strong>🪽 Летающие</strong> — над водой и скалами.<br/>
          <strong>Управление:</strong> <code>Ctrl/⌘+ЛКМ</code> или <code>рамка</code> — отряд, <code>ПКМ</code> / <code>Shift+ПКМ</code> — 2 точки бесплатно (в пути — бой до смерти и помощь союзникам). Камера: <code>WASD / ПКМ-драг / СКМ</code>, поворот <code>Q/E</code>. В бою: <code>[1] Рог</code> (объект/Обелиск — захват с возвратом, башня/замок — прорыв, враг — фокус) и <code>[2] Магия</code>.
        </div>
        <button id="co-lobby-rules" type="button" class="btn btn-sm btn-help" style="width:100%;">📖 Подробные правила, объекты и управление (H)</button>
      </div>
    `;

    const nameInput = this.el.querySelector<HTMLInputElement>('#co-name')!;
    const countSelect = this.el.querySelector<HTMLSelectElement>('#co-count')!;
    const codeInput = this.el.querySelector<HTMLInputElement>('#co-code')!;

    this.el.querySelectorAll<HTMLButtonElement>('[data-faction-pick]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const faction = btn.dataset.factionPick as FactionId;
        this.selectedFaction = faction;
        localStorage.setItem('co_player_faction', faction);
        this.el.querySelectorAll<HTMLButtonElement>('[data-faction-pick]').forEach((other) => {
          other.classList.toggle('is-selected', other.dataset.factionPick === faction);
        });
      });
    });

    this.el.querySelectorAll<HTMLButtonElement>('[data-quick]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const name = nameInput.value.trim() || 'Командир';
        const count = Number(btn.dataset.quick) as 2 | 3 | 4;
        localStorage.setItem('co_player_name', name);
        this.savedName = name;
        this.cb.onQuickPlay(name, count, this.selectedFaction);
      });
    });

    this.el.querySelector('#co-create')!.addEventListener('click', () => {
      const name = nameInput.value.trim() || 'Командир';
      localStorage.setItem('co_player_name', name);
      this.savedName = name;
      this.cb.onCreateRoom(name, Number(countSelect.value) as 2 | 3 | 4, this.selectedFaction);
    });

    this.el.querySelector('#co-join')!.addEventListener('click', () => {
      const name = nameInput.value.trim() || 'Командир';
      const code = codeInput.value.trim().toUpperCase();
      if (!code) return;
      localStorage.setItem('co_player_name', name);
      this.savedName = name;
      this.cb.onJoinRoom(code, name, this.selectedFaction);
    });

    this.el.querySelector('#co-lobby-rules')?.addEventListener('click', () => {
      this.cb.onOpenRules?.();
    });
  }

  public renderRoom(lobby: LobbyState, myPlayerId: string | null): void {
    const isHost = lobby.hostPlayerId === myPlayerId;
    const inviteUrl = `${window.location.origin}/?room=${lobby.roomCode}`;
    const mySlot = lobby.slots.find((s) => s.playerId === myPlayerId);
    const activeFaction: FactionId = mySlot?.faction ?? this.selectedFaction;

    const humanCount = lobby.slots.filter((s) => s.playerId !== null && !s.isBot).length;
    const botCount = lobby.slots.filter((s) => s.isBot).length;
    const emptyCount = lobby.slots.filter((s) => !s.playerId && !s.isBot).length;
    const canAddBot = emptyCount > 0 || lobby.playerCount < 4;
    const totalBotsAtStart = botCount + emptyCount;
    const startLabel =
      totalBotsAtStart > 0
        ? `Начать матч (${humanCount} ${pluralRu(humanCount, 'игрок', 'игрока', 'игроков')} + ${totalBotsAtStart} ИИ)`
        : `Начать матч (${humanCount} ${pluralRu(humanCount, 'игрок', 'игрока', 'игроков')})`;

    this.el.innerHTML = `
      <div class="panel lobby-card">
        <div class="lobby-title">
          <h1>КОМНАТА: <span style="letter-spacing:0.16em">${lobby.roomCode}</span></h1>
          <p>Пригласите друзей по ссылке и добавьте умных ИИ-ботов (2–4 участника)</p>
        </div>

        ${this.renderFactionPickerHtml(activeFaction)}

        <div class="lobby-row">
          <input class="lobby-input" readonly value="${escapeAttr(inviteUrl)}" />
          <button id="co-copy" class="btn">Копировать</button>
        </div>

        ${
          isHost
            ? `
          <div class="lobby-host-controls">
            <div class="lobby-count-group">
              <span class="lobby-count-label">Формат:</span>
              ${([2, 3, 4] as const)
                .map(
                  (cnt) => `<button type="button" class="btn btn-sm ${lobby.playerCount === cnt ? 'btn-active' : ''}" data-player-count="${cnt}" ${cnt < humanCount ? 'disabled title="В комнате больше живых игроков"' : ''}>${cnt}</button>`,
                )
                .join('')}
            </div>
            <button type="button" id="co-add-bot" class="btn btn-sm btn-gold" ${canAddBot ? '' : 'disabled title="Максимум 4 участника"'}>+ Добавить ИИ-бота</button>
          </div>
        `
            : ''
        }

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
              const slotFaction: FactionId = s.faction ?? 'light';

              let rightHtml = `<span style="color:var(--text-muted);font-size:11px">${status}</span>`;
              if (isHost && !s.isHost) {
                if (s.isBot) {
                  rightHtml = `
                    <div class="slot-actions">
                      <select class="bot-faction-select" data-bot-faction="${s.slotIndex}" title="Фракция бота">
                        <option value="light" ${slotFaction === 'light' ? 'selected' : ''}>${escapeHtml(FACTION_NAMES.light)}</option>
                        <option value="dark" ${slotFaction === 'dark' ? 'selected' : ''}>${escapeHtml(FACTION_NAMES.dark)}</option>
                        <option value="undead" ${slotFaction === 'undead' ? 'selected' : ''}>${escapeHtml(FACTION_NAMES.undead)}</option>
                      </select>
                      <button type="button" class="btn btn-sm" data-toggle-bot="${s.slotIndex}">Убрать</button>
                    </div>
                  `;
                } else if (!s.playerId) {
                  rightHtml = `<button type="button" class="btn btn-sm" data-toggle-bot="${s.slotIndex}">+ ИИ-бот</button>`;
                }
              }

              return `
                <div class="slot-item">
                  <div class="slot-identity">
                    <img class="slot-faction-portrait" src="${getFactionPortraitUrl(slotFaction)}" alt="${escapeAttr(FACTION_NAMES[slotFaction])}" draggable="false" />
                    <span class="color-dot" style="background:${color};margin-right:0"></span>
                    <div class="slot-meta">
                      <strong>${escapeHtml(s.name)}${s.playerId && s.isBot ? ` <span style="font-size:11px;color:var(--gold)">(ИИ)</span>` : ''}</strong>
                      <span class="slot-faction-name">${escapeHtml(FACTION_NAMES[slotFaction])}</span>
                    </div>
                  </div>
                  ${rightHtml}
                </div>
              `;
            })
            .join('')}
        </div>

        ${
          isHost && emptyCount > 0
            ? `<div class="lobby-autofill-note">Свободные слоты (${emptyCount}) при старте займут ИИ-боты (или уменьшите формат выше).</div>`
            : ''
        }

        ${
          isHost
            ? `<button id="co-start" class="btn btn-gold" style="padding:11px;font-size:15px;">${escapeHtml(startLabel)}</button>`
            : `<div style="text-align:center;color:var(--text-muted);font-size:13px;">Ожидаем, пока хост начнёт матч...</div>`
        }
        <button id="co-leave-room" class="btn" style="padding:9px;font-size:13px;">← Выйти в главное меню</button>
      </div>
    `;

    this.el.querySelectorAll<HTMLButtonElement>('[data-faction-pick]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const faction = btn.dataset.factionPick as FactionId;
        this.selectedFaction = faction;
        localStorage.setItem('co_player_faction', faction);
        this.cb.onSelectFaction?.(faction);
      });
    });

    this.el.querySelectorAll<HTMLButtonElement>('[data-player-count]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const count = Number(btn.dataset.playerCount) as 2 | 3 | 4;
        this.cb.onSetPlayerCount?.(count);
      });
    });

    this.el.querySelector('#co-add-bot')?.addEventListener('click', () => {
      this.cb.onAddBot?.();
    });

    this.el.querySelectorAll<HTMLSelectElement>('[data-bot-faction]').forEach((sel) => {
      sel.addEventListener('change', () => {
        const slotIndex = Number(sel.dataset.botFaction);
        const faction = sel.value as FactionId;
        this.cb.onSetSlotFaction?.(slotIndex, faction);
      });
    });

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

function pluralRu(n: number, one: string, few: string, many: string): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return few;
  return many;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
function escapeAttr(s: string): string {
  return escapeHtml(s);
}
