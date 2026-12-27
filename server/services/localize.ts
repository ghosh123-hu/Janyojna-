import type { RequestHandler } from 'express';
import type { Language, Scheme } from '../../src/types.ts';
import { getTranslations } from '../../src/i18n/translations.ts';
import messages from '../i18n/messages.json' with { type: 'json' };

type Target = Exclude<Language, 'en'>;
const catalog = messages as unknown as Record<string, [string, string]>;

const MONTHS: Record<Target, string[]> = {
  hi: ['जनवरी', 'फ़रवरी', 'मार्च', 'अप्रैल', 'मई', 'जून', 'जुलाई', 'अगस्त', 'सितंबर', 'अक्टूबर', 'नवंबर', 'दिसंबर'],
  mr: ['जानेवारी', 'फेब्रुवारी', 'मार्च', 'एप्रिल', 'मे', 'जून', 'जुलै', 'ऑगस्ट', 'सप्टेंबर', 'ऑक्टोबर', 'नोव्हेंबर', 'डिसेंबर'],
};

/** "25 Dec 2026" → localized month name; anything else is returned unchanged. */
export function localizeDate(value: string, lang: Target): string {
  return value.replace(/\b(\d{1,2}) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/g, (_, day, month) =>
    `${day} ${MONTHS[lang]['JanFebMarAprMayJunJulAugSepOctNovDec'.indexOf(month) / 3]}`);
}

const enumCache = new Map<Target, Map<string, string>>();
function enumLookup(lang: Target): Map<string, string> {
  let map = enumCache.get(lang);
  if (!map) {
    const { enums } = getTranslations(lang);
    map = new Map(Object.entries({
      ...enums.applicationModes, ...enums.levels, ...enums.groups, ...enums.categories, ...enums.states,
    }));
    enumCache.set(lang, map);
  }
  return map;
}

/** Exact fixed phrase, enum value or known template; unknown text is left as it is. */
export function localizePhrase(text: string, lang: Target): string {
  const hi = lang === 'hi';
  const exact = catalog[text]?.[hi ? 0 : 1] ?? enumLookup(lang).get(text);
  if (exact) return exact;

  let m: RegExpMatchArray | null;
  if ((m = text.match(/^(.+) Government Scheme$/))) {
    if (m[1] === 'Central') return hi ? 'केंद्र सरकार की योजना' : 'केंद्र सरकारची योजना';
    const state = enumLookup(lang).get(m[1]);
    if (state) return hi ? `${state} सरकार की योजना` : `${state} शासनाची योजना`;
  }
  if ((m = text.match(/^Age: (\d+(?:–\d+|\+)) yrs$/))) return `${hi ? 'आयु' : 'वय'}: ${m[1]} ${hi ? 'वर्ष' : 'वर्षे'}`;
  if ((m = text.match(/^Income ≤ (.+)$/))) return `${hi ? 'आय' : 'उत्पन्न'} ≤ ${m[1]}`;
  if (text.includes(' / ')) {
    const parts = text.split(' / ');
    if (parts.every(part => catalog[part])) return parts.map(part => localizePhrase(part, lang)).join(' / ');
  }
  return text;
}

/** MyScheme lists are comma-joined, and one known label itself contains commas. */
function localizeList(value: string, lang: Target): string {
  return value.split(',').map(part => localizePhrase(part.trim(), lang)).join(', ');
}

/** Localizes the dataset's repeated phrases without any API call. IDs, URLs and filter keys stay as they are. */
export function localizeSchemeStatic(scheme: Scheme, lang: Target): Scheme {
  const t = <T extends string | null | undefined>(value: T) => (value ? localizePhrase(value, lang) as T : value);
  return {
    ...scheme,
    schemeType: t(scheme.schemeType),
    rawCategory: scheme.rawCategory ? localizeList(scheme.rawCategory, lang) : scheme.rawCategory,
    beneficiaryTypeRaw: scheme.beneficiaryTypeRaw
      ? localizeList(scheme.beneficiaryTypeRaw, lang) : scheme.beneficiaryTypeRaw,
    applicationMode: t(scheme.applicationMode),
    deadline: t(scheme.deadline),
    importantConditions: t(scheme.importantConditions),
    educationRequirementText: t(scheme.educationRequirementText),
    verificationNote: t(scheme.verificationNote),
    verifiedDate: scheme.verifiedDate ? localizeDate(scheme.verifiedDate, lang) : scheme.verifiedDate,
    tags: scheme.tags?.map(tag => localizePhrase(tag, lang)),
    criteriaHighlights: scheme.criteriaHighlights?.map(item => localizePhrase(item, lang)),
    benefitCards: scheme.benefitCards?.map(card => ({ ...card, label: t(card.label) })),
    documents: scheme.documents?.map(doc => ({
      ...doc, name: t(doc.name), category: t(doc.category), howToObtain: t(doc.howToObtain),
    })),
  };
}

const DYNAMIC: [RegExp, (m: RegExpMatchArray, hi: boolean) => string][] = [
  [/^Too many OTP requests\. Please wait (\d+) seconds before trying again\.$/, (m, hi) => hi
    ? `बहुत अधिक OTP अनुरोध। कृपया ${m[1]} सेकंड बाद फिर से प्रयास करें।`
    : `खूप जास्त OTP विनंत्या. कृपया ${m[1]} सेकंदांनी पुन्हा प्रयत्न करा.`],
  [/^Please wait (\d+) seconds before requesting a new OTP\.$/, (m, hi) => hi
    ? `नया OTP माँगने से पहले ${m[1]} सेकंड प्रतीक्षा करें।`
    : `नवीन OTP मागण्यापूर्वी ${m[1]} सेकंद थांबा.`],
  [/^Please enter the valid 6-digit OTP \((\d+) attempts? remaining\)\.$/, (m, hi) => hi
    ? `कृपया सही 6 अंकों का OTP दर्ज करें (${m[1]} प्रयास शेष)।`
    : `कृपया योग्य 6 अंकी OTP लिहा (${m[1]} प्रयत्न शिल्लक).`],
  [/^Invalid OTP\. (\d+) attempts? remaining\.$/, (m, hi) => hi
    ? `गलत OTP। ${m[1]} प्रयास शेष।` : `चुकीचा OTP. ${m[1]} प्रयत्न शिल्लक.`],
  [/^Supabase is not configured yet\. Please add (.+) under Settings -> Secrets\.$/, (m, hi) => hi
    ? `Supabase अभी सेट नहीं है। कृपया Settings -> Secrets में ${m[1].replaceAll(' and ', ' और ')} जोड़ें।`
    : `Supabase अजून सेट केलेले नाही. कृपया Settings -> Secrets मध्ये ${m[1].replaceAll(' and ', ' आणि ')} जोडा.`],
  [/^Supabase environment variables missing \((.+)\)\. Serving local dataset snapshot\.$/, (m, hi) => hi
    ? `Supabase के वेरिएबल नहीं मिले (${m[1]})। स्थानीय डेटासेट दिखाया जा रहा है।`
    : `Supabase चे व्हेरिएबल सापडले नाहीत (${m[1]}). स्थानिक डेटासेट दाखवला जात आहे.`],
  [/^Supabase query error \((.+?)\): (.+)$/, (m, hi) => hi
    ? `Supabase क्वेरी त्रुटि (${m[1]}): ${m[2]}` : `Supabase क्वेरी त्रुटी (${m[1]}): ${m[2]}`],
];

/** Translates a message the server wrote. Unknown text (e.g. from a third party) gets a localized generic line. */
export function localizeMessage(text: string, lang: Target): string {
  const known = localizePhrase(text, lang);
  if (known !== text) return known;
  for (const [pattern, render] of DYNAMIC) {
    const match = text.match(pattern);
    if (match) return render(match, lang === 'hi');
  }
  if (/[\u0900-\u097F]/.test(text)) return text;
  return `${lang === 'hi' ? 'त्रुटि का विवरण' : 'त्रुटीचा तपशील'}: ${text}`;
}

const MESSAGE_KEYS = new Set(['error', 'message', 'supabaseNotice', 'errors', 'rejected']);
const DATE_KEYS = new Set(['snapshotDate', 'verifiedDate']);

export function localizePayload(value: unknown, lang: Target, key = ''): unknown {
  if (typeof value === 'string') {
    if (MESSAGE_KEYS.has(key)) return localizeMessage(value, lang);
    if (DATE_KEYS.has(key)) return localizeDate(value, lang);
    return value;
  }
  if (Array.isArray(value)) return value.map(item => localizePayload(item, lang, key));
  if (!value || typeof value !== 'object' || value instanceof Date) return value;
  return Object.fromEntries(Object.entries(value).map(([childKey, child]) => [
    childKey,
    // Activity rows are stored in English; only their fixed description is translated.
    key === 'activities' && childKey === 'description' && typeof child === 'string'
      ? localizePhrase(child, lang)
      : localizePayload(child, lang, childKey),
  ]));
}

export function requestLanguage(value: unknown): Language {
  return value === 'hi' || value === 'mr' ? value : 'en';
}

export const localizeResponses: RequestHandler = (req, res, next) => {
  const lang = requestLanguage(req.get('x-app-language'));
  if (lang !== 'en') {
    const json = res.json.bind(res);
    res.json = body => json(localizePayload(body, lang));
  }
  next();
};
