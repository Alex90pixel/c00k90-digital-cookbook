import { Recipe } from '../models/recipe.model';
import { pickSurprise } from './surprise';

const recipe = (id: string) => ({ id, name: id }) as Recipe;

describe('pickSurprise', () => {
  it('picks one of the recipes on screen', () => {
    const list = [recipe('a'), recipe('b'), recipe('c')];
    expect(pickSurprise(list, null, () => 0.5)?.id).toBe('b');
  });

  it('never gives the same recipe twice in a row', () => {
    const list = [recipe('a'), recipe('b')];
    for (const r of [0, 0.3, 0.6, 0.99]) {
      expect(pickSurprise(list, 'a', () => r)?.id).toBe('b');
    }
  });

  it('works with one recipe, and with none', () => {
    expect(pickSurprise([recipe('a')], 'a')?.id).toBe('a');
    expect(pickSurprise([], null)).toBeNull();
  });
});
