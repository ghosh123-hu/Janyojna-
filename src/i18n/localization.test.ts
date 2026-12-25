import test from 'node:test';
import assert from 'node:assert/strict';
import { getTranslations, loadTranslations } from './translations';
import { readLanguage, saveLanguage } from './languagePreference';
import type { Language, Scheme } from '../types';
import { applyTranslationToScheme, extractTranslatableInput } from '../../server/services/schemeTranslator';

await Promise.all(['en', 'hi', 'mr'].map(lang => loadTranslations(lang as Language)));

for (const [from, to] of [
  ['en', 'hi'], ['en', 'mr'], ['hi', 'mr'],
  ['mr', 'hi'], ['hi', 'en'], ['mr', 'en'],
] as [Language, Language][]) {
  test(`${from} → ${to} persists and loads the selected bundle`, () => {
    const values = new Map<string, string>();
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { values.set(key, value); },
    };
    saveLanguage(storage, 'lang', from);
    saveLanguage(storage, 'lang', to);
    assert.equal(readLanguage(storage, 'lang'), to);
    assert.equal(getTranslations(readLanguage(storage, 'lang')).meta.languageName,
      getTranslations(to).meta.languageName);
    assert.deepEqual(Object.keys(getTranslations(to).enums.categories).sort(),
      Object.keys(getTranslations(from).enums.categories).sort());
  });
}

test('full input retains long content and translations preserve identifiers', () => {
  const scheme = {
    id: 'scheme-1', name: 'Scheme', shortName: 'S', description: 'x'.repeat(9000),
    documents: [{ id: 'doc-1', name: 'Card', category: 'Identity', required: true }],
    category: 'Healthcare', beneficiaryGroups: ['Women'], state: 'All India',
  } as unknown as Scheme;
  assert.equal((extractTranslatableInput(scheme, 'full').description as string).length, 9000);
  const translated = applyTranslationToScheme(scheme, {
    name: 'योजना', documents: [{ id: 'doc-1', name: 'कार्ड', category: 'ओळख', howToObtain: '' }],
  }, 'mr');
  assert.equal(translated.id, scheme.id);
  assert.equal(translated.category, scheme.category);
  assert.equal(translated.documents[0].id, 'doc-1');
  assert.equal(translated.documents[0].required, true);
});
