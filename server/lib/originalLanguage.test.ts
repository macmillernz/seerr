import {
  filterByOriginalLanguage,
  isAllowedOriginalLanguage,
} from '@server/lib/originalLanguage';
import { getSettings } from '@server/lib/settings';
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';

function configure(restrict: boolean, languages: string): void {
  const { main } = getSettings();
  main.restrictOriginalLanguage = restrict;
  main.originalLanguage = languages;
}

afterEach(() => configure(false, ''));

describe('isAllowedOriginalLanguage', () => {
  it('allows only the Discover Language values', () => {
    configure(true, 'en|ja');

    assert.strictEqual(isAllowedOriginalLanguage('en'), true);
    assert.strictEqual(isAllowedOriginalLanguage('ja'), true);
    assert.strictEqual(isAllowedOriginalLanguage('fr'), false);
  });

  it('allows a missing original language', () => {
    configure(true, 'en');

    assert.strictEqual(isAllowedOriginalLanguage(undefined), true);
    assert.strictEqual(isAllowedOriginalLanguage(''), true);
  });

  it('allows everything when Discover Language is not set', () => {
    for (const languages of ['', 'all']) {
      configure(true, languages);

      assert.strictEqual(isAllowedOriginalLanguage('fr'), true);
    }
  });

  it('allows everything when the restriction is disabled', () => {
    configure(false, 'en');

    assert.strictEqual(isAllowedOriginalLanguage('fr'), true);
  });
});

describe('filterByOriginalLanguage', () => {
  const results = [
    { id: 1, original_language: 'en' },
    { id: 2, original_language: 'fr' },
    { id: 3 },
  ];

  it('removes disallowed results and keeps those without a language', () => {
    configure(true, 'en');

    assert.deepStrictEqual(
      filterByOriginalLanguage(results).map((result) => result.id),
      [1, 3]
    );
  });

  it('keeps every result when the restriction is disabled', () => {
    configure(false, 'en');

    assert.deepStrictEqual(filterByOriginalLanguage(results), results);
  });
});
