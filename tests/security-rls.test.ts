import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = process.cwd();
const MIGRATIONS_DIR = resolve(ROOT, 'supabase/migrations');

function readAllMigrations(): string {
  const files = readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  return files.map((f) => readFileSync(join(MIGRATIONS_DIR, f), 'utf-8')).join('\n\n');
}

function collectSourceFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectSourceFiles(full));
    } else if (/\.(ts|tsx|js|jsx|css|html)$/.test(entry.name)) {
      results.push(full);
    }
  }
  return results;
}

describe('Sicurezza statica SQL/RLS, Storage privato e assenza segreti/fixture (P01–P03, P06, P08)', () => {
  const sql = readAllMigrations();

  it('Tutte le tabelle esposte in public.* hanno ENABLE e FORCE ROW LEVEL SECURITY + REVOKE da anon', () => {
    const tableMatches = Array.from(sql.matchAll(/create table if not exists public\.([a-z0-9_]+)/gi));
    const tables = tableMatches.map((m) => m[1]);
    expect(tables.length).toBeGreaterThanOrEqual(42);

    for (const tbl of tables) {
      expect(sql).toMatch(new RegExp(`alter table public\\.${tbl} enable row level security;`, 'i'));
      expect(sql).toMatch(new RegExp(`alter table public\\.${tbl} force row level security;`, 'i'));
      expect(sql).toMatch(new RegExp(`revoke all on public\\.${tbl} from anon, public;`, 'i'));
    }
  });

  it('Nessuna policy usa scorciatoie auth.uid() is null o using (true) su tabelle private', () => {
    const sqlNoComments = sql.replace(/--.*$/gm, '');
    expect(sqlNoComments.toLowerCase()).not.toContain('auth.uid() is null');
    expect(sqlNoComments.toLowerCase()).not.toContain('using (true)');
  });

  it('Le tabelle figlie usano chiavi esterne composte (user_id, ...) per impedire riferimenti cross-utente (P02)', () => {
    expect(sql).toMatch(/foreign key \(user_id, recipe_id\) references public\.recipes\(user_id, id\)/i);
    expect(sql).toMatch(/foreign key \(user_id, food_id\) references public\.foods\(user_id, id\)/i);
    expect(sql).toMatch(/foreign key \(user_id, meal_plan_id\) references public\.meal_plans\(user_id, id\)/i);
    expect(sql).toMatch(/foreign key \(user_id, planned_meal_id\) references public\.planned_meals\(user_id, id\)/i);
    expect(sql).toMatch(/foreign key \(user_id, meal_log_id\) references public\.meal_logs\(user_id, id\)/i);
    // M2 composite FKs
    expect(sql).toMatch(/foreign key \(user_id, store_id\) references public\.stores\(user_id, id\)/i);
    expect(sql).toMatch(/foreign key \(user_id, purchase_id\) references public\.purchases\(user_id, id\)/i);
    expect(sql).toMatch(/foreign key \(user_id, purchase_item_id\) references public\.purchase_items\(user_id, id\)/i);
    // M3 composite FKs
    expect(sql).toMatch(/foreign key \(user_id, template_id\)[\s\S]*?references public\.workout_templates\(user_id, id\)/i);
    expect(sql).toMatch(/foreign key \(user_id, exercise_id\)[\s\S]*?references public\.exercises\(user_id, id\)/i);
    expect(sql).toMatch(/foreign key \(user_id, session_id\)[\s\S]*?references public\.workout_sessions\(user_id, id\)/i);
    expect(sql).toMatch(/foreign key \(user_id, measurement_id\)[\s\S]*?references public\.body_measurements\(user_id, id\)/i);
    expect(sql).toMatch(/foreign key \(user_id, parent_activity_id\)[\s\S]*?references public\.day_activities\(user_id, id\)/i);
    // M5 composite FK
    expect(sql).toMatch(/foreign key \(user_id, subscription_id\)[\s\S]*?references public\.push_subscriptions\(user_id, id\)/i);
  });

  it('I bucket Storage sono privati (public = false) e vincolati alla cartella {user_id}/ (P03)', () => {
    expect(sql).toMatch(/'ritmo-documents',\s*'ritmo-documents',\s*false/i);
    expect(sql).toMatch(/'ritmo-media',\s*'ritmo-media',\s*false/i);
    expect(sql).toMatch(/\(storage\.foldername\(name\)\)\[1\]\s*=\s*\(select auth\.uid\(\)\)::text/i);
  });

  it('Tutte le RPC applicative usano SECURITY INVOKER e search_path fissato; Edge Functions M4–M5 autenticate (P04, P05, P08)', () => {
    for (const file of [
      '202611270003_m1_rpc_transactions.sql',
      '202611270005_m2_rls_and_rpc.sql',
      '202611270007_m3_rls_and_rpc.sql',
      '202611270009_m4_social_rls_and_rpc.sql',
      '202611270011_m5_rls_and_rpc.sql',
    ]) {
      const rpcFile = readFileSync(join(MIGRATIONS_DIR, file), 'utf-8');
      expect(rpcFile.toLowerCase()).not.toContain('security definer');
      expect(rpcFile.toLowerCase()).toContain('security invoker');
      expect(rpcFile.toLowerCase()).toContain('set search_path = public');
    }

    // Edge Function AI opzionale M4+ (P04, P05, F08, SSRF guard)
    const aiFn = readFileSync(
      resolve(ROOT, 'supabase/functions/ritmo-ai-extract/index.ts'),
      'utf-8',
    );
    expect(aiFn).toContain("Deno.env.get('AI_ENABLED') === 'true'");
    expect(aiFn).toContain("Deno.env.get('GEMINI_API_KEY')");
    expect(aiFn).toContain(".eq('user_id', userId)");
    expect(aiFn).toContain('ai_extraction_cache');
    expect(aiFn).toContain('validateSafePublicHttpsUrl');
    expect(aiFn).toContain('metadata.google.internal');
    expect(aiFn).toContain("extractionKind === 'meal_plan'");
    expect(aiFn).toContain("extractionKind === 'workout_routine'");
    expect(aiFn).not.toMatch(/AIza[0-9A-Za-z\-_]{20,}/);

    // Edge Function Web Push M5 (P05, N04)
    const pushFn = readFileSync(
      resolve(ROOT, 'supabase/functions/ritmo-push-dispatch/index.ts'),
      'utf-8',
    );
    expect(pushFn).toContain("Deno.env.get('VAPID_PRIVATE_KEY')");
    expect(pushFn).toContain("Deno.env.get('RITMO_CRON_SECRET')");
    expect(pushFn).toContain('constantTimeEquals');
    expect(pushFn).toContain('notification_deliveries');

    // Edge Function Cancellazione Account M5 (P05, E04)
    const delFn = readFileSync(
      resolve(ROOT, 'supabase/functions/ritmo-delete-account/index.ts'),
      'utf-8',
    );
    expect(delFn).toContain("Deno.env.get('RITMO_SUPABASE_SECRET_KEY')");
    expect(delFn).toContain('ELIMINA ACCOUNT');
    expect(delFn).toContain('reauth_required');
    expect(delFn).toContain('auth.admin.deleteUser(user.id)');

    // Service Worker M5: mai cache HTTP per API/Storage privati e aggiornamento controllato (O06, P07)
    const sw = readFileSync(resolve(ROOT, 'public/sw.js'), 'utf-8');
    expect(sw).toContain("'/rest/'");
    expect(sw).toContain("'/auth/'");
    expect(sw).toContain("'/storage/'");
    expect(sw).toContain("'/functions/'");
    expect(sw).toContain('SKIP_WAITING');
  });

  it('Nessun trigger o policy SQL ha nomi vuoti o sintassi troncata', () => {
    const combinedM1 = readFileSync(
      resolve(ROOT, 'supabase/apply_all_m1_in_sql_editor.sql'),
      'utf-8',
    );
    const combinedM2 = readFileSync(
      resolve(ROOT, 'supabase/apply_m2_in_sql_editor.sql'),
      'utf-8',
    );
    const combinedM3 = readFileSync(
      resolve(ROOT, 'supabase/apply_m3_in_sql_editor.sql'),
      'utf-8',
    );
    const combinedM4 = readFileSync(
      resolve(ROOT, 'supabase/apply_m4_in_sql_editor.sql'),
      'utf-8',
    );
    const combinedM5 = readFileSync(
      resolve(ROOT, 'supabase/apply_m5_in_sql_editor.sql'),
      'utf-8',
    );
    for (const chunk of [sql, combinedM1, combinedM2, combinedM3, combinedM4, combinedM5]) {
      expect(chunk).not.toMatch(/drop trigger if exists\s+on\b/i);
      expect(chunk).not.toMatch(/create trigger\s*\r?\n/i);
    }
    expect(combinedM1).toContain('drop trigger if exists trg_profiles_touch on public.profiles;');
    expect(combinedM2).toContain('drop trigger if exists trg_purchases_touch on public.purchases;');
    expect(combinedM2).toContain('drop trigger if exists trg_monthly_budgets_touch on public.monthly_budgets;');
    expect(combinedM3).toContain('drop trigger if exists trg_workout_sessions_touch on public.workout_sessions;');
    expect(combinedM3).toContain('drop trigger if exists trg_body_measurements_touch on public.body_measurements;');
    expect(combinedM3).toContain('drop trigger if exists trg_day_activities_touch on public.day_activities;');
    expect(combinedM4).toContain('drop trigger if exists trg_social_profiles_touch on public.social_profiles;');
    expect(combinedM4).toContain('drop trigger if exists trg_shared_items_touch on public.shared_items;');
    expect(combinedM5).toContain('drop trigger if exists trg_push_subscriptions_touch on public.push_subscriptions;');
    expect(combinedM5).toContain('execute function public.ritmo_touch_updated_at();');
  });

  it('P06: nessuna secret key nel frontend o in .env.example e nessun riferimento a fixtures/private in src/ o public/', () => {
    const envExample = readFileSync(resolve(ROOT, '.env.example'), 'utf-8');
    const envActiveLines = envExample
      .split(/\r?\n/)
      .filter((line) => line.trim().length > 0 && !line.trim().startsWith('#'))
      .join('\n');
    expect(envActiveLines).not.toMatch(/GEMINI_API_KEY|VAPID_PRIVATE_KEY|SERVICE_ROLE|SECRET_KEY|PASSWORD/i);

    const gitignore = readFileSync(resolve(ROOT, '.gitignore'), 'utf-8');
    expect(gitignore).toContain('fixtures/private/');

    const srcFiles = collectSourceFiles(resolve(ROOT, 'src'));
    for (const file of srcFiles) {
      const content = readFileSync(file, 'utf-8');
      expect(content, `Riferimento non consentito a fixtures/private in ${file}`).not.toContain(
        'fixtures/private',
      );
      expect(content, `Riferimento non consentito a Piano_alimentare_Demi in ${file}`).not.toContain(
        'Piano_alimentare_Demi',
      );
      expect(content, `Possibile segreto server in ${file}`).not.toMatch(
        /VITE_.*(SECRET|GEMINI_API_KEY|SERVICE_ROLE|VAPID_PRIVATE)/i,
      );
    }

    const publicEntries = readdirSync(resolve(ROOT, 'public'));
    expect(publicEntries.join(' ')).not.toMatch(/demi|xlsx|pdf/i);
  });
});
