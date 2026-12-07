import { RecipeDialogs } from '../recipe-dialogs.service';
import { Component, computed, effect, inject, signal } from '@angular/core';
import { MyAllergiesService } from '../../account/allergies/my-allergies.service';
import { I18nService } from '../../core/i18n/i18n.service';
import { TranslatePipe } from '../../core/i18n/translate.pipe';
import { CollectionsService } from '../data/collections.service';
import { RecipeStore } from '../data/recipe.store';
import { TIME_LIMITS, TimeLimit } from '../domain/filters';
import { ALLERGEN_IDS, CATEGORIES, DIETS, SORT_OPTIONS } from '../models/recipe.constants';
import { Category, DietId, RecipeSort } from '../models/recipe.model';

/**
 * Collection, category, diet and sort pickers above the recipe grid, the recipe count, and
 * "More filters" (ingredients to include or leave out, time limit).
 */
import { TipDirective } from '../../shared/tip/tip.directive';
@Component({
  selector: 'app-recipe-toolbar',
  imports: [TipDirective, TranslatePipe],
  template: `
    @if (store.view() === 'favorites') {
      <div class="owner-chips" role="group" [attr.aria-label]="'favorites.of' | t">
        @for (of of favoritesOf; track of.id) {
          <button
            type="button"
            class="owner-chip"
            [class.active]="store.favoritesOf() === of.id"
            [attr.aria-pressed]="store.favoritesOf() === of.id"
            (click)="store.favoritesOf.set(of.id)"
          >
            {{ of.labelKey | t }}
          </button>
        }
      </div>
    }
    <div class="sort-row">
      <div class="filter-selects">
        @if (collections.lists().length) {
          <span class="pick"
            ><select
              name="collection"
              [class.on]="!!store.collection()"
              [attr.aria-label]="'collections.label' | t"
              (change)="setCollection($event)"
            >
              <option value="" [selected]="!store.collection()">{{ 'collections.all' | t }}</option>
              @for (list of collections.lists(); track list.id) {
                <option [value]="list.id" [selected]="store.collection() === list.id">
                  📁 {{ list.name }}
                </option>
              }
            </select></span
          >
        }
        <span class="pick"
          ><select
            name="category"
            [class.on]="store.category() !== 'all'"
            [attr.aria-label]="'categories.label' | t"
            (change)="setCategory($event)"
          >
            <option value="all" [selected]="store.category() === 'all'">
              {{ 'categories.all' | t }}
            </option>
            @for (c of categories; track c.id) {
              <option [value]="c.id" [selected]="store.category() === c.id">
                {{ c.emoji }} {{ i18n.label('categories', c.id) }}
              </option>
            }
          </select></span
        >
        <!-- The tooltip explains how the automatic diet labels are estimated. -->
        <span class="pick"
          ><select
            name="diet"
            [class.on]="!!store.diet()"
            [attr.aria-label]="'diets.label' | t"
            appTipMode="hover"
            [appTip]="'diets.legend' | t"
            (change)="setDiet($event)"
          >
            <option value="" [selected]="!store.diet()">{{ 'diets.all' | t }}</option>
            @for (d of diets; track d.id) {
              <option [value]="d.id" [selected]="store.diet() === d.id">
                {{ i18n.label('diets', d.id) }}
              </option>
            }
          </select></span
        >

        <button
          type="button"
          class="more-btn"
          [class.on]="moreOpen() || store.moreFiltersCount()"
          [attr.aria-expanded]="moreOpen()"
          aria-controls="more-filters"
          (click)="toggleMore()"
        >
          {{ 'filters.more' | t }}
          @if (store.moreFiltersCount()) {
            <span class="badge">{{ store.moreFiltersCount() }}</span>
          }
          <svg class="caret" [class.open]="moreOpen()" viewBox="0 0 12 8" aria-hidden="true">
            <path d="M1.5 1.5 6 6l4.5-4.5" />
          </svg>
        </button>
      </div>
      <div class="sort-side">
        <!-- Only while searching or filtering: how many of them match. -->
        @if (count() !== total()) {
          <span class="recipe-count" aria-live="polite">{{
            'list.countOf' | t: { count: count(), total: total() }
          }}</span>
        }
        <label class="sort">
          <span class="pick"
            ><select name="sort" [attr.aria-label]="'sort.label' | t" (change)="setSort($event)">
              @for (s of sortOptions(); track s.id) {
                <option [value]="s.id" [selected]="store.sort() === s.id">
                  {{ s.labelKey | t }}
                </option>
              }
            </select></span
          >
        </label>
      </div>
    </div>
    @if (moreOpen()) {
      <div class="more-filters" id="more-filters">
        <label>
          <span>{{ 'filters.with' | t }}</span>
          <input
            name="with-ingredients"
            type="search"
            [placeholder]="'filters.withPlaceholder' | t"
            [value]="store.withIngredients()"
            (input)="store.withIngredients.set(inputValue($event))"
          />
        </label>
        <label>
          <span>{{ 'filters.without' | t }}</span>
          <input
            name="without-ingredients"
            type="search"
            [placeholder]="'filters.withoutPlaceholder' | t"
            [value]="store.withoutIngredients()"
            (input)="store.withoutIngredients.set(inputValue($event))"
          />
        </label>
        <label>
          <span>{{ 'filters.time' | t }}</span>
          <span class="pick"
            ><select name="time-limit" (change)="setTimeLimit($event)">
              <option value="" [selected]="!store.timeLimit()">{{ 'filters.anyTime' | t }}</option>
              @for (limit of timeLimits; track limit) {
                <option [value]="limit" [selected]="store.timeLimit() === limit">
                  {{ 'filters.upTo' | t: { count: limit } }}
                </option>
              }
            </select></span
          >
        </label>
        <fieldset class="free-from">
          <legend>{{ 'filters.freeFrom' | t }}</legend>
          <div class="chips">
            @if (myAllergies.allergies().length) {
              <button type="button" class="chip mine" (click)="useMyAllergies()">
                {{ 'myAllergies.useInFilter' | t }}
              </button>
            }
            @for (id of allergenIds; track id) {
              <button
                type="button"
                class="chip"
                [class.on]="store.freeFrom().includes(id)"
                [attr.aria-pressed]="store.freeFrom().includes(id)"
                (click)="store.toggleFreeFrom(id)"
              >
                {{ i18n.label('allergens', id) }}
              </button>
            }
          </div>
          @if (store.freeFrom().length) {
            <p class="free-note">{{ 'filters.freeFromNote' | t }}</p>
          }
        </fieldset>
        @if (store.moreFiltersCount()) {
          <button type="button" class="clear-btn" (click)="store.clearMoreFilters()">
            {{ 'filters.clear' | t }}
          </button>
        }
      </div>
    }
  `,
  styles: `
    /* Favorites: All / Mine / From others. */
    /* One switch with three positions, so it doesn't look like the filters below. */
    .owner-chips {
      display: inline-flex;
      flex-wrap: wrap;
      gap: 2px;
      margin-top: 14px;
      padding: 3px;
      border: 1.5px solid var(--border);
      border-radius: 50px;
      background: var(--card);
    }
    .owner-chip {
      padding: 6px 14px;
      border: none;
      border-radius: 50px;
      background: transparent;
      color: var(--text-mid);
      font: inherit;
      font-size: 13px;
      font-weight: 500;
      cursor: pointer;

      &:hover:not(.active) {
        color: var(--text-dark);
      }
      &.active {
        background: var(--teal);
        color: #fff;
      }
      &:focus-visible {
        outline: 2px solid var(--teal);
        outline-offset: 1px;
      }
    }
    /* Wraps each select to draw its ▾: a thin "v" in the theme's colors, like on "More filters". */
    .pick {
      position: relative;
      display: inline-flex;
      align-self: flex-start;

      &::after {
        content: '';
        position: absolute;
        top: 50%;
        right: 13px;
        width: 6px;
        height: 6px;
        border-right: 2px solid var(--text-light);
        border-bottom: 2px solid var(--text-light);
        transform: translateY(-70%) rotate(45deg);
        pointer-events: none;
      }
    }
    .sort-row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      margin-top: 14px;
    }
    .filter-selects {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
    }
    select {
      /* As wide as the chosen option, with our own ▾ right after the text (the browser's own
         arrow sits at a different distance in each browser). */
      field-sizing: content;
      appearance: none;
      padding: 6px 30px 6px 12px;
      border: 1.5px solid var(--border);
      border-radius: 50px;
      outline: none;
      /* Same background as the search box above; the ▾ is drawn by .pick, in the theme's colors. */
      background: var(--card-soft);
      color: var(--text-mid);
      font: inherit;
      font-size: 13px;
      font-weight: 500;
      cursor: pointer;

      &:focus-visible {
        border-color: var(--teal);
      }
      /* A filter that is on: green, so you see at once that the list is filtered. */
      &.on {
        border-color: var(--teal);
        color: var(--teal-deep);
      }
    }
    /* Looks like the selects next to it: same border, shape and size, with a ▾. */
    .more-btn {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 6px 12px;
      border: 1.5px solid var(--border);
      border-radius: 50px;
      background: var(--card-soft);
      color: var(--text-mid);
      font: inherit;
      font-size: 13px;
      font-weight: 500;
      cursor: pointer;

      &:focus-visible {
        border-color: var(--teal);
        outline: none;
      }
      &.on {
        border-color: var(--teal);
        color: var(--teal-deep);
      }
    }
    /* Drawn like the arrow of the selects next to it. */
    .caret {
      width: 12px;
      height: 8px;
      margin-left: 2px;
      fill: none;
      stroke: currentColor;
      stroke-width: 1.8;
      stroke-linecap: round;
      stroke-linejoin: round;
      transition: transform 0.2s;

      &.open {
        transform: rotate(180deg);
      }
    }
    .badge {
      min-width: 18px;
      padding: 0 5px;
      border-radius: 9px;
      background: var(--teal);
      color: #fff;
      font-size: 11px;
      font-weight: 700;
      line-height: 18px;
      text-align: center;
    }
    .more-filters {
      display: flex;
      flex-wrap: wrap;
      align-items: flex-end;
      gap: 10px 14px;
      margin-top: 12px;
      padding: 12px 14px;
      border: 1.5px solid var(--border);
      border-radius: 16px;
      background: var(--card);

      label {
        display: flex;
        flex-direction: column;
        gap: 4px;
        color: var(--text-light);
        font-size: 11px;
        font-weight: 700;
        letter-spacing: 0.5px;
        text-transform: uppercase;
      }
      input {
        width: 190px;
        max-width: 100%;
        padding: 6px 12px;
        border: 1.5px solid var(--border);
        border-radius: 50px;
        outline: none;
        background: var(--card);
        color: var(--text-dark);
        font-size: 13px;

        &:focus-visible {
          border-color: var(--teal);
        }
      }
    }
    .free-from {
      flex-basis: 100%;
      min-width: 0;
      margin: 0;
      padding: 0;
      border: 0;

      legend {
        margin-bottom: 6px;
        padding: 0;
        color: var(--text-light);
        font-size: 11px;
        font-weight: 700;
        letter-spacing: 0.5px;
        text-transform: uppercase;
      }
    }
    .chips {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
    }
    .chip {
      padding: 4px 10px;
      border: 1.5px solid var(--border);
      border-radius: 50px;
      background: transparent;
      color: var(--text-mid);
      font-size: 12px;
      cursor: pointer;

      &.on {
        border-color: var(--magenta-deep);
        background: var(--magenta-pale);
        color: var(--magenta-deep);
        font-weight: 600;
        text-decoration: line-through;
      }
    }
    .chip.mine {
      border-style: dashed;
      border-color: var(--teal);
      color: var(--teal);
      font-weight: 600;
    }
    .free-note {
      margin: 8px 0 0;
      color: var(--text-light);
      font-size: 11px;
      line-height: 1.5;
    }
    .clear-btn {
      padding: 6px 10px;
      border: 0;
      background: none;
      color: var(--teal);
      font-size: 13px;
      font-weight: 700;
      cursor: pointer;
    }
    @media (max-width: 520px) {
      .more-filters label,
      .more-filters input {
        width: 100%;
      }
    }
    .sort-side {
      display: flex;
      align-items: center;
      gap: 10px;
    }
    /* Sort looks like the filters next to it. */
    .sort {
      display: inline-flex;
      align-items: center;
    }
    .recipe-count {
      color: var(--text-light);
      font-size: 13px;
    }
  `,
})
export class RecipeToolbar {
  protected readonly store = inject(RecipeStore);
  private readonly dialogs = inject(RecipeDialogs);
  protected readonly collections = inject(CollectionsService);
  protected readonly i18n = inject(I18nService);
  protected readonly categories = CATEGORIES;
  protected readonly diets = DIETS;
  protected readonly sortOptions = computed(() =>
    SORT_OPTIONS.filter((s) => !s.inspiredOnly || this.store.view() === 'inspired'),
  );
  protected readonly favoritesOf = [
    { id: 'all', labelKey: 'favorites.all' },
    { id: 'mine', labelKey: 'favorites.mine' },
    { id: 'others', labelKey: 'favorites.others' },
  ] as const;
  protected readonly timeLimits = TIME_LIMITS;
  protected readonly allergenIds = ALLERGEN_IDS;
  protected readonly myAllergies = inject(MyAllergiesService);

  protected useMyAllergies(): void {
    this.store.freeFrom.set([...this.myAllergies.allergies()]);
  }
  /** Opens by itself when filters are already in use (e.g. after leaving the page). */
  protected readonly moreOpen = signal(this.store.moreFiltersCount() > 0);

  constructor() {
    // The guide's "Filters & allergens" tile asks for "More filters" to open.
    effect(() => {
      if (this.store.openMoreFilters()) {
        this.moreOpen.set(true);
        this.store.openMoreFilters.set(false);
      }
    });
  }
  protected readonly count = computed(() => this.store.visible().length);
  protected readonly total = computed(() => this.store.inView().length);

  protected setCategory(event: Event): void {
    this.store.category.set(selectValue(event) as Category | 'all');
  }

  protected setDiet(event: Event): void {
    this.store.diet.set((selectValue(event) as DietId) || null);
  }

  protected setCollection(event: Event): void {
    this.store.collection.set(selectValue(event) || null);
  }

  /** Opens "More filters"; closing it also clears them, so the list is back to how it was. */
  protected toggleMore(): void {
    if (this.moreOpen()) this.store.clearMoreFilters();
    this.moreOpen.set(!this.moreOpen());
  }

  protected setTimeLimit(event: Event): void {
    this.store.timeLimit.set((Number(selectValue(event)) as TimeLimit) || null);
  }

  protected inputValue(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }

  protected setSort(event: Event): void {
    const sort = selectValue(event) as RecipeSort;
    if (sort !== 'random') {
      this.store.sort.set(sort);
      return;
    }
    // "Surprise me" opens a random recipe; the list keeps its order and the menu its choice.
    (event.target as HTMLSelectElement).value = this.store.sort();
    const recipe = this.store.surpriseRecipe();
    if (recipe) void this.dialogs.openDetail(recipe.id);
  }
}

function selectValue(event: Event): string {
  return (event.target as HTMLSelectElement).value;
}
