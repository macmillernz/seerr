import { getSettings } from '@server/lib/settings';
import { isOriginalLanguageAllowed } from '@server/utils/originalLanguage';

// Only the global Discover Language is used here. Per-user Discover Language
// overrides are deliberately ignored, as they would let a user lift the
// restriction for themselves.
export const isAllowedOriginalLanguage = (language?: string): boolean => {
  const { restrictOriginalLanguage, originalLanguage } = getSettings().main;

  return (
    !restrictOriginalLanguage ||
    isOriginalLanguageAllowed(language, originalLanguage)
  );
};

export const filterByOriginalLanguage = <T extends object>(results: T[]): T[] =>
  results.filter((result) =>
    isAllowedOriginalLanguage(
      (result as { original_language?: string }).original_language
    )
  );
