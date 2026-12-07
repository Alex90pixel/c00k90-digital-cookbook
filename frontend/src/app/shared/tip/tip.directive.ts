import { DOCUMENT } from '@angular/common';
import { Directive, ElementRef, OnDestroy, inject, input } from '@angular/core';

let nextId = 0;

/**
 * A small explanation bubble right above an element (below it when there's no room above).
 *
 * - `info` (default): for things that only explain. Shows on hover with a mouse, and on tap on a
 *   phone (then hides after a few seconds, or on the next tap anywhere). The tap doesn't reach
 *   the parent, so tapping ⚠️ on a card doesn't open the recipe.
 * - `hover`: for buttons that do something. Shows on hover with a mouse only; a tap just presses
 *   the button.
 *
 * Also shows while the element has keyboard focus. Replaces the browser's `title` tooltip, which
 * phones never show and which appears far from the cursor.
 */
@Directive({
  selector: '[appTip]',
  host: {
    '(pointerenter)': 'onEnter($event)',
    '(pointerleave)': 'hide()',
    '(focusin)': 'show()',
    '(focusout)': 'hide()',
    '(click)': 'onClick($event)',
  },
})
export class TipDirective implements OnDestroy {
  readonly appTip = input.required<string>();
  readonly appTipMode = input<'info' | 'hover'>('info');

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly document = inject(DOCUMENT);
  private readonly id = `app-tip-${nextId++}`;
  private bubble: HTMLElement | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly hideOnOutside = (event: Event) => {
    if (!this.host.nativeElement.contains(event.target as Node)) this.hide();
  };
  private readonly hideNow = () => this.hide();

  protected onEnter(event: PointerEvent): void {
    if (event.pointerType === 'mouse') this.show();
  }

  protected onClick(event: MouseEvent): void {
    if (this.appTipMode() !== 'info') return;
    // A mouse already shows it on hover; a tap (no hover on phones) shows it for a few seconds.
    event.stopPropagation();
    this.show();
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.hide(), 3500);
  }

  show(): void {
    const text = this.appTip();
    if (!text) return;
    if (!this.bubble) {
      this.bubble = this.document.createElement('div');
      this.bubble.id = this.id;
      this.bubble.className = 'app-tip';
      this.bubble.setAttribute('role', 'tooltip');
      this.document.body.appendChild(this.bubble);
      this.host.nativeElement.setAttribute('aria-describedby', this.id);
      this.document.addEventListener('pointerdown', this.hideOnOutside, true);
      this.document.addEventListener('scroll', this.hideNow, true);
    }
    this.bubble.textContent = text;
    this.place();
  }

  hide(): void {
    clearTimeout(this.timer);
    if (!this.bubble) return;
    this.bubble.remove();
    this.bubble = null;
    this.host.nativeElement.removeAttribute('aria-describedby');
    this.document.removeEventListener('pointerdown', this.hideOnOutside, true);
    this.document.removeEventListener('scroll', this.hideNow, true);
  }

  ngOnDestroy(): void {
    this.hide();
  }

  /** Centered above the element, kept inside the screen; below it when there's no room above. */
  private place(): void {
    const bubble = this.bubble!;
    const target = this.host.nativeElement.getBoundingClientRect();
    const box = bubble.getBoundingClientRect();
    const margin = 8;
    const gap = 8;
    const width = this.document.documentElement.clientWidth;
    const left = Math.min(
      Math.max(target.left + target.width / 2 - box.width / 2, margin),
      width - box.width - margin,
    );
    const below = target.top - box.height - gap < margin;
    const top = below ? target.bottom + gap : target.top - box.height - gap;
    bubble.classList.toggle('below', below);
    bubble.style.left = `${left}px`;
    bubble.style.top = `${top}px`;
    // The little tail points at the middle of the element.
    bubble.style.setProperty('--tail-x', `${target.left + target.width / 2 - left}px`);
  }
}
