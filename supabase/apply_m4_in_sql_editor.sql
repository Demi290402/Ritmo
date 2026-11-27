-- Ritmo — Script cumulativo M4 per Supabase SQL Editor (da eseguire DOPO M1, M2 e M3)
-- Contiene esattamente le migrazioni 202611270008 e 202611270009.

-- Ritmo — Migrazione 0008 (M4): Foto pasti, cache AI privata, profilo sociale, amicizie, blocchi, condivisioni e inviti
-- Migrazione puramente additiva: non modifica né elimina alcun dato M1–M3.

-- =============================================================================
-- 1. FOTO SINGOLO PASTO CONSUMATO (distinta da recipes.image_storage_path)
-- =============================================================================

alter table public.meal_logs
  add column if not exists photo_storage_path text;

-- =============================================================================
-- 2. CACHE ESTRAZIONE AI PRIVATA PER UTENTE (F07: deduplica per hash+parser)
-- =============================================================================

create table if not exists public.ai_extraction_cache (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  document_id uuid,
  file_sha256 text not null,
  parser_version text not null,
  extraction_kind text not null check (extraction_kind in ('receipt', 'pdf_ocr', 'image_ocr')),
  model_used text not null,
  status text not null default 'completed' check (status in ('processing', 'completed', 'failed')),
  result_json jsonb not null default '{}'::jsonb,
  prompt_tokens integer,
  output_tokens integer,
  error_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, id),
  unique (user_id, file_sha256, parser_version, extraction_kind),
  constraint fk_ai_cache_document foreign key (user_id, document_id)
    references public.documents(user_id, id) on delete set null
);

create index if not exists idx_ai_cache_user_date on public.ai_extraction_cache(user_id, created_at desc);

drop trigger if exists trg_ai_extraction_cache_touch on public.ai_extraction_cache;
create trigger trg_ai_extraction_cache_touch
  before update on public.ai_extraction_cache
  for each row execute function public.ritmo_touch_updated_at();

-- =============================================================================
-- 3. PROFILO SOCIALE MINIMO E PREFERENZE DI CONDIVISIONE (S01)
--    Separato da public.profiles (nessuna email, anno nascita, peso o note cliniche!)
-- =============================================================================

create table if not exists public.social_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  username text not null,
  normalized_username text not null unique check (normalized_username ~ '^[a-z0-9_]{3,24}$'),
  display_name text not null default '',
  avatar_storage_path text,
  friend_code text not null unique check (char_length(friend_code) between 6 and 24),
  friend_code_rotated_at timestamptz not null default now(),
  revision integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_social_profiles_display on public.social_profiles(lower(display_name));

drop trigger if exists trg_social_profiles_touch on public.social_profiles;
create trigger trg_social_profiles_touch
  before update on public.social_profiles
  for each row execute function public.ritmo_touch_updated_at();

-- 5 interruttori TUTTI SPENTI alla creazione (S01).
-- Diario pasti, spesa/scontrini, documenti, foto corpo e circonferenze dettagliate non sono condivisibili.
create table if not exists public.sharing_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  share_workouts_pr boolean not null default false,
  share_recipes_photos boolean not null default false,
  share_consistency boolean not null default false,
  share_weight_trend boolean not null default false,
  share_weekly_plan boolean not null default false,
  revision integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists trg_sharing_preferences_touch on public.sharing_preferences;
create trigger trg_sharing_preferences_touch
  before update on public.sharing_preferences
  for each row execute function public.ritmo_touch_updated_at();

-- =============================================================================
-- 4. RICHIESTE AMICIZIA, AMICIZIE RECIPROCHE E BLOCCHI (S02, S05)
-- =============================================================================

create table if not exists public.friend_requests (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null references auth.users(id) on delete cascade,
  recipient_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'rejected', 'cancelled')),
  via_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (requester_id <> recipient_id)
);

-- Una sola richiesta pendente per coppia non ordinata
create unique index if not exists uq_friend_requests_pending_pair
  on public.friend_requests (least(requester_id, recipient_id), greatest(requester_id, recipient_id))
  where status = 'pending';

create index if not exists idx_friend_requests_recipient on public.friend_requests(recipient_id, status);
create index if not exists idx_friend_requests_requester on public.friend_requests(requester_id, status);

drop trigger if exists trg_friend_requests_touch on public.friend_requests;
create trigger trg_friend_requests_touch
  before update on public.friend_requests
  for each row execute function public.ritmo_touch_updated_at();

create table if not exists public.friendships (
  id uuid primary key default gen_random_uuid(),
  user_low_id uuid not null references auth.users(id) on delete cascade,
  user_high_id uuid not null references auth.users(id) on delete cascade,
  created_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  check (user_low_id < user_high_id),
  unique (user_low_id, user_high_id)
);

create index if not exists idx_friendships_low on public.friendships(user_low_id);
create index if not exists idx_friendships_high on public.friendships(user_high_id);

create table if not exists public.blocks (
  id uuid primary key default gen_random_uuid(),
  blocker_id uuid not null references auth.users(id) on delete cascade,
  blocked_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  check (blocker_id <> blocked_id),
  unique (blocker_id, blocked_id)
);

create index if not exists idx_blocks_blocker on public.blocks(blocker_id);
create index if not exists idx_blocks_blocked on public.blocks(blocked_id);

-- =============================================================================
-- 5. CONTENUTI CONDIVISI ESPLICITI, SNAPSHOT RICETTE, APPLAUSI E COMMENTI (S03–S07)
--    Non espongono mai le tabelle private; ogni elemento contiene solo il payload
--    deliberatamente autorizzato per la categoria scelta.
-- =============================================================================

create table if not exists public.shared_items (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  category text not null check (
    category in ('workouts_pr', 'recipes_photos', 'consistency', 'weight_trend', 'weekly_plan')
  ),
  title text not null,
  summary_text text not null default '',
  payload_json jsonb not null default '{}'::jsonb,
  revoked_at timestamptz,
  revision integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_id, id)
);

create index if not exists idx_shared_items_owner on public.shared_items(owner_id, created_at desc);

drop trigger if exists trg_shared_items_touch on public.shared_items;
create trigger trg_shared_items_touch
  before update on public.shared_items
  for each row execute function public.ritmo_touch_updated_at();

create table if not exists public.shared_recipe_items (
  id uuid primary key default gen_random_uuid(),
  shared_item_id uuid not null references public.shared_items(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  recipe_title text not null,
  recipe_category text not null default 'Pasto principale',
  servings numeric(6, 2) not null default 1 check (servings > 0),
  prep_minutes integer,
  logistics_label text not null default 'A casa',
  requires_fridge boolean not null default false,
  requires_microwave boolean not null default false,
  preparation_notes text,
  totals_json jsonb not null default '{}'::jsonb,
  ingredients_json jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  unique (shared_item_id),
  constraint fk_sri_shared_item foreign key (owner_id, shared_item_id)
    references public.shared_items(owner_id, id) on delete cascade
);

create table if not exists public.reactions (
  id uuid primary key default gen_random_uuid(),
  shared_item_id uuid not null references public.shared_items(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  reaction_type text not null default 'applause' check (reaction_type in ('applause')),
  created_at timestamptz not null default now(),
  unique (shared_item_id, user_id)
);

create index if not exists idx_reactions_item on public.reactions(shared_item_id);

create table if not exists public.comments (
  id uuid primary key default gen_random_uuid(),
  shared_item_id uuid not null references public.shared_items(id) on delete cascade,
  author_id uuid not null references auth.users(id) on delete cascade,
  body text not null check (char_length(trim(body)) between 1 and 280),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_comments_item on public.comments(shared_item_id, created_at asc);

drop trigger if exists trg_comments_touch on public.comments;
create trigger trg_comments_touch
  before update on public.comments
  for each row execute function public.ritmo_touch_updated_at();

-- =============================================================================
-- 6. TOKEN INVITO CASUALI (HASH) E REFERRAL (separato dal consenso amicizia)
-- =============================================================================

create table if not exists public.invite_tokens (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  token_hash text not null unique,
  token_preview text not null,
  expires_at timestamptz not null,
  max_uses integer not null default 10 check (max_uses > 0 and max_uses <= 100),
  uses_count integer not null default 0 check (uses_count >= 0),
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  unique (owner_id, id)
);

create table if not exists public.referral_events (
  id uuid primary key default gen_random_uuid(),
  invite_token_id uuid not null references public.invite_tokens(id) on delete cascade,
  inviter_id uuid not null references auth.users(id) on delete cascade,
  invited_user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (invite_token_id, invited_user_id)
);


-- Ritmo — Migrazione 0009 (M4): RLS sociale server-side, revoca/blocchi e RPC transazionali (S01–S07, P08)

-- Revoca accesso anonimo/pubblico su tutte le nuove tabelle M4
revoke all on public.ai_extraction_cache from anon, public;
revoke all on public.social_profiles from anon, public;
revoke all on public.sharing_preferences from anon, public;
revoke all on public.friend_requests from anon, public;
revoke all on public.friendships from anon, public;
revoke all on public.blocks from anon, public;
revoke all on public.shared_items from anon, public;
revoke all on public.shared_recipe_items from anon, public;
revoke all on public.reactions from anon, public;
revoke all on public.comments from anon, public;
revoke all on public.invite_tokens from anon, public;
revoke all on public.referral_events from anon, public;

-- Grant minimi ad authenticated (tutto filtrato da RLS)
grant select, insert, update, delete on public.ai_extraction_cache to authenticated;
grant select, insert, update, delete on public.social_profiles to authenticated;
grant select, insert, update, delete on public.sharing_preferences to authenticated;
grant select, insert, update, delete on public.friend_requests to authenticated;
grant select, insert, delete on public.friendships to authenticated;
grant select, insert, delete on public.blocks to authenticated;
grant select, insert, update, delete on public.shared_items to authenticated;
grant select, insert, update, delete on public.shared_recipe_items to authenticated;
grant select, insert, delete on public.reactions to authenticated;
grant select, insert, update, delete on public.comments to authenticated;
grant select, insert, update, delete on public.invite_tokens to authenticated;
grant select, insert on public.referral_events to authenticated;

-- Abilita e forza RLS su tutte le tabelle M4
alter table public.ai_extraction_cache enable row level security;
alter table public.ai_extraction_cache force row level security;

alter table public.social_profiles enable row level security;
alter table public.social_profiles force row level security;

alter table public.sharing_preferences enable row level security;
alter table public.sharing_preferences force row level security;

alter table public.friend_requests enable row level security;
alter table public.friend_requests force row level security;

alter table public.friendships enable row level security;
alter table public.friendships force row level security;

alter table public.blocks enable row level security;
alter table public.blocks force row level security;

alter table public.shared_items enable row level security;
alter table public.shared_items force row level security;

alter table public.shared_recipe_items enable row level security;
alter table public.shared_recipe_items force row level security;

alter table public.reactions enable row level security;
alter table public.reactions force row level security;

alter table public.comments enable row level security;
alter table public.comments force row level security;

alter table public.invite_tokens enable row level security;
alter table public.invite_tokens force row level security;

alter table public.referral_events enable row level security;
alter table public.referral_events force row level security;

-- =============================================================================
-- FUNZIONI HELPER SERVER-SIDE (SECURITY INVOKER, search_path fissato)
-- =============================================================================

create or replace function public.ritmo_is_blocked_between(p_a uuid, p_b uuid)
returns boolean
language sql
stable
security invoker
set search_path = public
as $$
  select exists (
    select 1 from public.blocks b
    where (b.blocker_id = p_a and b.blocked_id = p_b)
       or (b.blocker_id = p_b and b.blocked_id = p_a)
  );
$$;

create or replace function public.ritmo_are_friends(p_a uuid, p_b uuid)
returns boolean
language sql
stable
security invoker
set search_path = public
as $$
  select exists (
    select 1 from public.friendships f
    where f.user_low_id = least(p_a, p_b)
      and f.user_high_id = greatest(p_a, p_b)
  );
$$;

create or replace function public.ritmo_can_read_shared_item(
  p_owner_id uuid,
  p_category text,
  p_revoked_at timestamptz
)
returns boolean
language sql
stable
security invoker
set search_path = public
as $$
  select
    (select auth.uid()) is not null
    and (
      (select auth.uid()) = p_owner_id
      or (
        p_revoked_at is null
        and public.ritmo_are_friends((select auth.uid()), p_owner_id)
        and not public.ritmo_is_blocked_between((select auth.uid()), p_owner_id)
        and exists (
          select 1
          from public.sharing_preferences sp
          where sp.user_id = p_owner_id
            and (
              (p_category = 'workouts_pr' and sp.share_workouts_pr = true)
              or (p_category = 'recipes_photos' and sp.share_recipes_photos = true)
              or (p_category = 'consistency' and sp.share_consistency = true)
              or (p_category = 'weight_trend' and sp.share_weight_trend = true)
              or (p_category = 'weekly_plan' and sp.share_weekly_plan = true)
            )
        )
      )
    );
$$;

grant execute on function public.ritmo_is_blocked_between(uuid, uuid) to authenticated;
grant execute on function public.ritmo_are_friends(uuid, uuid) to authenticated;
grant execute on function public.ritmo_can_read_shared_item(uuid, text, timestamptz) to authenticated;

-- =============================================================================
-- POLICY RLS GRANULARI
-- =============================================================================

-- 1. ai_extraction_cache: strettamente owner-only
drop policy if exists ai_cache_select_own on public.ai_extraction_cache;
create policy ai_cache_select_own on public.ai_extraction_cache
  for select to authenticated using ((select auth.uid()) = user_id);
drop policy if exists ai_cache_insert_own on public.ai_extraction_cache;
create policy ai_cache_insert_own on public.ai_extraction_cache
  for insert to authenticated with check ((select auth.uid()) = user_id);
drop policy if exists ai_cache_update_own on public.ai_extraction_cache;
create policy ai_cache_update_own on public.ai_extraction_cache
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
drop policy if exists ai_cache_delete_own on public.ai_extraction_cache;
create policy ai_cache_delete_own on public.ai_extraction_cache
  for delete to authenticated using ((select auth.uid()) = user_id);

-- 2. social_profiles: leggibile da utenti autenticati non bloccati (solo campi minimi, nessuna email/peso!)
drop policy if exists social_profiles_select_visible on public.social_profiles;
create policy social_profiles_select_visible on public.social_profiles
  for select to authenticated
  using (
    (select auth.uid()) = user_id
    or not public.ritmo_is_blocked_between((select auth.uid()), user_id)
  );
drop policy if exists social_profiles_insert_own on public.social_profiles;
create policy social_profiles_insert_own on public.social_profiles
  for insert to authenticated with check ((select auth.uid()) = user_id);
drop policy if exists social_profiles_update_own on public.social_profiles;
create policy social_profiles_update_own on public.social_profiles
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
drop policy if exists social_profiles_delete_own on public.social_profiles;
create policy social_profiles_delete_own on public.social_profiles
  for delete to authenticated using ((select auth.uid()) = user_id);

-- 3. sharing_preferences: proprietario + lettura booleani per amici accettati non bloccati (necessaria al check RLS)
drop policy if exists sharing_preferences_select on public.sharing_preferences;
create policy sharing_preferences_select on public.sharing_preferences
  for select to authenticated
  using (
    (select auth.uid()) = user_id
    or (
      public.ritmo_are_friends((select auth.uid()), user_id)
      and not public.ritmo_is_blocked_between((select auth.uid()), user_id)
    )
  );
drop policy if exists sharing_preferences_insert_own on public.sharing_preferences;
create policy sharing_preferences_insert_own on public.sharing_preferences
  for insert to authenticated with check ((select auth.uid()) = user_id);
drop policy if exists sharing_preferences_update_own on public.sharing_preferences;
create policy sharing_preferences_update_own on public.sharing_preferences
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
drop policy if exists sharing_preferences_delete_own on public.sharing_preferences;
create policy sharing_preferences_delete_own on public.sharing_preferences
  for delete to authenticated using ((select auth.uid()) = user_id);

-- 4. friend_requests
drop policy if exists friend_requests_select_involved on public.friend_requests;
create policy friend_requests_select_involved on public.friend_requests
  for select to authenticated
  using ((select auth.uid()) in (requester_id, recipient_id));
drop policy if exists friend_requests_insert_requester on public.friend_requests;
create policy friend_requests_insert_requester on public.friend_requests
  for insert to authenticated
  with check (
    (select auth.uid()) = requester_id
    and requester_id <> recipient_id
    and not public.ritmo_is_blocked_between(requester_id, recipient_id)
  );
drop policy if exists friend_requests_update_involved on public.friend_requests;
create policy friend_requests_update_involved on public.friend_requests
  for update to authenticated
  using ((select auth.uid()) in (requester_id, recipient_id))
  with check ((select auth.uid()) in (requester_id, recipient_id));
drop policy if exists friend_requests_delete_involved on public.friend_requests;
create policy friend_requests_delete_involved on public.friend_requests
  for delete to authenticated
  using ((select auth.uid()) in (requester_id, recipient_id));

-- 5. friendships
drop policy if exists friendships_select_involved on public.friendships;
create policy friendships_select_involved on public.friendships
  for select to authenticated
  using ((select auth.uid()) in (user_low_id, user_high_id));
drop policy if exists friendships_insert_involved on public.friendships;
create policy friendships_insert_involved on public.friendships
  for insert to authenticated
  with check (
    (select auth.uid()) in (user_low_id, user_high_id)
    and not public.ritmo_is_blocked_between(user_low_id, user_high_id)
  );
drop policy if exists friendships_delete_involved on public.friendships;
create policy friendships_delete_involved on public.friendships
  for delete to authenticated
  using ((select auth.uid()) in (user_low_id, user_high_id));

-- 6. blocks (visibile ai coinvolti per la verifica RLS; solo il blocker crea/rimuove)
drop policy if exists blocks_select_involved on public.blocks;
create policy blocks_select_involved on public.blocks
  for select to authenticated
  using ((select auth.uid()) in (blocker_id, blocked_id));
drop policy if exists blocks_insert_blocker on public.blocks;
create policy blocks_insert_blocker on public.blocks
  for insert to authenticated
  with check ((select auth.uid()) = blocker_id and blocker_id <> blocked_id);
drop policy if exists blocks_delete_blocker on public.blocks;
create policy blocks_delete_blocker on public.blocks
  for delete to authenticated
  using ((select auth.uid()) = blocker_id);

-- 7. shared_items & shared_recipe_items (S03, S04, S05: controllo server per amicizia, blocco, revoca e categoria!)
drop policy if exists shared_items_select_authorized on public.shared_items;
create policy shared_items_select_authorized on public.shared_items
  for select to authenticated
  using (public.ritmo_can_read_shared_item(owner_id, category, revoked_at));
drop policy if exists shared_items_insert_own on public.shared_items;
create policy shared_items_insert_own on public.shared_items
  for insert to authenticated with check ((select auth.uid()) = owner_id);
drop policy if exists shared_items_update_own on public.shared_items;
create policy shared_items_update_own on public.shared_items
  for update to authenticated using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);
drop policy if exists shared_items_delete_own on public.shared_items;
create policy shared_items_delete_own on public.shared_items
  for delete to authenticated using ((select auth.uid()) = owner_id);

drop policy if exists shared_recipe_items_select_authorized on public.shared_recipe_items;
create policy shared_recipe_items_select_authorized on public.shared_recipe_items
  for select to authenticated
  using (
    exists (
      select 1 from public.shared_items si
      where si.id = shared_item_id
        and public.ritmo_can_read_shared_item(si.owner_id, si.category, si.revoked_at)
    )
  );
drop policy if exists shared_recipe_items_insert_own on public.shared_recipe_items;
create policy shared_recipe_items_insert_own on public.shared_recipe_items
  for insert to authenticated with check ((select auth.uid()) = owner_id);
drop policy if exists shared_recipe_items_update_own on public.shared_recipe_items;
create policy shared_recipe_items_update_own on public.shared_recipe_items
  for update to authenticated using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);
drop policy if exists shared_recipe_items_delete_own on public.shared_recipe_items;
create policy shared_recipe_items_delete_own on public.shared_recipe_items
  for delete to authenticated using ((select auth.uid()) = owner_id);

-- 8. reactions (applauso unico su contenuti autorizzati)
drop policy if exists reactions_select_authorized on public.reactions;
create policy reactions_select_authorized on public.reactions
  for select to authenticated
  using (
    exists (
      select 1 from public.shared_items si
      where si.id = shared_item_id
        and public.ritmo_can_read_shared_item(si.owner_id, si.category, si.revoked_at)
    )
  );
drop policy if exists reactions_insert_authorized on public.reactions;
create policy reactions_insert_authorized on public.reactions
  for insert to authenticated
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1 from public.shared_items si
      where si.id = shared_item_id
        and public.ritmo_can_read_shared_item(si.owner_id, si.category, si.revoked_at)
    )
  );
drop policy if exists reactions_delete_own on public.reactions;
create policy reactions_delete_own on public.reactions
  for delete to authenticated
  using ((select auth.uid()) = user_id);

-- 9. comments (brevi <= 280 char, solo su contenuti autorizzati)
drop policy if exists comments_select_authorized on public.comments;
create policy comments_select_authorized on public.comments
  for select to authenticated
  using (
    exists (
      select 1 from public.shared_items si
      where si.id = shared_item_id
        and public.ritmo_can_read_shared_item(si.owner_id, si.category, si.revoked_at)
    )
  );
drop policy if exists comments_insert_authorized on public.comments;
create policy comments_insert_authorized on public.comments
  for insert to authenticated
  with check (
    (select auth.uid()) = author_id
    and exists (
      select 1 from public.shared_items si
      where si.id = shared_item_id
        and public.ritmo_can_read_shared_item(si.owner_id, si.category, si.revoked_at)
    )
  );
drop policy if exists comments_update_own on public.comments;
create policy comments_update_own on public.comments
  for update to authenticated
  using ((select auth.uid()) = author_id) with check ((select auth.uid()) = author_id);
drop policy if exists comments_delete_own_or_owner on public.comments;
create policy comments_delete_own_or_owner on public.comments
  for delete to authenticated
  using (
    (select auth.uid()) = author_id
    or exists (
      select 1 from public.shared_items si
      where si.id = shared_item_id and si.owner_id = (select auth.uid())
    )
  );

-- 10. invite_tokens & referral_events
drop policy if exists invite_tokens_select_own on public.invite_tokens;
create policy invite_tokens_select_own on public.invite_tokens
  for select to authenticated using ((select auth.uid()) = owner_id);
drop policy if exists invite_tokens_insert_own on public.invite_tokens;
create policy invite_tokens_insert_own on public.invite_tokens
  for insert to authenticated with check ((select auth.uid()) = owner_id);
drop policy if exists invite_tokens_update_own on public.invite_tokens;
create policy invite_tokens_update_own on public.invite_tokens
  for update to authenticated using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);
drop policy if exists invite_tokens_delete_own on public.invite_tokens;
create policy invite_tokens_delete_own on public.invite_tokens
  for delete to authenticated using ((select auth.uid()) = owner_id);

drop policy if exists referral_events_select_involved on public.referral_events;
create policy referral_events_select_involved on public.referral_events
  for select to authenticated using ((select auth.uid()) in (inviter_id, invited_user_id));
drop policy if exists referral_events_insert_invited on public.referral_events;
create policy referral_events_insert_invited on public.referral_events
  for insert to authenticated with check ((select auth.uid()) = invited_user_id);

-- =============================================================================
-- RPC TRANSAZIONALI SOCIALI (SECURITY INVOKER, search_path fissato)
-- =============================================================================

-- 1. Ricerca profili sociali minimi (S01: nessuna email, compleanno o peso!)
create or replace function public.ritmo_search_social_profiles(
  p_query text,
  p_limit integer default 15
)
returns table (
  user_id uuid,
  username text,
  display_name text
)
language sql
stable
security invoker
set search_path = public
as $$
  select sp.user_id, sp.username, sp.display_name
  from public.social_profiles sp
  where sp.user_id <> (select auth.uid())
    and not public.ritmo_is_blocked_between((select auth.uid()), sp.user_id)
    and (
      sp.normalized_username like '%' || lower(trim(p_query)) || '%'
      or lower(sp.display_name) like '%' || lower(trim(p_query)) || '%'
    )
  order by sp.username asc
  limit least(greatest(coalesce(p_limit, 15), 1), 25);
$$;

grant execute on function public.ritmo_search_social_profiles(text, integer) to authenticated;

-- 2. Invia richiesta amicizia tramite codice amico (S02: richiede accettazione, nessun accesso immediato!)
create or replace function public.ritmo_request_friend_by_code(
  p_friend_code text
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_me uuid := (select auth.uid());
  v_target uuid;
  v_req_id uuid;
begin
  if v_me is null then
    raise exception 'Autenticazione richiesta.' using errcode = '42501';
  end if;

  select user_id into v_target
  from public.social_profiles
  where upper(friend_code) = upper(trim(p_friend_code));

  if v_target is null then
    raise exception 'Codice amico non trovato.' using errcode = 'P0002';
  end if;
  if v_target = v_me then
    raise exception 'Non puoi inviare una richiesta amicizia a te stesso.' using errcode = 'P0001';
  end if;
  if public.ritmo_is_blocked_between(v_me, v_target) then
    raise exception 'Impossibile inviare la richiesta a questo utente.' using errcode = '42501';
  end if;
  if public.ritmo_are_friends(v_me, v_target) then
    return jsonb_build_object('status', 'already_friends', 'recipient_id', v_target);
  end if;

  insert into public.friend_requests (requester_id, recipient_id, status, via_code)
  values (v_me, v_target, 'pending', upper(trim(p_friend_code)))
  returning id into v_req_id;

  return jsonb_build_object('status', 'pending', 'request_id', v_req_id, 'recipient_id', v_target);
end;
$$;

grant execute on function public.ritmo_request_friend_by_code(text) to authenticated;

-- 3. Rispondi a richiesta amicizia (accept / reject / cancel)
create or replace function public.ritmo_respond_friend_request(
  p_request_id uuid,
  p_action text
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_me uuid := (select auth.uid());
  v_req record;
begin
  if v_me is null then
    raise exception 'Autenticazione richiesta.' using errcode = '42501';
  end if;

  select * into v_req from public.friend_requests where id = p_request_id;
  if not found then
    raise exception 'Richiesta amicizia non trovata.' using errcode = 'P0002';
  end if;
  if v_req.status <> 'pending' then
    return jsonb_build_object('status', v_req.status, 'unchanged', true);
  end if;

  if p_action = 'accept' then
    if v_req.recipient_id <> v_me then
      raise exception 'Solo il destinatario può accettare la richiesta.' using errcode = '42501';
    end if;
    update public.friend_requests set status = 'accepted' where id = p_request_id;
    insert into public.friendships (user_low_id, user_high_id, created_by)
    values (least(v_req.requester_id, v_req.recipient_id), greatest(v_req.requester_id, v_req.recipient_id), v_me)
    on conflict (user_low_id, user_high_id) do nothing;
    return jsonb_build_object('status', 'accepted');
  elsif p_action = 'reject' then
    if v_req.recipient_id <> v_me then
      raise exception 'Solo il destinatario può rifiutare la richiesta.' using errcode = '42501';
    end if;
    update public.friend_requests set status = 'rejected' where id = p_request_id;
    return jsonb_build_object('status', 'rejected');
  elsif p_action = 'cancel' then
    if v_req.requester_id <> v_me then
      raise exception 'Solo chi ha inviato la richiesta può annullarla.' using errcode = '42501';
    end if;
    update public.friend_requests set status = 'cancelled' where id = p_request_id;
    return jsonb_build_object('status', 'cancelled');
  else
    raise exception 'Azione non valida.' using errcode = '22023';
  end if;
end;
$$;

grant execute on function public.ritmo_respond_friend_request(uuid, text) to authenticated;

-- 4. Blocca utente (rimuove amicizia e richieste pendenti e impedisce nuove letture, S05)
create or replace function public.ritmo_block_user(p_blocked_user_id uuid)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_me uuid := (select auth.uid());
begin
  if v_me is null then
    raise exception 'Autenticazione richiesta.' using errcode = '42501';
  end if;
  if p_blocked_user_id = v_me then
    raise exception 'Non puoi bloccare te stesso.' using errcode = 'P0001';
  end if;

  delete from public.friendships
  where user_low_id = least(v_me, p_blocked_user_id)
    and user_high_id = greatest(v_me, p_blocked_user_id);

  update public.friend_requests
  set status = 'cancelled'
  where status = 'pending'
    and least(requester_id, recipient_id) = least(v_me, p_blocked_user_id)
    and greatest(requester_id, recipient_id) = greatest(v_me, p_blocked_user_id);

  insert into public.blocks (blocker_id, blocked_id)
  values (v_me, p_blocked_user_id)
  on conflict (blocker_id, blocked_id) do nothing;

  return jsonb_build_object('blocked', true);
end;
$$;

grant execute on function public.ritmo_block_user(uuid) to authenticated;

-- 5. Copia indipendente di una ricetta condivisa nel catalogo del destinatario (S06)
--    Verifica permessi correnti e crea alimenti + ricetta + legami di proprietà del chiamante,
--    senza alcuna chiave esterna verso i dati privati dell'amico.
create or replace function public.ritmo_copy_shared_recipe(
  p_shared_item_id uuid,
  p_mutation_id uuid
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_me uuid := (select auth.uid());
  v_existing jsonb;
  v_snap record;
  v_recipe_id uuid;
  v_ing jsonb;
  v_food_id uuid;
  v_food_name text;
  v_unit text;
  v_sort integer := 0;
  v_created_foods integer := 0;
  v_result jsonb;
begin
  if v_me is null then
    raise exception 'Autenticazione richiesta.' using errcode = '42501';
  end if;

  select response_json into v_existing
  from public.client_mutations
  where user_id = v_me and mutation_id = p_mutation_id;
  if v_existing is not null then
    return v_existing;
  end if;

  select sri.*
  into v_snap
  from public.shared_recipe_items sri
  join public.shared_items si on si.id = sri.shared_item_id
  where sri.shared_item_id = p_shared_item_id
    and public.ritmo_can_read_shared_item(si.owner_id, si.category, si.revoked_at);

  if not found then
    raise exception 'Ricetta condivisa non trovata o permesso revocato.' using errcode = '42501';
  end if;

  insert into public.recipes (
    user_id, name, category, servings, is_manual_estimate,
    prep_minutes, logistics_label, requires_fridge, requires_microwave, preparation_notes
  )
  values (
    v_me,
    v_snap.recipe_title,
    v_snap.recipe_category,
    v_snap.servings,
    false,
    v_snap.prep_minutes,
    v_snap.logistics_label,
    v_snap.requires_fridge,
    v_snap.requires_microwave,
    coalesce(v_snap.preparation_notes, '') || ' (Copiata da ricetta condivisa)'
  )
  returning id into v_recipe_id;

  for v_ing in select * from jsonb_array_elements(coalesce(v_snap.ingredients_json, '[]'::jsonb))
  loop
    v_food_name := trim(coalesce(v_ing ->> 'food_name', 'Ingrediente'));
    v_unit := coalesce(nullif(v_ing ->> 'unit', ''), 'g');

    select id into v_food_id
    from public.foods
    where user_id = v_me
      and lower(trim(name)) = lower(v_food_name)
      and unit = v_unit
    limit 1;

    if v_food_id is null then
      insert into public.foods (
        user_id, name, unit,
        kcal_per_100, protein_g_per_100, carbohydrate_g_per_100, fat_g_per_100, fibre_g_per_100,
        category, macro_source
      )
      values (
        v_me,
        v_food_name,
        v_unit,
        coalesce((v_ing ->> 'kcal_per_100')::numeric, 0),
        coalesce((v_ing ->> 'protein_g_per_100')::numeric, 0),
        coalesce((v_ing ->> 'carbohydrate_g_per_100')::numeric, 0),
        coalesce((v_ing ->> 'fat_g_per_100')::numeric, 0),
        coalesce((v_ing ->> 'fibre_g_per_100')::numeric, 0),
        coalesce(nullif(v_ing ->> 'category', ''), 'Altro'),
        'Copia ricetta condivisa'
      )
      returning id into v_food_id;
      v_created_foods := v_created_foods + 1;
    end if;

    insert into public.recipe_ingredients (
      user_id, recipe_id, food_id, quantity, unit, prep_state, sort_order
    )
    values (
      v_me,
      v_recipe_id,
      v_food_id,
      greatest(coalesce((v_ing ->> 'quantity')::numeric, 1), 0.1),
      v_unit,
      coalesce(nullif(v_ing ->> 'prep_state', ''), 'crudo'),
      v_sort
    );
    v_sort := v_sort + 1;
  end loop;

  v_result := jsonb_build_object(
    'recipe_id', v_recipe_id,
    'ingredients_copied', v_sort,
    'new_foods_created', v_created_foods,
    'deduplicated', false
  );

  insert into public.client_mutations (user_id, mutation_id, mutation_type, status, response_json)
  values (v_me, p_mutation_id, 'copy_shared_recipe', 'applied', v_result);

  return v_result;
end;
$$;

grant execute on function public.ritmo_copy_shared_recipe(uuid, uuid) to authenticated;
