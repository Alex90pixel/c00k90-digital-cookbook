import { NgTemplateOutlet } from '@angular/common';
import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormField, form, min, required, validate } from '@angular/forms/signals';
import { filter, merge } from 'rxjs';
import { VoiceRecorder, isMicPermissionError } from '../../../core/audio/voice-recorder';
import { ImageRegion } from '../../../core/images/models/image-region.model';
import { I18nService } from '../../../core/i18n/i18n.service';
import { TranslationKey, TranslationParams } from '../../../core/i18n/i18n.types';
import { TranslatePipe } from '../../../core/i18n/translate.pipe';
import { ToastService } from '../../../core/toast/toast.service';
import { AppDialog } from '../../../shared/dialog/app-dialog.service';
import { PhotoConsent } from '../../../shared/dialog/photo-consent.service';
import { VoiceConsent } from '../../../shared/dialog/voice-consent.service';
import { AllergenDetectService } from '../../data/allergen-detect.service';
import { NutritionService } from '../../data/nutrition.service';
import { RecipeEnrichService } from '../../data/recipe-enrich.service';
import {
  RecipeImportService,
  VideoPlatform,
  isLink,
  videoPlatform,
} from '../../data/recipe-import.service';
import { NotebookTranscribeService } from '../../data/notebook-transcribe.service';
import { RecipePhotoService } from '../../data/recipe-photo.service';
import { RecipeStore } from '../../data/recipe.store';
import { parseIngredientLines, parseStepLines } from '../../domain/ingredients';
import { emptyRecipeForm, recipeToForm } from '../../domain/recipe-form';
import { recipeImages, safeImageUrl } from '../../domain/recipe-images';
import { TimeEstimate, estimateTimeAndServings } from '../../domain/time-estimate';
import { youtubeVideoId } from '../../domain/video';
import { FormPhoto, RecipeFormValue } from '../../models/recipe-form.model';
import { TranscribedRecipe } from '../../models/transcription.model';
import {
  CATEGORIES,
  DIFFICULTIES,
  MAX_PHOTOS_PER_RECIPE,
  ALLERGEN_IDS,
  MANUAL_DIET_IDS,
} from '../../models/recipe.constants';
import { AllergenId, Difficulty, Recipe } from '../../models/recipe.model';

interface ImportStatus {
  key: TranslationKey;
  params?: TranslationParams;
}

@Component({
  selector: 'app-recipe-form-dialog',
  imports: [FormField, NgTemplateOutlet, TranslatePipe],
  templateUrl: './recipe-form-dialog.html',
  styleUrl: './recipe-form-dialog.scss',
})
export class RecipeFormDialog {
  private readonly existing = inject<Recipe | null>(DIALOG_DATA);
  private readonly ref = inject(DialogRef);
  private readonly store = inject(RecipeStore);
  private readonly photoService = inject(RecipePhotoService);
  private readonly importService = inject(RecipeImportService);
  private readonly transcriber = inject(NotebookTranscribeService);
  private readonly nutrition = inject(NutritionService);
  private readonly allergenDetect = inject(AllergenDetectService);
  private readonly enricher = inject(RecipeEnrichService);
  private readonly dialog = inject(AppDialog);
  private readonly photoConsent = inject(PhotoConsent);
  private readonly voiceConsent = inject(VoiceConsent);
  private readonly toast = inject(ToastService);
  protected readonly i18n = inject(I18nService);

  protected readonly categories = CATEGORIES;
  protected readonly difficulties = DIFFICULTIES;
  protected readonly manualDietIds = MANUAL_DIET_IDS;
  protected readonly allergenIds = ALLERGEN_IDS;
  protected readonly maxPhotos = MAX_PHOTOS_PER_RECIPE;
  protected readonly isEditing = !!this.existing;

  protected readonly model = signal<RecipeFormValue>(
    this.existing ? recipeToForm(this.existing) : emptyRecipeForm(),
  );
  protected readonly recipeForm = form(this.model, (recipe) => {
    required(recipe.name, { message: this.i18n.t('form.nameRequired') });
    required(recipe.category, { message: this.i18n.t('form.categoryRequired') });
    min(recipe.prepTime, 0);
    min(recipe.cookTime, 0);
    min(recipe.servings, 1);
    validate(recipe.videoUrl, ({ value }) =>
      value().trim() && !youtubeVideoId(value())
        ? { kind: 'youtube', message: this.i18n.t('form.videoInvalid') }
        : null,
    );
  });

  /**
   * Part 2 of the form (times, diets, allergens, description…) is optional and starts hidden for a
   * new recipe. When editing, it starts open if something there is already filled in.
   */
  /**
   * True while the times are the app's estimate: they follow the steps. Typing a time (total,
   * prep or cook) makes them the cook's own, never changed again.
   */
  protected readonly timesAuto = signal(
    !this.existing || (this.existing.prepTime == null && this.existing.cookTime == null),
  );
  protected readonly totalTime = computed(() => {
    const { prepTime, cookTime } = this.model();
    return (prepTime ?? 0) + (cookTime ?? 0) || null;
  });

  /** The "Total time" field of part 1: split into prep and cook (prep kept if it fits). */
  protected setTotalTime(event: Event): void {
    const total = Math.round(Number((event.target as HTMLInputElement).value));
    this.timesAuto.set(false);
    this.model.update((v) => {
      if (!total || total < 0) return { ...v, prepTime: null, cookTime: null };
      const prep = v.prepTime && v.prepTime < total ? v.prepTime : Math.round(total * 0.4);
      return { ...v, prepTime: prep, cookTime: total - prep };
    });
    this.recipeForm().markAsDirty();
  }

  protected readonly showMore = signal(this.existing ? hasOptionalDetails(this.model()) : false);

  // Paste boxes: they fill the lists below them (also on save, if "Add pasted…" wasn't pressed).
  protected readonly ingredientsPaste = signal('');
  protected readonly stepsPaste = signal('');
  protected readonly estimate = signal<TimeEstimate | null>(null);

  // Photos: the existing ones stay until removed; new ones are uploaded on save.
  protected readonly photos = signal<FormPhoto[]>(
    this.existing
      ? recipeImages(this.existing)
          .filter((image) => safeImageUrl(image.url))
          .map((image) => ({ image, previewUrl: image.url }))
      : [],
  );
  private readonly photosChanged = signal(false);

  // Import from a video link.
  protected readonly canImport = computed(() => isLink(this.model().source));
  protected readonly importing = signal(false);
  protected readonly importStatus = signal<ImportStatus | null>(null);
  protected readonly importedFrom = signal<VideoPlatform | null>(null);

  // Transcription from a photo of a recipe notebook.
  protected readonly transcribing = signal(false);
  protected readonly transcribeStatus = signal<TranslationKey | null>(null);

  // Dictation: the cook says the recipe out loud and the AI writes it down.
  protected readonly canDictate = VoiceRecorder.isSupported();
  protected readonly maxDictationLabel = clock(MAX_DICTATION_SECONDS);
  private readonly recorder = new VoiceRecorder(MAX_DICTATION_SECONDS, () => {
    void this.finishDictation();
  });
  protected readonly recording = this.recorder.recording;
  protected readonly recordingTime = computed(() => clock(this.recorder.seconds()));
  protected readonly dictating = signal(false);
  protected readonly dictateStatus = signal<TranslationKey | null>(null);
  /** Only one way of filling in the form at a time (photo or voice). */
  protected readonly quickFillBusy = computed(
    () => this.transcribing() || this.dictating() || this.recording(),
  );

  // Allergen suggestions from the ingredients.
  protected readonly detectingAllergens = signal(false);
  protected readonly allergenStatus = signal<ImportStatus | null>(null);
  protected readonly showAllAllergens = signal(false);
  protected readonly tickedAllergens = computed(() =>
    ALLERGEN_IDS.filter((id) => this.model().allergens[id]),
  );

  // Description, "goes well with" and tip, written by AI.
  protected readonly enriching = signal(false);
  protected readonly enrichStatus = signal<TranslationKey | null>(null);

  protected readonly saving = signal(false);

  constructor() {
    // The form asks before throwing away changes, so Escape and backdrop clicks come here.
    merge(this.ref.backdropClick, this.ref.keydownEvents.pipe(filter((e) => e.key === 'Escape')))
      .pipe(takeUntilDestroyed())
      .subscribe(() => void this.cancel());
    inject(DestroyRef).onDestroy(() => {
      this.revokePreviews(this.photos());
      // Closing the form while recording turns the microphone off and drops the recording.
      this.recorder.cancel();
    });
  }

  // ----- Lists -----

  /**
   * The text boxes above the ingredients and steps add to the list by themselves: Enter adds what
   * was typed, a pasted list is added right away, and so is anything left when leaving the box.
   * Shift+Enter still starts a new line.
   */
  protected onEnter(event: Event, list: 'ingredients' | 'steps'): void {
    if ((event as KeyboardEvent).shiftKey || (event as KeyboardEvent).isComposing) return;
    event.preventDefault();
    this.addPasted(list);
  }

  protected afterPaste(list: 'ingredients' | 'steps'): void {
    // The pasted text reaches the box (and the signal) just after the paste event.
    setTimeout(() => this.addPasted(list));
  }

  private addPasted(list: 'ingredients' | 'steps'): void {
    if (list === 'ingredients') this.addPastedIngredients();
    else this.addPastedSteps();
  }

  protected addPastedIngredients(): void {
    const ingredients = parseIngredientLines(this.ingredientsPaste());
    if (!ingredients.length) return;
    this.model.update((v) => ({ ...v, ingredients: [...v.ingredients, ...ingredients] }));
    this.recipeForm().markAsDirty();
    this.ingredientsPaste.set('');
    this.fillEstimates();
    // A new recipe gets its allergens and diets suggested once, as soon as it has a few ingredients.
    if (!this.isEditing && !this.autoDetected && this.model().ingredients.length >= 3) {
      this.autoDetected = true;
      void this.detectAllergens();
    }
  }
  private autoDetected = false;

  /** Ticks the allergens the AI finds in the ingredients; it never unticks the author's choices. */
  protected async detectAllergens(): Promise<void> {
    const lines = [
      ...this.model().ingredients.map((i) => [i.qty, i.unit, i.name].join(' ').trim()),
      ...this.ingredientsPaste().split('\n'),
    ].filter((line) => line.trim());
    if (!lines.length) {
      this.allergenStatus.set({ key: 'form.allergensNoIngredients' });
      return;
    }
    this.detectingAllergens.set(true);
    this.allergenStatus.set({ key: 'form.allergensDetecting' });
    try {
      const { allergens: found, diets } = await this.allergenDetect.detectWithDiets(lines);
      // Only ticks: the author's own choices are never unticked.
      this.model.update((v) => ({
        ...v,
        allergens: { ...v.allergens, ...Object.fromEntries(found.map((id) => [id, true])) },
        diets: { ...v.diets, ...Object.fromEntries(diets.map((id) => [id, true])) },
      }));
      this.recipeForm().markAsDirty();
      const labels = [
        ...found.map((id) => this.i18n.label('allergens', id)),
        ...diets.map((id) => this.i18n.label('diets', id)),
      ];
      this.allergenStatus.set(
        labels.length
          ? { key: 'form.allergensFound', params: { list: labels.join(', ') } }
          : { key: 'form.allergensNoneFound' },
      );
    } catch (error) {
      console.error('Allergen detection failed', error);
      this.allergenStatus.set({ key: 'form.allergensFailed' });
    } finally {
      this.detectingAllergens.set(false);
    }
  }

  /** Fills only the empty fields among description, "goes well with" and tip. */
  protected async enrich(): Promise<void> {
    const value = this.model();
    const ingredients = [
      ...value.ingredients.map((i) => [i.qty, i.unit, i.name].join(' ').trim()),
      ...this.ingredientsPaste().split('\n'),
    ].filter((line) => line.trim());
    if (!value.name.trim() || !ingredients.length) {
      this.enrichStatus.set('form.enrichNeedsRecipe');
      return;
    }
    this.enriching.set(true);
    this.enrichStatus.set('form.enriching');
    try {
      const result = await this.enricher.enrich(
        { name: value.name, ingredients, steps: value.steps },
        this.i18n.language(),
      );
      this.model.update((v) => ({
        ...v,
        description: v.description.trim() || result.description,
        aiDescription: v.description.trim() ? v.aiDescription : result.description,
        extras: v.extras.trim() || result.extras.join('\n'),
        aiExtras: v.extras.trim() ? v.aiExtras : result.extras.join('\n'),
        tip: v.tip.trim() || result.tip,
        aiTip: v.tip.trim() ? v.aiTip : result.tip,
      }));
      this.recipeForm().markAsDirty();
      this.enrichStatus.set('form.enriched');
    } catch (error) {
      console.error('Enrich failed', error);
      this.enrichStatus.set('form.enrichFailed');
    } finally {
      this.enriching.set(false);
    }
  }

  protected removeAllergen(id: AllergenId): void {
    this.model.update((v) => ({ ...v, allergens: { ...v.allergens, [id]: false } }));
    this.recipeForm().markAsDirty();
  }

  protected removeIngredient(index: number): void {
    this.model.update((v) => ({ ...v, ingredients: v.ingredients.filter((_, i) => i !== index) }));
    this.recipeForm().markAsDirty();
  }

  protected addPastedSteps(): void {
    const steps = parseStepLines(this.stepsPaste());
    if (!steps.length) return;
    this.model.update((v) => ({ ...v, steps: [...v.steps, ...steps] }));
    this.recipeForm().markAsDirty();
    this.stepsPaste.set('');
    this.fillEstimates();
  }

  protected removeStep(index: number): void {
    this.model.update((v) => ({ ...v, steps: v.steps.filter((_, i) => i !== index) }));
    this.recipeForm().markAsDirty();
  }

  protected setDifficulty(difficulty: Difficulty): void {
    this.recipeForm.difficulty().value.set(difficulty);
    this.recipeForm.difficulty().markAsDirty();
  }

  /** Fills empty time and servings fields with a rough estimate once there are steps and ingredients. */
  private fillEstimates(): void {
    const value = this.model();
    const estimate = estimateTimeAndServings(
      value.steps,
      value.ingredients,
      value.category,
      this.nutrition.estimate(value.ingredients, 1),
    );
    if (!estimate) return;
    // The estimate follows the steps as they change, until the cook writes a time.
    const auto = this.timesAuto();
    this.model.update((v) => ({
      ...v,
      prepTime: auto ? estimate.prepTime : v.prepTime,
      cookTime: auto ? estimate.cookTime : v.cookTime,
      servings: v.servings ?? estimate.servings,
    }));
    this.estimate.set(estimate);
  }

  // ----- Photos -----

  protected async pickPhotos(input: HTMLInputElement): Promise<void> {
    // Full: say so, instead of a button that seems to do nothing.
    if (this.photos().length >= MAX_PHOTOS_PER_RECIPE) {
      this.toast.show(this.i18n.t('form.photosFull', { max: MAX_PHOTOS_PER_RECIPE }));
      return;
    }
    if (await this.photoConsent.ask()) input.click();
  }

  protected async addPhotos(input: HTMLInputElement): Promise<void> {
    const files = Array.from(input.files ?? []).filter((file) => file.type.startsWith('image/'));
    input.value = '';
    for (const file of files) {
      if (this.photos().length >= MAX_PHOTOS_PER_RECIPE) {
        this.toast.show(this.i18n.t('form.maxPhotos', { max: MAX_PHOTOS_PER_RECIPE }));
        break;
      }
      try {
        const prepared = await this.photoService.prepare(file);
        // A new photo becomes the cover: usually that's why it was added.
        this.photos.update((list) => [
          { file: prepared, previewUrl: URL.createObjectURL(prepared) },
          ...list,
        ]);
        this.photosChanged.set(true);
      } catch {
        this.toast.show(this.i18n.t('form.badImage'));
      }
    }
  }

  /** "★ Cover": moves a photo to the front, where the cover is. */
  protected makeCover(index: number): void {
    this.photos.update((list) => [list[index], ...list.filter((_, i) => i !== index)]);
    this.photosChanged.set(true);
    this.recipeForm().markAsDirty();
  }

  protected removePhoto(index: number): void {
    this.revokePreviews(this.photos().slice(index, index + 1));
    this.photos.update((list) => list.filter((_, i) => i !== index));
    this.photosChanged.set(true);
  }

  private revokePreviews(photos: readonly FormPhoto[]): void {
    photos.filter((p) => p.file).forEach((p) => URL.revokeObjectURL(p.previewUrl));
  }

  // ----- Notebook transcription -----

  protected async pickNotebookPhoto(input: HTMLInputElement): Promise<void> {
    if (await this.photoConsent.ask()) input.click();
  }

  protected async transcribeNotebook(input: HTMLInputElement): Promise<void> {
    const file = input.files?.[0];
    input.value = '';
    if (!file || !file.type.startsWith('image/') || this.quickFillBusy()) return;
    this.transcribing.set(true);
    this.transcribeStatus.set('form.transcribing');
    try {
      const photo = await this.photoService.prepare(file);
      const recipe = await this.transcriber.transcribe(photo);
      this.fillFromTranscription(recipe);
      const addedPhoto = await this.addDishPhoto(file, recipe.dishPhoto);
      this.transcribeStatus.set(
        !recipe.ingredients.length && !recipe.steps.length
          ? 'form.transcribeEmpty'
          : addedPhoto
            ? 'form.transcribedWithPhoto'
            : 'form.transcribed',
      );
    } catch (error) {
      console.error('Notebook transcription failed', error);
      this.transcribeStatus.set('form.transcribeFailed');
    } finally {
      this.transcribing.set(false);
    }
  }

  /** Fills the form with what the AI read (from a photo) or heard (from a recording). */
  private fillFromTranscription(recipe: TranscribedRecipe): void {
    if (recipe.name && !this.model().name.trim()) {
      this.recipeForm.name().value.set(recipe.name);
      this.recipeForm.name().markAsDirty();
    }
    if (recipe.source && !this.model().source.trim()) {
      this.recipeForm.source().value.set(recipe.source);
      this.recipeForm.source().markAsDirty();
    }
    // Numbers on the page (or said out loud) win over the app's own estimate (filled in below).
    this.model.update((v) => ({
      ...v,
      servings: v.servings ?? recipe.servings ?? null,
      prepTime: v.prepTime ?? recipe.prepTime ?? null,
      cookTime: v.cookTime ?? recipe.cookTime ?? null,
    }));
    this.ingredientsPaste.set(recipe.ingredients.join('\n'));
    this.stepsPaste.set(recipe.steps.join('\n'));
    this.addPastedIngredients();
    this.addPastedSteps();
  }

  // ----- Dictation -----

  protected async startDictation(): Promise<void> {
    if (this.quickFillBusy()) return;
    if (!(await this.voiceConsent.ask())) return;
    this.dictateStatus.set(null);
    try {
      await this.recorder.start();
    } catch (error) {
      console.error('Could not start the microphone', error);
      this.dictateStatus.set(isMicPermissionError(error) ? 'form.micDenied' : 'form.micFailed');
    }
  }

  /** Stops recording and fills the form with the recipe the AI heard. */
  protected async finishDictation(): Promise<void> {
    if (!this.recording() || this.dictating()) return;
    const seconds = this.recorder.seconds();
    this.dictating.set(true);
    this.dictateStatus.set('form.dictating');
    try {
      const recording = await this.recorder.stop();
      // A second or two can't hold a recipe: don't spend an AI request on it.
      if (seconds < MIN_DICTATION_SECONDS) {
        this.dictateStatus.set('form.dictateTooShort');
        return;
      }
      const recipe = await this.transcriber.transcribeVoice(recording);
      this.fillFromTranscription(recipe);
      this.dictateStatus.set(
        !recipe.ingredients.length && !recipe.steps.length ? 'form.dictateEmpty' : 'form.dictated',
      );
    } catch (error) {
      console.error('Dictation failed', error);
      this.dictateStatus.set('form.dictateFailed');
    } finally {
      this.dictating.set(false);
    }
  }

  protected cancelDictation(): void {
    this.recorder.cancel();
    this.dictateStatus.set(null);
  }

  /** Adds the dish photo found on the page (if any) to the recipe photos. */
  private async addDishPhoto(file: Blob, region: ImageRegion | undefined): Promise<boolean> {
    if (!region || this.photos().length >= MAX_PHOTOS_PER_RECIPE) return false;
    try {
      const photo = await this.photoService.prepareRegion(file, region);
      this.photos.update((list) => [
        ...list,
        { file: photo, previewUrl: URL.createObjectURL(photo), fromPrint: true },
      ]);
      this.photosChanged.set(true);
      return true;
    } catch {
      return false;
    }
  }

  // ----- Source -----

  protected async importFromLink(): Promise<void> {
    const url = this.model().source.trim();
    if (!url) {
      this.importStatus.set({ key: 'form.importEmpty' });
      return;
    }
    this.importing.set(true);
    this.importStatus.set({ key: 'form.importing' });
    try {
      const info = await this.importService.fetchInfo(url);
      if (info.title) {
        this.recipeForm.name().value.set(info.title);
        this.recipeForm.name().markAsDirty();
      }
      this.importedFrom.set(videoPlatform(url));
      // A YouTube source is most likely the recipe's video too.
      if (youtubeVideoId(url) && !this.model().videoUrl.trim()) {
        this.recipeForm.videoUrl().value.set(url);
      }
      this.importStatus.set(
        info.author
          ? { key: 'form.importedFrom', params: { author: info.author } }
          : { key: 'form.imported' },
      );
    } catch {
      this.importStatus.set({ key: 'form.importFailed' });
    } finally {
      this.importing.set(false);
    }
  }

  protected markAsOwnRecipe(): void {
    this.recipeForm.source().value.set(this.i18n.t('form.ownRecipeSource'));
    this.recipeForm.source().markAsDirty();
    this.importStatus.set(null);
  }

  // ----- Save / cancel -----

  protected async save(): Promise<void> {
    if (this.saving()) return;
    // Text still in the paste boxes belongs to the recipe too; it was easy to lose before.
    this.addPastedIngredients();
    this.addPastedSteps();
    if (this.recipeForm().invalid()) {
      // A wrong value can be in the optional part too (e.g. a negative time): show it.
      this.showMore.set(true);
      this.recipeForm().markAsTouched();
      const firstError = this.recipeForm().errorSummary()[0];
      this.toast.show(firstError?.message ?? this.i18n.t('form.checkForm'));
      firstError?.fieldTree().focusBoundControl();
      return;
    }
    this.saving.set(true);
    // "We'll fill in the rest": a new recipe left without description, tip and pairings gets them
    // from the AI before it is saved (if that fails, it is simply saved without them).
    const value = this.model();
    if (
      !this.isEditing &&
      value.ingredients.length &&
      !value.description.trim() &&
      !value.extras.trim() &&
      !value.tip.trim()
    ) {
      await this.enrich();
    }
    const saved = await this.store.save(this.model(), this.photos(), this.existing);
    this.saving.set(false);
    if (saved) this.ref.close();
  }

  protected async cancel(): Promise<void> {
    const changed =
      this.recipeForm().dirty() ||
      this.photosChanged() ||
      !!this.ingredientsPaste().trim() ||
      !!this.stepsPaste().trim();
    if (changed) {
      const t = this.i18n.t;
      const discard = await this.dialog.confirm({
        icon: '✍️',
        title: t('form.discardTitle'),
        message: t('form.discardMessage'),
        cancelLabel: t('form.discardKeep'),
        confirmLabel: t('form.discardConfirm'),
      });
      if (!discard) return;
    }
    this.ref.close();
  }
}

/** True when a recipe has something in the optional part of the form. */
export function hasOptionalDetails(value: RecipeFormValue): boolean {
  return (
    Object.values(value.diets).some(Boolean) ||
    Object.values(value.allergens).some(Boolean) ||
    !!value.prepTime ||
    !!value.cookTime ||
    !!value.description.trim() ||
    !!value.extras.trim() ||
    !!value.tip.trim() ||
    !!value.pairing.trim() ||
    !!value.notes.trim() ||
    !!value.videoUrl.trim()
  );
}

/** Long enough for a recipe, short enough to stay well under Gemini's request size. */
const MAX_DICTATION_SECONDS = 5 * 60;
const MIN_DICTATION_SECONDS = 2;

/** 75 → "1:15". */
function clock(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}
