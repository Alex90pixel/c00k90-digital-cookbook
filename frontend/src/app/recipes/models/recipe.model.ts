export type Category =
  'Breakfast' | 'Mains' | 'Soups' | 'Salads' | 'Baking' | 'Desserts' | 'Drinks' | 'Other';

export type Difficulty = 'Easy' | 'Medium' | 'Hard';

/** Diet labels the author picks in the form. */
export type ManualDietId = 'vegetarian' | 'vegan' | 'gluten-free' | 'dairy-free' | 'kid-friendly';
/** Diet labels the app adds by itself (from total time and the nutrition estimate). */
export type AutoDietId = 'quick' | 'high-protein' | 'low-carb' | 'low-fat' | 'keto' | 'low-calorie';
export type DietId = ManualDietId | AutoDietId;

/** The 14 allergens that EU food labels must declare (Regulation 1169/2011, Annex II). */
export type AllergenId =
  | 'gluten'
  | 'crustaceans'
  | 'eggs'
  | 'fish'
  | 'peanuts'
  | 'soy'
  | 'milk'
  | 'nuts'
  | 'celery'
  | 'mustard'
  | 'sesame'
  | 'sulphites'
  | 'lupin'
  | 'molluscs';

export interface Ingredient {
  qty: string;
  unit: string;
  name: string;
}

export interface RecipeImage {
  url: string;
  path: string;
  thumbUrl?: string;
  thumbPath?: string;
  /** Cut out of a printed page (magazine, book) by the notebook transcription. */
  fromPrint?: boolean;
}

/**
 * A document in the Firestore `recipes` collection.
 *
 * Documents created by the first version of the app are still in use, so field names and types
 * must stay compatible. Most fields are optional because older documents may not have them.
 */
export interface RecipeData {
  name: string;
  category: string;
  userId: string;
  /** Milliseconds since epoch. */
  createdAt: number;
  description?: string;
  /** The description as the AI wrote it; while it equals `description`, it's labelled "written by AI". */
  aiDescription?: string;
  difficulty?: Difficulty;
  prepTime?: number;
  cookTime?: number;
  servings?: number;
  imageEmoji?: string;
  ingredients?: Ingredient[];
  steps?: string[];
  tags?: string[];
  diets?: string[];
  /** Allergens declared by the author (`AllergenId`s). */
  allergens?: string[];
  source?: string;
  notes?: string;
  pairing?: string;
  /** Things that go well with the recipe, e.g. "corn, for sweetness". */
  extras?: string[];
  /** The "goes well with" lines as the AI wrote them (one per line); labelled while unchanged. */
  aiExtras?: string;
  /** The example recipe a new cookbook starts with (shows an "Example" label). */
  example?: boolean;
  /** Which version of the example recipe it is (2 = the photo with blueberries). */
  exampleVersion?: number;
  /** One cook's tip. */
  tip?: string;
  /** The tip as the AI wrote it; labelled "written by AI" while it equals `tip`. */
  aiTip?: string;
  /** The author's YouTube video of the recipe, as `https://www.youtube.com/watch?v=…`. */
  videoUrl?: string;
  images?: RecipeImage[];
  /** Cover photo, kept in sync with `images[0]` for older readers. */
  imageUrl?: string;
  imagePath?: string;
  thumbUrl?: string;
  /** Legacy inline photo (`data:image/...`) from the very first versions of the app. */
  imageData?: string;
  favorite?: boolean;
  shared?: boolean;
  hiddenByModerator?: boolean;
  /**
   * How many other cooks saved this recipe to their Favorites (the author's own save doesn't
   * count). Kept up to date by the `countSaves`
   * Cloud Function; the app never writes it (the security rules refuse it).
   */
  saveCount?: number;
}

export interface Recipe extends RecipeData {
  id: string;
}

export type RecipeView = 'all' | 'favorites' | 'inspired';
export type RecipeSort =
  | 'recent'
  | 'alpha'
  | 'alpha-desc'
  | 'time'
  | 'time-desc'
  | 'easy'
  | 'ingredients'
  | 'calories'
  | 'protein'
  | 'cooked-recent'
  | 'cooked-most'
  | 'popular'
  | 'random';
