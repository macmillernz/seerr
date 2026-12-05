/**
 * Checks a title's original language against a Discover Language setting
 * value: a "|" separated list of language codes, where empty or "all" means
 * any language. Shared by the server and the frontend.
 */
export const isOriginalLanguageAllowed = (
  language: string | undefined,
  allowedLanguages: string | undefined
): boolean =>
  !language ||
  !allowedLanguages ||
  allowedLanguages === 'all' ||
  allowedLanguages.split('|').includes(language);
