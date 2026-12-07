import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TipDirective } from './tip.directive';

@Component({
  imports: [TipDirective],
  template: `<button type="button" appTip="Only you see it">🔒</button>`,
})
class Host {}

describe('TipDirective', () => {
  it('shows the bubble on tap and hides it on a tap elsewhere', () => {
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    const button = fixture.nativeElement.querySelector('button') as HTMLButtonElement;

    button.click();
    const bubble = document.querySelector('.app-tip');
    expect(bubble?.textContent).toBe('Only you see it');
    expect(button.getAttribute('aria-describedby')).toBe(bubble?.id);

    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(document.querySelector('.app-tip')).toBeNull();
    expect(button.hasAttribute('aria-describedby')).toBe(false);
  });
});
