import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { loadTranslations } from './i18n/translations';
import { readLanguage } from './i18n/languagePreference';

// Tell the API which language to answer in. Read per request so a switch applies at once.
const nativeFetch = window.fetch.bind(window);
window.fetch = (input, init) => {
  if (typeof input !== 'string' || !input.startsWith('/api/')) return nativeFetch(input, init);
  const headers = new Headers(init?.headers);
  headers.set('X-App-Language', readLanguage(localStorage, 'schemesaathi_lang'));
  return nativeFetch(input, { ...init, headers });
};

async function start() {
  const language = readLanguage(localStorage, 'schemesaathi_lang');
  await loadTranslations(language);
  createRoot(document.getElementById('root')!).render(<App />);
}
void start();
