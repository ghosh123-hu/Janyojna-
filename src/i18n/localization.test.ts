import test from 'node:test';
import assert from 'node:assert/strict';
import { getTranslations, loadTranslations } from './translations';
import { readLanguage, saveLanguage } from './languagePreference';
import type { Language, Scheme } from '../types';
import { applyTranslationToScheme, extractTranslatableInput } from '../../server/services/schemeTranslator';
import { localizeMessage, localizePayload, localizeSchemeStatic } from '../../server/services/localize';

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

test('fixed dataset phrases and server messages localize without changing keys', () => {
  for (const lang of ['hi', 'mr'] as const) {
    const scheme = {
      id: 'scheme-1', state: 'Goa', category: 'Healthcare', schemeType: 'Goa Government Scheme',
      deadline: 'Refer to official notification', criteriaHighlights: ['Age: 18–45 yrs', 'SC / ST'],
      documents: [{ id: 'doc-1', name: 'Aadhaar Card', category: 'Identity Proof', howToObtain: '', required: true }],
    } as unknown as Scheme;
    const local = localizeSchemeStatic(scheme, lang);
    assert.equal(local.id, scheme.id);
    assert.equal(local.state, 'Goa');
    assert.equal(local.category, 'Healthcare');
    assert.equal(local.documents[0].id, 'doc-1');
    assert.doesNotMatch([local.schemeType, local.deadline, local.documents[0].category,
      ...local.criteriaHighlights].join(' '), /Government|Refer|Age:|Proof/);
    assert.match(localizeMessage('Invalid OTP. 2 attempts remaining.', lang), /[\u0900-\u097F]/);
    const body = localizePayload({ id: 'x', error: 'Scheme not found.' }, lang) as { id: string; error: string };
    assert.equal(body.id, 'x');
    assert.match(body.error, /योजना/);
  }
});
