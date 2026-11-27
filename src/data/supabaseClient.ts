import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() ?? '';
const supabasePublishableKey =
  (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined)?.trim() ?? '';

export const isSupabaseConfigured = Boolean(supabaseUrl && supabasePublishableKey);

let cachedClient: SupabaseClient | null = null;

export function getSupabaseClient(): SupabaseClient | null {
  if (!isSupabaseConfigured) return null;
  if (!cachedClient) {
    cachedClient = createClient(supabaseUrl, supabasePublishableKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        flowType: 'pkce',
      },
    });
  }
  return cachedClient;
}

/**
 * Pulisce eventuali parametri OAuth residui dall'URL dopo il callback
 * per evitare errori di token già usato su ricaricamenti o navigazioni ripetute.
 */
export function cleanAuthCallbackUrl(): void {
  if (typeof window === 'undefined') return;
  const url = new URL(window.location.href);
  const authParams = ['code', 'error', 'error_code', 'error_description', 'state'];
  let changed = false;
  for (const param of authParams) {
    if (url.searchParams.has(param)) {
      url.searchParams.delete(param);
      changed = true;
    }
  }
  if (changed) {
    window.history.replaceState({}, document.title, `${url.pathname}${url.search}${url.hash}`);
  }
}

export function mapAuthErrorToItalian(message: string): string {
  const lower = message.toLowerCase();
  if (lower.includes('provider is not enabled') || lower.includes('unsupported provider')) {
    return 'Accesso con Google non ancora attivo su questo progetto Supabase: abilitalo in Authentication → Providers → Google, oppure accedi subito con email e password.';
  }
  if (lower.includes('invalid login credentials')) {
    return 'Email o password non corrette. Controlla i dati e riprova.';
  }
  if (lower.includes('email not confirmed')) {
    return 'Conferma prima il tuo indirizzo email tramite il link ricevuto.';
  }
  if (lower.includes('user already registered')) {
    return 'Esiste già un account associato a questa email. Prova ad accedere.';
  }
  if (lower.includes('password should be at least')) {
    return 'La password deve contenere almeno 6 caratteri.';
  }
  if (lower.includes('rate limit') || lower.includes('too many requests')) {
    return 'Troppi tentativi ravvicinati. Attendi qualche istante e riprova.';
  }
  if (lower.includes('expired') || lower.includes('invalid flow state')) {
    return 'Il link o la sessione di accesso è scaduta. Avvia un nuovo accesso.';
  }
  return `Accesso non riuscito: ${message}`;
}
