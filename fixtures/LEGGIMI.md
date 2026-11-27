# Fixture private di Ritmo

La cartella `private/` contiene l'Excel e la guida PDF personali già creati per Demi. Il file `expected_import.json` descrive i risultati attesi del file originale senza modifiche.

Non inserire questi file nel frontend pubblico, in Git o nei seed di altri utenti. Non vengono caricati automaticamente in un progetto Supabase. L'import dalla UI richiede scelta e conferma dell'utente. Le fixture sono utilizzabili per test locali privati, con i dati separati dalla produzione.

I fogli hanno titoli, celle unite, formule con valori cache e intestazioni dopo le prime righe. L'Excel va letto davvero; il JSON atteso serve per verificarlo e non come sostituto del parser. Giorni e ricette non autorizzano a creare pasti consumati o misure corporee.

Se il file originale cambia, creare una nuova fixture/versione con attesi verificati; non alterare gli attesi per nascondere errori del parser.
