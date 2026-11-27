import { NavLink, Outlet, useLocation } from 'react-router-dom';
import {
  Activity,
  CalendarClock,
  Dumbbell,
  FileText,
  Home,
  User,
  Users,
  Utensils,
  WifiOff,
  HardDrive,
} from 'lucide-react';
import { RitmoLogo } from '../components/RitmoLogo';
import { useApp } from './AppContext';
import { OnboardingModal } from '../features/auth/OnboardingModal';

const PRIMARY_NAV = [
  { to: '/oggi', label: 'Oggi', icon: Home },
  { to: '/alimentazione', label: 'Alimentazione', icon: Utensils },
  { to: '/allenamento', label: 'Allenamento', icon: Dumbbell },
  { to: '/corpo', label: 'Corpo', icon: Activity },
  { to: '/giornata', label: 'Giornata', icon: CalendarClock },
] as const;

const SECONDARY_NAV = [
  { to: '/amici', label: 'Amici', icon: Users },
  { to: '/documenti', label: 'Documenti', icon: FileText },
  { to: '/profilo', label: 'Profilo', icon: User },
] as const;

export function AppShell() {
  const { user, dataset, isOnline, repositoryMode, toasts, dismissToast } = useApp();
  const location = useLocation();

  const needsOnboarding =
    Boolean(user && dataset) && !dataset?.profile.onboarding_completed_at;

  return (
    <div className="app-shell">
      {/* Sidebar Desktop */}
      <aside className="desktop-sidebar" aria-label="Navigazione principale desktop">
        <div>
          <NavLink to="/oggi" className="brand-link" style={{ paddingLeft: 6 }}>
            <RitmoLogo size={34} />
            <span className="brand-name">Ritmo</span>
          </NavLink>

          <nav className="sidebar-nav" aria-label="Sezioni principali">
            <span className="sidebar-section-label">Quotidiano</span>
            {PRIMARY_NAV.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  className={({ isActive }) => `sidebar-link${isActive ? ' active' : ''}`}
                >
                  <Icon size={19} strokeWidth={1.9} />
                  <span>{item.label}</span>
                </NavLink>
              );
            })}

            <span className="sidebar-section-label">Strumenti</span>
            {SECONDARY_NAV.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  className={({ isActive }) => `sidebar-link${isActive ? ' active' : ''}`}
                >
                  <Icon size={19} strokeWidth={1.9} />
                  <span>{item.label}</span>
                </NavLink>
              );
            })}
          </nav>
        </div>

        <div className="callout" style={{ padding: '10px 12px', fontSize: '0.78rem' }}>
          <div style={{ fontWeight: 700, color: 'var(--text)' }}>
            {dataset?.profile.display_name || user?.displayName || 'Account'}
          </div>
          <div className="muted" style={{ fontSize: '0.74rem', marginTop: 2 }}>
            {repositoryMode === 'supabase' ? 'Supabase cloud attivo' : 'Archivio locale dispositivo'}
          </div>
        </div>
      </aside>

      {/* Colonna contenuti */}
      <div className="app-main-column">
        <header className="top-header">
          <NavLink to="/oggi" className="brand-link" aria-label="Ritmo Home">
            <RitmoLogo size={32} />
            <span className="brand-name">Ritmo</span>
          </NavLink>

          <nav className="header-actions" aria-label="Accessi secondari">
            {SECONDARY_NAV.map((item) => {
              const Icon = item.icon;
              const isActive = location.pathname.startsWith(item.to);
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  aria-label={item.label}
                  className={`header-action-btn${isActive ? ' active' : ''}`}
                >
                  <Icon size={18} strokeWidth={1.9} />
                  <span className="header-action-label">{item.label}</span>
                </NavLink>
              );
            })}
          </nav>
        </header>

        {!isOnline && (
          <div className="status-strip offline" role="status">
            <span className="row" style={{ gap: 6 }}>
              <WifiOff size={15} />
              Sei offline: visualizzi i dati locali del tuo account.
            </span>
          </div>
        )}

        {repositoryMode === 'local_sandbox' && (
          <div className="status-strip sandbox" role="status">
            <span className="row" style={{ gap: 6 }}>
              <HardDrive size={15} />
              <span>
                Modalità locale di prova ({user?.displayName}) — dati salvati solo su questo browser, non in cloud Supabase.
              </span>
            </span>
            <NavLink
              to="/profilo"
              style={{ fontWeight: 700, color: 'inherit', textDecoration: 'underline', whiteSpace: 'nowrap' }}
            >
              Dettagli
            </NavLink>
          </div>
        )}

        <main className="page-content">
          <Outlet />
        </main>

        {/* Navigazione inferiore fissa (mobile) */}
        <nav className="bottom-nav" aria-label="Navigazione inferiore">
          {PRIMARY_NAV.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) => `bottom-nav-item${isActive ? ' active' : ''}`}
              >
                <Icon size={20} strokeWidth={1.9} />
                <span>{item.label}</span>
              </NavLink>
            );
          })}
        </nav>
      </div>

      {/* Onboarding minimo per nuovi utenti */}
      {needsOnboarding && <OnboardingModal />}

      {/* Toast */}
      {toasts.length > 0 && (
        <div className="toast-container" role="status" aria-live="polite">
          {toasts.map((t) => (
            <div key={t.id} className={`toast-item${t.tone === 'error' ? ' error' : ''}`}>
              <span>{t.message}</span>
              <button
                type="button"
                onClick={() => dismissToast(t.id)}
                aria-label="Chiudi notifica"
                style={{
                  background: 'transparent',
                  border: 'none',
                  color: 'inherit',
                  cursor: 'pointer',
                  fontWeight: 700,
                  padding: '2px 4px',
                }}
              >
                OK
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
