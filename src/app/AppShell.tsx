import { useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  CalendarClock,
  Download,
  Dumbbell,
  FileText,
  HardDrive,
  Home,
  RefreshCw,
  Smartphone,
  User,
  Users,
  Utensils,
  WifiOff,
  X,
} from 'lucide-react';
import { RitmoLogo } from '../components/RitmoLogo';
import { SyncConflictSheet } from '../components/SyncConflictSheet';
import { GuestMergeSheet } from '../features/auth/GuestMergeSheet';
import { OnboardingModal } from '../features/auth/OnboardingModal';
import { dismissInstallBanner, isInstallBannerDismissed } from '../offline/pwaManager';
import { useApp } from './AppContext';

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

function formatLastSyncLabel(iso: string | null | undefined): string {
  if (!iso) return 'mai sincronizzato';
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
  } catch {
    return 'recente';
  }
}

export function AppShell() {
  const {
    user,
    dataset,
    isOnline,
    repositoryMode,
    pendingMutationsCount,
    syncConflicts,
    isSyncing,
    swUpdateAvailable,
    applySwUpdate,
    installPromptAvailable,
    isStandalone,
    triggerInstallPrompt,
    syncNow,
    resolveConflict,
    guestMergeCandidate,
    mergeGuestData,
    discardGuestData,
    deferGuestMerge,
    toasts,
    dismissToast,
  } = useApp();
  const location = useLocation();
  const [conflictSheetOpen, setConflictSheetOpen] = useState(false);
  const [installDismissed, setInstallDismissed] = useState(() => isInstallBannerDismissed());

  const needsOnboarding =
    Boolean(user && dataset) &&
    !dataset?.profile.onboarding_completed_at &&
    !guestMergeCandidate;

  const hasActiveWorkout = Boolean(
    dataset?.workoutSessions.some((s) => s.status === 'in_progress'),
  );

  const showInstallBanner = installPromptAvailable && !isStandalone && !installDismissed;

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
            {user?.mode === 'guest_local'
              ? 'Ospite locale (solo dispositivo)'
              : repositoryMode === 'supabase'
                ? `Supabase cloud · sync ${formatLastSyncLabel(dataset?.lastSyncedAt)}`
                : 'Archivio locale dispositivo'}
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

        {/* Banner Offline / Coda sincronizzazione (O01–O05) */}
        {(!isOnline || pendingMutationsCount > 0) && (
          <div className="status-strip offline" role="status">
            <span className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
              <WifiOff size={15} />
              <span>
                {!isOnline
                  ? `Offline — dati locali disponibili (ultima sync ${formatLastSyncLabel(dataset?.lastSyncedAt)}).`
                  : 'Connessione ripristinata.'}
                {pendingMutationsCount > 0
                  ? ` ${pendingMutationsCount} operazion${pendingMutationsCount === 1 ? 'e' : 'i'} in coda.`
                  : ''}
              </span>
            </span>
            {isOnline && pendingMutationsCount > 0 && (
              <button
                type="button"
                className="btn btn-sm"
                style={{ minHeight: 30, padding: '2px 10px', fontSize: '0.78rem' }}
                disabled={isSyncing}
                onClick={() => void syncNow()}
              >
                <RefreshCw size={13} />
                <span>{isSyncing ? 'Sincronizzo...' : 'Sincronizza ora'}</span>
              </button>
            )}
          </div>
        )}

        {/* Banner Conflitti di sincronizzazione visibili (O04) */}
        {syncConflicts.length > 0 && (
          <div
            className="status-strip"
            role="alert"
            style={{
              background: 'var(--danger-soft)',
              color: 'var(--danger)',
              borderBottom: '1px solid var(--danger-border)',
            }}
          >
            <span className="row" style={{ gap: 6 }}>
              <AlertTriangle size={15} />
              <span>
                {syncConflicts.length} conflitt{syncConflicts.length === 1 ? 'o' : 'i'} di
                sincronizzazione da risolvere (nessuna sovrascrittura automatica).
              </span>
            </span>
            <button
              type="button"
              className="btn btn-danger btn-sm"
              style={{ minHeight: 30, padding: '2px 10px', fontSize: '0.78rem' }}
              onClick={() => setConflictSheetOpen(true)}
            >
              Risolvi
            </button>
          </div>
        )}

        {/* Banner Aggiornamento Service Worker controllato (O06) */}
        {swUpdateAvailable && (
          <div className="status-strip sandbox" role="status">
            <span className="row" style={{ gap: 6 }}>
              <RefreshCw size={15} />
              <span>
                Aggiornamento di Ritmo pronto.
                {hasActiveWorkout || pendingMutationsCount > 0
                  ? ' Salva prima la sessione/coda attiva per non interrompere il lavoro.'
                  : ' Ricarica quando preferisci per applicarlo.'}
              </span>
            </span>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              style={{ minHeight: 30, padding: '2px 10px', fontSize: '0.78rem' }}
              onClick={() => applySwUpdate()}
            >
              Aggiorna ora
            </button>
          </div>
        )}

        {/* Banner Installazione PWA quando supportato e non standalone (N01) */}
        {showInstallBanner && (
          <div className="status-strip" role="region" aria-label="Installa applicazione">
            <span className="row" style={{ gap: 6 }}>
              <Download size={15} color="var(--forest)" />
              <span>Installa Ritmo sul dispositivo per aprirla a schermo intero.</span>
            </span>
            <div className="row" style={{ gap: 6 }}>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                style={{ minHeight: 30, padding: '2px 10px', fontSize: '0.78rem' }}
                onClick={() => void triggerInstallPrompt()}
              >
                Installa
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                aria-label="Nascondi invito installazione"
                style={{ minHeight: 30, padding: '2px 6px' }}
                onClick={() => {
                  dismissInstallBanner();
                  setInstallDismissed(true);
                }}
              >
                <X size={14} />
              </button>
            </div>
          </div>
        )}

        {/* Banner Modalità Ospite / Sandbox locale */}
        {user?.mode === 'guest_local' ? (
          <div className="status-strip sandbox" role="status">
            <span className="row" style={{ gap: 6 }}>
              <Smartphone size={15} />
              <span>
                Modalità ospite locale — dati isolati su questo dispositivo. Al login potrai unirli con anteprima.
              </span>
            </span>
            <NavLink
              to="/profilo"
              style={{ fontWeight: 700, color: 'inherit', textDecoration: 'underline', whiteSpace: 'nowrap' }}
            >
              Accedi / Unisci
            </NavLink>
          </div>
        ) : repositoryMode === 'local_sandbox' ? (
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
        ) : null}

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

      {/* Modale unione dati ospite al login */}
      <GuestMergeSheet
        open={Boolean(guestMergeCandidate)}
        guestDataset={guestMergeCandidate}
        targetAccountLabel={user?.displayName || user?.email || 'Account'}
        onMerge={mergeGuestData}
        onDiscard={discardGuestData}
        onDefer={deferGuestMerge}
      />

      {/* Modale risoluzione conflitti sincronizzazione (O04) */}
      <SyncConflictSheet
        open={conflictSheetOpen}
        conflicts={syncConflicts}
        onResolve={resolveConflict}
        onClose={() => setConflictSheetOpen(false)}
      />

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
