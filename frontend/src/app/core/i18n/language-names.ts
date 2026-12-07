/** The app's languages in English, for telling the AI which language to write in. */
export const LANGUAGE_NAMES: Record<string, string> = {
  en: 'English',
  ro: 'Romanian',
  es: 'Spanish',
  fr: 'French',
  it: 'Italian',
  de: 'German',
};

/**
 * Asks the AI for clean text: without it, it copies the cook's typing (Romanian without ă, ș, ț)
 * and leaves typos in.
 */
export const WRITE_CORRECTLY = `Write correct, natural text: proper spelling and grammar, with all the diacritics
and accents of the language (in Romanian always ă, â, î, ș, ț), even when the recipe itself is typed without them.
Re-read every word for typos before answering.`;
