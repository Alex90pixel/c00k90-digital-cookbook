import { Injectable, inject } from '@angular/core';
import { I18nService } from '../../core/i18n/i18n.service';
import { STORAGE_KEYS, safeLocalStorage } from '../../core/storage/local-storage';
import { AppDialog } from './app-dialog.service';

/**
 * Before the first dictated recipe, explains that the recording is sent to Google's Gemini AI to
 * write the recipe down, and isn't kept. The answer is remembered, so it's asked once per device.
 */
@Injectable({ providedIn: 'root' })
export class VoiceConsent {
  private readonly dialog = inject(AppDialog);
  private readonly i18n = inject(I18nService);

  async ask(): Promise<boolean> {
    if (safeLocalStorage.get(STORAGE_KEYS.voiceConsent) === '1') return true;
    const ok = await this.dialog.confirm({
      icon: '🎤',
      title: this.i18n.t('voiceConsent.title'),
      message: this.i18n.t('voiceConsent.message'),
      confirmLabel: this.i18n.t('voiceConsent.confirm'),
      tone: 'primary',
    });
    if (ok) safeLocalStorage.set(STORAGE_KEYS.voiceConsent, '1');
    return ok;
  }
}
