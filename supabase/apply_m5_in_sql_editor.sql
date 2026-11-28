-- =============================================================================
-- Ritmo â€” Migrazione M5 (0010): Web Push per dispositivo, deduplica invii
-- e supporto revisioni per sincronizzazione offline/conflitti
-- Additive-only: non altera nÃ© distrugge dati di M1â€“M4.
-- =============================================================================

-- 1. Sottoscrizioni Web Push per dispositivo (SPEC Â§12, ARCHITETTURA Â§3 & Â§9)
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

-- 2. Log e deduplica invii notifiche (un invio per utente/dispositivo/occorrenza â€” N04)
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

-- =============================================================================
-- Ritmo â€” Migrazione M5 (0011): RLS, FORCE RLS e RPC transazionali
-- per Web Push, controllo conflitti di revisione (O04) e cancellazione dati (E04)
-- =============================================================================

-- Revoca accesso anonimo/pubblico
revoke all on public.push_subscriptions from anon, public;
revoke all on public.notification_deliveries from anon, public;

grant select, insert, update, delete on public.push_subscriptions to authenticated;
grant select, insert on public.notification_deliveries to authenticated;

-- Abilita e forza RLS owner-only su entrambe le tabelle M5
alter table public.push_subscriptions enable row level security;
alter table public.push_subscriptions force row level security;

drop policy if exists push_subscriptions_owner_select on public.push_subscriptions;
create policy push_subscriptions_owner_select on public.push_subscriptions
  for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists push_subscriptions_owner_insert on public.push_subscriptions;
create policy push_subscriptions_owner_insert on public.push_subscriptions
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists push_subscriptions_owner_update on public.push_subscriptions;
create policy push_subscriptions_owner_update on public.push_subscriptions
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists push_subscriptions_owner_delete on public.push_subscriptions;
create policy push_subscriptions_owner_delete on public.push_subscriptions
  for delete to authenticated
  using ((select auth.uid()) = user_id);

alter table public.notification_deliveries enable row level security;
alter table public.notification_deliveries force row level security;

drop policy if exists notification_deliveries_owner_select on public.notification_deliveries;
create policy notification_deliveries_owner_select on public.notification_deliveries
  for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists notification_deliveries_owner_insert on public.notification_deliveries;
create policy notification_deliveries_owner_insert on public.notification_deliveries
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

-- =============================================================================
-- RPC 1: Upsert sottoscrizione Web Push del dispositivo corrente (SECURITY INVOKER)
-- =============================================================================
create or replace function public.ritmo_upsert_push_subscription(
  p_endpoint text,
  p_p256dh text,
  p_auth text,
  p_device_label text default 'Dispositivo',
  p_platform text default 'web',
  p_user_agent text default null
)
returns public.push_subscriptions
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_row public.push_subscriptions;
begin
  if v_user_id is null then
    raise exception 'Autenticazione richiesta';
  end if;

  insert into public.push_subscriptions (
    user_id, endpoint, p256dh, auth, device_label, platform, user_agent, is_active, failure_count, last_error
  )
  values (
    v_user_id,
    trim(p_endpoint),
    trim(p_p256dh),
    trim(p_auth),
    coalesce(nullif(trim(p_device_label), ''), 'Dispositivo'),
    case when p_platform in ('ios_pwa', 'android_web', 'desktop_web', 'web') then p_platform else 'web' end,
    left(p_user_agent, 400),
    true,
    0,
    null
  )
  on conflict (user_id, endpoint) do update set
    p256dh = excluded.p256dh,
    auth = excluded.auth,
    device_label = excluded.device_label,
    platform = excluded.platform,
    user_agent = excluded.user_agent,
    is_active = true,
    failure_count = 0,
    last_error = null,
    updated_at = now()
  returning * into v_row;

  return v_row;
end;
$$;

revoke all on function public.ritmo_upsert_push_subscription(text, text, text, text, text, text) from anon, public;
grant execute on function public.ritmo_upsert_push_subscription(text, text, text, text, text, text) to authenticated;

-- =============================================================================
-- RPC 2: Verifica revisione acquisto prima di aggiornamento offline (O04)
-- Restituisce conflict=true con snapshot server se modificato da un altro dispositivo.
-- =============================================================================
create or replace function public.ritmo_check_purchase_revision(
  p_purchase_id uuid,
  p_expected_revision integer
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_row public.purchases;
begin
  if v_user_id is null then
    raise exception 'Autenticazione richiesta';
  end if;

  select * into v_row
  from public.purchases
  where id = p_purchase_id and user_id = v_user_id;

  if not found then
    return jsonb_build_object('exists', false, 'conflict', true, 'reason', 'deleted_on_server');
  end if;

  if p_expected_revision is not null and v_row.revision <> p_expected_revision then
    return jsonb_build_object(
      'exists', true,
      'conflict', true,
      'reason', 'revision_mismatch',
      'server_revision', v_row.revision,
      'server_purchase', jsonb_build_object(
        'id', v_row.id,
        'purchase_date', v_row.purchase_date,
        'store_name_snapshot', v_row.store_name_snapshot,
        'total_eur', v_row.total_eur,
        'notes', v_row.notes,
        'revision', v_row.revision,
        'updated_at', v_row.updated_at
      )
    );
  end if;

  return jsonb_build_object('exists', true, 'conflict', false, 'server_revision', v_row.revision);
end;
$$;

revoke all on function public.ritmo_check_purchase_revision(uuid, integer) from anon, public;
grant execute on function public.ritmo_check_purchase_revision(uuid, integer) to authenticated;

-- =============================================================================
-- RPC 3: Cancellazione integrale dei soli dati applicativi dell'utente (E04)
-- Mantiene l'account Auth; richiede frase di conferma esplicita 'ELIMINA DATI'.
-- Per cancellare anche l'account Auth e i file Storage si usa ritmo-delete-account.
-- =============================================================================
create or replace function public.ritmo_purge_user_app_data(
  p_confirmation_phrase text
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_user_id uuid := (select auth.uid());
begin
  if v_user_id is null then
    raise exception 'Autenticazione richiesta';
  end if;

  if upper(trim(coalesce(p_confirmation_phrase, ''))) <> 'ELIMINA DATI' then
    raise exception 'Frase di conferma non valida. Digita ELIMINA DATI.';
  end if;

  -- Rimuove tutti i dati applicativi dell'utente corrente (protetto da RLS owner-only)
  delete from public.notification_deliveries where user_id = v_user_id;
  delete from public.push_subscriptions where user_id = v_user_id;
  delete from public.comments where author_id = v_user_id;
  delete from public.reactions where user_id = v_user_id;
  delete from public.shared_recipe_items where owner_id = v_user_id;
  delete from public.shared_items where owner_id = v_user_id;
  delete from public.friend_requests where requester_id = v_user_id or recipient_id = v_user_id;
  delete from public.friendships where user_low_id = v_user_id or user_high_id = v_user_id;
  delete from public.blocks where blocker_id = v_user_id;
  delete from public.invite_tokens where owner_id = v_user_id;
  delete from public.referral_events where inviter_id = v_user_id;
  delete from public.sharing_preferences where user_id = v_user_id;
  delete from public.social_profiles where user_id = v_user_id;
  delete from public.ai_extraction_cache where user_id = v_user_id;

  delete from public.day_activities where user_id = v_user_id;
  delete from public.day_templates where user_id = v_user_id;
  delete from public.body_photos where user_id = v_user_id;
  delete from public.body_measurements where user_id = v_user_id;
  delete from public.cardio_logs where user_id = v_user_id;
  delete from public.workout_sets where user_id = v_user_id;
  delete from public.workout_sessions where user_id = v_user_id;
  delete from public.workout_template_exercises where user_id = v_user_id;
  delete from public.workout_templates where user_id = v_user_id;
  delete from public.exercises where user_id = v_user_id;

  delete from public.pantry_movements where user_id = v_user_id;
  delete from public.purchase_items where user_id = v_user_id;
  delete from public.purchases where user_id = v_user_id;
  delete from public.monthly_budgets where user_id = v_user_id;
  delete from public.stores where user_id = v_user_id;

  delete from public.water_events where user_id = v_user_id;
  delete from public.meal_log_items where user_id = v_user_id;
  delete from public.meal_logs where user_id = v_user_id;
  delete from public.planned_meals where user_id = v_user_id;
  delete from public.meal_plans where user_id = v_user_id;
  delete from public.recipe_ingredients where user_id = v_user_id;
  delete from public.recipes where user_id = v_user_id;
  delete from public.foods where user_id = v_user_id;
  delete from public.import_jobs where user_id = v_user_id;
  delete from public.documents where user_id = v_user_id;
  delete from public.nutrition_targets where user_id = v_user_id;
  delete from public.client_mutations where user_id = v_user_id;

  update public.profiles
  set
    height_cm = null,
    birth_year = null,
    activity_level = null,
    descriptive_goal = null,
    onboarding_completed_at = null,
    updated_at = now()
  where id = v_user_id;

  return jsonb_build_object('purged_app_data', true, 'account_retained', true);
end;
$$;

revoke all on function public.ritmo_purge_user_app_data(text) from anon, public;
grant execute on function public.ritmo_purge_user_app_data(text) to authenticated;
