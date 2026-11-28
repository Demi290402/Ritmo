-- =============================================================================
-- Ritmo — Migrazione M5 (0010): Web Push per dispositivo, deduplica invii
-- e supporto revisioni per sincronizzazione offline/conflitti
-- Additive-only: non altera né distrugge dati di M1–M4.
-- =============================================================================

-- 1. Sottoscrizioni Web Push per dispositivo (SPEC §12, ARCHITETTURA §3 & §9)
create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null check (char_length(endpoint) between 16 and 2000),
  p256dh text not null check (char_length(p256dh) between 16 and 512),
  auth text not null check (char_length(auth) between 8 and 256),
  device_label text not null default 'Dispositivo' check (char_length(device_label) <= 120),
  platform text not null default 'web' check (platform in ('ios_pwa', 'android_web', 'desktop_web', 'web')),
  user_agent text check (user_agent is null or char_length(user_agent) <= 400),
  is_active boolean not null default true,
  failure_count integer not null default 0 check (failure_count >= 0),
  last_error text check (last_error is null or char_length(last_error) <= 500),
  last_sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, endpoint),
  unique (user_id, id)
);

create index if not exists idx_push_subscriptions_user_active
  on public.push_subscriptions(user_id, is_active);

-- 2. Log e deduplica invii notifiche (un invio per utente/dispositivo/occorrenza — N04)
create table if not exists public.notification_deliveries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  subscription_id uuid not null,
  reminder_kind text not null check (
    reminder_kind in ('meal', 'workout', 'water', 'sunday_summary', 'budget', 'test')
  ),
  occurrence_key text not null check (char_length(occurrence_key) between 4 and 160),
  status text not null default 'queued' check (status in ('queued', 'sent', 'failed', 'expired')),
  http_status integer,
  error_message text check (error_message is null or char_length(error_message) <= 500),
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (user_id, subscription_id)
    references public.push_subscriptions(user_id, id) on delete cascade,
  unique (user_id, subscription_id, occurrence_key)
);

create index if not exists idx_notification_deliveries_user_created
  on public.notification_deliveries(user_id, created_at desc);

-- Trigger updated_at per push_subscriptions (riusa public.ritmo_touch_updated_at da M1)
drop trigger if exists trg_push_subscriptions_touch on public.push_subscriptions;
create trigger trg_push_subscriptions_touch
  before update on public.push_subscriptions
  for each row execute function public.ritmo_touch_updated_at();
