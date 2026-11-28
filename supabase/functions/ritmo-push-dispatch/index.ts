// =============================================================================
// Ritmo — Supabase Edge Function: ritmo-push-dispatch (M5 Web Push reale)
//
// Due modalità strettamente autenticate (P05):
// 1. mode = 'test': richiede Bearer JWT dell'utente autenticato; invia un avviso
//    discreto solo ai dispositivi attivi dell'utente autenticato (mai a terzi).
// 2. mode = 'scheduled': richiede segreto cron dedicato nell'header
//    `x-ritmo-cron-secret` (confronto a tempo costante). Calcola l'orario locale
//    di ciascun utente nel proprio fuso (gestione ora legale) e deduplica ogni
//    invio tramite UNIQUE(user_id, subscription_id, occurrence_key) (N04).
//
// Nessun invio viene simulato se VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY /
// VAPID_SUBJECT non sono configurati nel backend (restituisce 503 esplicito).
// =============================================================================

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.8';
import webpush from 'npm:web-push@3.6.7';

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
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-ritmo-cron-secret',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
  };
}

function constantTimeEquals(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function getLocalClockParts(date: Date, timeZone: string): {
  dateIso: string;
  hhmm: string;
  weekdayIso: number; // 1=Mon .. 7=Sun
} {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      weekday: 'short',
      hour12: false,
    }).formatToParts(date);
    const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
    const mapWd: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };
    return {
      dateIso: `${get('year')}-${get('month')}-${get('day')}`,
      hhmm: `${get('hour')}:${get('minute')}`,
      weekdayIso: mapWd[get('weekday')] ?? 1,
    };
  } catch {
    const iso = date.toISOString();
    return {
      dateIso: iso.slice(0, 10),
      hhmm: iso.slice(11, 16),
      weekdayIso: date.getUTCDay() === 0 ? 7 : date.getUTCDay(),
    };
  }
}

interface PushPayload {
  title: string;
  body: string;
  url: string;
  tag: string;
}

function buildReminderPayload(kind: string, discreet: boolean, detail?: string): PushPayload {
  // Testo discreto di default (SPEC §12: nessun peso o dettaglio sensibile sulla schermata di blocco)
  if (kind === 'test') {
    return {
      title: 'Ritmo',
      body: 'Promemoria attivo su questo dispositivo.',
      url: '/profilo',
      tag: 'ritmo-test',
    };
  }
  if (kind === 'meal') {
    return {
      title: 'Ritmo',
      body: discreet ? 'È il momento di registrare il tuo pasto.' : `Promemoria pasto: ${detail ?? 'slot programmato'}.`,
      url: '/oggi',
      tag: 'ritmo-meal',
    };
  }
  if (kind === 'water') {
    return {
      title: 'Ritmo',
      body: 'Promemoria acqua: segna un bicchiere quando puoi.',
      url: '/oggi',
      tag: 'ritmo-water',
    };
  }
  if (kind === 'workout') {
    return {
      title: 'Ritmo',
      body: 'Hai una sessione di allenamento in programma oggi.',
      url: '/allenamento',
      tag: 'ritmo-workout',
    };
  }
  if (kind === 'sunday_summary') {
    return {
      title: 'Ritmo',
      body: 'Il tuo riepilogo settimanale è pronto da consultare.',
      url: '/oggi',
      tag: 'ritmo-sunday',
    };
  }
  return {
    title: 'Ritmo',
    body: 'Hai un aggiornamento nel tuo spazio personale.',
    url: '/oggi',
    tag: 'ritmo-reminder',
  };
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

  const vapidPublicKey = Deno.env.get('VAPID_PUBLIC_KEY') ?? '';
  const vapidPrivateKey = Deno.env.get('VAPID_PRIVATE_KEY') ?? '';
  const vapidSubject = Deno.env.get('VAPID_SUBJECT') ?? '';

  if (!vapidPublicKey || !vapidPrivateKey || !vapidSubject) {
    return new Response(
      JSON.stringify({
        ok: false,
        code: 'push_not_configured',
        error:
          'Web Push server non ancora configurato: imposta VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY e VAPID_SUBJECT nei segreti Supabase.',
      }),
      { status: 503, headers },
    );
  }

  webpush.setVapidDetails(vapidSubject, vapidPublicKey, vapidPrivateKey);

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? '';

  let body: { mode?: 'test' | 'scheduled'; subscription_id?: string };
  try {
    body = await req.json();
  } catch {
    body = { mode: 'test' };
  }

  // -------------------------------------------------------------------------
  // MODALITÀ 1: TEST INVIO UTENTE AUTENTICATO (solo propri dispositivi via RLS)
  // -------------------------------------------------------------------------
  if (body.mode !== 'scheduled') {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader?.startsWith('Bearer ')) {
      return new Response(JSON.stringify({ error: 'Sessione utente richiesta.' }), { status: 401, headers });
    }

    const userClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
    });

    const { data: userData, error: authErr } = await userClient.auth.getUser();
    if (authErr || !userData?.user) {
      return new Response(JSON.stringify({ error: 'Token utente non valido.' }), { status: 401, headers });
    }
    const userId = userData.user.id;

    let query = userClient
      .from('push_subscriptions')
      .select('*')
      .eq('user_id', userId)
      .eq('is_active', true);
    if (body.subscription_id) {
      query = query.eq('id', body.subscription_id);
    }
    const { data: subs, error: subsErr } = await query;
    if (subsErr) {
      return new Response(JSON.stringify({ error: 'Impossibile leggere i dispositivi registrati.' }), {
        status: 500,
        headers,
      });
    }
    if (!subs || subs.length === 0) {
      return new Response(
        JSON.stringify({ ok: false, error: 'Nessun dispositivo attivo registrato per questo account.' }),
        { status: 404, headers },
      );
    }

    const payload = buildReminderPayload('test', true);
    const occKey = `test:${Date.now()}`;
    let sent = 0;
    let failed = 0;

    for (const sub of subs) {
      try {
        const res = await webpush.sendNotification(
          { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
          JSON.stringify(payload),
          { TTL: 300 },
        );
        sent += 1;
        await userClient.from('notification_deliveries').insert({
          user_id: userId,
          subscription_id: sub.id,
          reminder_kind: 'test',
          occurrence_key: occKey,
          status: 'sent',
          http_status: res.statusCode ?? 201,
          sent_at: new Date().toISOString(),
        });
        await userClient
          .from('push_subscriptions')
          .update({ last_sent_at: new Date().toISOString(), failure_count: 0, last_error: null })
          .eq('id', sub.id)
          .eq('user_id', userId);
      } catch (err: unknown) {
        failed += 1;
        const statusCode =
          typeof err === 'object' && err !== null && 'statusCode' in err
            ? Number((err as { statusCode?: number }).statusCode)
            : 500;
        const expired = statusCode === 404 || statusCode === 410;
        await userClient
          .from('push_subscriptions')
          .update({
            is_active: expired ? false : sub.is_active,
            failure_count: Number(sub.failure_count ?? 0) + 1,
            last_error: String(err instanceof Error ? err.message : err).slice(0, 400),
          })
          .eq('id', sub.id)
          .eq('user_id', userId);
      }
    }

    return new Response(JSON.stringify({ ok: sent > 0, sent, failed }), { status: 200, headers });
  }

  // -------------------------------------------------------------------------
  // MODALITÀ 2: SCHEDULER CRON PROTETTO (N04 — mai pubblico, P05)
  // -------------------------------------------------------------------------
  const cronSecretExpected = Deno.env.get('RITMO_CRON_SECRET') ?? '';
  const cronSecretProvided = req.headers.get('x-ritmo-cron-secret') ?? '';
  if (!cronSecretExpected || !cronSecretProvided || !constantTimeEquals(cronSecretExpected, cronSecretProvided)) {
    return new Response(JSON.stringify({ error: 'Autorizzazione cron mancante o non valida.' }), {
      status: 403,
      headers,
    });
  }

  const secretKey = Deno.env.get('RITMO_SUPABASE_SECRET_KEY') ?? '';
  if (!secretKey) {
    return new Response(
      JSON.stringify({ error: 'RITMO_SUPABASE_SECRET_KEY non configurata per lo scheduler push.' }),
      { status: 503, headers },
    );
  }

  const adminClient = createClient(supabaseUrl, secretKey);
  const now = new Date();

  const { data: activeSubs, error: loadErr } = await adminClient
    .from('push_subscriptions')
    .select('id, user_id, endpoint, p256dh, auth, failure_count')
    .eq('is_active', true)
    .lt('failure_count', 5);

  if (loadErr || !activeSubs || activeSubs.length === 0) {
    return new Response(JSON.stringify({ ok: true, checked: 0, sent: 0 }), { status: 200, headers });
  }

  const userIds = Array.from(new Set(activeSubs.map((s) => s.user_id)));
  const { data: profiles } = await adminClient
    .from('profiles')
    .select('id, timezone, reminder_preferences_json')
    .in('id', userIds);

  const profileById = new Map((profiles ?? []).map((p) => [p.id, p]));
  let sentCount = 0;

  for (const sub of activeSubs) {
    const prof = profileById.get(sub.user_id);
    if (!prof) continue;
    const prefs = (prof.reminder_preferences_json ?? {}) as {
      meals_enabled?: boolean;
      meal_times?: Record<string, string>;
      water_enabled?: boolean;
      water_times?: string[];
      sunday_summary_enabled?: boolean;
      sunday_summary_time?: string;
      discreet_lockscreen_text?: boolean;
    };
    const tz = prof.timezone || 'Europe/Rome';
    const clock = getLocalClockParts(now, tz);
    const discreet = prefs.discreet_lockscreen_text !== false;

    const candidates: Array<{ kind: string; occ: string; detail?: string }> = [];
    if (prefs.meals_enabled && prefs.meal_times) {
      for (const [slot, hhmm] of Object.entries(prefs.meal_times)) {
        if (hhmm === clock.hhmm) {
          candidates.push({ kind: 'meal', occ: `meal:${slot}:${clock.dateIso}`, detail: slot });
        }
      }
    }
    if (prefs.water_enabled && Array.isArray(prefs.water_times)) {
      for (const hhmm of prefs.water_times) {
        if (hhmm === clock.hhmm) {
          candidates.push({ kind: 'water', occ: `water:${hhmm}:${clock.dateIso}` });
        }
      }
    }
    if (prefs.sunday_summary_enabled && clock.weekdayIso === 7 && prefs.sunday_summary_time === clock.hhmm) {
      candidates.push({ kind: 'sunday_summary', occ: `sunday:${clock.dateIso}` });
    }

    for (const c of candidates) {
      // Deduplica server tramite UNIQUE(user_id, subscription_id, occurrence_key)
      const { error: dedupErr } = await adminClient.from('notification_deliveries').insert({
        user_id: sub.user_id,
        subscription_id: sub.id,
        reminder_kind: c.kind,
        occurrence_key: c.occ,
        status: 'queued',
      });
      if (dedupErr) {
        // Già inviato o accodato per questo dispositivo/occorrenza
        continue;
      }

      const payload = buildReminderPayload(c.kind, discreet, c.detail);
      try {
        const res = await webpush.sendNotification(
          { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
          JSON.stringify(payload),
          { TTL: 900 },
        );
        sentCount += 1;
        await adminClient
          .from('notification_deliveries')
          .update({ status: 'sent', http_status: res.statusCode ?? 201, sent_at: new Date().toISOString() })
          .eq('user_id', sub.user_id)
          .eq('subscription_id', sub.id)
          .eq('occurrence_key', c.occ);
        await adminClient
          .from('push_subscriptions')
          .update({ last_sent_at: new Date().toISOString(), failure_count: 0, last_error: null })
          .eq('id', sub.id);
      } catch (err: unknown) {
        const statusCode =
          typeof err === 'object' && err !== null && 'statusCode' in err
            ? Number((err as { statusCode?: number }).statusCode)
            : 500;
        const expired = statusCode === 404 || statusCode === 410;
        await adminClient
          .from('notification_deliveries')
          .update({
            status: expired ? 'expired' : 'failed',
            http_status: statusCode,
            error_message: String(err instanceof Error ? err.message : err).slice(0, 400),
          })
          .eq('user_id', sub.user_id)
          .eq('subscription_id', sub.id)
          .eq('occurrence_key', c.occ);
        await adminClient
          .from('push_subscriptions')
          .update({
            is_active: expired ? false : true,
            failure_count: Number(sub.failure_count ?? 0) + 1,
            last_error: String(err instanceof Error ? err.message : err).slice(0, 400),
          })
          .eq('id', sub.id);
      }
    }
  }

  return new Response(
    JSON.stringify({ ok: true, checked: activeSubs.length, sent: sentCount }),
    { status: 200, headers },
  );
});
