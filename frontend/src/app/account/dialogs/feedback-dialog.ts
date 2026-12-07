import { DialogRef } from '@angular/cdk/dialog';
import { Component, computed, inject, signal } from '@angular/core';
import { FormField, form, maxLength } from '@angular/forms/signals';
import { I18nService } from '../../core/i18n/i18n.service';
import { TranslatePipe } from '../../core/i18n/translate.pipe';
import { ToastService } from '../../core/toast/toast.service';
import { FEEDBACK_TYPES, FeedbackType } from '../../moderation/moderation.model';
import { ModerationService } from '../../moderation/moderation.service';

/** Longest message the feedback box accepts (the Firestore rules allow the same). */
const MAX_FEEDBACK_CHARS = 2000;

@Component({
  selector: 'app-feedback-dialog',
  imports: [FormField, TranslatePipe],
  template: `
    <div class="confirm-dialog text-left" aria-labelledby="feedback-title">
      <h2 id="feedback-title" class="centered">{{ 'feedback.title' | t }}</h2>
      <p class="centered">{{ 'feedback.intro' | t }}</p>
      <select class="field" [attr.aria-label]="'feedback.type' | t" [formField]="feedbackForm.type">
        @for (type of types; track type.id) {
          <option [value]="type.id">{{ type.labelKey | t }}</option>
        }
      </select>
      <textarea
        class="field feedback-text"
        rows="8"
        [placeholder]="'feedback.placeholder' | t"
        [attr.aria-label]="'feedback.label' | t"
        [formField]="feedbackForm.text"
      ></textarea>
      <!-- How much room is left: orange near the limit, red past it. -->
      <p
        class="feedback-count"
        [class.near]="left() >= 0 && left() < 100"
        [class.over]="tooLong()"
        aria-live="polite"
      >
        @if (tooLong()) {
          <span>{{ 'feedback.tooLong' | t }}</span>
        }
        {{ length() }} / {{ maxChars }}
      </p>
      <div class="confirm-btns">
        <button type="button" class="btn-confirm-cancel" (click)="ref.close()">
          {{ 'common.cancel' | t }}
        </button>
        <button type="button" class="btn-save" [disabled]="sending() || tooLong()" (click)="send()">
          {{ 'common.send' | t }}
        </button>
      </div>
    </div>
  `,
  styles: `
    /* Grows with the text, up to half the screen. */
    .feedback-text {
      field-sizing: content;
      min-height: 10em;
      max-height: 50vh;
      resize: vertical;
    }
    .feedback-count {
      display: flex;
      justify-content: flex-end;
      gap: 8px;
      margin: 4px 2px 0;
      color: var(--text-light);
      font-size: 12px;
      text-align: right;

      &.near {
        color: #e08a2b;
      }
      &.over {
        color: #e0524a;
        font-weight: 600;
      }
      span {
        margin-right: auto;
        text-align: left;
      }
    }
  `,
})
export class FeedbackDialog {
  private readonly moderation = inject(ModerationService);
  private readonly toast = inject(ToastService);
  private readonly i18n = inject(I18nService);
  protected readonly ref = inject(DialogRef);

  protected readonly types = FEEDBACK_TYPES;
  protected readonly maxChars = MAX_FEEDBACK_CHARS;
  protected readonly feedbackForm = form(
    signal({ type: 'bug' as FeedbackType, text: '' }),
    (feedback) => {
      maxLength(feedback.text, MAX_FEEDBACK_CHARS);
    },
  );
  protected readonly length = computed(() => this.feedbackForm.text().value().length);
  protected readonly left = computed(() => MAX_FEEDBACK_CHARS - this.length());
  protected readonly tooLong = computed(() => this.left() < 0);
  protected readonly sending = signal(false);

  protected async send(): Promise<void> {
    const { type, text } = this.feedbackForm().value();
    if (!text.trim()) {
      this.toast.show(this.i18n.t('feedback.empty'));
      return;
    }
    this.sending.set(true);
    try {
      await this.moderation.sendFeedback(type, text);
      this.ref.close();
      this.toast.show(this.i18n.t('feedback.sent'));
    } catch {
      this.toast.show(this.i18n.t('feedback.failed'));
    } finally {
      this.sending.set(false);
    }
  }
}
