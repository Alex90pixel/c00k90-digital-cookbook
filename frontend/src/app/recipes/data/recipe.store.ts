import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { ProfileService } from '../../account/profile/profile.service';
import { ChefService } from '../../chefs/chef.service';
import { AuthService } from '../../core/auth/auth.service';
import { I18nService } from '../../core/i18n/i18n.service';
import { ToastService } from '../../core/toast/toast.service';
import { dietLabels, totalMinutes } from '../domain/diets';
import {
  TimeLimit,
  ingredientTerms,
  isFreeFrom,
  matchesIngredients,
  withinTime,
} from '../domain/filters';
import { EXAMPLE_VERSION, toBlueberries } from '../domain/example-recipe';
import { formToRecipeData } from '../domain/recipe-form';
import { pickSurprise } from '../domain/surprise';
import { recipeStoragePaths } from '../domain/recipe-images';
import { matchesSearch } from '../domain/search';
import { sortRecipes } from '../domain/sort';
import { FormPhoto, RecipeFormValue } from '../models/recipe-form.model';
import {
  AllergenId,
  Category,
  DietId,
  Recipe,
  RecipeData,
  RecipeImage,
  RecipeSort,
  RecipeView,
} from '../models/recipe.model';
import { CookLogService } from './cook-log.service';
import { NutritionService } from './nutrition.service';
import { CollectionsService } from './collections.service';
import { FavoritesService } from './favorites.service';
import { RecipePhotoService } from './recipe-photo.service';
import { RecipeRepository, newestFirst } from './recipe.repository';

/**
 * State of the cookbook: the user's recipes, the shared "Get Inspired" recipes, and the current
 * view, search, filters and sort. All changes go through this store, so every screen stays in sync.
 */
@Injectable({ providedIn: 'root' })
export class RecipeStore {
  private readonly auth = inject(AuthService);
  private readonly repository = inject(RecipeRepository);
  private readonly photos = inject(RecipePhotoService);
  private readonly nutrition = inject(NutritionService);
  private readonly cookLog = inject(CookLogService);
  private readonly toast = inject(ToastService);
  private readonly i18n = inject(I18nService);
  private readonly profiles = inject(ProfileService);
  private readonly chefs = inject(ChefService);
  private readonly favorites = inject(FavoritesService);
  private readonly collections = inject(CollectionsService);

  private readonly mine = signal<Recipe[]>([]);
  private readonly shared = signal<Recipe[]>([]);
  private readonly loadingMine = signal(false);
  private readonly loadingShared = signal(false);
  private readonly mineLoadedFlag = signal(false);
  private sharedLoaded = false;

  /** The signed-in user's own recipes (the printable cookbook, the meal planner). */
  readonly myRecipes = this.mine.asReadonly();
  /** True once the signed-in user's own recipes have loaded. */
  readonly mineLoaded = this.mineLoadedFlag.asReadonly();

  /** All recipes shared to "Get Inspired", newest first (loaded on demand). */
  readonly sharedRecipes = this.shared.asReadonly();
  readonly sharedLoading = this.loadingShared.asReadonly();

  readonly view = signal<RecipeView>('all');
  readonly search = signal('');
  readonly category = signal<Category | 'all'>('all');
  readonly diet = signal<DietId | null>(null);
  readonly sort = signal<RecipeSort>('recent');
  /** On Favorites: all of them, only the user's own, or only other cooks'. */
  readonly favoritesOf = signal<'all' | 'mine' | 'others'>('all');
  /** Set by the guide to open "More filters" above the recipes. */
  readonly openMoreFilters = signal(false);
  /** Changing it gives a new random order (for a "random" sort saved before "Surprise me" opened a recipe). */
  readonly shuffleSeed = signal(Date.now());
  private lastSurpriseId: string | null = null;

  shuffle(): void {
    this.shuffleSeed.set(Date.now() + Math.random());
  }

  /** "Surprise me": a random recipe among those on screen (filters included). */
  surpriseRecipe(): Recipe | null {
    const recipe = pickSurprise(this.visible(), this.lastSurpriseId);
    this.lastSurpriseId = recipe?.id ?? null;
    return recipe;
  }
  /** Shows only the recipes of one of my collections (its id). */
  readonly collection = signal<string | null>(null);
  /** "More filters": ingredients the recipe must have / must not have, as typed. */
  readonly withIngredients = signal('');
  readonly withoutIngredients = signal('');
  /** Only recipes ready within this many minutes. */
  readonly timeLimit = signal<TimeLimit | null>(null);
  /** "Free from": hides recipes that contain any of these allergens. */
  readonly freeFrom = signal<readonly AllergenId[]>([]);
  /** How many of the "More filters" are in use, for the badge on the button. */
  readonly moreFiltersCount = computed(
    () =>
      [this.withIngredients().trim(), this.withoutIngredients().trim(), this.timeLimit()].filter(
        Boolean,
      ).length + this.freeFrom().length,
  );

  /** My Recipes shows the user's own, Get Inspired shared ones, Favorites both. */
  readonly loading = computed(() => {
    const view = this.view();
    if (view === 'all') return this.loadingMine();
    if (view === 'favorites') return this.loadingMine() || this.loadingShared();
    return this.loadingShared();
  });

  /** How many recipes are in the user's cookbook. */
  readonly myCount = computed(() => this.mine().length);

  /** The recipes of the current view, before search and filters. */
  readonly inView = computed(() => {
    const view = this.view();
    let recipes = view === 'all' ? this.mine() : this.shared();
    if (view === 'favorites') {
      // Own favorites plus other cooks' ones; an own shared recipe is in both lists, keep it once.
      const own = new Set(this.mine().map((r) => r.id));
      const of = this.favoritesOf();
      const mine = of === 'others' ? [] : this.mine();
      const others = of === 'mine' ? [] : this.shared().filter((r) => !own.has(r.id));
      recipes = [...mine, ...others].filter((r) => this.favorites.isFavorite(r.id));
    }
    return recipes;
  });

  /** The recipes of the current view, after search, filters and sort. */
  readonly visible = computed(() => {
    const query = this.search().toLowerCase().trim();
    const category = this.category();
    const diet = this.diet();

    let recipes = this.inView();
    if (category !== 'all') recipes = recipes.filter((r) => r.category === category);
    if (diet) recipes = recipes.filter((r) => this.dietLabelsOf(r).includes(diet));
    const collection = this.collection() ? this.collections.find(this.collection()!) : null;
    if (collection) recipes = recipes.filter((r) => collection.recipeIds.includes(r.id));
    const withTerms = ingredientTerms(this.withIngredients());
    const withoutTerms = ingredientTerms(this.withoutIngredients());
    if (withTerms.length || withoutTerms.length) {
      recipes = recipes.filter((r) => matchesIngredients(r, withTerms, withoutTerms));
    }
    const limit = this.timeLimit();
    if (limit) recipes = recipes.filter((r) => withinTime(r, limit));
    const freeFrom = this.freeFrom();
    if (freeFrom.length) recipes = recipes.filter((r) => isFreeFrom(r, freeFrom));
    if (query) recipes = recipes.filter((r) => matchesSearch(r, query));
    return sortRecipes(
      recipes,
      this.sort(),
      (r) => this.nutrition.estimate(r.ingredients, r.servings),
      this.cookLog.entries(),
      this.shuffleSeed(),
    );
  });

  constructor() {
    // Load the cookbook on sign-in and forget it on sign-out.
    effect(() => {
      const user = this.auth.user();
      untracked(() => {
        if (user) void this.loadMine(user.uid);
        else this.reset();
      });
    });
  }

  findById(id: string): Recipe | undefined {
    return this.mine().find((r) => r.id === id) ?? this.shared().find((r) => r.id === id);
  }

  isOwner(recipe: Recipe): boolean {
    return recipe.userId === this.auth.user()?.uid;
  }

  dietLabelsOf(recipe: Recipe): string[] {
    return dietLabels(recipe, this.nutrition.estimate(recipe.ingredients, recipe.servings));
  }

  /** Switching views starts from a clean search. */
  setView(view: RecipeView): void {
    if (view === this.view()) return;
    this.view.set(view);
    this.search.set('');
    this.category.set('all');
    this.favoritesOf.set('all');
    // "Most popular" exists only on Get Inspired.
    if (view !== 'inspired' && this.sort() === 'popular') this.sort.set('recent');
    if (view === 'inspired') void this.loadShared();
    if (view === 'favorites') this.ensureSharedLoaded();
  }

  /** Loads the shared recipes once (Followed Chefs, chef profiles); `loadShared` reloads. */
  ensureSharedLoaded(): void {
    if (!this.sharedLoaded && !this.loadingShared()) void this.loadShared();
  }

  async loadShared(): Promise<void> {
    this.loadingShared.set(true);
    try {
      this.shared.set(await this.repository.listShared());
      this.sharedLoaded = true;
    } catch {
      this.toast.show(this.i18n.t('recipes.loadInspiredFailed'));
    } finally {
      this.loadingShared.set(false);
    }
  }

  isFavorite(recipe: Recipe): boolean {
    return this.favorites.isFavorite(recipe.id);
  }

  /** Empties the "More filters" (ingredients and time limit). */
  clearMoreFilters(): void {
    this.withIngredients.set('');
    this.withoutIngredients.set('');
    this.timeLimit.set(null);
    this.freeFrom.set([]);
  }

  toggleFreeFrom(id: AllergenId): void {
    this.freeFrom.update((list) =>
      list.includes(id) ? list.filter((a) => a !== id) : [...list, id],
    );
  }

  /** Saves or removes a recipe (own or another cook's) from the user's favorites. */
  async toggleFavorite(recipe: Recipe): Promise<void> {
    const favorite = !this.isFavorite(recipe);
    try {
      if (favorite) await this.favorites.add(recipe.id);
      else await this.favorites.remove(recipe.id);
      // The real count is recounted by a Cloud Function; show the change right away meanwhile.
      // Saving your own recipe doesn't count ("saved by N cooks" means other cooks).
      if (!this.isOwner(recipe)) {
        const change = favorite ? 1 : -1;
        this.shared.update((list) =>
          list.map((r) =>
            r.id === recipe.id ? { ...r, saveCount: Math.max(0, (r.saveCount ?? 0) + change) } : r,
          ),
        );
      }
      this.toast.show(this.i18n.t(favorite ? 'recipes.favoriteAdded' : 'recipes.favoriteRemoved'));
    } catch {
      this.toast.show(this.i18n.t('recipes.favoriteFailed'));
    }
  }

  /** Adds a line at the end of one of my recipes' notes ("My Notes"). */
  async addNote(recipe: Recipe, line: string): Promise<void> {
    const current = this.findById(recipe.id)?.notes?.trim() ?? '';
    const notes = current ? `${current}\n${line}` : line;
    await this.repository.update(recipe.id, { notes });
    this.patchMine(recipe.id, { notes });
  }

  async toggleShared(recipe: Recipe): Promise<void> {
    const shared = !recipe.shared;
    try {
      await this.repository.update(recipe.id, { shared });
      this.patchMine(recipe.id, { shared });
      this.shared.update((list) =>
        shared
          ? [{ ...recipe, shared }, ...list].sort(newestFirst)
          : list.filter((r) => r.id !== recipe.id),
      );
      this.toast.show(this.i18n.t(shared ? 'recipes.sharedOn' : 'recipes.sharedOff'));
    } catch {
      this.toast.show(this.i18n.t('recipes.shareFailed'));
      return;
    }
    await this.syncChefProfile();
  }

  /**
   * Creates or updates a recipe: uploads new photos, saves the document, then deletes the photos
   * that were removed. Returns `true` when saved.
   */
  async save(
    value: RecipeFormValue,
    photos: readonly FormPhoto[],
    existing: Recipe | null,
  ): Promise<boolean> {
    const userId = this.auth.requireUser().uid;
    try {
      const images = await this.uploadPhotos(userId, photos);
      const data = formToRecipeData(value, userId, images, existing);
      if (existing) {
        await this.repository.update(existing.id, data);
        this.patchMine(existing.id, data);
      } else {
        const id = await this.repository.create(data);
        this.mine.update((list) => [{ ...data, id }, ...list]);
      }
      const removed = existing
        ? recipeStoragePaths(existing).filter((p) => !recipeStoragePaths(data).includes(p))
        : [];
      this.photos.deleteInBackground(removed);
      this.toast.show(this.i18n.t(existing ? 'recipes.updated' : 'recipes.saved'));
      return true;
    } catch (error) {
      this.toast.show(this.i18n.t('recipes.saveFailed', { error: errorMessage(error) }));
      return false;
    }
  }

  /** Adds the example recipe to a new cookbook, quietly (no toasts). Throws if it fails. */
  async addExample(value: RecipeFormValue, photo: Blob | null): Promise<void> {
    const userId = this.auth.requireUser().uid;
    const images = photo ? [await this.photos.upload(userId, photo)] : [];
    const data: RecipeData = {
      ...formToRecipeData(value, userId, images, null),
      example: true,
      exampleVersion: EXAMPLE_VERSION,
    };
    const id = await this.repository.create(data);
    this.mine.update((list) => [{ ...data, id }, ...list]);
  }

  /**
   * Brings an example recipe added earlier up to date: the new photo, and blueberries instead of
   * raspberries (only those words change, so the cook's own edits stay). Throws if it fails.
   */
  async upgradeExample(recipe: Recipe, photo: Blob | null): Promise<void> {
    const userId = this.auth.requireUser().uid;
    // Version 2 already has the new photo, only its small copy for the cards was missing.
    if (recipe.exampleVersion === 2) {
      const cover = recipe.images?.[0];
      const changes: Partial<RecipeData> = {
        exampleVersion: EXAMPLE_VERSION,
        thumbUrl: cover?.thumbUrl ?? '',
      };
      await this.repository.update(recipe.id, changes);
      this.patchMine(recipe.id, changes);
      return;
    }
    const changes: Partial<RecipeData> = {
      exampleVersion: EXAMPLE_VERSION,
      ingredients: (recipe.ingredients ?? []).map((i) => ({ ...i, name: toBlueberries(i.name) })),
      steps: (recipe.steps ?? []).map(toBlueberries),
      extras: (recipe.extras ?? []).map(toBlueberries),
    };
    if (photo) {
      const image = await this.photos.upload(userId, photo);
      Object.assign(changes, {
        images: [image],
        imageUrl: image.url,
        imagePath: image.path,
        // The cards (and the recipe of the day) show this small copy.
        thumbUrl: image.thumbUrl ?? '',
      });
    }
    await this.repository.update(recipe.id, changes);
    this.patchMine(recipe.id, changes);
    if (photo) this.photos.deleteInBackground(recipeStoragePaths(recipe));
  }

  async delete(recipe: Recipe): Promise<boolean> {
    try {
      await this.repository.delete(recipe.id);
      this.photos.deleteInBackground(recipeStoragePaths(recipe));
      this.mine.update((list) => list.filter((r) => r.id !== recipe.id));
      this.shared.update((list) => list.filter((r) => r.id !== recipe.id));
      this.toast.show(this.i18n.t('recipes.deleted'));
      if (recipe.shared) await this.syncChefProfile();
      return true;
    } catch {
      this.toast.show(this.i18n.t('recipes.deleteFailed'));
      return false;
    }
  }

  /** Moderator action: removes a recipe from "Get Inspired"; the author keeps it privately. */
  async hideFromInspired(recipeId: string): Promise<void> {
    await this.repository.update(recipeId, { shared: false, hiddenByModerator: true });
    this.shared.update((list) => list.filter((r) => r.id !== recipeId));
    this.patchMine(recipeId, { shared: false, hiddenByModerator: true });
  }

  private async loadMine(userId: string): Promise<void> {
    this.loadingMine.set(true);
    try {
      this.mine.set(await this.repository.listByOwner(userId));
      this.mineLoadedFlag.set(true);
    } catch {
      this.toast.show(this.i18n.t('recipes.loadFailed'));
      return;
    } finally {
      this.loadingMine.set(false);
    }
    // Refreshes the public profile (e.g. a new Google photo), or creates it for recipes
    // shared before profiles existed.
    if (this.sharesRecipes()) await this.syncChefProfile();
  }

  private sharesRecipes(): boolean {
    return this.mine().some((r) => r.shared && !r.hiddenByModerator);
  }

  /**
   * The public chef profile exists exactly while the user shares at least one recipe.
   * A failure here never undoes the recipe change; it's retried on the next load.
   */
  private async syncChefProfile(): Promise<void> {
    const userId = this.auth.user()?.uid;
    if (!userId) return;
    try {
      if (this.sharesRecipes()) await this.profiles.publishChefProfile();
      else await this.chefs.unpublish(userId);
    } catch (error) {
      console.error('Could not update the public chef profile', error);
    }
  }

  private async uploadPhotos(userId: string, photos: readonly FormPhoto[]): Promise<RecipeImage[]> {
    const images: RecipeImage[] = [];
    let uploaded = 0;
    for (const photo of photos) {
      if (photo.image) {
        images.push(photo.image);
      } else if (photo.file) {
        this.toast.show(this.i18n.t('recipes.uploading', { number: ++uploaded }));
        const image = await this.photos.upload(userId, photo.file);
        images.push(photo.fromPrint ? { ...image, fromPrint: true } : image);
      }
    }
    return images;
  }

  private patchMine(id: string, changes: Partial<RecipeData>): void {
    this.mine.update((list) => list.map((r) => (r.id === id ? { ...r, ...changes } : r)));
  }

  private reset(): void {
    this.mine.set([]);
    this.mineLoadedFlag.set(false);
    this.shared.set([]);
    this.sharedLoaded = false;
    this.view.set('all');
    this.search.set('');
    this.category.set('all');
    this.diet.set(null);
    this.collection.set(null);
    this.clearMoreFilters();
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
