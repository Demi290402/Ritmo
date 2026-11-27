# Ritmo

Webapp mobile-first e PWA per organizzare alimentazione, spesa, allenamento, corpo e giornata in uno spazio personale e privato.

- **Stack**: React, TypeScript, Vite, Supabase (Postgres con RLS, Auth, Storage privato), IndexedDB per utente.
- **Lingua**: italiano (`it-IT`), fuso iniziale `Europe/Rome`.
- **Architettura e stato avanzamento**: vedi [docs/SPEC_RITMO.md](docs/SPEC_RITMO.md), [docs/ARCHITETTURA_SUPABASE.md](docs/ARCHITETTURA_SUPABASE.md), [docs/VERIFICHE.md](docs/VERIFICHE.md) e [docs/STATO_PROGETTO.md](docs/STATO_PROGETTO.md).

## Avvio locale

```bash
npm install
cp .env.example .env.local   # inserisci solo VITE_SUPABASE_URL e VITE_SUPABASE_PUBLISHABLE_KEY
npm run dev
```

## Verifiche e build

```bash
npm run typecheck
npm test
npm run build
```

## Configurazione Supabase, Google OAuth e pubblicazione HTTPS

Segui la guida dettagliata in [docs/CONFIGURAZIONE_E_PUBBLICAZIONE.md](docs/CONFIGURAZIONE_E_PUBBLICAZIONE.md).

> **Privacy e sicurezza**: file `.env.local`, `fixtures/private/` e immagini di riferimento sono esclusi da Git tramite `.gitignore` e non entrano nel bundle frontend.
