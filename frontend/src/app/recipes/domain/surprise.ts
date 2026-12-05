import { Recipe } from '../models/recipe.model';

/**
 * "Surprise me": one recipe picked at random from those on screen, never the same one twice in a
 * row (when there is more than one to choose from).
 */
export function pickSurprise(
  recipes: readonly Recipe[],
  lastId: string | null,
  random: () => number = Math.random,
): Recipe | null {
  const choices = recipes.length > 1 ? recipes.filter((r) => r.id !== lastId) : recipes;
  if (!choices.length) return null;
  return choices[Math.floor(random() * choices.length)] ?? choices[0];
}
