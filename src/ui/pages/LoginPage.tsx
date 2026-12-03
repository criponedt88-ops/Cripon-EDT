import { useState } from 'react';

export function LoginPage(props: { demo: boolean; onLogin: (mode: 'google' | 'email' | 'demo', email?: string, password?: string) => Promise<void> }) {
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showEmail, setShowEmail] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const run = async (mode: 'google' | 'email' | 'demo') => {
    setBusy(true);
    setErr(null);
    try {
      await props.onLogin(mode, email, password);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="login panel col">
      <h1>
        CRIPON <span style={{ color: 'var(--perm)' }}>EDT</span>
      </h1>
      <p className="muted">Réorganisation des emplois du temps de vie scolaire. Accès réservé au compte autorisé.</p>
      {props.demo ? (
        <button className="primary" disabled={busy} onClick={() => run('demo')} data-testid="demo-login">
          Entrer dans la démonstration fictive
        </button>
      ) : (
        <>
          <button className="primary" disabled={busy} onClick={() => run('google')}>
            Se connecter avec Google
          </button>
          <button className="ghost small" onClick={() => setShowEmail(!showEmail)}>
            {showEmail ? 'Masquer' : 'Connexion e-mail / mot de passe (Firebase Hosting)'}
          </button>
          {showEmail && (
            <form
              className="col"
              onSubmit={(e) => {
                e.preventDefault();
                void run('email');
              }}
            >
              <input type="email" placeholder="E-mail" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" />
              <input type="password" placeholder="Mot de passe" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
              <button type="submit" disabled={busy || !email || !password}>
                Se connecter
              </button>
            </form>
          )}
        </>
      )}
      {err && <div className="issue error">{err}</div>}
      <p className="muted" style={{ fontSize: 12 }}>
        Aucune inscription publique. La session est limitée à cet onglet ; pensez à vous déconnecter sur un poste partagé.
      </p>
    </div>
  );
}
