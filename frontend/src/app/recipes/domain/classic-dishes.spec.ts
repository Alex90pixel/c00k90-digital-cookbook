import { CLASSIC_DISHES, classicDishesForPrompt } from './classic-dishes';

describe('classic dishes', () => {
  it('covers many cuisines, with no dish listed twice in one cuisine', () => {
    expect(Object.keys(CLASSIC_DISHES).length).toBeGreaterThanOrEqual(15);
    for (const dishes of Object.values(CLASSIC_DISHES)) {
      expect(new Set(dishes).size).toBe(dishes.length);
    }
  });

  it('gives one line per cuisine for the AI', () => {
    const text = classicDishesForPrompt();
    expect(text).toContain('Cuban and Caribbean: ropa vieja');
    expect(text.split('\n').length).toBe(Object.keys(CLASSIC_DISHES).length);
  });
});
