import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { TestBed } from '@angular/core/testing';
import { Subject } from 'rxjs';
import { AppDialog } from '../../../shared/dialog/app-dialog.service';
import { PhotoConsent } from '../../../shared/dialog/photo-consent.service';
import { VoiceConsent } from '../../../shared/dialog/voice-consent.service';
import { NotebookTranscribeService } from '../../data/notebook-transcribe.service';
import { NutritionService } from '../../data/nutrition.service';
import { RecipeImportService } from '../../data/recipe-import.service';
import { RecipePhotoService } from '../../data/recipe-photo.service';
import { RecipeStore } from '../../data/recipe.store';
import { AllergenDetectService } from '../../data/allergen-detect.service';
import { RecipeEnrichService } from '../../data/recipe-enrich.service';
import { formToRecipeData } from '../../domain/recipe-form';
import { RecipeFormValue } from '../../models/recipe-form.model';
import { RecipeFormDialog } from './recipe-form-dialog';

async function setup(transcriber: object = {}) {
  const save = vi.fn().mockResolvedValue(true);
  const close = vi.fn();
  TestBed.configureTestingModule({
    imports: [RecipeFormDialog],
    providers: [
      { provide: DIALOG_DATA, useValue: null },
      {
        provide: DialogRef,
        useValue: { close, backdropClick: new Subject(), keydownEvents: new Subject() },
      },
      { provide: RecipeStore, useValue: { save } },
      { provide: RecipePhotoService, useValue: {} },
      { provide: RecipeImportService, useValue: {} },
      { provide: NotebookTranscribeService, useValue: transcriber },
      { provide: NutritionService, useValue: { estimate: () => null } },
      // The AI is offline in tests: the form saves without what it would have added.
      {
        provide: RecipeEnrichService,
        useValue: { enrich: vi.fn().mockRejectedValue(new Error('offline')) },
      },
      {
        provide: AllergenDetectService,
        useValue: { detectWithDiets: vi.fn().mockRejectedValue(new Error('offline')) },
      },
      { provide: AppDialog, useValue: { confirm: vi.fn().mockResolvedValue(true) } },
      { provide: PhotoConsent, useValue: { ask: vi.fn().mockResolvedValue(true) } },
      { provide: VoiceConsent, useValue: { ask: vi.fn().mockResolvedValue(true) } },
    ],
  });
  const fixture = TestBed.createComponent(RecipeFormDialog);
  fixture.detectChanges();
  await fixture.whenStable();
  const element = fixture.nativeElement as HTMLElement;

  const type = (selector: string, value: string) => {
    const field = element.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)!;
    field.value = value;
    field.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  };
  const choose = (selector: string, value: string) => {
    const select = element.querySelector<HTMLSelectElement>(selector)!;
    select.value = value;
    select.dispatchEvent(new Event('change'));
    select.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  };
  const click = async (text: string) => {
    const button = Array.from(element.querySelectorAll('button')).find((b) =>
      b.textContent?.includes(text),
    )!;
    button.click();
    fixture.detectChanges();
    await fixture.whenStable();
  };
  // Signal Forms tags array items with a hidden symbol for tracking; compare only real fields.
  const savedValue = () => {
    const value = save.mock.calls[0][0] as RecipeFormValue;
    return {
      ...value,
      ingredients: value.ingredients.map(({ qty, unit, name }) => ({ qty, unit, name })),
    };
  };

  return { fixture, element, type, choose, click, save, savedValue };
}

describe('RecipeFormDialog in two parts', () => {
  it('shows only the essentials of a new recipe until "More details" is pressed', async () => {
    const { element, click } = await setup();
    expect(element.querySelector('#recipe-name')).not.toBeNull();
    expect(element.querySelector('#ingredients-paste')).not.toBeNull();
    expect(element.querySelector('#recipe-prep')).toBeNull();
    await click('➕ More details (optional)');
    expect(element.querySelector('#recipe-prep')).not.toBeNull();
  });
});

describe('RecipeFormDialog saving', () => {
  it('saves ingredients and steps added from the paste boxes', async () => {
    const { type, choose, click, save, savedValue } = await setup();
    type('#recipe-name', 'Pancakes');
    choose('#recipe-category', 'Breakfast');
    type('#ingredients-paste', '200g flour\n2 eggs');
    await click('＋ Add to the list');
    type('#steps-paste', '1. Mix\n2. Fry');
    await click('＋ Add to the steps');
    await click('Save Recipe');

    expect(save).toHaveBeenCalledTimes(1);
    expect(savedValue().ingredients).toEqual([
      { qty: '200', unit: 'g', name: 'flour' },
      { qty: '2', unit: '', name: 'eggs' },
    ]);
    expect(savedValue().steps).toEqual(['Mix', 'Fry']);
  });

  it('keeps edits made in the ingredient and step rows', async () => {
    const { element, fixture, type, choose, click, savedValue } = await setup();
    type('#recipe-name', 'Soup');
    choose('#recipe-category', 'Soups');
    type('#ingredients-paste', '1 l water');
    await click('＋ Add to the list');
    type('#steps-paste', 'Boil');
    await click('＋ Add to the steps');

    const nameInput = element.querySelector<HTMLInputElement>(
      '.dynamic-list .dynamic-item input:nth-of-type(3)',
    )!;
    nameInput.value = 'sparkling water';
    nameInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    await click('Save Recipe');

    expect(savedValue().ingredients[0].name).toBe('sparkling water');
  });

  it('saves every field of the form into the Firestore document', async () => {
    const { element, fixture, type, choose, click, save } = await setup();
    type('#recipe-name', 'Lava cake');
    choose('#recipe-category', 'Desserts');
    // Diets, times, video… are in the optional part, opened with "More details".
    await click('➕ More details (optional)');
    const vegetarian = element.querySelectorAll<HTMLInputElement>('.diet-checks input')[0];
    vegetarian.click();
    fixture.detectChanges();
    await click('Hard');
    type('#ingredients-paste', '100g chocolate');
    type('#steps-paste', 'Melt the chocolate');
    type('#recipe-prep', '15');
    type('#recipe-cook', '12');
    type('#recipe-servings', '4');
    type('#recipe-source', "Grandma's recipe");
    type('#recipe-video', 'https://youtu.be/dQw4w9WgXcQ');
    type('#recipe-pairing', 'Espresso');
    type('#recipe-notes', 'Serve warm');
    await click('Save Recipe');

    const value = save.mock.calls[0][0] as RecipeFormValue;
    const data = formToRecipeData(value, 'u1', [], null);
    expect(data).toMatchObject({
      name: 'Lava cake',
      category: 'Desserts',
      diets: ['vegetarian'],
      difficulty: 'Hard',
      prepTime: 15,
      cookTime: 12,
      servings: 4,
      ingredients: [{ qty: '100', unit: 'g', name: 'chocolate' }],
      steps: ['Melt the chocolate'],
      source: "Grandma's recipe",
      videoUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      pairing: 'Espresso',
      notes: 'Serve warm',
      userId: 'u1',
      imageEmoji: '🍮',
    });
    // Plain objects only: Firestore must not receive the form's internal tracking markers.
    expect(Object.getOwnPropertySymbols(data.ingredients![0])).toEqual([]);
  });

  it('adds a typed ingredient with Enter', async () => {
    const { element, fixture, type, choose, click, savedValue } = await setup();
    type('#recipe-name', 'Tea');
    choose('#recipe-category', 'Drinks');
    type('#ingredients-paste', 'water 300 ml');
    const box = element.querySelector<HTMLTextAreaElement>('#ingredients-paste')!;
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    fixture.detectChanges();
    expect(box.value).toBe('');
    await click('Save Recipe');
    expect(savedValue().ingredients).toEqual([{ qty: '300', unit: 'ml', name: 'water' }]);
  });

  it('also saves text left in the paste boxes, without pressing "Add pasted…"', async () => {
    const { type, choose, click, savedValue } = await setup();
    type('#recipe-name', 'Toast');
    choose('#recipe-category', 'Breakfast');
    type('#ingredients-paste', '2 slices bread\n1 tbsp butter');
    type('#steps-paste', 'Toast the bread\nSpread the butter');
    await click('Save Recipe');

    expect(savedValue().ingredients.map((i) => i.name)).toEqual(['bread', 'butter']);
    expect(savedValue().steps).toEqual(['Toast the bread', 'Spread the butter']);
  });
});

describe('RecipeFormDialog dictation', () => {
  const stopTrack = vi.fn();
  let getUserMedia: ReturnType<typeof vi.fn>;

  /** A stand-in for the browser's recorder: hands over one small chunk when stopped. */
  class FakeMediaRecorder {
    state = 'inactive';
    mimeType = 'audio/webm';
    ondataavailable: ((event: { data: Blob }) => void) | null = null;
    onstop: (() => void) | null = null;
    onerror: ((event: unknown) => void) | null = null;
    start() {
      this.state = 'recording';
    }
    stop() {
      this.state = 'inactive';
      this.ondataavailable?.({ data: new Blob(['sound'], { type: 'audio/webm' }) });
      this.onstop?.();
    }
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    vi.stubGlobal('MediaRecorder', FakeMediaRecorder);
    getUserMedia = vi.fn().mockResolvedValue({ getTracks: () => [{ stop: stopTrack }] });
    Object.defineProperty(navigator, 'mediaDevices', {
      value: { getUserMedia },
      configurable: true,
    });
    stopTrack.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    Reflect.deleteProperty(navigator, 'mediaDevices');
  });

  /** The microphone and the AI answer asynchronously; let them finish, then update the view. */
  const settle = async (fixture: { detectChanges(): void; whenStable(): Promise<unknown> }) => {
    for (let i = 0; i < 5; i++) await new Promise((resolve) => setTimeout(resolve));
    fixture.detectChanges();
    await fixture.whenStable();
  };

  const transcribeVoice = () =>
    vi.fn().mockResolvedValue({
      name: 'Clătite',
      ingredients: ['500 ml lapte', '2 ouă'],
      steps: ['Bate ouăle cu laptele.', 'Prăjește clătitele.'],
      source: '',
      servings: 4,
    });

  it('fills the form with the recipe heard in the recording, then turns the microphone off', async () => {
    const transcriber = { transcribeVoice: transcribeVoice() };
    const { element, fixture, choose, click, savedValue } = await setup(transcriber);
    await click('Say the recipe out loud');
    await settle(fixture);
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(element.querySelector('.dictation')?.textContent).toContain('Listening…');

    vi.advanceTimersByTime(3000);
    fixture.detectChanges();
    expect(element.querySelector('.rec-time')?.textContent).toContain('0:03 / 5:00');

    await click('Done, fill it in');
    await settle(fixture);
    expect(transcriber.transcribeVoice).toHaveBeenCalledWith(expect.any(Blob));
    expect(stopTrack).toHaveBeenCalled();
    expect(element.querySelector('.dictation')).toBeNull();
    expect(element.textContent).toContain(
      '✨ Done! Check the ingredients and steps before saving.',
    );

    choose('#recipe-category', 'Breakfast');
    await click('Save Recipe');
    expect(savedValue().name).toBe('Clătite');
    expect(savedValue().ingredients).toEqual([
      { qty: '500', unit: 'ml', name: 'lapte' },
      { qty: '2', unit: '', name: 'ouă' },
    ]);
    expect(savedValue().steps).toEqual(['Bate ouăle cu laptele.', 'Prăjește clătitele.']);
    expect(savedValue().servings).toBe(4);
  });

  it('sends nothing when the recording is cancelled or too short', async () => {
    const transcriber = { transcribeVoice: transcribeVoice() };
    const { element, fixture, click } = await setup(transcriber);

    await click('Say the recipe out loud');
    await settle(fixture);
    await click('Cancel');
    expect(stopTrack).toHaveBeenCalled();
    expect(element.querySelector('.dictation')).toBeNull();

    await click('Say the recipe out loud');
    await settle(fixture);
    vi.advanceTimersByTime(1000);
    fixture.detectChanges();
    await click('Done, fill it in');
    await settle(fixture);
    expect(element.textContent).toContain('That was very short.');
    expect(transcriber.transcribeVoice).not.toHaveBeenCalled();
  });

  it('explains when the microphone is blocked', async () => {
    getUserMedia.mockRejectedValue(Object.assign(new Error('denied'), { name: 'NotAllowedError' }));
    const { element, fixture, click } = await setup({ transcribeVoice: transcribeVoice() });
    await click('Say the recipe out loud');
    await settle(fixture);
    expect(element.textContent).toContain('The microphone is blocked.');
    expect(element.querySelector('.dictation')).toBeNull();
  });
});
