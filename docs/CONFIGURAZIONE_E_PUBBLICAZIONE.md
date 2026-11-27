# Ritmo — Avvio locale, configurazione Supabase e pubblicazione HTTPS

Questa guida descrive come avviare Ritmo in locale, collegare il tuo progetto Supabase (Auth, Postgres con RLS, Storage privato, Edge Function AI opzionale) e distribuire la build statica senza alcuna dipendenza da Emergent o dalla sessione dell'agente.

## 1. Avvio rapido in locale

Prerequisiti: Node.js 20+ (verificato con Node v22.15.0).

```bash
npm install
npm run dev
```

Apri `http://127.0.0.1:5173`.

- **Senza `.env.local`**: l'app mostra il login e rende disponibile una **Modalità locale di prova (solo su questo dispositivo)** esplicita con tre account separati (`Utente A (locale)`, `Utente B (locale)` e `Utente C (non amico)`), utile per verificare import Excel/PDF, piano, diario, scontrini, isolamento per utente su IndexedDB e condivisione sociale/revoca prima ancora di collegare Supabase. Nessun dato viene finto come salvato in cloud.
- **Con `.env.local` configurato**: l'app usa Supabase Auth (Google + email/password), Postgres con RLS, RPC transazionali idempotenti e Storage privato.

## 2. Configurazione del progetto Supabase

1. Crea un nuovo progetto su [Supabase Dashboard](https://supabase.com/dashboard) scegliendo una regione europea se usi l'app principalmente in Italia.
2. Copia `.env.example` in `.env.local` (file escluso da Git) e inserisci **solo** le chiavi pubbliche del tuo progetto:

   ```dotenv
   VITE_SUPABASE_URL=https://TUO_PROGETTO.supabase.co
   VITE_SUPABASE_PUBLISHABLE_KEY=LA_TUA_PUBLISHABLE_KEY
   ```

   > Non inserire mai la `secret key`, la password del database, `GEMINI_API_KEY` o `VAPID_PRIVATE_KEY` nel frontend o in variabili `VITE_*`.

3. Applica in ordine le migrazioni SQL presenti in `supabase/migrations/` tramite Supabase CLI (`supabase db push`) oppure copiando i file cumulativi per milestone nel **SQL Editor** del dashboard Supabase (`supabase/apply_all_m1_in_sql_editor.sql`, `supabase/apply_m2_in_sql_editor.sql`, `supabase/apply_m3_in_sql_editor.sql`, `supabase/apply_m4_in_sql_editor.sql`):
   1. `supabase/migrations/202611270001_m1_core_schema.sql` (M1: tabelle core)
   2. `supabase/migrations/202611270002_m1_rls_and_storage.sql` (M1: RLS e bucket privati)
   3. `supabase/migrations/202611270003_m1_rpc_transactions.sql` (M1: RPC transazionali idempotenti)
   4. `supabase/migrations/202611270004_m2_shopping_pantry_budget.sql` (M2: negozi, acquisti datati, dispensa, budget mensile)
   5. `supabase/migrations/202611270005_m2_rls_and_rpc.sql` (M2: RLS owner-only e RPC `ritmo_record_purchase`, `ritmo_delete_purchase`, `ritmo_adjust_pantry`)
   6. `supabase/migrations/202611270006_m3_workouts_body_day_profile.sql` (M3: esercizi, schede, sessioni, serie, cardio, misure/foto corpo, modelli/attività giornata, preferenze profilo)
   7. `supabase/migrations/202611270007_m3_rls_and_rpc.sql` (M3: RLS owner-only e RPC `ritmo_start_workout_session`, `ritmo_log_cardio`, `ritmo_log_body_measurement`, `ritmo_set_day_priority`)
   8. `supabase/migrations/202611270008_m4_docs_media_social_schema.sql` (M4: foto pasti `meal_logs.photo_storage_path`, cache AI `ai_extraction_cache`, tabelle sociali `social_profiles`, `sharing_preferences`, `friend_requests`, `friendships`, `blocks`, `shared_items`, `shared_recipe_items`, `reactions`, `comments`, `invite_tokens`, `referral_events`)
   9. `supabase/migrations/202611270009_m4_social_rls_and_rpc.sql` (M4: RLS/FORCE RLS su tutte le tabelle sociali, `REVOKE ALL FROM anon, public`, RPC `SECURITY INVOKER` `ritmo_search_social_profiles`, `ritmo_request_friend_by_code`, `ritmo_respond_friend_request`, `ritmo_block_user`, `ritmo_copy_shared_recipe`)

   > Non disattivare RLS su nessuna tabella né rendere pubblici i bucket `ritmo-documents` e `ritmo-media`.

4. Configura **Supabase Auth**:
   - **Email/Password**: attivo in *Authentication → Providers → Email*. Configura *Site URL* su `http://127.0.0.1:5173` in sviluppo (poi sull'URL HTTPS di produzione) e aggiungi in *Redirect URLs*:
     - `http://127.0.0.1:5173/**`
     - `http://localhost:5173/**`
     - `https://TUO-DOMINIO.example/**`
   - **Google OAuth** (Google Cloud progetto `ritmo-516011`, numero `671934946755`):
     1. Apri [Google Auth Platform — Client](https://console.cloud.google.com/auth/clients?project=ritmo-516011) (configura prima la schermata consenso / *Branding* e *Audience* se non ancora impostate).
     2. Crea un client OAuth di tipo **Applicazione web** (*Web application*):
        - **Origini JavaScript autorizzate**:
          - `http://127.0.0.1:5173`
          - `http://localhost:5173`
          - *(quando pubblicherai in produzione)* `https://TUO-DOMINIO`
        - **URI di reindirizzamento autorizzati**:
          - `https://ufunjxcxkvitwmeqlmmh.supabase.co/auth/v1/callback`
     3. Copia **Client ID** e **Client Secret** direttamente nel dashboard Supabase in *Authentication → Providers → Google* e attiva il provider. Non incollare il Client Secret in `.env.local`, in Git o in chat.

5. **Proxy AI backend opzionale per scontrini/documenti (`supabase/functions/ritmo-ai-extract`)**:
   - L'app funziona integralmente anche **senza AI** (parsing Excel, Guida PDF, DOCX/CSV/TXT/JSON, foto private e conferma manuale scontrini sono 100% deterministici e locali).
   - Se desideri attivare l'estrazione AI opzionale solo su richiesta esplicita dell'utente (con anteprima, cache per `(user_id, document_id, sha256, prompt_version)` e controllo ownership RLS), configura i segreti **solo nel backend Supabase** (vedi `.env.server.example`) e fai deploy della Edge Function:

     ```bash
     supabase secrets set AI_ENABLED=true GEMINI_API_KEY="LA_TUA_CHIAVE_GEMINI" GEMINI_MODEL="gemini-2.5-flash" AI_DAILY_USER_LIMIT=20
     supabase functions deploy ritmo-ai-extract
     ```

   - Non configurare mai `GEMINI_API_KEY` nel frontend o in `.env.local`. Puoi cambiare modello in qualsiasi momento tramite `GEMINI_MODEL` (modello stabile corrente verificato: `gemini-2.5-flash`; alternativa avanzata: `gemini-2.5-pro`).

6. **Verifica RLS live con due utenti (P01–P03)**:
   Dopo aver applicato le migrazioni e creato due utenti di prova A e B sul progetto Supabase, esegui:

   ```bash
   TEST_SUPABASE_URL="https://TUO_PROGETTO.supabase.co" \
   TEST_SUPABASE_PUBLISHABLE_KEY="LA_TUA_PUBLISHABLE_KEY" \
   TEST_USER_A_EMAIL="utenteA@esempio.it" TEST_USER_A_PASSWORD="..." \
   TEST_USER_B_EMAIL="utenteB@esempio.it" TEST_USER_B_PASSWORD="..." \
   npm run verify:rls-live
   ```

## 3. Comandi di verifica e build

```bash
npm test            # Test automatici dominio, parser Excel/PDF (fixture private), scontrini, sociale e RLS statico
npm run typecheck   # Controllo TypeScript strict
npm run build       # Build di produzione in dist/
npm run preview     # Anteprima locale della build statica
```

## 4. Pubblicazione statica HTTPS (Cloudflare Pages: `ritmo-bkh.pages.dev`)

La build Vite produce una SPA statica nella cartella `dist/` ospitabile su qualsiasi host HTTPS statico (attualmente collegata a Cloudflare Pages su `https://ritmo-bkh.pages.dev`).

1. Comando di build: `npm run build`
2. Directory pubblicata: `dist`
3. **Variabili ambiente di build su Cloudflare Pages** (*Settings → Variables and Secrets*, sia Production sia Preview — sono chiavi pubbliche; non inserire mai secret key o password DB):
   - `VITE_SUPABASE_URL` = `https://ufunjxcxkvitwmeqlmmh.supabase.co`
   - `VITE_SUPABASE_PUBLISHABLE_KEY` = `sb_publishable_...` (la tua publishable key Supabase)
   - Dopo averle salvate, esegui **Retry deployment** sull'ultimo deploy perché Vite incorpora le variabili `VITE_*` durante `npm run build`.
4. **Fallback SPA obbligatorio**: tutte le rotte interne (`/oggi`, `/alimentazione`, `/documenti`, `/amici`, `/profilo`, ecc.) devono servire `/index.html` con status `200` (già predisposto in `public/_redirects` per Cloudflare Pages / Netlify).
5. Aggiorna su **Supabase Auth → URL Configuration**:
   - *Site URL* → `https://ritmo-bkh.pages.dev`
   - *Redirect URLs* → aggiungi `https://ritmo-bkh.pages.dev/**`, `https://*.ritmo-bkh.pages.dev/**`, `http://127.0.0.1:5173/**` e `http://localhost:5173/**`.
6. Aggiorna in **Google Auth Platform (`ritmo-516011`)**:
   - *Origini JavaScript autorizzate* → aggiungi `https://ritmo-bkh.pages.dev` (l'URI di reindirizzamento rimane `https://ufunjxcxkvitwmeqlmmh.supabase.co/auth/v1/callback`).
7. **Sicurezza prima del rilascio**:
   - Verifica che `fixtures/private/` e `.env.local` non siano inclusi in Git né in `dist/`.
   - Rollback: distribuisci il commit/build precedente dal tuo host statico e conserva le migrazioni SQL versionate (le migrazioni additive non distruggono i dati esistenti).
