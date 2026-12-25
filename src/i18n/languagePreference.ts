import type { Language } from '../types';

export const LANGUAGE_OPTIONS = [
  { value: 'en', label: 'English' },
  { value: 'hi', label: 'हिन्दी' },
  { value: 'mr', label: 'मराठी' },
] as const;

export function readLanguage(storage: Pick<Storage, 'getItem'>, key: string): Language {
  try {
    const value = storage.getItem(key);
    if (value === 'en' || value === 'hi' || value === 'mr') return value;
  } catch {}
  return 'en';
}

export function saveLanguage(storage: Pick<Storage, 'setItem'>, key: string, language: Language) {
  try { storage.setItem(key, language); } catch {}
}
