# Fonti ufficiali e scelte tecniche

Consultate il 27 novembre 2026. Ricontrollare API, nomi dei modelli, prezzi e limiti al momento dell'implementazione. Le fonti verificano capacità e vincoli delle piattaforme, non l'implementazione interna di Ritmo su Emergent.

| Fonte | Uso nel progetto |
| --- | --- |
| [Google Antigravity — Get started](https://antigravity.google/docs/getting-started) | Apertura di un progetto/cartella e avvio del lavoro dell'agente |
| [Google Antigravity — Rules](https://antigravity.google/docs/rules/) | Regole persistenti di workspace, incluso AGENTS.md |
| [Supabase — React quickstart](https://supabase.com/docs/guides/getting-started/quickstarts/reactjs) | Client React/Vite e configurazione del nuovo progetto |
| [Supabase — API keys](https://supabase.com/docs/guides/getting-started/api-keys) | Publishable key nel client; secret key soltanto server, con privilegi che bypassano RLS |
| [Supabase — Row Level Security](https://supabase.com/docs/guides/database/postgres/row-level-security) | Policy per utente e viste che rispettino le autorizzazioni |
| [Supabase — Storage buckets](https://supabase.com/docs/guides/storage/buckets/fundamentals) | File privati e accessi autorizzati |
| [Supabase — Storage access control](https://supabase.com/docs/guides/storage/security/access-control) | Policy sugli oggetti e controllo del proprietario |
| [Supabase — Sign in with Google](https://supabase.com/docs/guides/auth/social-sign-in/auth-google) | Client OAuth, origini autorizzate e callback del progetto |
| [Supabase — Redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls) | URL locali/produzione per accesso e recupero account |
| [Supabase — Securing Edge Functions](https://supabase.com/docs/guides/functions/auth) | Identità/autorizzazioni degli endpoint, distinte dalle chiavi amministrative |
| [Supabase — Edge Functions limits](https://supabase.com/docs/guides/functions/limits) | OCR/elaborazioni da dimensionare; prefisso SUPABASE_ riservato per segreti personalizzati |
| [web.dev — PWA detection](https://web.dev/learn/pwa/detection/) | Rilevazione display mode ed eventi ove supportati, non controllo universale dell'installazione |
| [web.dev — PWA installation](https://web.dev/learn/pwa/installation) | Installazione e differenze fra piattaforme |
| [Apple — Web Push](https://developer.apple.com/documentation/usernotifications/sending-web-push-notifications-in-web-apps-and-browsers) | Push da server e supporto delle Home Screen web app compatibili |
| [Google — Gemini structured outputs](https://ai.google.dev/gemini-api/docs/structured-output) | Output JSON Schema per estrazione; validazione semantica applicativa comunque necessaria |

I requisiti funzionali derivano dai prompt e dalle 20 immagini condivise dall'utente, oltre alla richiesta iniziale di Ritmo. I totali della fixture derivano dal file Excel locale originale e dai relativi dati di costruzione, controllati in sola lettura. Nessuna di queste fonti concede accesso al sorgente, al database o alle chiavi della preview.

Le scelte React/Vite, schema Supabase, transazioni, milestone e test sono proposte per costruire la nuova app. Non dipendono da un'esportazione a pagamento da Emergent. Prezzi e quote non sono fissati in questo documento per evitare una promessa di costi non verificata sull'account dell'utente.
