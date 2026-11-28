// =============================================================================
// Ritmo — Supabase Edge Function: ritmo-delete-account (M5 — E04 & P05)
//
// Cancellazione definitiva dell'intero account Auth + file Storage privati +
// tutte le righe applicative, condivisioni, token invito e sottoscrizioni push.
//
// Invarianti di sicurezza:
// - L'ID utente deriva ESCLUSIVAMENTE dal JWT autenticato, mai dal body JSON.
// - Richiede frase di conferma esplicita (`ELIMINA ACCOUNT`).
// - Richiede riautenticazione recente (password verificata su Supabase Auth
//   oppure sessione Auth emessa negli ultimi 10 minuti per login OAuth/Google).
// - Usa `RITMO_SUPABASE_SECRET_KEY` (mai esposta al frontend) solo dopo tutte
//   le verifiche di identità e consenso.
// =============================================================================

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.8';

const REAUTH_MAX_AGE_SECONDS = 600; // 10 minuti
const ALLOWED_ORIGINS = (Deno.env.get('ALLOWED_ORIGINS') ?? '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

function corsHeaders(origin: string | null): Record<string, string> {
  const allowedOrigin =
    origin && (ALLOWED_ORIGINS.length === 0 || ALLOWED_ORIGINS.includes(origin))
      ? origin
      : ALLOWED_ORIGINS[0] ?? '*';
  return {
    'Access-Control-Allow-Origin': allowedOrigin,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
  };
}

function decodeJwtIat(token: string): number | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const json = atob(base64);
    const payload = JSON.parse(json) as { iat?: number };
    return typeof payload.iat === 'number' ? payload.iat : null;
  } catch {
    return null;
  }
}

async function removeUserStoragePrefix(
  adminClient: ReturnType<typeof createClient>,
  bucket: string,
  userId: string,
): Promise<number> {
  let removed = 0;
  const queue: string[] = [userId];
  const filePaths: string[] = [];

  while (queue.length > 0) {
    const prefix = queue.shift()!;
    const { data: items, error } = await adminClient.storage.from(bucket).list(prefix, { limit: 500 });
    if (error || !items) continue;
    for (const item of items) {
      const fullPath = `${prefix}/${item.name}`;
      if (item.id === null) {
        queue.push(fullPath);
      } else {
        filePaths.push(fullPath);
      }
    }
  }

  for (let i = 0; i < filePaths.length; i += 100) {
    const chunk = filePaths.slice(i, i + 100);
    const { error } = await adminClient.storage.from(bucket).remove(chunk);
    if (!error) removed += chunk.length;
  }

  return removed;
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get('origin');
  const headers = { ...corsHeaders(origin), 'Content-Type': 'application/json' };

  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers });
  }
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Metodo non consentito.' }), { status: 405, headers });
  }

  // 1. Verifica identità dal JWT (mai dal body — P05)
  const authHeader = req.headers.get('Authorization');
  if (!authHeader?.startsWith('Bearer ')) {
    return new Response(JSON.stringify({ error: 'Autenticazione richiesta.' }), { status: 401, headers });
  }
  const jwt = authHeader.slice(7).trim();

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
  const secretKey = Deno.env.get('RITMO_SUPABASE_SECRET_KEY') ?? '';

  if (!secretKey) {
    return new Response(
      JSON.stringify({
        ok: false,
        code: 'delete_endpoint_not_configured',
        error:
          'Endpoint cancellazione account non ancora configurato sul server (manca RITMO_SUPABASE_SECRET_KEY).',
      }),
      { status: 503, headers },
    );
  }

  const userClient = createClient(supabaseUrl, supabaseAnonKey, {
    global: { headers: { Authorization: authHeader } },
  });

  const { data: userData, error: userErr } = await userClient.auth.getUser();
  if (userErr || !userData?.user) {
    return new Response(JSON.stringify({ error: 'Sessione utente non valida.' }), { status: 401, headers });
  }

  const user = userData.user;

  let body: { confirmation_phrase?: string; password?: string };
  try {
    body = await req.json();
  } catch {
    return new Response(JSON.stringify({ error: 'Richiesta JSON non valida.' }), { status: 400, headers });
  }

  if (String(body.confirmation_phrase ?? '').trim().toUpperCase() !== 'ELIMINA ACCOUNT') {
    return new Response(
      JSON.stringify({ error: 'Conferma mancante: digita esattamente ELIMINA ACCOUNT.' }),
      { status: 400, headers },
    );
  }

  // 2. Riautenticazione obbligatoria per operazione sensibile (E04)
  let reauthenticated = false;
  if (body.password && user.email) {
    const verifyClient = createClient(supabaseUrl, supabaseAnonKey);
    const { error: signInErr } = await verifyClient.auth.signInWithPassword({
      email: user.email,
      password: body.password,
    });
    if (signInErr) {
      return new Response(JSON.stringify({ error: 'Password di riautenticazione non corretta.' }), {
        status: 403,
        headers,
      });
    }
    reauthenticated = true;
  } else {
    // Per accessi OAuth/Google richiede sessione emessa/rinnovata di recente (<= 10 minuti)
    const lastSignInMs = user.last_sign_in_at ? Date.parse(user.last_sign_in_at) : 0;
    const tokenIatSec = decodeJwtIat(jwt);
    const nowSec = Math.floor(Date.now() / 1000);
    const freshSignIn = lastSignInMs > 0 && Date.now() - lastSignInMs <= REAUTH_MAX_AGE_SECONDS * 1000;
    const freshToken = tokenIatSec !== null && nowSec - tokenIatSec <= REAUTH_MAX_AGE_SECONDS;
    reauthenticated = freshSignIn || freshToken;
  }

  if (!reauthenticated) {
    return new Response(
      JSON.stringify({
        ok: false,
        code: 'reauth_required',
        error:
          'Per eliminare l’account è richiesta una riautenticazione recente: inserisci la password oppure esci e rientra con Google prima di procedere.',
      }),
      { status: 403, headers },
    );
  }

  // 3. Rimozione file privati Storage + righe + account Auth (solo user.id dal JWT)
  const adminClient = createClient(supabaseUrl, secretKey);
  const removedDocs = await removeUserStoragePrefix(adminClient, 'ritmo-documents', user.id);
  const removedMedia = await removeUserStoragePrefix(adminClient, 'ritmo-media', user.id);

  // Elimina utente Auth → CASCADE rimuove tutte le tabelle collegate (incluse social, inviti, push)
  const { error: deleteErr } = await adminClient.auth.admin.deleteUser(user.id);
  if (deleteErr) {
    return new Response(
      JSON.stringify({ error: 'Errore durante la cancellazione account sul server.' }),
      { status: 500, headers },
    );
  }

  return new Response(
    JSON.stringify({
      ok: true,
      deleted_account: true,
      storage_files_removed: removedDocs + removedMedia,
    }),
    { status: 200, headers },
  );
});
