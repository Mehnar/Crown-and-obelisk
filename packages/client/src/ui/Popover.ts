/**
 * Instant custom hover popover mounted on #ui-root.
 * Replaces slow native browser title tooltips with crisp dark-fantasy cards.
 */
export class HoverPopover {
  private el: HTMLElement;

  constructor() {
    this.el = document.createElement('div');
    this.el.className = 'hover-popover';
    this.el.style.display = 'none';
  }

  public getElement(): HTMLElement {
    return this.el;
  }

  public show(anchor: HTMLElement, html: string, placement: 'auto' | 'below' = 'auto'): void {
    this.el.innerHTML = html;
    this.el.style.display = 'block';
    this.el.style.left = '0px';
    this.el.style.top = '0px';

    const aRect = anchor.getBoundingClientRect();
    const pRect = this.el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const pad = 10;

    // Default: above the anchor centered
    let left = aRect.left + aRect.width / 2 - pRect.width / 2;
    let top = aRect.top - pRect.height - 10;

    if (placement === 'below') {
      top = aRect.bottom + 8;
    } else if (aRect.left < 260 && aRect.top < vh - 220) {
      // If inside the left rail (narrow left column), prefer right side
      left = aRect.right + 12;
      top = Math.min(vh - pRect.height - pad, Math.max(pad, aRect.top - 6));
    } else if (top < pad) {
      // Fall back below anchor
      top = aRect.bottom + 10;
    }

    left = Math.max(pad, Math.min(vw - pRect.width - pad, left));
    top = Math.max(pad, Math.min(vh - pRect.height - pad, top));

    this.el.style.left = `${Math.round(left)}px`;
    this.el.style.top = `${Math.round(top)}px`;
  }

  public hide(): void {
    this.el.style.display = 'none';
  }
}
