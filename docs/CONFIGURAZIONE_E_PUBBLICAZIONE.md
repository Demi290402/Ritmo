# Ritmo — Avvio locale, configurazione Supabase e pubblicazione HTTPS

Questa guida descrive come avviare Ritmo in locale, collegare il tuo progetto Supabase (Auth, Postgres con RLS, Storage privato) e distribuire la build statica senza alcuna dipendenza da Emergent o dalla sessione dell'agente.

## 1. Avvio rapido in locale

Prerequisiti: Node.js 20+ (verificato con Node v22.15.0).

```bash
npm install
npm run dev
```

Apri `http://127.0.0.1:5173`.

- **Senza `.env.local`**: l'app mostra il login e rende disponibile una **Modalità locale di prova (solo su questo dispositivo)** esplicita con due account separati (`Utente A (locale)` e `Utente B (locale)`), utile per verificare import Excel, piano, diario, persistenza su IndexedDB e isolamento per utente prima ancora di creare il progetto Supabase. Nessun dato viene finto come salvato in cloud.
- **Con `.env.local` configurato**: l'app usa Supabase Auth (Google + email/password), Postgres con RLS, RPC transazionali idempotenti e Storage privato.

## 2. Configurazione del progetto Supabase

1. Crea un nuovo progetto su [Supabase Dashboard](https://supabase.com/dashboard) scegliendo una regione europea se usi l'app principalmente in Italia.
2. Copia `.env.example` in `.env.local` (file escluso da Git) e inserisci **solo** le chiavi pubbliche del tuo progetto:

   ```dotenv
   VITE_SUPABASE_URL=https://TUO_PROGETTO.supabase.co
   VITE_SUPABASE_PUBLISHABLE_KEY=LA_TUA_PUBLISHABLE_KEY
   ```

   > Non inserire mai la `secret key`, la password del database, `GEMINI_API_KEY` o `VAPID_PRIVATE_KEY` nel frontend o in variabili `VITE_*`.

3. Applica in ordine le migrazioni SQL presenti in `supabase/migrations/` tramite Supabase CLI (`supabase db push`) oppure copiandole nel **SQL Editor** del dashboard Supabase:
   1. `supabase/migrations/202611270001_m1_core_schema.sql`
   2. `supabase/migrations/202611270002_m1_rls_and_storage.sql`
   3. `supabase/migrations/202611270003_m1_rpc_transactions.sql`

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

5. **Verifica RLS live con due utenti (P01–P03)**:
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
npm test            # Test automatici dominio, parser Excel (fixture privata), RLS statico e isolamento IndexedDB
npm run typecheck   # Controllo TypeScript strict
npm run build       # Build di produzione in dist/
npm run preview     # Anteprima locale della build statica
```

## 4. Pubblicazione statica HTTPS (senza attivare servizi a pagamento in automatico)

La build Vite produce una SPA statica nella cartella `dist/` ospitabile su qualsiasi host HTTPS statico (Cloudflare Pages, Netlify, Vercel, GitHub Pages con fallback SPA, o server Nginx/Caddy personale).

1. Comando di build: `npm run build`
2. Directory pubblicata: `dist`
3. Variabili pubbliche di build sull'host: `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`
4. **Fallback SPA obbligatorio**: tutte le rotte interne (`/oggi`, `/alimentazione`, `/documenti`, `/profilo`, ecc.) devono servire `/index.html` con status `200` (evitando 404 al refresh). File predisposti in `public/_redirects` (Netlify/Cloudflare Pages) e documentati per Nginx (`try_files $uri $uri/ /index.html;`).
5. Aggiorna su Supabase Auth:
   - *Site URL* → `https://TUO-DOMINIO`
   - *Redirect URLs* → `https://TUO-DOMINIO/**`
   - In Google Auth Platform aggiorna le origini JavaScript autorizzate su `https://TUO-DOMINIO`.
6. **Sicurezza prima del rilascio**:
   - Verifica che `fixtures/private/` e `.env.local` non siano inclusi in Git né in `dist/`.
   - Rollback: distribuisci il commit/build precedente dal tuo host statico e conserva le migrazioni SQL versionate (le migrazioni additive non distruggono i dati esistenti).
