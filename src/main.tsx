import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/theme.css';
import { App } from './App';
import { registerSafeServiceWorker } from './offline/pwaManager';

// Service Worker con aggiornamento controllato dall'utente (O06 — mai perdita silenziosa di bozze)
registerSafeServiceWorker({
  onUpdateAvailable: () => {
    window.dispatchEvent(new CustomEvent('ritmo:sw-update-available'));
  },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
