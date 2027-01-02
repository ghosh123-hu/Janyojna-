import React, { lazy, Suspense, useEffect } from 'react';
import { AppProvider, useApp } from './context/AppContext';
import { Header } from './components/Header';
import { Footer } from './components/Footer';
import { AiAssistant } from './components/AiAssistant';
import { HomePage } from './pages/HomePage';
const AllSchemesPage = lazy(() => import('./pages/AllSchemesPage').then(m => ({ default: m.AllSchemesPage })));
const SchemeFinderPage = lazy(() => import('./pages/SchemeFinderPage').then(m => ({ default: m.SchemeFinderPage })));
const RecommendationsPage = lazy(() => import('./pages/RecommendationsPage').then(m => ({ default: m.RecommendationsPage })));
const SchemeDetailsPage = lazy(() => import('./pages/SchemeDetailsPage').then(m => ({ default: m.SchemeDetailsPage })));
const EligibilityCheckerPage = lazy(() => import('./pages/EligibilityCheckerPage').then(m => ({ default: m.EligibilityCheckerPage })));
const DocumentChecklistPage = lazy(() => import('./pages/DocumentChecklistPage').then(m => ({ default: m.DocumentChecklistPage })));
const ApplicationGuidancePage = lazy(() => import('./pages/ApplicationGuidancePage').then(m => ({ default: m.ApplicationGuidancePage })));
const CitizenDashboardPage = lazy(() => import('./pages/CitizenDashboardPage').then(m => ({ default: m.CitizenDashboardPage })));
const AdminDashboardPage = lazy(() => import('./pages/AdminDashboardPage').then(m => ({ default: m.AdminDashboardPage })));
const AuthPage = lazy(() => import('./pages/AuthPage').then(m => ({ default: m.AuthPage })));

function PageLoading() {
  return <div role="status" aria-label="Loading page" className="min-h-[45vh] flex items-center justify-center"><span className="h-8 w-8 rounded-full border-2 border-current border-r-transparent animate-spin motion-reduce:animate-none" /></div>;
}

function AppShell() {
  const { route, authSession, authInitialized, navigate } = useApp();

  useEffect(() => {
    if (!authInitialized) return;
    if ((route.page === 'dashboard' || route.page === 'admin') && authSession.role === 'guest') {
      navigate('auth', { tab: route.page === 'admin' ? 'admin' : 'login' });
      return;
    }
    if (route.page === 'admin' && authSession.role !== 'admin') {
      navigate('dashboard');
    }
  }, [route.page, authSession.role, authInitialized, navigate]);

  if (!authInitialized) {
    return <PageLoading />;
  }

  if ((route.page === 'dashboard' || route.page === 'admin') && authSession.role === 'guest') {
    return <PageLoading />;
  }

  if (route.page === 'admin') {
    return <Suspense fallback={<PageLoading />}><AdminDashboardPage /></Suspense>;
  }

  if (route.page === 'auth') {
    return <Suspense fallback={<PageLoading />}><AuthPage /></Suspense>;
  }

  const renderPage = () => {
    switch (route.page) {
      case 'home':
        return <HomePage />;
      case 'all-schemes':
        return <AllSchemesPage />;
      case 'finder':
        return <SchemeFinderPage />;
      case 'recommendations':
        return <RecommendationsPage />;
      case 'scheme-details':
        return <SchemeDetailsPage />;
      case 'eligibility':
        return <EligibilityCheckerPage />;
      case 'documents':
        return <DocumentChecklistPage />;
      case 'guidance':
        return <ApplicationGuidancePage />;
      case 'dashboard':
        return <CitizenDashboardPage />;
      default:
        return <HomePage />;
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-surface-subtle dark:bg-dark-surface-subtle text-on-surface dark:text-dark-on-surface">
      <Header variant={route.page === 'dashboard' ? 'citizen' : 'default'} />
      <div className="flex-1"><Suspense fallback={<PageLoading />}>{renderPage()}</Suspense></div>
      <Footer variant={route.page === 'home' ? 'full' : 'compact'} />
      <AiAssistant />
    </div>
  );
}

export default function App() {
  return (
    <AppProvider>
      <AppShell />
    </AppProvider>
  );
}
