import type { ReminderPreferences } from '../domain/types';

export type DevicePlatformKind =
  | 'ios_safari'
  | 'android_chromium'
  | 'desktop_chromium'
  | 'other';

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

const INSTALL_DISMISSED_KEY = 'ritmo_pwa_install_dismissed_v1';

export function detectDevicePlatform(): DevicePlatformKind {
  if (typeof navigator === 'undefined') return 'other';
  const ua = navigator.userAgent || '';
  const isIOS = /iPad|iPhone|iPod/i.test(ua) || (ua.includes('Mac') && 'ontouchend' in document);
  if (isIOS) return 'ios_safari';
  if (/Android/i.test(ua)) return 'android_chromium';
  if (/Chrome|Edg|Brave/i.test(ua)) return 'desktop_chromium';
  return 'other';
}

export function isRunningStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const mq = window.matchMedia?.('(display-mode: standalone)')?.matches ?? false;
  const navStandalone = Boolean((window.navigator as { standalone?: boolean }).standalone);
  return mq || navStandalone;
}

export function isInstallBannerDismissed(): boolean {
  if (typeof localStorage === 'undefined') return false;
  return localStorage.getItem(INSTALL_DISMISSED_KEY) === '1';
}

export function dismissInstallBanner(): void {
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem(INSTALL_DISMISSED_KEY, '1');
  }
}

export function resetInstallBannerDismissal(): void {
  if (typeof localStorage !== 'undefined') {
    localStorage.removeItem(INSTALL_DISMISSED_KEY);
  }
}

export function getInstallInstructions(platform: DevicePlatformKind): {
  title: string;
  steps: string[];
  note: string;
} {
  if (platform === 'ios_safari') {
    return {
      title: 'Installa Ritmo su iPhone / iPad (Safari)',
      steps: [
        'Apri Ritmo in Safari (non nel browser interno di un’altra app).',
        'Tocca il pulsante Condividi (icona quadrato con freccia verso l’alto).',
        'Scorri e seleziona «Aggiungi alla schermata Home», poi tocca Aggiungi.',
      ],
      note: 'Su iOS i promemoria Web Push richiedono l’app aperta dalla Schermata Home (iOS 16.4+).',
    };
  }
  if (platform === 'android_chromium') {
    return {
      title: 'Installa Ritmo su Android',
      steps: [
        'Se il pulsante «Installa Ritmo» è disponibile, toccalo e conferma.',
        'In alternativa apri il menu del browser (⋮) e scegli «Installa app» o «Aggiungi a schermata Home».',
      ],
      note: 'Una volta installata, Ritmo si avvia a schermo intero con icona dedicata.',
    };
  }
  return {
    title: 'Installa Ritmo su Desktop',
    steps: [
      'Usa il pulsante «Installa Ritmo» se supportato dal browser, oppure l’icona di installazione nella barra indirizzi.',
      'Su browser che non supportano il prompt nativo puoi comunque usare Ritmo come webapp HTTPS.',
    ],
    note: 'I browser non offrono un controllo universale e infallibile dell’installazione su tutti i dispositivi.',
  };
}

// =============================================================================
// Service Worker Lifecycle sicuro (O06 — mai perdita silenziosa di bozze/sessioni)
// =============================================================================
let waitingWorkerRef: ServiceWorker | null = null;
let reloadListening = false;

export function registerSafeServiceWorker(callbacks: {
  onUpdateAvailable: () => void;
}): void {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;

  if (!import.meta.env.PROD) {
    // In dev Vite rimuove SW obsoleti per non servire vecchi bundle HMR
    navigator.serviceWorker
      .getRegistrations()
      .then((regs) => regs.forEach((r) => void r.unregister()))
      .catch(() => undefined);
    return;
  }

  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('/sw.js')
      .then((registration) => {
        if (registration.waiting) {
          waitingWorkerRef = registration.waiting;
          callbacks.onUpdateAvailable();
        }
        registration.addEventListener('updatefound', () => {
          const newWorker = registration.installing;
          if (!newWorker) return;
          newWorker.addEventListener('statechange', () => {
            if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
              waitingWorkerRef = newWorker;
              callbacks.onUpdateAvailable();
            }
          });
        });
      })
      .catch(() => undefined);
  });

  if (!reloadListening) {
    reloadListening = true;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      window.location.reload();
    });
  }
}

export function applyWaitingServiceWorkerUpdate(): boolean {
  if (!waitingWorkerRef) return false;
  waitingWorkerRef.postMessage({ type: 'SKIP_WAITING' });
  waitingWorkerRef = null;
  return true;
}

// =============================================================================
// Web Push client helpers (N02–N04 — stato trasparente, nessuna promessa falsa)
// =============================================================================
export interface PushEnvironmentStatus {
  supported: boolean;
  permission: NotificationPermission | 'unsupported';
  vapidPublicKeyConfigured: boolean;
  requiresIosHomeScreen: boolean;
  isStandalone: boolean;
  platform: 'ios_pwa' | 'android_web' | 'desktop_web' | 'web';
}

export function getWebPushPublicKey(): string {
  return String(import.meta.env.VITE_WEB_PUSH_PUBLIC_KEY ?? '').trim();
}

export function getPushEnvironmentStatus(): PushEnvironmentStatus {
  const devPlatform = detectDevicePlatform();
  const standalone = isRunningStandalone();
  const hasNotif = typeof window !== 'undefined' && 'Notification' in window;
  const hasPush =
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    hasNotif;

  const platform: PushEnvironmentStatus['platform'] =
    devPlatform === 'ios_safari'
      ? 'ios_pwa'
      : devPlatform === 'android_chromium'
        ? 'android_web'
        : devPlatform === 'desktop_chromium'
          ? 'desktop_web'
          : 'web';

  return {
    supported: hasPush,
    permission: hasNotif ? Notification.permission : 'unsupported',
    vapidPublicKeyConfigured: getWebPushPublicKey().length >= 32,
    requiresIosHomeScreen: devPlatform === 'ios_safari' && !standalone,
    isStandalone: standalone,
    platform,
  };
}

export function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i++) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export interface BrowserPushSubscriptionKeys {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export async function subscribeCurrentDevicePush(
  vapidPublicKey: string,
): Promise<BrowserPushSubscriptionKeys> {
  if (!('Notification' in window) || !('serviceWorker' in navigator) || !('PushManager' in window)) {
    throw new Error('Questo browser non supporta le notifiche Web Push.');
  }
  if (!vapidPublicKey) {
    throw new Error(
      'Chiave pubblica VAPID (VITE_WEB_PUSH_PUBLIC_KEY) non configurata: Web Push richiede configurazione server.',
    );
  }

  // Consenso richiesto SOLO su azione esplicita dell'utente (SPEC §12)
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    throw new Error(
      permission === 'denied'
        ? 'Permesso notifiche negato nel browser. Puoi riabilitarlo dalle impostazioni del sito.'
        : 'Richiesta di permesso notifiche chiusa senza consenso.',
    );
  }

  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
    });
  }
  const json = sub.toJSON();
  const endpoint = json.endpoint ?? sub.endpoint;
  const p256dh = json.keys?.p256dh ?? '';
  const auth = json.keys?.auth ?? '';
  if (!endpoint || !p256dh || !auth) {
    throw new Error('Sottoscrizione Web Push incompleta restituita dal browser.');
  }
  return { endpoint, p256dh, auth };
}

export async function unsubscribeCurrentDevicePush(): Promise<string | null> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null;
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager?.getSubscription();
  if (!sub) return null;
  const endpoint = sub.endpoint;
  await sub.unsubscribe();
  return endpoint;
}

// =============================================================================
// Logica deterministica scheduler promemoria (speculare a ritmo-push-dispatch, N04)
// =============================================================================
export interface ScheduledReminderCandidate {
  kind: 'meal' | 'water' | 'sunday_summary';
  occurrenceKey: string;
  title: string;
  body: string;
  url: string;
}

export function evaluateDueReminders(
  prefs: ReminderPreferences,
  timezone: string,
  now: Date,
  alreadyDeliveredKeys: Set<string>,
): ScheduledReminderCandidate[] {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone || 'Europe/Rome',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    weekday: 'short',
    hour12: false,
  }).formatToParts(now);

  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  const dateIso = `${get('year')}-${get('month')}-${get('day')}`;
  const hhmm = `${get('hour')}:${get('minute')}`;
  const isSunday = get('weekday') === 'Sun';
  const discreet = prefs.discreet_lockscreen_text !== false;

  const due: ScheduledReminderCandidate[] = [];

  if (prefs.meals_enabled) {
    for (const [slot, time] of Object.entries(prefs.meal_times)) {
      if (time === hhmm) {
        const key = `meal:${slot}:${dateIso}`;
        if (!alreadyDeliveredKeys.has(key)) {
          due.push({
            kind: 'meal',
            occurrenceKey: key,
            title: 'Ritmo',
            body: discreet
              ? 'È il momento di registrare il tuo pasto.'
              : `Promemoria pasto: ${slot}.`,
            url: '/oggi',
          });
        }
      }
    }
  }

  if (prefs.water_enabled) {
    for (const time of prefs.water_times) {
      if (time === hhmm) {
        const key = `water:${time}:${dateIso}`;
        if (!alreadyDeliveredKeys.has(key)) {
          due.push({
            kind: 'water',
            occurrenceKey: key,
            title: 'Ritmo',
            body: 'Promemoria acqua: segna un bicchiere quando puoi.',
            url: '/oggi',
          });
        }
      }
    }
  }

  if (prefs.sunday_summary_enabled && isSunday && prefs.sunday_summary_time === hhmm) {
    const key = `sunday:${dateIso}`;
    if (!alreadyDeliveredKeys.has(key)) {
      due.push({
        kind: 'sunday_summary',
        occurrenceKey: key,
        title: 'Ritmo',
        body: 'Il tuo riepilogo settimanale è pronto da consultare.',
        url: '/oggi',
      });
    }
  }

  return due;
}
