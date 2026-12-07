import {
  AllergenId,
  Category,
  Difficulty,
  Ingredient,
  ManualDietId,
  RecipeImage,
} from './recipe.model';

/** The values edited in the recipe form. */
export interface RecipeFormValue {
  name: string;
  category: Category | '';
  diets: Record<ManualDietId, boolean>;
  allergens: Record<AllergenId, boolean>;
  difficulty: Difficulty;
  prepTime: number | null;
  cookTime: number | null;
  servings: number | null;
  ingredients: Ingredient[];
  steps: string[];
  source: string;
  pairing: string;
  /** A short intro shown at the top of the recipe and on its card. */
  description: string;
  /** The AI's text for the description, when the AI filled it in (not shown in the form). */
  aiDescription: string;
  /** The AI's "goes well with" lines and tip, when the AI filled them in (not shown in the form). */
  aiExtras: string;
  aiTip: string;
  /** "Goes well with", one per line. */
  extras: string;
  tip: string;
  /** Any YouTube link form; saved as a standard watch link. */
  videoUrl: string;
  notes: string;
}

/** A photo in the form: either already uploaded (`image`) or just picked (`file`). */
export interface FormPhoto {
  /** Object URL or download URL, for the preview. */
  previewUrl: string;
  image?: RecipeImage;
  file?: Blob;
  /** Cut out of a printed page by the notebook transcription. */
  fromPrint?: boolean;
}
