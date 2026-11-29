# Ritmo — Avvio locale, configurazione Supabase, backup e pubblicazione HTTPS

Questa guida descrive come avviare Ritmo in locale, applicare tutte le migrazioni SQL M1–M5 sul tuo progetto Supabase, configurare opzionalmente AI/Web Push/Cancellazione account server, gestire backup e ripristini, e pubblicare la build statica HTTPS senza alcuna dipendenza da Emergent o dalla sessione dell'agente.

## 1. Avvio rapido in locale

Prerequisiti: Node.js 20+ (verificato con Node v22.15.0).

```bash
npm install
npm run dev
```

Apri `http://127.0.0.1:5173`.

- **Senza `.env.local`**: l'app mostra il login con la **Modalità locale di prova (solo su questo dispositivo)** (tre account isolati `Utente A`, `Utente B`, `Utente C (non amico)`) e la **Modalità ospite locale** (unibile al login con anteprima). Nessun dato viene finto come salvato in cloud.
- **Con `.env.local` configurato**: l'app usa Supabase Auth (Google + email/password), Postgres con RLS, RPC transazionali idempotenti, Storage privato e modalità ospite locale opzionale unibile al login.

## 2. Configurazione del progetto Supabase (`ufunjxcxkvitwmeqlmmh`)

1. Copia `.env.example` in `.env.local` (escluso da Git) e inserisci **solo** le variabili pubbliche:

   ```dotenv
   VITE_SUPABASE_URL=https://TUO_PROGETTO.supabase.co
   VITE_SUPABASE_PUBLISHABLE_KEY=LA_TUA_PUBLISHABLE_KEY
   # Facoltativo (solo se attivi Web Push M5):
   # VITE_WEB_PUSH_PUBLIC_KEY=LA_TUA_CHIAVE_PUBBLICA_VAPID
   ```

   > Non inserire mai `secret key`, password DB, `GEMINI_API_KEY`, `VAPID_PRIVATE_KEY`, `RITMO_CRON_SECRET` o `RITMO_SUPABASE_SECRET_KEY` nel frontend o in variabili `VITE_*`.

2. Applica in ordine tutte le migrazioni SQL (totale **43 tabelle**, tutte con `RLS` + `FORCE RLS` + `SECURITY INVOKER`) tramite `supabase db push` oppure eseguendo in ordine i file cumulativi nel **SQL Editor** Supabase:
   1. **M1**: `supabase/apply_all_m1_in_sql_editor.sql` (`0001`–`0003`: schema core, RLS, Storage privato `ritmo-documents`/`ritmo-media`, RPC transazionali idempotenti)
   2. **M2**: `supabase/apply_m2_in_sql_editor.sql` (`0004`–`0005`: negozi, acquisti datati, dispensa, budget mensile e RPC)
   3. **M3**: `supabase/apply_m3_in_sql_editor.sql` (`0006`–`0007`: esercizi, schede, sessioni, serie, cardio, misure/foto corpo, modelli/attività giornata, preferenze profilo)
   4. **M4**: `supabase/apply_m4_in_sql_editor.sql` (`0008`–`0009`: foto pasti, cache AI, profilo sociale minimo, amicizie, blocchi, 5 switch server-side, feed, applausi, commenti, copia ricette)
   5. **M5**: `supabase/apply_m5_in_sql_editor.sql` (`0010`–`0011`: `push_subscriptions`, `notification_deliveries` con deduplica per dispositivo/occorrenza, controllo revisione acquisti `ritmo_check_purchase_revision`, cancellazione soli dati applicativi `ritmo_purge_user_app_data`)

   > Non disattivare RLS su nessuna tabella né rendere pubblici i bucket `ritmo-documents` e `ritmo-media`.

3. Configura **Supabase Auth**:
   - **Email/Password**: attivo in *Authentication → Providers → Email*.
   - **URL Configuration**:
     - *Site URL*: `https://ritm0.pages.dev` (o `http://127.0.0.1:5173` in locale)
     - *Redirect URLs*: `https://ritm0.pages.dev/**`, `https://*.ritm0.pages.dev/**`, `http://127.0.0.1:5173/**`, `http://localhost:5173/**`
   - **Google OAuth** (Google Cloud progetto `ritmo-516011`):
     - *Origini JavaScript autorizzate*: `https://ritm0.pages.dev`, `http://127.0.0.1:5173`, `http://localhost:5173`
     - *URI di reindirizzamento autorizzati*: `https://ufunjxcxkvitwmeqlmmh.supabase.co/auth/v1/callback`
     - Inserisci Client ID e Client Secret direttamente in *Supabase → Authentication → Providers → Google*.

4. **Edge Functions backend opzionali** (vedi `.env.server.example`; nessun segreto nel frontend):
   - **AI multimodale (piani alimentari di qualsiasi struttura, schede allenamento da foto/disegni/screenshot, link Hevy e scontrini) (`ritmo-ai-extract`)** — AI Gemini spenta di default (`AI_ENABLED=false`); il solo deploy abilita già l'importazione deterministica sicura dei link pubblici Hevy (`https://hevy.com/routine/...`), mentre i secrets attivano Gemini Vision/AI:
     ```bash
     supabase secrets set AI_ENABLED=true GEMINI_API_KEY="..." GEMINI_MODEL="gemini-2.5-flash" AI_DAILY_USER_LIMIT=30
     supabase functions deploy ritmo-ai-extract
     ```
   - **Web Push reale ad app chiusa (`ritmo-push-dispatch`)** — richiede coppia chiavi VAPID (es. `npx web-push generate-vapid-keys`):
     ```bash
     supabase secrets set VAPID_PUBLIC_KEY="..." VAPID_PRIVATE_KEY="..." VAPID_SUBJECT="mailto:tuo@indirizzo.it" RITMO_CRON_SECRET="SEGRETO_CASUALE_LUNGO" RITMO_SUPABASE_SECRET_KEY="LA_TUA_SECRET_KEY_SUPABASE"
     supabase functions deploy ritmo-push-dispatch
     ```
     Imposta anche `VITE_WEB_PUSH_PUBLIC_KEY` (solo la chiave pubblica!) nelle variabili di build del frontend. Per i promemoria schedulati, configura un cron (es. Supabase `pg_cron` + `pg_net` ogni minuto o 5 minuti) che invia `POST /functions/v1/ritmo-push-dispatch` con header `x-ritmo-cron-secret` e body `{"mode":"scheduled"}`.
   - **Cancellazione definitiva account Auth + Storage (`ritmo-delete-account`)**:
     ```bash
     supabase secrets set RITMO_SUPABASE_SECRET_KEY="LA_TUA_SECRET_KEY_SUPABASE"
     supabase functions deploy ritmo-delete-account
     ```

5. **Verifica RLS live con due account A e B (P01–P03)**:
   ```bash
   TEST_SUPABASE_URL="https://ufunjxcxkvitwmeqlmmh.supabase.co" \
   TEST_SUPABASE_PUBLISHABLE_KEY="LA_TUA_PUBLISHABLE_KEY" \
   TEST_USER_A_EMAIL="utenteA@esempio.it" TEST_USER_A_PASSWORD="..." \
   TEST_USER_B_EMAIL="utenteB@esempio.it" TEST_USER_B_PASSWORD="..." \
   npm run verify:rls-live
   ```

## 3. Comandi di verifica, build e backup

```bash
npm test            # 50 test automatici (M1–M5 + AI adattivo, alternative pasti, import Hevy/schede e sicurezza RLS/SSRF)
npm run typecheck   # Controllo TypeScript strict
npm run build       # Build statica di produzione in dist/
npm run preview     # Anteprima locale della build statica
```

- **Backup e ripristino dati**: da **Profilo → Export Excel e Backup JSON ripristinabile** puoi scaricare in qualsiasi momento un export `.xlsx` (protetto da formula-injection) oppure un Backup JSON versionato (`v1`, completo con media privati locali oppure leggero senza media) e ripristinarlo con anteprima e deduplicazione (`Unisci` / `Sostituisci`).

## 4. Pubblicazione statica HTTPS (Cloudflare Pages: `ritm0.pages.dev`)

1. Comando di build: `npm run build` · Directory di output: `dist`
2. **Variabili ambiente di build su Cloudflare Pages** (*Settings → Variables and Secrets*, Production + Preview):
   - `VITE_SUPABASE_URL` = `https://ufunjxcxkvitwmeqlmmh.supabase.co`
   - `VITE_SUPABASE_PUBLISHABLE_KEY` = `sb_publishable_...`
   - *(opzionale, solo se attivi Web Push)* `VITE_WEB_PUSH_PUBLIC_KEY` = chiave pubblica VAPID
   - Dopo la prima configurazione o modifica variabili, esegui **Retry deployment**.
3. **Fallback SPA**: già presente in `public/_redirects` (`/* /index.html 200`), garantendo refresh diretto senza 404 su `/alimentazione`, `/allenamento`, `/profilo`, ecc.
4. **Sicurezza e rollback**:
   - Verifica sempre che `fixtures/private/` e `.env.local` non siano presenti in Git né in `dist/`.
   - Rollback frontend immediato dal pannello Deployments di Cloudflare Pages; tutte le migrazioni SQL `0001`–`0011` sono additive e non distruttive.
