import { BALANCE, CITADELS, CITADEL_FACTION_NAMES, PLAYER_COLORS, SPELL_BY_FACTION } from '@crown/data';
import type { CitadelFactionId } from '@crown/data';
import type { LobbyState } from '../clientTypes.js';
import { citadelAvatarHtml, PORTRAIT_ASSET_VERSION } from './icons.js';

export interface LobbyCallbacks {
  onCreateRoom: (name: string, playerCount: 2 | 3 | 4, faction: CitadelFactionId) => void;
  onQuickPlay: (name: string, playerCount: 2 | 3 | 4, faction: CitadelFactionId) => void;
  onJoinRoom: (code: string, name: string, faction: CitadelFactionId) => void;
  onSelectFaction?: (faction: CitadelFactionId) => void;
  onToggleReady?: (ready: boolean) => void;
  onSetPlayerCount?: (playerCount: 2 | 3 | 4) => void;
  onAddBot?: () => void;
  onSetSlotFaction?: (slotIndex: number, faction: CitadelFactionId) => void;
  onToggleBot: (slotIndex: number) => void;
  onStartMatch: () => void;
  onLeaveRoom?: () => void;
  onOpenRules?: () => void;
}

function readSavedFaction(): CitadelFactionId {
  const raw = localStorage.getItem('co_player_faction');
  if (raw === 'light' || raw === 'dark' || raw === 'undead' || raw === 'arcane') return raw;
  return 'light';
}

export class LobbyUI {
  private el: HTMLElement;
  private cb: LobbyCallbacks;
  private savedName: string;
  private selectedFaction: CitadelFactionId;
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

  private renderFactionPickerHtml(activeFaction: CitadelFactionId): string {
    return `
      <div class="faction-picker-wrap">
        <div class="faction-picker-label">
          <span>Выберите Цитадель</span>
          <span class="faction-picker-note">пассивка Цитадели + эмблема +1 + магия [2] • магазин общий</span>
        </div>
        <div class="faction-picker">
          ${CITADELS.map((c) => {
            const selected = c.id === activeFaction;
            const spell = SPELL_BY_FACTION[c.id];
            return `
              <button type="button" class="faction-card faction-${c.id} ${selected ? 'is-selected' : ''}" data-faction-pick="${c.id}">
                <div class="faction-portrait-box">
                  <img src="/portraits/faction_${c.id}.png?v=${PORTRAIT_ASSET_VERSION}" alt="${escapeAttr(c.name)}" draggable="false" />
                </div>
                <div class="faction-card-name" style="color:${c.color}">${escapeHtml(c.name)}</div>
                <div class="faction-card-bonus">${escapeHtml(c.emblemSummary)}</div>
                <div class="faction-card-sub">${escapeHtml(c.passiveSummary)}</div>
                <div class="faction-card-spell" style="color:${spell.color}">✨ ${escapeHtml(spell.name)}</div>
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
          <p>Тактический автобаттлер • ${CITADELS.map((c) => c.shortName).join(' • ')}</p>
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
        const faction = btn.dataset.factionPick as CitadelFactionId;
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
    const activeFaction: CitadelFactionId = mySlot?.faction ?? this.selectedFaction;

    const humanSlots = lobby.slots.filter((s) => s.playerId !== null && !s.isBot);
    const humanCount = humanSlots.length;
    const otherHumans = humanSlots.filter((s) => s.playerId !== lobby.hostPlayerId);
    const readyOtherHumans = otherHumans.filter((s) => s.connected && s.inLobby && s.ready);
    const offlineOtherHumans = otherHumans.filter((s) => !s.connected);
    const notInLobbyHumans = otherHumans.filter((s) => s.connected && !s.inLobby);
    const allOtherHumansReady = otherHumans.length === 0 || readyOtherHumans.length === otherHumans.length;
    const myReady = Boolean(mySlot?.ready);

    const botCount = lobby.slots.filter((s) => s.isBot).length;
    const emptyCount = lobby.slots.filter((s) => !s.playerId && !s.isBot).length;
    const canAddBot = emptyCount > 0 || lobby.playerCount < 4;
    const totalBotsAtStart = botCount + emptyCount;
    const startLabel =
      totalBotsAtStart > 0
        ? `Начать матч (${humanCount} ${pluralRu(humanCount, 'игрок', 'игрока', 'игроков')} + ${totalBotsAtStart} ИИ)`
        : `Начать матч (${humanCount} ${pluralRu(humanCount, 'игрок', 'игрока', 'игроков')})`;

    let hostWaitNote = '';
    if (isHost && !allOtherHumansReady) {
      if (offlineOtherHumans.length > 0) {
        hostWaitNote = `Не в сети: ${offlineOtherHumans.map((s) => s.name).join(', ')} — дождитесь переподключения или уберите слот.`;
      } else if (notInLobbyHumans.length > 0) {
        hostWaitNote = `Ещё смотрят итоги матча: ${notInLobbyHumans.map((s) => s.name).join(', ')}.`;
      } else {
        const waitingNames = otherHumans.filter((s) => !s.ready).map((s) => s.name).join(', ');
        hostWaitNote = `Ждём готовности: ${waitingNames}.`;
      }
    }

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
              const slotFaction: CitadelFactionId = s.faction ?? 'light';
              const isSlotReadyHuman = !s.isBot && !s.isHost && Boolean(s.playerId) && s.connected && s.inLobby && s.ready;

              let statusText = 'Свободно';
              let statusClass = 'is-empty';
              if (s.isBot) {
                statusText = 'БОТ';
                statusClass = 'is-bot';
              } else if (s.playerId) {
                if (!s.connected) {
                  statusText = 'ОФЛАЙН';
                  statusClass = 'is-offline';
                } else if (s.isHost) {
                  statusText = !s.inLobby ? 'ХОСТ • ИТОГИ' : 'ХОСТ';
                  statusClass = !s.inLobby ? 'is-postgame' : 'is-host';
                } else if (!s.inLobby) {
                  statusText = 'В ИТОГАХ';
                  statusClass = 'is-postgame';
                } else if (s.ready) {
                  statusText = '✓ ГОТОВ';
                  statusClass = 'is-ready';
                } else {
                  statusText = 'НЕ ГОТОВ';
                  statusClass = 'is-not-ready';
                }
              }

              let rightHtml = `<span class="slot-status-badge ${statusClass}">${statusText}</span>`;
              if (isHost && !s.isHost) {
                if (s.isBot) {
                  rightHtml = `
                    <div class="slot-actions">
                      <select class="bot-faction-select" data-bot-faction="${s.slotIndex}" title="Цитадель бота">
                        ${CITADELS.map(
                          (c) => `<option value="${c.id}" ${slotFaction === c.id ? 'selected' : ''}>${escapeHtml(c.name)}</option>`,
                        ).join('')}
                      </select>
                      <button type="button" class="btn btn-sm" data-toggle-bot="${s.slotIndex}">Убрать</button>
                    </div>
                  `;
                } else if (!s.playerId) {
                  rightHtml = `<button type="button" class="btn btn-sm" data-toggle-bot="${s.slotIndex}">+ ИИ-бот</button>`;
                } else if (!s.connected) {
                  rightHtml = `
                    <div class="slot-actions">
                      <span class="slot-status-badge ${statusClass}">${statusText}</span>
                      <button type="button" class="btn btn-sm" data-toggle-bot="${s.slotIndex}">Убрать</button>
                    </div>
                  `;
                }
              }

              return `
                <div class="slot-item ${isSlotReadyHuman ? 'is-slot-ready' : ''}">
                  <div class="slot-identity">
                    ${citadelAvatarHtml(slotFaction, 'slot-faction-portrait', undefined, escapeAttr(CITADEL_FACTION_NAMES[slotFaction]))}
                    <span class="color-dot" style="background:${color};margin-right:0"></span>
                    <div class="slot-meta">
                      <strong>${escapeHtml(s.name)}${s.playerId && s.isBot ? ` <span style="font-size:11px;color:var(--gold)">(ИИ)</span>` : ''}</strong>
                      <span class="slot-faction-name">${escapeHtml(CITADEL_FACTION_NAMES[slotFaction])}</span>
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
            ? `
          <button id="co-start" class="btn btn-gold" style="padding:11px;font-size:15px;" ${allOtherHumansReady ? '' : 'disabled'}>${escapeHtml(
            allOtherHumansReady
              ? startLabel
              : `Ждём готовности игроков (${readyOtherHumans.length}/${otherHumans.length})`,
          )}</button>
          ${hostWaitNote ? `<div class="lobby-wait-note">${escapeHtml(hostWaitNote)}</div>` : ''}
        `
            : `
          <button type="button" id="co-lobby-ready" class="btn btn-ready lobby-ready-btn ${myReady ? 'is-ready' : ''}">
            ${myReady ? '✓ Готов (отменить)' : '✓ Готов'}
          </button>
          <div class="lobby-wait-note">${
            myReady
              ? 'Вы готовы! Ожидаем, пока хост начнёт матч...'
              : 'Выберите Цитадель и нажмите «Готов», чтобы хост мог начать матч.'
          }</div>
        `
        }
        <button id="co-leave-room" class="btn" style="padding:9px;font-size:13px;">← Выйти в главное меню</button>
      </div>
    `;

    this.el.querySelectorAll<HTMLButtonElement>('[data-faction-pick]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const faction = btn.dataset.factionPick as CitadelFactionId;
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
        const faction = sel.value as CitadelFactionId;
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

    this.el.querySelector('#co-lobby-ready')?.addEventListener('click', () => {
      this.cb.onToggleReady?.(!myReady);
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
