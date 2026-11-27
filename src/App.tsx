import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AppProvider, useApp } from './app/AppContext';
import { ErrorBoundary } from './app/ErrorBoundary';
import { AppShell } from './app/AppShell';
import { LoginPage } from './features/auth/LoginPage';
import { TodayPage } from './features/today/TodayPage';
import { NutritionPage } from './features/nutrition/NutritionPage';
import { WorkoutsPage } from './features/workouts/WorkoutsPage';
import { BodyPage } from './features/body/BodyPage';
import { DayPage } from './features/day/DayPage';
import { DocumentsPage } from './features/documents/DocumentsPage';
import { ProfilePage } from './features/profile/ProfilePage';
import { FriendsPage } from './features/placeholders/MilestonePages';

function AppRoutes() {
  const { user, authLoading } = useApp();

  if (authLoading) {
    return (
      <div className="auth-page">
        <div className="card" style={{ padding: '24px 30px', textAlign: 'center' }}>
          <p className="subtitle">Caricamento sessione Ritmo...</p>
        </div>
      </div>
    );
  }

  if (!user) {
    return <LoginPage />;
  }

  return (
    <Routes>
      <Route element={<AppShell />}>
        <Route path="/" element={<Navigate to="/oggi" replace />} />
        <Route path="/oggi" element={<TodayPage />} />
        <Route path="/alimentazione" element={<NutritionPage />} />
        <Route path="/allenamento" element={<WorkoutsPage />} />
        <Route path="/corpo" element={<BodyPage />} />
        <Route path="/giornata" element={<DayPage />} />
        <Route path="/amici" element={<FriendsPage />} />
        <Route path="/documenti" element={<DocumentsPage />} />
        <Route path="/profilo" element={<ProfilePage />} />
        <Route path="*" element={<Navigate to="/oggi" replace />} />
      </Route>
    </Routes>
  );
}

export function App() {
  return (
    <ErrorBoundary>
      <AppProvider>
        <BrowserRouter>
          <AppRoutes />
        </BrowserRouter>
      </AppProvider>
    </ErrorBoundary>
  );
}
