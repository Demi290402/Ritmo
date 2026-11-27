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
