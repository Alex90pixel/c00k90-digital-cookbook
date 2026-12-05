import { NutritionEstimate } from '../models/nutrition.model';
import { Ingredient } from '../models/recipe.model';
import { ingredientGrams } from './nutrition';
import { stepDurations } from './step-timers';

/** Typical calories per serving, used to guess how many servings a recipe makes. */
const KCAL_PER_SERVING: Readonly<Record<string, number>> = {
  Breakfast: 350,
  Desserts: 350,
  Baking: 350,
  Soups: 250,
  Salads: 250,
  Mains: 550,
  Drinks: 200,
  Other: 400,
};
const DEFAULT_KCAL_PER_SERVING = 400;
const GRAMS_PER_SERVING = 300;

export interface TimeEstimate {
  prepTime: number;
  cookTime: number;
  /** `null` when no ingredient has a usable quantity. */
  servings: number | null;
  /** Likely range of the total time in minutes, shown as a hint in the form. */
  minMinutes: number;
  maxMinutes: number;
}

/** Getting things out and ready, before the first step. */
const START_MINUTES = 5;
/** A step that doesn't say how long it takes (chop, mix, serve…). */
const MINUTES_PER_UNTIMED_STEP = 4;

/**
 * Rough guess of times and servings from the steps and the ingredients. Times written in a step
 * ("boil for 10 minutes", "bake 1 hour") count as they are, like the timers in Cook mode; other
 * steps count a few minutes each. `wholeRecipeNutrition` is the nutrition estimate for the entire
 * recipe (1 serving).
 */
export function estimateTimeAndServings(
  steps: readonly string[],
  ingredients: readonly Ingredient[],
  category: string,
  wholeRecipeNutrition: NutritionEstimate | null,
): TimeEstimate | null {
  // The time comes from the steps alone; only the servings need ingredients.
  if (!steps.length) return null;

  let handsOn = START_MINUTES;
  let waiting = 0;
  for (const step of steps) {
    const seconds = stepDurations(step).reduce((sum, s) => sum + s, 0);
    if (seconds) waiting += seconds / 60;
    else handsOn += MINUTES_PER_UNTIMED_STEP;
  }
  const minutes = Math.round(handsOn + waiting);
  const low = Math.max(5, Math.round(minutes * 0.8));
  const high = Math.round(minutes * 1.2);
  const totalGrams = ingredients.reduce((sum, i) => sum + ingredientGrams(i, false), 0);

  const nutritionIsReliable =
    !!wholeRecipeNutrition &&
    wholeRecipeNutrition.unmatched.length <= 1 &&
    wholeRecipeNutrition.calories > 0;
  const servings = nutritionIsReliable
    ? Math.max(
        1,
        Math.round(
          wholeRecipeNutrition.calories / (KCAL_PER_SERVING[category] ?? DEFAULT_KCAL_PER_SERVING),
        ),
      )
    : Math.max(1, Math.round(totalGrams / GRAMS_PER_SERVING));

  // Steps with a time are mostly cooking; when none says, split the time like most recipes do.
  const prepTime = waiting ? Math.round(handsOn) : Math.round(minutes * 0.4);
  return {
    prepTime,
    cookTime: minutes - prepTime,
    servings: totalGrams > 0 ? servings : null,
    minMinutes: low,
    maxMinutes: high,
  };
}
