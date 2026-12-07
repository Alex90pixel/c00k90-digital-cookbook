import { classicDishesForPrompt } from '../domain/classic-dishes';
import { LANGUAGE_NAMES, WRITE_CORRECTLY } from '../../core/i18n/language-names';
import { AiUsageService } from '../../core/ai/ai-usage.service';
import { lazyImport } from '../../core/app-update/stale-chunk';
import { Injectable, inject } from '@angular/core';
import { FirebaseApp } from 'firebase/app';
import { CATEGORIES } from '../models/recipe.constants';
import { Category } from '../models/recipe.model';
import { RecipeIdea } from '../models/recipe-idea.model';
import { resizeImage } from '../../core/images/image-processing';
import { connectAiApp, toBase64 } from './notebook-transcribe.service';

/** Ways to narrow the ideas, picked as chips in "What can I cook?". */
export type IdeaOption = 'quick' | 'vegetarian' | 'budget' | 'onePot' | 'kids' | 'protein';

const OPTION_PROMPTS: Record<IdeaOption, string> = {
  quick: 'All recipes must be quick: ready in 30 minutes or less in total.',
  vegetarian: 'All recipes must be vegetarian (no meat or fish).',
  budget: 'Keep them cheap: affordable, everyday ingredients and no expensive extras.',
  onePot: 'Each recipe must be cooked in a single pot, pan or tray, so there is little washing up.',
  kids: 'Make them kid-friendly: mild, simple flavours, nothing spicy.',
  protein: 'Make them high in protein (at least 25 g per serving).',
};

/**
 * Suggests a few recipes from the ingredients the user has at home, with Gemini through the
 * same free AI project as the notebook transcription. Only the typed ingredients are sent.
 */
@Injectable({ providedIn: 'root' })
export class RecipeIdeasService {
  private readonly usage = inject(AiUsageService);
  private aiApp?: Promise<FirebaseApp>;

  /**
   * `options` narrows the ideas (quick, for guests, vegetarian…); `avoid` lists names already
   * suggested, so "More ideas" brings new ones.
   */
  async suggest(
    ingredients: string,
    language: string,
    options: readonly IdeaOption[] = [],
    avoid: readonly string[] = [],
  ): Promise<RecipeIdea[]> {
    const { getAI, getGenerativeModel, GoogleAIBackend, Schema, ThinkingLevel } = await lazyImport(
      () => import('firebase/ai'),
    );
    const app = await (this.aiApp ??= connectAiApp());
    const categories = CATEGORIES.map((c) => c.id);

    const model = getGenerativeModel(getAI(app, { backend: new GoogleAIBackend() }), {
      model: 'gemini-3.5-flash-lite',
      generationConfig: {
        responseMimeType: 'application/json',
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseSchema: Schema.object({
          properties: {
            ideas: Schema.array({
              items: Schema.object({
                properties: {
                  name: Schema.string(),
                  description: Schema.string(),
                  category: Schema.enumString({ enum: categories }),
                  difficulty: Schema.enumString({ enum: ['Easy', 'Medium', 'Hard'] }),
                  extras: Schema.array({ items: Schema.string() }),
                  tip: Schema.string(),
                  servings: Schema.integer(),
                  prepMinutes: Schema.integer(),
                  cookMinutes: Schema.integer(),
                  ingredients: Schema.array({ items: Schema.string() }),
                  steps: Schema.array({ items: Schema.string() }),
                },
              }),
            }),
          },
        }),
      },
    });

    const prompt = `I have these ingredients at home: ${ingredients.slice(0, 500)}.
Suggest 3 different, tasty home-cooking recipes that use these ingredients: one quick and easy, one a bit more
elaborate, and one from a different cuisine. Each must be a real, well-known dish that a cook would recognize by
its name. Pick them from this list of classic dishes whenever one fits the ingredients:
${classicDishesForPrompt()}
If nothing in the list fits, suggest another real, well-known dish; never invent a new mix or a "fusion" dish.
Build each recipe on the cook's ingredients: each one uses at least 2 or 3 of them as its base, and together the
3 recipes use most of them. Don't use an ingredient where it doesn't belong, though: better left out than forced in.
Keep each dish as it really is: never swap its key ingredients for the cook's (a Greek salad has feta, not
yogurt). If a dish doesn't fit what the cook has, pick another dish instead of changing it; a key ingredient the
cook doesn't have may be listed, to buy.
Name: write the dish's name in the cook's language (e.g. "Greek salad" is "Salată grecească" in Romanian);
keep the original only for names usually left untranslated (paella, pad thai, ropa vieja, tiramisu).
Each may add common pantry items (salt, pepper, oil, butter, spices, herbs, flour, eggs, onion, garlic, stock)
and a few easy-to-find fresh vegetables that the dish normally has.
Write everything in ${LANGUAGE_NAMES[language] ?? 'English'}. ${WRITE_CORRECTLY}
For each recipe return: name; description (2 short sentences: what it is and why it is good, e.g. taste and texture);
category (one of ${categories.join(', ')}); difficulty (Easy, Medium or Hard); servings; prepMinutes; cookMinutes;
ingredients (one per item, with metric quantity and unit, e.g. "200 g rice");
steps (clear and in order, with times and heat where useful);
extras (2-3 optional additions that would go well, each with a short reason, e.g. "corn, for sweetness and crunch");
tip (one practical cook's tip). If the input is not food ingredients, return an empty list.${options
      .map((o) => `\n${OPTION_PROMPTS[o]}`)
      .join('')}${
      avoid.length
        ? `\nDo not suggest these again; suggest different dishes: ${avoid.join('; ').slice(0, 400)}.`
        : ''
    }`;

    this.usage.take();
    const result = await model.generateContent(prompt);
    const parsed = JSON.parse(result.response.text()) as { ideas?: Partial<RecipeIdea>[] };
    return (parsed.ideas ?? []).flatMap((idea) => {
      const name = (idea.name ?? '').trim();
      if (!name || !idea.ingredients?.length || !idea.steps?.length) return [];
      return [
        {
          name,
          description: (idea.description ?? '').trim(),
          category: categories.includes(idea.category as Category)
            ? (idea.category as Category)
            : 'Other',
          difficulty:
            (['Easy', 'Medium', 'Hard'] as const).find((d) => d === idea.difficulty) ?? 'Easy',
          extras: (idea.extras ?? []).map((line) => line.trim()).filter(Boolean),
          tip: (idea.tip ?? '').trim(),
          servings: Math.max(1, Math.round(idea.servings ?? 2)),
          prepMinutes: Math.max(0, Math.round(idea.prepMinutes ?? 0)),
          cookMinutes: Math.max(0, Math.round(idea.cookMinutes ?? 0)),
          ingredients: idea.ingredients.map((line) => line.trim()).filter(Boolean),
          steps: idea.steps.map((line) => line.trim()).filter(Boolean),
        },
      ];
    });
  }

  /**
   * Reads a photo of a fridge, a pantry shelf or a table and lists the food it shows, in the
   * user's language ("eggs, spinach, cheese"). Only the photo is sent, made smaller first.
   */
  async ingredientsInPhoto(
    photo: Blob,
    language: string,
  ): Promise<{ sure: string[]; maybe: string[] }> {
    const { getAI, getGenerativeModel, GoogleAIBackend, Schema, ThinkingLevel } = await lazyImport(
      () => import('firebase/ai'),
    );
    const app = await (this.aiApp ??= connectAiApp());
    const model = getGenerativeModel(getAI(app, { backend: new GoogleAIBackend() }), {
      model: 'gemini-3.5-flash-lite',
      generationConfig: {
        responseMimeType: 'application/json',
        // A bit more thinking: looking twice beats guessing.
        thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
        responseSchema: Schema.object({
          properties: {
            ingredients: Schema.array({
              items: Schema.object({
                properties: {
                  name: Schema.string(),
                  sure: Schema.boolean(),
                },
              }),
            }),
          },
        }),
      },
    });
    // Big enough to read labels and tell foods apart.
    const small = await resizeImage(photo, 1600, 0.85);
    this.usage.take();
    const result = await model.generateContent([
      `List the food ingredients you can clearly see in this photo (a fridge, a pantry or a table),
in ${LANGUAGE_NAMES[language] ?? 'English'}, short and in lower case (e.g. "eggs", "spinach", "cheddar").
List every food you can see, and for each one say whether you are sure:
- sure = true: you can clearly recognize it, or its package has a readable label that names it
  ("LAPTE" on a carton is milk, "IAURT" on a cup is yogurt). Read the labels.
- sure = false: it looks like that food but you can't be certain (partly hidden, no readable label).
Do not guess from a color or a shape alone (a white jar is not necessarily yogurt, something yellow is
not necessarily a lemon); skip closed opaque containers you can't identify at all.
Leave out drinks, sauces you cannot identify, packaging and anything that is not food.
If there is no food, return an empty list.`,
      {
        type: 'inlineData',
        inlineData: { mimeType: small.type || 'image/jpeg', data: await toBase64(small) },
      },
    ]);
    const parsed = JSON.parse(result.response.text()) as {
      ingredients?: { name?: string; sure?: boolean }[];
    };
    // Sure ones go straight into the list; the others are only offered, for the cook to tap.
    const names = (sure: boolean) => [
      ...new Set(
        (parsed.ingredients ?? [])
          .filter((i) => !!i.sure === sure)
          .map((i) => (i.name ?? '').trim())
          .filter(Boolean),
      ),
    ];
    const sure = names(true).slice(0, 25);
    const maybe = names(false)
      .filter((name) => !sure.includes(name))
      .slice(0, 10);
    return { sure, maybe };
  }
}
