import { estimateTimeAndServings } from './time-estimate';

describe('estimateTimeAndServings', () => {
  const ingredients = [{ qty: '600', unit: 'g', name: 'potatoes' }];

  it('needs at least one step; without ingredients it still gives a time, but no servings', () => {
    expect(estimateTimeAndServings([], ingredients, 'Mains', null)).toBeNull();
    const noIngredients = estimateTimeAndServings(['Boil 10 minutes.'], [], 'Mains', null)!;
    expect(noIngredients.prepTime + noIngredients.cookTime).toBe(15);
    expect(noIngredients.servings).toBeNull();
  });

  it('counts a few minutes for each step without a time, and servings from the weight', () => {
    // 5 + 3 × 4 = 17 minutes; 600 g / 300 g per serving = 2 servings
    expect(
      estimateTimeAndServings(['Peel.', 'Chop.', 'Serve.'], ingredients, 'Mains', null),
    ).toEqual({
      prepTime: 7,
      cookTime: 10,
      servings: 2,
      minMinutes: 14,
      maxMinutes: 20,
    });
  });

  it('uses the times written in the steps', () => {
    const pasta = [
      'Boil the pasta for 10 minutes.',
      'Fry the bacon, then add the tomato sauce and simmer 5 minutes.',
      'Mix with the pasta and serve.',
    ];
    const estimate = estimateTimeAndServings(pasta, ingredients, 'Mains', null)!;
    // 5 + 4 (untimed step) = 9 hands-on, 15 waiting: 24 minutes, not 148.
    expect(estimate.prepTime + estimate.cookTime).toBe(24);
    expect(estimate.cookTime).toBe(15);
  });

  it('uses calories per category when the nutrition estimate is reliable', () => {
    const nutrition = { calories: 2200, protein: 0, carbs: 0, fat: 0, unmatched: [] };
    expect(estimateTimeAndServings(['Mix.'], ingredients, 'Mains', nutrition)?.servings).toBe(4);
  });
});
