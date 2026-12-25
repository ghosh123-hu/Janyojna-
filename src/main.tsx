import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { loadTranslations } from './i18n/translations';
import { readLanguage } from './i18n/languagePreference';

async function start() {
  const language = readLanguage(localStorage, 'schemesaathi_lang');
  await loadTranslations(language);
  createRoot(document.getElementById('root')!).render(<App />);
}
void start();
