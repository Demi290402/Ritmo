import { useState, type FormEvent } from 'react';
import { ArrowRight, KeyRound, Mail, ShieldCheck, Smartphone, UserCheck } from 'lucide-react';
import { RitmoLogo } from '../../components/RitmoLogo';
import { LOCAL_SANDBOX_ACCOUNTS, useApp } from '../../app/AppContext';

type AuthMode = 'login' | 'signup' | 'reset';

export function LoginPage() {
  const {
    isSupabaseConfigured,
    signInWithGoogle,
    signInWithEmail,
    signUpWithEmail,
    sendPasswordReset,
    enterLocalSandbox,
    enterGuestMode,
  } = useApp();

  const [mode, setMode] = useState<AuthMode>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setBusy(true);
    try {
      if (mode === 'login') {
        await signInWithEmail(email, password);
      } else if (mode === 'signup') {
        const msg = await signUpWithEmail(email, password, displayName);
        setInfo(msg);
      } else {
        await sendPasswordReset(email);
        setInfo('Se esiste un account con questa email, riceverai il link per reimpostare la password.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Operazione non riuscita.');
    } finally {
      setBusy(false);
    }
  }

  async function handleGoogle() {
    setError(null);
    setInfo(null);
    setBusy(true);
    try {
      await signInWithGoogle();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Accesso Google non riuscito.');
      setBusy(false);
    }
  }

  return (
    <div className="auth-page">
      <div className="auth-card stack-md">
        <div className="stack-sm" style={{ alignItems: 'center', textAlign: 'center' }}>
          <RitmoLogo size={64} />
          <h1 style={{ fontSize: '1.65rem', fontWeight: 800, marginTop: 4 }}>Ritmo</h1>
          <p className="subtitle" style={{ maxWidth: 320 }}>
            Alimentazione, spesa, allenamento, corpo e giornata in uno spazio personale, ordinato e privato.
          </p>
        </div>

        {isSupabaseConfigured ? (
          <>
            <button
              type="button"
              className="btn btn-primary btn-block"
              onClick={handleGoogle}
              disabled={busy}
            >
              <span>Continua con Google</span>
              <ArrowRight size={17} />
            </button>

            <div className="row" style={{ gap: 10 }}>
              <hr style={{ flex: 1, border: 0, borderTop: '1px solid var(--border)' }} />
              <span className="muted" style={{ fontSize: '0.76rem' }}>
                oppure con email
              </span>
              <hr style={{ flex: 1, border: 0, borderTop: '1px solid var(--border)' }} />
            </div>

            <form onSubmit={handleSubmit} className="stack-sm">
              {mode === 'signup' && (
                <div className="field">
                  <label htmlFor="auth-name">Nome visualizzato</label>
                  <input
                    id="auth-name"
                    className="input"
                    type="text"
                    placeholder="Il tuo nome"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    autoComplete="name"
                    required
                  />
                </div>
              )}

              <div className="field">
                <label htmlFor="auth-email">Email</label>
                <input
                  id="auth-email"
                  className="input"
                  type="email"
                  placeholder="nome@esempio.it"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  autoComplete="email"
                  required
                />
              </div>

              {mode !== 'reset' && (
                <div className="field">
                  <label htmlFor="auth-password">Password</label>
                  <input
                    id="auth-password"
                    className="input"
                    type="password"
                    placeholder="Almeno 6 caratteri"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                    minLength={6}
                    required
                  />
                </div>
              )}

              {error && <div className="callout callout-danger">{error}</div>}
              {info && <div className="callout callout-forest">{info}</div>}

              <button type="submit" className="btn btn-soft btn-block" disabled={busy}>
                {mode === 'login' && (
                  <>
                    <Mail size={16} />
                    <span>Accedi con email</span>
                  </>
                )}
                {mode === 'signup' && (
                  <>
                    <UserCheck size={16} />
                    <span>Crea account</span>
                  </>
                )}
                {mode === 'reset' && (
                  <>
                    <KeyRound size={16} />
                    <span>Invia link di recupero</span>
                  </>
                )}
              </button>
            </form>

            <div className="row-between" style={{ fontSize: '0.82rem', paddingTop: 4 }}>
              {mode !== 'login' ? (
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setMode('login')}>
                  Hai già un account? Accedi
                </button>
              ) : (
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setMode('signup')}>
                  Nuovo account
                </button>
              )}
              {mode !== 'reset' && (
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setMode('reset')}>
                  Password dimenticata
                </button>
              )}
            </div>

            <div className="stack-xs" style={{ paddingTop: 8, borderTop: '1px solid var(--border)' }}>
              <button
                type="button"
                className="btn btn-block"
                onClick={() => void enterGuestMode()}
              >
                <Smartphone size={16} />
                <span>Prova in modalità ospite locale</span>
              </button>
              <p className="muted" style={{ fontSize: '0.76rem', textAlign: 'center' }}>
                Archivio isolato solo su questo dispositivo: al primo accesso potrai decidere con
                anteprima se unire i dati nel tuo account.
              </p>
            </div>
          </>
        ) : (
          <div className="stack-md">
            <div className="callout callout-amber">
              <strong>Supabase non ancora collegato</strong>
              <p style={{ marginTop: 4 }}>
                Per attivare login Google, email/password e sincronizzazione cloud crea <code>.env.local</code> da{' '}
                <code>.env.example</code> con URL e publishable key del tuo progetto Supabase e applica le migrazioni in{' '}
                <code>supabase/migrations/</code>.
              </p>
            </div>

            <div className="stack-sm">
              <div className="row" style={{ gap: 6 }}>
                <ShieldCheck size={17} color="var(--forest)" />
                <strong style={{ fontSize: '0.9rem' }}>Modalità locale di prova (solo su questo browser)</strong>
              </div>
              <p className="muted">
                Ogni account locale usa un database IndexedDB separato e parte vuoto (nessun dato personale precaricato),
                così puoi testare import Excel, piano, diario, condivisioni e isolamento senza fingere salvataggi cloud.
              </p>
              {LOCAL_SANDBOX_ACCOUNTS.map((acc, idx) => (
                <button
                  key={acc.id}
                  type="button"
                  className={`btn ${idx === 0 ? 'btn-primary' : 'btn-soft'} btn-block`}
                  onClick={() => void enterLocalSandbox(acc.id)}
                >
                  <span>Entra come {acc.displayName}</span>
                  <ArrowRight size={16} />
                </button>
              ))}

              <button
                type="button"
                className="btn btn-block"
                onClick={() => void enterGuestMode()}
              >
                <Smartphone size={16} />
                <span>Continua come Ospite locale (unibile al login)</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
