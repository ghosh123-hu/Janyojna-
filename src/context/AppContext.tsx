import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityItem,
  AllSchemesQuery,
  AuthSession,
  BeneficiaryGroup,
  ChatMessage,
  CitizenProfile,
  DatasetMeta,
  EligibilityHistoryItem,
  Language,
  NotificationItem,
  RoutePage,
  RouteState,
  Scheme,
  ThemeMode,
  UrlVerificationStatus,
} from '../types';
import { INITIAL_NOTIFICATIONS } from '../data/schemes';
import { getTranslations, loadTranslations, TranslationBundle } from '../i18n/translations';
import { readLanguage, saveLanguage } from '../i18n/languagePreference';
import { normalizeEligibilityStatus } from '../utils/eligibility';
import { buildHash, parseHashRoute } from '../utils/directoryQuery';

const UI_PREF_KEYS = {
  theme: 'janyojna_theme',
  lang: 'janyojna_lang',
  profile: 'janyojna_local_profile',
  saved: 'janyojna_local_saved',
  docs: 'janyojna_local_docs',
  history: 'janyojna_local_history',
};

const AUTH_STORAGE_KEY = 'janyojna_auth_session_v1';

interface StoredAuthSession {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: number | null;
  user: { id: string; email: string; name: string; role: 'citizen' | 'admin' };
}

function readStoredAuthSession(): StoredAuthSession | null {
  try {
    const raw = localStorage.getItem(AUTH_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredAuthSession>;
    if (
      typeof parsed.accessToken !== 'string' ||
      !parsed.accessToken ||
      !parsed.user ||
      typeof parsed.user.id !== 'string' ||
      typeof parsed.user.email !== 'string' ||
      (parsed.user.role !== 'citizen' && parsed.user.role !== 'admin')
    ) {
      return null;
    }
    return {
      accessToken: parsed.accessToken,
      refreshToken: typeof parsed.refreshToken === 'string' ? parsed.refreshToken : null,
      expiresAt: typeof parsed.expiresAt === 'number' ? parsed.expiresAt : null,
      user: {
        id: parsed.user.id,
        email: parsed.user.email,
        name: typeof parsed.user.name === 'string' ? parsed.user.name : parsed.user.email.split('@')[0],
        role: parsed.user.role,
      },
    };
  } catch {
    return null;
  }
}

function writeStoredAuthSession(session: StoredAuthSession): void {
  try {
    localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(session));
  } catch {
    // Storage may be unavailable in private browsing; in-memory session still works.
  }
}

function clearStoredAuthSession(): void {
  try {
    localStorage.removeItem(AUTH_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

const EMPTY_PROFILE: CitizenProfile = {
  name: '',
  age: null,
  gender: 'Prefer not to say',
  state: 'Maharashtra',
  district: '',
  areaType: 'Urban',
  occupation: '',
  annualIncome: null,
  incomeCategory: '',
  socialCategory: 'Prefer not to say',
  ewsHolder: false,
  hasDisability: false,
  disabilityPercentage: null,
  highestEducation: '',
  currentEducation: '',
  interestedCategories: [],
  interestedGroups: [],
  notes: '',
  savedOnDevice: false,
  hasCategoryCertificate: false,
  hasLandholdingRecord: false,
  hasBusinessPlan: false,
};

const GUEST_SESSION: AuthSession = {
  role: 'guest',
  name: 'Guest Citizen',
  email: '',
  location: 'India',
  initials: 'GC',
};

function deriveInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return (name.trim().slice(0, 2) || 'GC').toUpperCase();
}

export interface AuthResult {
  ok: boolean;
  error?: string;
  code?: string;
  message?: string;
  otpRequired?: boolean;
  challengeId?: string;
  purpose?: 'signup' | 'login' | 'reset';
  maskedEmail?: string;
  expiresInSeconds?: number;
  resendCooldownSeconds?: number;
  retryAfterSeconds?: number;
  role?: 'citizen' | 'admin';
}

interface CsvImportResult {
  ok: boolean;
  imported?: number;
  failed?: number;
  errors?: string[];
  error?: string;
}

interface AppContextValue {
  route: RouteState;
  navigate: (
    page: RoutePage,
    opts?: { schemeId?: string; tab?: string; section?: string; query?: AllSchemesQuery; scrollTop?: boolean },
  ) => void;
  theme: ThemeMode;
  setTheme: (mode: ThemeMode, showToast?: boolean) => void;
  toggleTheme: () => void;
  themeToast: string | null;
  dismissThemeToast: () => void;
  showNotice: (text: string) => void;
  language: Language;
  setLanguage: (lang: Language) => void;
  t: TranslationBundle;
  fontScale: number;
  adjustFontScale: (delta: number) => void;
  profile: CitizenProfile;
  updateProfile: (next: CitizenProfile) => void;
  schemes: Scheme[];
  schemesLoading: boolean;
  schemesError: string | null;
  datasetMeta: DatasetMeta | null;
  geminiConfigured: boolean;
  smtpConfigured: boolean;
  supabaseConfigured: boolean;
  supabaseMissingVars: string[];
  supabaseConnected: boolean;
  supabaseTableExists: boolean;
  supabaseProjectRef: string | null;
  supabaseSchemesCount: number | null;
  supabaseVerifiedCount: number | null;
  supabaseErrorCode: string | null;
  supabaseNotice: string | null;
  dataSource: 'supabase' | 'local-fallback' | 'none';
  refreshSchemes: () => Promise<void>;
  refreshSupabaseStatus: () => Promise<void>;
  fetchSchemeById: (id: string, opts?: { tier?: 'summary' | 'full'; lang?: Language }) => Promise<Scheme | null>;
  addScheme: (scheme: {
    name: string;
    category: Scheme['category'];
    officialPortalUrl: string;
    officialUrl?: string;
    applicationUrl?: string;
    guidelineUrl?: string;
    department?: string;
    ministry?: string;
    state?: string;
    description?: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  updateSchemeLinks: (
    id: string,
    payload: {
      officialUrl?: string | null;
      applicationUrl?: string | null;
      guidelineUrl?: string | null;
      verificationStatus?: 'Verified' | 'Pending';
      officialUrlStatus?: UrlVerificationStatus;
      applicationUrlStatus?: UrlVerificationStatus;
      verificationNote?: string | null;
    },
  ) => Promise<{ ok: boolean; error?: string }>;
  toggleSchemeActive: (id: string) => Promise<void>;
  toggleSchemeVerified: (id: string) => Promise<void>;
  deleteScheme: (id: string) => Promise<void>;
  importSchemesCsv: (file: File) => Promise<CsvImportResult>;
  savedSchemeIds: string[];
  toggleSaveScheme: (id: string) => void;
  docReadyMap: Record<string, boolean>;
  toggleDocReady: (docId: string, docName?: string) => void;
  getSchemeDocStats: (schemeId: string) => { ready: number; total: number; pct: number };
  notifications: NotificationItem[];
  unreadCount: number;
  markAllNotificationsRead: () => void;
  activities: ActivityItem[];
  eligibilityHistory: EligibilityHistoryItem[];
  recordEligibilityCheck: (scheme: Scheme, status: EligibilityHistoryItem['status'], matchedCount: number, totalRules: number) => void;
  authSession: AuthSession;
  authInitialized: boolean;
  accessToken: string | null;
  loginWithPassword: (email: string, password: string) => Promise<AuthResult>;
  registerCitizen: (name: string, email: string, password: string) => Promise<AuthResult>;
  verifyOtpChallenge: (params: {
    challengeId: string;
    email: string;
    otp: string;
    purpose: 'signup' | 'login';
  }) => Promise<AuthResult>;
  resendOtpChallenge: (params: {
    challengeId: string;
    email: string;
    purpose: 'signup' | 'login';
  }) => Promise<AuthResult>;
  requestPasswordReset: (email: string) => Promise<AuthResult>;
  resetPasswordWithOtp: (params: {
    challengeId: string;
    email: string;
    otp: string;
    newPassword: string;
  }) => Promise<AuthResult>;
  logout: () => void;
  chatOpen: boolean;
  setChatOpen: React.Dispatch<React.SetStateAction<boolean>>;
  chatMessages: ChatMessage[];
  setChatMessages: React.Dispatch<React.SetStateAction<ChatMessage[]>>;
  chatSessionId: string;
  setChatSessionId: React.Dispatch<React.SetStateAction<string>>;
  clearChat: () => void;
  globalCategoryFilter: string;
  setGlobalCategoryFilter: (cat: string) => void;
  globalGroupFilter: BeneficiaryGroup | '';
  setGlobalGroupFilter: (group: BeneficiaryGroup | '') => void;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [route, setRoute] = useState<RouteState>(() => parseHashRoute());
  const [theme, setThemeState] = useState<ThemeMode>(() => {
    try {
      return localStorage.getItem(UI_PREF_KEYS.theme) === 'dark' ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  });
  const [themeToast, setThemeToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const schemeCacheRef = useRef<Map<string, { tier: 'summary' | 'full'; scheme: Scheme }>>(new Map());
  const schemeRequestsRef = useRef(new Map<string, Promise<Scheme | null>>());
  const schemeRequestRef = useRef(0);
  const schemeListsRef = useRef(new Map<Language, Scheme[]>());
  const languageRequestRef = useRef(0);
  const translationNoticeShownRef = useRef<Set<Language>>(new Set());

  const [language, setLanguageState] = useState<Language>(() => {
    try {
      return readLanguage(localStorage, UI_PREF_KEYS.lang);
    } catch {}
    return 'en';
  });
  const prevLangRef = useRef<Language>(language);

  const [fontScale, setFontScale] = useState<number>(100);
  const [geminiConfigured, setGeminiConfigured] = useState<boolean>(true);
  const [smtpConfigured, setSmtpConfigured] = useState<boolean>(true);
  const [supabaseConfigured, setSupabaseConfigured] = useState<boolean>(false);
  const [supabaseMissingVars, setSupabaseMissingVars] = useState<string[]>([]);
  const [supabaseConnected, setSupabaseConnected] = useState<boolean>(false);
  const [supabaseTableExists, setSupabaseTableExists] = useState<boolean>(false);
  const [supabaseProjectRef, setSupabaseProjectRef] = useState<string | null>(null);
  const [supabaseSchemesCount, setSupabaseSchemesCount] = useState<number | null>(null);
  const [supabaseVerifiedCount, setSupabaseVerifiedCount] = useState<number | null>(null);
  const [supabaseErrorCode, setSupabaseErrorCode] = useState<string | null>(null);
  const [supabaseNotice, setSupabaseNotice] = useState<string | null>(null);
  const [dataSource, setDataSource] = useState<'supabase' | 'local-fallback' | 'none'>('local-fallback');

  const t = useMemo(() => getTranslations(language), [language]);

  const [authInitialized, setAuthInitialized] = useState<boolean>(false);
  const [accessToken, setAccessToken] = useState<string | null>(() => readStoredAuthSession()?.accessToken ?? null);
  const [authSession, setAuthSession] = useState<AuthSession>(() => {
    const stored = readStoredAuthSession();
    if (!stored) return GUEST_SESSION;
    return {
      role: stored.user.role,
      name: stored.user.name,
      email: stored.user.email,
      location: 'India',
      initials: deriveInitials(stored.user.name),
    };
  });
  const [profile, setProfile] = useState<CitizenProfile>(() => {
    try {
      const saved = localStorage.getItem(UI_PREF_KEYS.profile);
      if (saved) return { ...EMPTY_PROFILE, ...(JSON.parse(saved) as Partial<CitizenProfile>) };
    } catch {}
    return EMPTY_PROFILE;
  });
  const [schemes, setSchemes] = useState<Scheme[]>([]);
  const [schemesLoading, setSchemesLoading] = useState<boolean>(true);
  const [schemesError, setSchemesError] = useState<string | null>(null);
  const [datasetMeta, setDatasetMeta] = useState<DatasetMeta | null>(null);

  const [savedSchemeIds, setSavedSchemeIds] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem(UI_PREF_KEYS.saved);
      if (saved) return JSON.parse(saved) as string[];
    } catch {}
    return [];
  });
  const [docReadyMap, setDocReadyMap] = useState<Record<string, boolean>>(() => {
    try {
      const saved = localStorage.getItem(UI_PREF_KEYS.docs);
      if (saved) return JSON.parse(saved) as Record<string, boolean>;
    } catch {}
    return {};
  });
  const [notifications, setNotifications] = useState<NotificationItem[]>(INITIAL_NOTIFICATIONS);
  const [activities, setActivities] = useState<ActivityItem[]>([]);
  const [eligibilityHistory, setEligibilityHistory] = useState<EligibilityHistoryItem[]>(() => {
    try {
      const saved = localStorage.getItem(UI_PREF_KEYS.history);
      if (saved) return JSON.parse(saved) as EligibilityHistoryItem[];
    } catch {}
    return [];
  });

  const [chatOpen, setChatOpen] = useState(false);
  const [chatSessionId, setChatSessionId] = useState<string>('');
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>(() => [
    {
      id: 'welcome',
      role: 'assistant',
      text: getTranslations(language).assistant.greeting,
      timestamp: language === 'hi' ? 'अभी' : language === 'mr' ? 'आताच' : 'Just now',
    },
  ]);
  const [globalCategoryFilter, setGlobalCategoryFilter] = useState('');
  const [globalGroupFilter, setGlobalGroupFilter] = useState<BeneficiaryGroup | ''>('');

  const showToast = useCallback((text: string) => {
    setThemeToast(text);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setThemeToast(null), 3200);
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', theme === 'dark');
    try {
      localStorage.setItem(UI_PREF_KEYS.theme, theme);
    } catch {}
  }, [theme]);

  useEffect(() => {
    document.documentElement.style.fontSize = `${fontScale}%`;
  }, [fontScale]);

  useEffect(() => {
    const bundle = getTranslations(language);
    document.documentElement.lang = language;
    document.title = bundle.meta.pageTitle;
    const descEl = document.querySelector('meta[name="description"]');
    if (descEl) descEl.setAttribute('content', bundle.footer.about);
    const ogTitleEl = document.querySelector('meta[property="og:title"]');
    if (ogTitleEl) ogTitleEl.setAttribute('content', bundle.meta.pageTitle);
    const ogDescEl = document.querySelector('meta[property="og:description"]');
    if (ogDescEl) ogDescEl.setAttribute('content', bundle.footer.about);
    const nowLabel = language === 'hi' ? 'अभी' : language === 'mr' ? 'आताच' : 'Just now';
    setChatMessages((prev) =>
      prev.map((m) =>
        m.id === 'welcome' || m.id.startsWith('welcome-')
          ? { ...m, text: bundle.assistant.greeting, timestamp: nowLabel }
          : m,
      ),
    );
  }, [language]);

  useEffect(() => {
    const onHashChange = () => {
      const next = parseHashRoute();
      setRoute(next);
      if (next.section) {
        window.setTimeout(() => {
          document.getElementById(next.section!)?.scrollIntoView({ behavior: 'smooth' });
        }, 60);
      }
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const authHeaders = useCallback(
    (tokenOverride?: string | null): HeadersInit => {
      const token = tokenOverride ?? accessToken;
      return token
        ? { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }
        : { 'Content-Type': 'application/json' };
    },
    [accessToken],
  );

  const refreshSupabaseStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/health/supabase');
      const report = (await res.json().catch(() => ({}))) as {
        connected?: boolean;
        reachable?: boolean;
        tableExists?: boolean;
        schemesCount?: number | null;
        verifiedCount?: number | null;
        projectRef?: string | null;
        missingVars?: string[];
        errorCode?: string | null;
        error?: string | null;
      };
      setSupabaseConnected(Boolean(report.connected));
      setSupabaseTableExists(Boolean(report.tableExists));
      setSupabaseProjectRef(report.projectRef ?? null);
      setSupabaseSchemesCount(typeof report.schemesCount === 'number' ? report.schemesCount : null);
      setSupabaseVerifiedCount(typeof report.verifiedCount === 'number' ? report.verifiedCount : null);
      setSupabaseErrorCode(report.errorCode ?? null);
      if (report.error) {
        setSupabaseNotice(report.error);
      } else if (report.connected) {
        setSupabaseNotice(null);
      }
      if (Array.isArray(report.missingVars) && report.missingVars.length > 0) {
        setSupabaseMissingVars(report.missingVars);
      }
    } catch {
      setSupabaseConnected(false);
      setSupabaseErrorCode('NETWORK_ERROR');
    }
  }, []);

  const refreshSchemes = useCallback(
    async (tokenOverride?: string | null, roleOverride?: AuthSession['role'], langOverride?: Language) => {
      const requestId = ++schemeRequestRef.current;
      const targetLang = langOverride ?? language;
      const bundle = getTranslations(targetLang);
      const cachedList = !tokenOverride && roleOverride !== 'admin' && authSession.role !== 'admin'
        ? schemeListsRef.current.get(targetLang) : undefined;
      if (cachedList) setSchemes(cachedList);
      setSchemesLoading(!cachedList);
      setSchemesError(null);
      try {
        const token = tokenOverride ?? accessToken;
        const role = roleOverride ?? authSession.role;
        const baseParams = role === 'admin' && token ? 'includeInactive=true&limit=60' : 'limit=60';
        const url = `/api/schemes?${baseParams}&lang=${encodeURIComponent(targetLang)}`;
        const res = await fetch(url, {
            headers: token ? { Authorization: `Bearer ${token}` } : undefined,
          });
        const data = (await res.json().catch(() => ({}))) as {
          schemes?: Scheme[];
          meta?: DatasetMeta;
          dataSource?: 'supabase' | 'local-fallback' | 'none';
          supabaseNotice?: string | null;
          supabaseErrorCode?: string | null;
          translationStatus?: string;
          error?: string;
        };
        if (requestId !== schemeRequestRef.current) return;
        if (!res.ok) {
          setSchemes([]);
          setSchemesError(data.error || bundle.admin.errLoadSchemes);
          setDataSource('none');
          return;
        }
        const list = Array.isArray(data.schemes) ? data.schemes : [];
        if (role !== 'admin') {
          schemeListsRef.current.set(targetLang, list);
        }
        list.forEach((s) => {
          const idKey = `${s.id}:${targetLang}`;
          const existing = schemeCacheRef.current.get(idKey);
          if (!existing || existing.tier !== 'full') {
            schemeCacheRef.current.set(idKey, { tier: 'summary', scheme: s });
          }
        });
        if (targetLang !== 'en' && data.translationStatus === 'missing-api-key' && !translationNoticeShownRef.current.has(targetLang)) {
          translationNoticeShownRef.current.add(targetLang);
          showToast(bundle.common.translationKeyHint);
        }
        setSchemes(list);
        if (data.dataSource) setDataSource(data.dataSource);
        if (data.supabaseNotice !== undefined) setSupabaseNotice(data.supabaseNotice);
        if (data.supabaseErrorCode !== undefined) setSupabaseErrorCode(data.supabaseErrorCode);
        if (data.meta) {
          setDatasetMeta(data.meta);
        } else {
          void fetch('/api/schemes/meta').then(r => r.ok ? r.json() : null)
            .then(meta => { if (meta) setDatasetMeta(meta); }).catch(() => {});
        }
      } catch {
        if (requestId !== schemeRequestRef.current) return;
        setSchemes([]);
        setSchemesError(bundle.admin.errNetworkLoadSchemes);
      } finally {
        if (requestId === schemeRequestRef.current) setSchemesLoading(false);
      }
    },
    [accessToken, authSession.role, language, showToast],
  );

  useEffect(() => {
    if (prevLangRef.current === language) return;
    prevLangRef.current = language;
    const cached = schemeListsRef.current.get(language);
    if (cached && authSession.role !== 'admin') {
      setSchemes(cached);
      setSchemesLoading(false);
      ++schemeRequestRef.current;
      return;
    }
    setSchemes([]);
    void refreshSchemes(accessToken, authSession.role, language);
  }, [language, accessToken, authSession.role, refreshSchemes]);

  const fetchSchemeById = useCallback(
    async (id: string, opts?: { tier?: 'summary' | 'full'; lang?: Language }): Promise<Scheme | null> => {
      const targetLang = opts?.lang ?? language;
      const requestedTier = opts?.tier ?? 'full';
      const cacheKey = `${id}:${targetLang}`;
      const cached = schemeCacheRef.current.get(cacheKey);
      if (cached && (cached.tier === 'full' || requestedTier === 'summary')) {
        return cached.scheme;
      }
      const pending = schemeRequestsRef.current.get(cacheKey);
      if (pending) return pending;
      const request = (async () => { try {
        const res = await fetch(`/api/schemes/${encodeURIComponent(id)}?lang=${encodeURIComponent(targetLang)}`);
        if (!res.ok) return null;
        const data = (await res.json()) as { scheme?: Scheme; translationStatus?: string };
        if (data.scheme) {
          if (targetLang === 'en' || data.scheme.translatedLang === targetLang) {
            schemeCacheRef.current.set(cacheKey, { tier: 'full', scheme: data.scheme });
            schemeCacheRef.current.set(`${data.scheme.id}:${targetLang}`, { tier: 'full', scheme: data.scheme });
          if (data.scheme.slug) {
            schemeCacheRef.current.set(`${data.scheme.slug}:${targetLang}`, { tier: 'full', scheme: data.scheme });
          }
          }
          if (targetLang !== 'en' && data.translationStatus === 'missing-api-key' && !translationNoticeShownRef.current.has(targetLang)) {
            translationNoticeShownRef.current.add(targetLang);
            showToast(getTranslations(targetLang).common.translationKeyHint);
          }
        }
        return data.scheme || null;
      } catch {
        return null;
      } finally {
        schemeRequestsRef.current.delete(cacheKey);
      } })();
      schemeRequestsRef.current.set(cacheKey, request);
      return request;
    },
    [language, showToast],
  );

  const loadWorkspace = useCallback(async (token: string) => {
    try {
      const res = await fetch('/api/profile', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) return;
      const data = (await res.json()) as {
        user?: { id: string; email: string; name: string; role: 'citizen' | 'admin' };
        profile?: CitizenProfile;
        savedSchemeIds?: string[];
        docReadyMap?: Record<string, boolean>;
        eligibilityHistory?: EligibilityHistoryItem[];
        activities?: ActivityItem[];
      };
      if (data.profile) {
        setProfile({
          ...EMPTY_PROFILE,
          ...data.profile,
          interestedCategories: Array.isArray(data.profile.interestedCategories)
            ? data.profile.interestedCategories
            : [],
          interestedGroups: Array.isArray(data.profile.interestedGroups)
            ? data.profile.interestedGroups
            : [],
        });
      }
      if (Array.isArray(data.savedSchemeIds)) setSavedSchemeIds(data.savedSchemeIds);
      if (data.docReadyMap) setDocReadyMap(data.docReadyMap);
      if (Array.isArray(data.eligibilityHistory)) {
        setEligibilityHistory(
          data.eligibilityHistory.map((item) => ({
            ...item,
            status: normalizeEligibilityStatus(item.status),
          })),
        );
      }
      if (Array.isArray(data.activities)) setActivities(data.activities);
      if (data.user) {
        setAuthSession({
          role: data.user.role,
          name: data.user.name,
          email: data.user.email,
          location: data.profile?.district
            ? `${data.profile.district}, ${data.profile.state}`
            : data.profile?.state || 'India',
          initials: deriveInitials(data.user.name),
        });
      }
    } catch {
      // Leave current state intact on transient network failure
    }
  }, []);

  // Initial server health check, session restore, and live scheme/Supabase status probe
  useEffect(() => {
    let active = true;
    const boot = async () => {
      try {
        const healthRes = await fetch('/api/health');
        const health = (await healthRes.json().catch(() => ({}))) as {
          geminiConfigured?: boolean;
          smtpConfigured?: boolean;
          supabaseConfigured?: boolean;
          supabaseProjectRef?: string | null;
          supabaseMissingVars?: string[];
        };
        if (active) {
          setGeminiConfigured(Boolean(health.geminiConfigured));
          setSmtpConfigured(Boolean(health.smtpConfigured));
          setSupabaseConfigured(Boolean(health.supabaseConfigured));
          setSupabaseProjectRef(health.supabaseProjectRef ?? null);
          setSupabaseMissingVars(Array.isArray(health.supabaseMissingVars) ? health.supabaseMissingVars : []);
        }
      } catch {
        // Handled by refreshSchemes below
      }

      const stored = readStoredAuthSession();
      let restoredToken: string | null = null;
      let restoredRole: AuthSession['role'] = 'guest';

      if (stored?.accessToken) {
        try {
          let token = stored.accessToken;
          let refreshToken = stored.refreshToken;
          let expiresAt = stored.expiresAt;
          const fetchMe = (tokenValue: string) =>
            fetch('/api/auth/me', { headers: { Authorization: `Bearer ${tokenValue}` } });

          let meRes = await fetchMe(token);
          if (meRes.status === 401 && refreshToken) {
            const refreshRes = await fetch('/api/auth/refresh', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ refreshToken }),
            });
            if (refreshRes.ok) {
              const refreshed = (await refreshRes.json().catch(() => ({}))) as {
                accessToken?: string;
                refreshToken?: string;
                expiresAt?: number | null;
              };
              if (refreshed.accessToken) {
                token = refreshed.accessToken;
                refreshToken = refreshed.refreshToken ?? refreshToken;
                expiresAt = refreshed.expiresAt ?? expiresAt;
                meRes = await fetchMe(token);
              }
            }
          }

          if (meRes.ok) {
            const me = (await meRes.json().catch(() => ({}))) as {
              user?: { id: string; email: string; name: string; role: 'citizen' | 'admin' };
              profile?: CitizenProfile | null;
            };
            if (me.user) {
              const role = me.user.role;
              if (active) {
                setAccessToken(token);
                setAuthSession({
                  role,
                  name: me.user.name,
                  email: me.user.email,
                  location: me.profile?.district
                    ? `${me.profile.district}, ${me.profile.state}`
                    : me.profile?.state || 'India',
                  initials: deriveInitials(me.user.name),
                });
                if (me.profile) setProfile(me.profile);
                writeStoredAuthSession({
                  accessToken: token,
                  refreshToken,
                  expiresAt,
                  user: me.user,
                });
              }
              restoredToken = token;
              restoredRole = role;
            }
          } else {
            clearStoredAuthSession();
            if (active) {
              setAccessToken(null);
              setAuthSession(GUEST_SESSION);
            }
          }
        } catch {
          // Keep the stored session for a transient network failure; user can retry.
          restoredToken = stored.accessToken;
          restoredRole = stored.user.role;
        }
      }

      if (active) {
        setAuthInitialized(true);
        if (restoredToken) {
          await Promise.all([
            refreshSupabaseStatus(),
            loadWorkspace(restoredToken),
            refreshSchemes(restoredToken, restoredRole),
          ]);
        } else {
          await Promise.all([refreshSupabaseStatus(), refreshSchemes(null, 'guest')]);
        }
      }
    };
    void boot();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setTheme = useCallback(
    (mode: ThemeMode, notify = false) => {
      setThemeState(mode);
      if (notify) {
        const bundle = getTranslations(language);
        showToast(mode === 'dark' ? bundle.common.switchedToDark : bundle.common.switchedToLight);
      }
    },
    [language, showToast],
  );

  const toggleTheme = useCallback(() => {
    const bundle = getTranslations(language);
    setThemeState((prev) => {
      const next = prev === 'dark' ? 'light' : 'dark';
      showToast(next === 'dark' ? bundle.common.switchedToDark : bundle.common.switchedToLight);
      return next;
    });
  }, [language, showToast]);

  const setLanguage = useCallback((lang: Language) => {
    const request = ++languageRequestRef.current;
    void loadTranslations(lang).then(() => {
      if (request !== languageRequestRef.current) return;
      setLanguageState(lang);
      try { saveLanguage(localStorage, UI_PREF_KEYS.lang, lang); } catch {}
    }).catch(() => showToast(getTranslations(language).admin.errNetworkLoadSchemes));
  }, [language, showToast]);

  const adjustFontScale = useCallback((delta: number) => {
    setFontScale((prev) => {
      if (delta === 0) return 100;
      return Math.min(120, Math.max(85, prev + delta * 10));
    });
  }, []);

  const navigate = useCallback(
    (
      page: RoutePage,
      opts?: { schemeId?: string; tab?: string; section?: string; query?: AllSchemesQuery; scrollTop?: boolean },
    ) => {
      const nextRoute: RouteState = {
        page,
        schemeId: opts?.schemeId,
        tab: opts?.tab,
        section: opts?.section,
        query: opts?.query,
      };
      setRoute(nextRoute);
      const nextHash = buildHash(nextRoute);
      if (window.location.hash !== nextHash) {
        window.location.hash = nextHash;
      }
      if (opts?.section) {
        window.setTimeout(() => {
          document.getElementById(opts.section!)?.scrollIntoView({ behavior: 'smooth' });
        }, 80);
      } else if (opts?.scrollTop !== false) {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    },
    [],
  );

  const updateProfile = useCallback(
    (next: CitizenProfile) => {
      setProfile(next);
      try {
        if (next.savedOnDevice) {
          localStorage.setItem(UI_PREF_KEYS.profile, JSON.stringify(next));
        } else {
          localStorage.removeItem(UI_PREF_KEYS.profile);
        }
      } catch {}
      if (!accessToken) {
        showToast(t.common.profileSaved);
        return;
      }
      void (async () => {
        try {
          const res = await fetch('/api/profile', {
            method: 'PUT',
            headers: authHeaders(),
            body: JSON.stringify(next),
          });
          const data = (await res.json().catch(() => ({}))) as { profile?: CitizenProfile; error?: string };
          if (!res.ok) {
            showToast(t.common.profileSaved);
            return;
          }
          if (data.profile) setProfile(data.profile);
          await loadWorkspace(accessToken);
          showToast(t.common.profileSaved);
        } catch {
          showToast(t.common.profileSaved);
        }
      })();
    },
    [accessToken, authHeaders, loadWorkspace, showToast, t],
  );

  const addScheme = useCallback(
    async (input: {
      name: string;
      category: Scheme['category'];
      officialPortalUrl: string;
      officialUrl?: string;
      applicationUrl?: string;
      guidelineUrl?: string;
      department?: string;
      ministry?: string;
      state?: string;
      description?: string;
    }) => {
      if (!accessToken || authSession.role !== 'admin') {
        return { ok: false, error: t.admin.errSignInAdd };
      }
      try {
        const res = await fetch('/api/admin/schemes', {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify(input),
        });
        const data = (await res.json().catch(() => ({}))) as { scheme?: Scheme; error?: string };
        if (!res.ok || !data.scheme) {
          return { ok: false, error: data.error || t.admin.errAddFailed };
        }
        schemeCacheRef.current.clear();
        setSchemes((prev) => [data.scheme!, ...prev]);
        return { ok: true };
      } catch {
        return { ok: false, error: t.admin.errNetworkAdd };
      }
    },
    [accessToken, authSession.role, authHeaders, t.admin],
  );

  const updateSchemeLinks = useCallback(
    async (
      id: string,
      payload: {
        officialUrl?: string | null;
        applicationUrl?: string | null;
        guidelineUrl?: string | null;
        verificationStatus?: 'Verified' | 'Pending';
        officialUrlStatus?: UrlVerificationStatus;
        applicationUrlStatus?: UrlVerificationStatus;
        verificationNote?: string | null;
      },
    ) => {
      if (!accessToken || authSession.role !== 'admin') {
        return { ok: false, error: t.admin.errSignInUpdateUrls };
      }
      try {
        const res = await fetch(`/api/admin/schemes/${encodeURIComponent(id)}`, {
          method: 'PATCH',
          headers: authHeaders(),
          body: JSON.stringify(payload),
        });
        const data = (await res.json().catch(() => ({}))) as { scheme?: Scheme; error?: string };
        if (!res.ok || !data.scheme) {
          return { ok: false, error: data.error || t.admin.errUpdateUrls };
        }
        schemeCacheRef.current.clear();
        setSchemes((prev) => prev.map((s) => (s.id === id ? data.scheme! : s)));
        return { ok: true };
      } catch {
        return { ok: false, error: t.admin.errNetworkUpdateUrls };
      }
    },
    [accessToken, authSession.role, authHeaders, t.admin],
  );

  const toggleSchemeActive = useCallback(
    async (id: string) => {
      if (!accessToken || authSession.role !== 'admin') {
        showToast(t.admin.errSignInStatus);
        return;
      }
      const target = schemes.find((s) => s.id === id);
      if (!target) return;
      try {
        const res = await fetch(`/api/admin/schemes/${encodeURIComponent(id)}`, {
          method: 'PATCH',
          headers: authHeaders(),
          body: JSON.stringify({ active: !target.active }),
        });
        const data = (await res.json().catch(() => ({}))) as { scheme?: Scheme; error?: string };
        if (!res.ok || !data.scheme) {
          showToast(data.error || t.admin.errUpdateStatus);
          return;
        }
        schemeCacheRef.current.clear();
        setSchemes((prev) => prev.map((s) => (s.id === id ? data.scheme! : s)));
      } catch {
        showToast(t.admin.errNetworkStatus);
      }
    },
    [accessToken, authSession.role, schemes, authHeaders, showToast, t.admin],
  );

  const toggleSchemeVerified = useCallback(
    async (id: string) => {
      if (!accessToken || authSession.role !== 'admin') {
        showToast(t.admin.errSignInVerify);
        return;
      }
      const target = schemes.find((s) => s.id === id);
      if (!target) return;
      const nextStatus = target.verificationStatus === 'Verified' ? 'Pending' : 'Verified';
      try {
        const res = await fetch(`/api/admin/schemes/${encodeURIComponent(id)}`, {
          method: 'PATCH',
          headers: authHeaders(),
          body: JSON.stringify({ verificationStatus: nextStatus }),
        });
        const data = (await res.json().catch(() => ({}))) as { scheme?: Scheme; error?: string };
        if (!res.ok || !data.scheme) {
          showToast(data.error || t.admin.errUpdateVerify);
          return;
        }
        schemeCacheRef.current.clear();
        setSchemes((prev) => prev.map((s) => (s.id === id ? data.scheme! : s)));
      } catch {
        showToast(t.admin.errNetworkVerify);
      }
    },
    [accessToken, authSession.role, schemes, authHeaders, showToast, t.admin],
  );

  const deleteScheme = useCallback(
    async (id: string) => {
      if (!accessToken || authSession.role !== 'admin') {
        showToast(t.admin.errSignInDelete);
        return;
      }
      try {
        const res = await fetch(`/api/admin/schemes/${encodeURIComponent(id)}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${accessToken}` },
        });
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) {
          showToast(data.error || t.admin.errDeleteFailed);
          return;
        }
        schemeCacheRef.current.clear();
        setSchemes((prev) => prev.filter((s) => s.id !== id));
        showToast(t.admin.okDeleted);
      } catch {
        showToast(t.admin.errNetworkDelete);
      }
    },
    [accessToken, authSession.role, showToast, t.admin],
  );

  const importSchemesCsv = useCallback(
    async (file: File): Promise<CsvImportResult> => {
      if (!accessToken || authSession.role !== 'admin') {
        return { ok: false, error: t.admin.errSignInCsv };
      }
      try {
        const formData = new FormData();
        formData.append('file', file);
        const res = await fetch('/api/admin/schemes/import-csv', {
          method: 'POST',
          headers: { Authorization: `Bearer ${accessToken}` },
          body: formData,
        });
        const data = (await res.json().catch(() => ({}))) as {
          imported?: number;
          importedCount?: number;
          failed?: number;
          rejectedCount?: number;
          errors?: string[];
          rejected?: string[];
          error?: string;
        };
        if (!res.ok) {
          return {
            ok: false,
            error: data.error || t.admin.errCsvFailed,
            errors: data.errors ?? data.rejected,
          };
        }
        schemeCacheRef.current.clear();
        await refreshSchemes(accessToken, 'admin');
        await refreshSupabaseStatus();
        return {
          ok: true,
          imported: data.importedCount ?? data.imported ?? 0,
          failed: data.rejectedCount ?? data.failed ?? 0,
          errors: data.rejected ?? data.errors ?? [],
        };
      } catch {
        return { ok: false, error: t.admin.errNetworkCsv };
      }
    },
    [accessToken, authSession.role, refreshSchemes, refreshSupabaseStatus, t.admin],
  );

  const toggleSaveScheme = useCallback(
    (id: string) => {
      setSavedSchemeIds((prev) => {
        const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
        try {
          localStorage.setItem(UI_PREF_KEYS.saved, JSON.stringify(next));
        } catch {}
        return next;
      });
      if (!accessToken) return;
      void (async () => {
        try {
          const res = await fetch(`/api/profile/saved-schemes/${encodeURIComponent(id)}`, {
            method: 'POST',
            headers: authHeaders(),
          });
          if (res.ok) await loadWorkspace(accessToken);
        } catch {}
      })();
    },
    [accessToken, authHeaders, loadWorkspace],
  );

  const toggleDocReady = useCallback(
    (docId: string, docName?: string) => {
      const nextVal = !docReadyMap[docId];
      setDocReadyMap((prev) => {
        const updated = { ...prev, [docId]: nextVal };
        try {
          localStorage.setItem(UI_PREF_KEYS.docs, JSON.stringify(updated));
        } catch {}
        return updated;
      });
      if (!accessToken) return;
      void (async () => {
        try {
          await fetch(`/api/profile/documents/${encodeURIComponent(docId)}`, {
            method: 'PUT',
            headers: authHeaders(),
            body: JSON.stringify({ ready: nextVal, docName: docName || docId }),
          });
        } catch {}
      })();
    },
    [accessToken, docReadyMap, authHeaders],
  );

  const getSchemeDocStats = useCallback(
    (schemeId: string) => {
      const scheme = schemes.find((s) => s.id === schemeId) || schemes[0];
      if (!scheme || scheme.documents.length === 0) return { ready: 0, total: 0, pct: 0 };
      const total = scheme.documents.length;
      const ready = scheme.documents.filter((d) => Boolean(docReadyMap[d.id])).length;
      return { ready, total, pct: Math.round((ready / total) * 100) };
    },
    [schemes, docReadyMap],
  );

  const markAllNotificationsRead = useCallback(() => {
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
  }, []);

  const unreadCount = useMemo(() => notifications.filter((n) => !n.read).length, [notifications]);

  const recordEligibilityCheck = useCallback(
    (scheme: Scheme, status: EligibilityHistoryItem['status'], matchedCount: number, totalRules: number) => {
      const localEntry: EligibilityHistoryItem = {
        id: `eh-${Date.now()}`,
        schemeId: scheme.id,
        schemeName: scheme.shortName || scheme.name,
        status,
        matchedCount,
        totalRules,
        checkedAt: new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }),
      };
      setEligibilityHistory((prev) => {
        const next = [localEntry, ...prev.filter((x) => x.schemeId !== scheme.id)].slice(0, 30);
        try {
          localStorage.setItem(UI_PREF_KEYS.history, JSON.stringify(next));
        } catch {}
        return next;
      });
      if (!accessToken) return;
      void (async () => {
        try {
          const res = await fetch('/api/profile/eligibility-history', {
            method: 'POST',
            headers: authHeaders(),
            body: JSON.stringify({
              schemeId: scheme.id,
              schemeName: scheme.name,
              status,
              matchedCount,
              totalRules,
            }),
          });
          if (res.ok) {
            await loadWorkspace(accessToken);
          }
        } catch {
          // Non-blocking history recording
        }
      })();
    },
    [accessToken, authHeaders, loadWorkspace],
  );

  const applyAuthenticatedSession = useCallback(
    async (data: {
      user: { id: string; email: string; name: string; role: 'citizen' | 'admin' };
      profile?: CitizenProfile | null;
      accessToken: string;
      refreshToken?: string | null;
      expiresAt?: number | null;
    }) => {
      setAccessToken(data.accessToken);
      writeStoredAuthSession({
        accessToken: data.accessToken,
        refreshToken: data.refreshToken ?? null,
        expiresAt: data.expiresAt ?? null,
        user: data.user,
      });
      setAuthSession({
        role: data.user.role,
        name: data.user.name,
        email: data.user.email,
        location: data.profile?.district
          ? `${data.profile.district}, ${data.profile.state}`
          : data.profile?.state || 'India',
        initials: deriveInitials(data.user.name),
      });
      if (data.profile) {
        setProfile(data.profile);
      } else {
        setProfile((prev) => ({ ...prev, name: data.user.name }));
      }
      await Promise.all([
        loadWorkspace(data.accessToken),
        refreshSchemes(data.accessToken, data.user.role),
      ]);
    },
    [loadWorkspace, refreshSchemes],
  );

  const loginWithPassword = useCallback(
    async (email: string, password: string): Promise<AuthResult> => {
      const bundle = getTranslations(language);
      try {
        const res = await fetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, password }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          otpRequired?: boolean;
          challengeId?: string;
          purpose?: 'login' | 'signup';
          maskedEmail?: string;
          expiresInSeconds?: number;
          resendCooldownSeconds?: number;
          retryAfterSeconds?: number;
          message?: string;
          user?: { id: string; email: string; name: string; role: 'citizen' | 'admin' };
          profile?: CitizenProfile | null;
          accessToken?: string;
          refreshToken?: string;
          expiresAt?: number | null;
          error?: string;
          code?: string;
        };

        if (!res.ok) {
          return {
            ok: false,
            error: data.error || bundle.auth.errLoginFailed,
            code: data.code,
            retryAfterSeconds: data.retryAfterSeconds,
          };
        }

        if (data.otpRequired && data.challengeId) {
          return {
            ok: true,
            otpRequired: true,
            challengeId: data.challengeId,
            purpose: data.purpose || 'login',
            maskedEmail: data.maskedEmail,
            expiresInSeconds: data.expiresInSeconds ?? 300,
            resendCooldownSeconds: data.resendCooldownSeconds ?? 30,
            message: data.message,
          };
        }

        if (!data.accessToken || !data.user) {
          return { ok: false, error: data.error || bundle.auth.errEmailVerifyRequired };
        }

        await applyAuthenticatedSession({
          user: data.user,
          profile: data.profile,
          accessToken: data.accessToken,
          refreshToken: data.refreshToken,
          expiresAt: data.expiresAt,
        });
        return { ok: true, role: data.user.role };
      } catch {
        return { ok: false, error: bundle.auth.errNetworkSignIn };
      }
    },
    [applyAuthenticatedSession, language],
  );

  const registerCitizen = useCallback(
    async (name: string, email: string, password: string): Promise<AuthResult> => {
      const bundle = getTranslations(language);
      try {
        const res = await fetch('/api/auth/register', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, email, password }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          otpRequired?: boolean;
          challengeId?: string;
          purpose?: 'login' | 'signup';
          maskedEmail?: string;
          expiresInSeconds?: number;
          resendCooldownSeconds?: number;
          retryAfterSeconds?: number;
          user?: { id: string; email: string; name: string; role: 'citizen' | 'admin' };
          accessToken?: string;
          refreshToken?: string;
          expiresAt?: number | null;
          message?: string;
          error?: string;
          code?: string;
        };

        if (!res.ok) {
          return {
            ok: false,
            error: data.error || bundle.auth.errRegFailed,
            code: data.code,
            retryAfterSeconds: data.retryAfterSeconds,
          };
        }

        if (data.otpRequired && data.challengeId) {
          return {
            ok: true,
            otpRequired: true,
            challengeId: data.challengeId,
            purpose: data.purpose || 'signup',
            maskedEmail: data.maskedEmail,
            expiresInSeconds: data.expiresInSeconds ?? 300,
            resendCooldownSeconds: data.resendCooldownSeconds ?? 30,
            message: data.message,
          };
        }

        if (!data.user || !data.accessToken) {
          return { ok: false, error: data.error || bundle.auth.errRegFailed };
        }

        await applyAuthenticatedSession({
          user: data.user,
          accessToken: data.accessToken,
          refreshToken: data.refreshToken,
          expiresAt: data.expiresAt,
        });
        return { ok: true, role: data.user.role };
      } catch {
        return { ok: false, error: bundle.auth.errNetworkReg };
      }
    },
    [applyAuthenticatedSession, language],
  );

  const verifyOtpChallenge = useCallback(
    async (params: {
      challengeId: string;
      email: string;
      otp: string;
      purpose: 'signup' | 'login';
    }): Promise<AuthResult> => {
      const bundle = getTranslations(language);
      try {
        const res = await fetch('/api/auth/verify-otp', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(params),
        });
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          message?: string;
          user?: { id: string; email: string; name: string; role: 'citizen' | 'admin' };
          profile?: CitizenProfile | null;
          accessToken?: string;
          refreshToken?: string;
          expiresAt?: number | null;
          error?: string;
          code?: string;
        };

        if (!res.ok) {
          return {
            ok: false,
            error: data.error || bundle.auth.errOtpVerifyInvalid,
            code: data.code,
          };
        }

        if (!data.accessToken || !data.user) {
          return {
            ok: false,
            error: data.error || bundle.auth.errOtpVerifyInvalid,
            code: data.code,
          };
        }

        await applyAuthenticatedSession({
          user: data.user,
          profile: data.profile,
          accessToken: data.accessToken,
          refreshToken: data.refreshToken,
          expiresAt: data.expiresAt,
        });
        return { ok: true, role: data.user.role, message: data.message };
      } catch {
        return { ok: false, error: bundle.auth.errNetworkOtpVerify };
      }
    },
    [applyAuthenticatedSession, language],
  );

  const resendOtpChallenge = useCallback(
    async (params: {
      challengeId: string;
      email: string;
      purpose: 'signup' | 'login';
    }): Promise<AuthResult> => {
      const bundle = getTranslations(language);
      try {
        const res = await fetch('/api/auth/resend-otp', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(params),
        });
        const data = (await res.json().catch(() => ({}))) as {
          challengeId?: string;
          maskedEmail?: string;
          expiresInSeconds?: number;
          resendCooldownSeconds?: number;
          retryAfterSeconds?: number;
          message?: string;
          error?: string;
          code?: string;
        };

        if (!res.ok) {
          return {
            ok: false,
            error: data.error || bundle.auth.errOtpResendFailed,
            code: data.code,
            retryAfterSeconds: data.retryAfterSeconds,
          };
        }

        return {
          ok: true,
          challengeId: data.challengeId,
          maskedEmail: data.maskedEmail,
          expiresInSeconds: data.expiresInSeconds ?? 300,
          resendCooldownSeconds: data.resendCooldownSeconds ?? 30,
          message: data.message,
        };
      } catch {
        return { ok: false, error: bundle.auth.errNetworkOtpResend };
      }
    },
    [language],
  );

  const requestPasswordReset = useCallback(
    async (email: string): Promise<AuthResult> => {
      const bundle = getTranslations(language);
      try {
        const res = await fetch('/api/auth/forgot-password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          message?: string;
          error?: string;
          challengeId?: string;
          maskedEmail?: string;
          expiresInSeconds?: number;
        };
        if (!res.ok) {
          return { ok: false, error: data.error || bundle.auth.errResetInit };
        }
        return {
          ok: true,
          message: data.message,
          challengeId: data.challengeId,
          maskedEmail: data.maskedEmail,
          expiresInSeconds: data.expiresInSeconds,
        };
      } catch {
        return { ok: false, error: bundle.auth.errNetworkReset };
      }
    },
    [language],
  );

  const resetPasswordWithOtp = useCallback(
    async (params: {
      challengeId: string;
      email: string;
      otp: string;
      newPassword: string;
    }): Promise<AuthResult> => {
      const bundle = getTranslations(language);
      try {
        const res = await fetch('/api/auth/reset-password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(params),
        });
        const data = (await res.json().catch(() => ({}))) as { message?: string; error?: string; code?: string };
        if (!res.ok) {
          return { ok: false, error: data.error || bundle.auth.errResetInit, code: data.code };
        }
        return { ok: true, message: data.message };
      } catch {
        return { ok: false, error: bundle.auth.errNetworkReset };
      }
    },
    [language],
  );

  const logout = useCallback(() => {
    const stored = readStoredAuthSession();
    const token = accessToken ?? stored?.accessToken ?? null;
    const refreshToken = stored?.refreshToken ?? null;
    clearStoredAuthSession();
    setAccessToken(null);
    setAuthSession(GUEST_SESSION);
    setProfile(EMPTY_PROFILE);
    setSavedSchemeIds([]);
    setDocReadyMap({});
    setActivities([]);
    setEligibilityHistory([]);
    if (token || refreshToken) {
      void fetch('/api/auth/logout', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ refreshToken }),
      }).catch(() => {});
    }
    void refreshSchemes(null, 'guest');
  }, [accessToken, refreshSchemes]);

  const clearChat = useCallback(() => {
    const existingId = chatSessionId;
    setChatSessionId('');
    if (existingId) {
      void fetch('/api/assistant/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chatSessionId: existingId }),
      }).catch(() => {});
    }
    setChatMessages([
      {
        id: `welcome-${Date.now()}`,
        role: 'assistant',
        text: getTranslations(language).assistant.greeting,
        timestamp: language === 'hi' ? 'अभी' : language === 'mr' ? 'आताच' : 'Just now',
      },
    ]);
  }, [language, chatSessionId]);

  const value = useMemo<AppContextValue>(
    () => ({
      route,
      navigate,
      theme,
      setTheme,
      toggleTheme,
      themeToast,
      dismissThemeToast: () => setThemeToast(null),
      showNotice: showToast,
      language,
      setLanguage,
      t,
      fontScale,
      adjustFontScale,
      profile,
      updateProfile,
      schemes,
      schemesLoading,
      schemesError,
      datasetMeta,
      geminiConfigured,
      smtpConfigured,
      supabaseConfigured,
      supabaseMissingVars,
      supabaseConnected,
      supabaseTableExists,
      supabaseProjectRef,
      supabaseSchemesCount,
      supabaseVerifiedCount,
      supabaseErrorCode,
      supabaseNotice,
      dataSource,
      refreshSchemes: () => refreshSchemes(),
      refreshSupabaseStatus,
      fetchSchemeById,
      addScheme,
      updateSchemeLinks,
      toggleSchemeActive,
      toggleSchemeVerified,
      deleteScheme,
      importSchemesCsv,
      savedSchemeIds,
      toggleSaveScheme,
      docReadyMap,
      toggleDocReady,
      getSchemeDocStats,
      notifications,
      unreadCount,
      markAllNotificationsRead,
      activities,
      eligibilityHistory,
      recordEligibilityCheck,
      authSession,
      authInitialized,
      accessToken,
      loginWithPassword,
      registerCitizen,
      verifyOtpChallenge,
      resendOtpChallenge,
      requestPasswordReset,
      resetPasswordWithOtp,
      logout,
      chatOpen,
      setChatOpen,
      chatMessages,
      setChatMessages,
      chatSessionId,
      setChatSessionId,
      clearChat,
      globalCategoryFilter,
      setGlobalCategoryFilter,
      globalGroupFilter,
      setGlobalGroupFilter,
    }),
    [
      route,
      navigate,
      theme,
      setTheme,
      toggleTheme,
      themeToast,
      showToast,
      language,
      setLanguage,
      t,
      fontScale,
      adjustFontScale,
      profile,
      updateProfile,
      schemes,
      schemesLoading,
      schemesError,
      datasetMeta,
      geminiConfigured,
      smtpConfigured,
      supabaseConfigured,
      supabaseMissingVars,
      supabaseConnected,
      supabaseTableExists,
      supabaseProjectRef,
      supabaseSchemesCount,
      supabaseVerifiedCount,
      supabaseErrorCode,
      supabaseNotice,
      dataSource,
      refreshSchemes,
      refreshSupabaseStatus,
      fetchSchemeById,
      addScheme,
      updateSchemeLinks,
      toggleSchemeActive,
      toggleSchemeVerified,
      deleteScheme,
      importSchemesCsv,
      savedSchemeIds,
      toggleSaveScheme,
      docReadyMap,
      toggleDocReady,
      getSchemeDocStats,
      notifications,
      unreadCount,
      markAllNotificationsRead,
      activities,
      eligibilityHistory,
      recordEligibilityCheck,
      authSession,
      authInitialized,
      accessToken,
      loginWithPassword,
      registerCitizen,
      verifyOtpChallenge,
      resendOtpChallenge,
      requestPasswordReset,
      resetPasswordWithOtp,
      logout,
      chatOpen,
      chatMessages,
      chatSessionId,
      clearChat,
      globalCategoryFilter,
      globalGroupFilter,
    ],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
