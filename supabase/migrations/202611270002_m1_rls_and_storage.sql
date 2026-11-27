-- Ritmo — Migrazione 0002 (M1): Row Level Security, Grant minimi e Storage privato
-- Invariante: nessun accesso anonimo a tabelle private, nessuna scorciatoia `or auth.uid() is null`,
-- nessuna esposizione trasversale tra utenti A e B anche con richieste API dirette (P01–P03).

-- Revoca accesso pubblico/anonimo sulle tabelle private
revoke all on public.profiles from anon, public;
revoke all on public.documents from anon, public;
revoke all on public.nutrition_targets from anon, public;
revoke all on public.import_jobs from anon, public;
revoke all on public.import_sources from anon, public;
revoke all on public.foods from anon, public;
revoke all on public.recipes from anon, public;
revoke all on public.recipe_ingredients from anon, public;
revoke all on public.meal_plans from anon, public;
revoke all on public.planned_meals from anon, public;
revoke all on public.meal_logs from anon, public;
revoke all on public.meal_log_items from anon, public;
revoke all on public.water_events from anon, public;
revoke all on public.client_mutations from anon, public;

-- Grant minimi al ruolo authenticated (sempre filtrati da RLS)
grant select, insert, update, delete on public.profiles to authenticated;
grant select, insert, update, delete on public.documents to authenticated;
grant select, insert, update, delete on public.nutrition_targets to authenticated;
grant select, insert, update, delete on public.import_jobs to authenticated;
grant select, insert, update, delete on public.import_sources to authenticated;
grant select, insert, update, delete on public.foods to authenticated;
grant select, insert, update, delete on public.recipes to authenticated;
grant select, insert, update, delete on public.recipe_ingredients to authenticated;
grant select, insert, update, delete on public.meal_plans to authenticated;
grant select, insert, update, delete on public.planned_meals to authenticated;
grant select, insert, update, delete on public.meal_logs to authenticated;
grant select, insert, update, delete on public.meal_log_items to authenticated;
grant select, insert, update, delete on public.water_events to authenticated;
grant select, insert on public.client_mutations to authenticated;

-- Abilita e forza RLS su tutte le tabelle
alter table public.profiles enable row level security;
alter table public.profiles force row level security;

alter table public.documents enable row level security;
alter table public.documents force row level security;

alter table public.nutrition_targets enable row level security;
alter table public.nutrition_targets force row level security;

alter table public.import_jobs enable row level security;
alter table public.import_jobs force row level security;

alter table public.import_sources enable row level security;
alter table public.import_sources force row level security;

alter table public.foods enable row level security;
alter table public.foods force row level security;

alter table public.recipes enable row level security;
alter table public.recipes force row level security;

alter table public.recipe_ingredients enable row level security;
alter table public.recipe_ingredients force row level security;

alter table public.meal_plans enable row level security;
alter table public.meal_plans force row level security;

alter table public.planned_meals enable row level security;
alter table public.planned_meals force row level security;

alter table public.meal_logs enable row level security;
alter table public.meal_logs force row level security;

alter table public.meal_log_items enable row level security;
alter table public.meal_log_items force row level security;

alter table public.water_events enable row level security;
alter table public.water_events force row level security;

alter table public.client_mutations enable row level security;
alter table public.client_mutations force row level security;

-- Policy: profiles (chiave primaria id = auth.uid())
drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own" on public.profiles
  for select to authenticated using ((select auth.uid()) = id);
drop policy if exists "profiles_insert_own" on public.profiles;
create policy "profiles_insert_own" on public.profiles
  for insert to authenticated with check ((select auth.uid()) = id);
drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own" on public.profiles
  for update to authenticated using ((select auth.uid()) = id) with check ((select auth.uid()) = id);
drop policy if exists "profiles_delete_own" on public.profiles;
create policy "profiles_delete_own" on public.profiles
  for delete to authenticated using ((select auth.uid()) = id);

-- Policy standard owner-only per tutte le tabelle con user_id
do $$
declare
  tbl text;
begin
  foreach tbl in array array[
    'documents',
    'nutrition_targets',
    'import_jobs',
    'import_sources',
    'foods',
    'recipes',
    'recipe_ingredients',
    'meal_plans',
    'planned_meals',
    'meal_logs',
    'meal_log_items',
    'water_events'
  ]
  loop
    execute format('drop policy if exists %I on public.%I;', tbl || '_select_own', tbl);
    execute format('create policy %I on public.%I for select to authenticated using ((select auth.uid()) = user_id);', tbl || '_select_own', tbl);
    execute format('drop policy if exists %I on public.%I;', tbl || '_insert_own', tbl);
    execute format('create policy %I on public.%I for insert to authenticated with check ((select auth.uid()) = user_id);', tbl || '_insert_own', tbl);
    execute format('drop policy if exists %I on public.%I;', tbl || '_update_own', tbl);
    execute format('create policy %I on public.%I for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);', tbl || '_update_own', tbl);
    execute format('drop policy if exists %I on public.%I;', tbl || '_delete_own', tbl);
    execute format('create policy %I on public.%I for delete to authenticated using ((select auth.uid()) = user_id);', tbl || '_delete_own', tbl);
  end loop;
end
$$;

-- client_mutations: append-only per il proprietario
drop policy if exists "client_mutations_select_own" on public.client_mutations;
create policy "client_mutations_select_own" on public.client_mutations
  for select to authenticated using ((select auth.uid()) = user_id);
drop policy if exists "client_mutations_insert_own" on public.client_mutations;
create policy "client_mutations_insert_own" on public.client_mutations
  for insert to authenticated with check ((select auth.uid()) = user_id);

-- =============================================================================
-- STORAGE PRIVATO: bucket documenti e media personali (public = false)
-- Convenzione percorsi obbligatoria: {user_id}/{uuid}-{filename}
-- =============================================================================

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  (
    'ritmo-documents',
    'ritmo-documents',
    false,
    15728640, -- 15 MB limite iniziale dichiarato
    array[
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'text/csv',
      'application/pdf',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'text/plain',
      'text/markdown',
      'application/json',
      'image/jpeg',
      'image/png',
      'image/webp'
    ]
  ),
  (
    'ritmo-media',
    'ritmo-media',
    false,
    10485760, -- 10 MB per foto ricette/pasti/corpo private
    array[
      'image/jpeg',
      'image/png',
      'image/webp'
    ]
  )
on conflict (id) do update
set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- Policy Storage: solo il proprietario della cartella radice {user_id}/ può leggere/scrivere/eliminare
drop policy if exists "ritmo_documents_owner_select" on storage.objects;
create policy "ritmo_documents_owner_select" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'ritmo-documents'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "ritmo_documents_owner_insert" on storage.objects;
create policy "ritmo_documents_owner_insert" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'ritmo-documents'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "ritmo_documents_owner_update" on storage.objects;
create policy "ritmo_documents_owner_update" on storage.objects
  for update to authenticated
  using (
    bucket_id = 'ritmo-documents'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  )
  with check (
    bucket_id = 'ritmo-documents'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "ritmo_documents_owner_delete" on storage.objects;
create policy "ritmo_documents_owner_delete" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'ritmo-documents'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "ritmo_media_owner_select" on storage.objects;
create policy "ritmo_media_owner_select" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'ritmo-media'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "ritmo_media_owner_insert" on storage.objects;
create policy "ritmo_media_owner_insert" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'ritmo-media'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "ritmo_media_owner_update" on storage.objects;
create policy "ritmo_media_owner_update" on storage.objects
  for update to authenticated
  using (
    bucket_id = 'ritmo-media'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  )
  with check (
    bucket_id = 'ritmo-media'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "ritmo_media_owner_delete" on storage.objects;
create policy "ritmo_media_owner_delete" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'ritmo-media'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );
