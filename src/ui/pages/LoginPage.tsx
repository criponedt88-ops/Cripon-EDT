import { useState } from 'react';

export function LoginPage(props: { demo: boolean; onLogin: (mode: 'email' | 'demo', email?: string, password?: string) => Promise<void> }) {
  const [err, setErr] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPwd, setShowPwd] = useState(false);
  const run = async (mode: 'email' | 'demo') => {
    setBusy(true);
    setErr(null);
    setInfo(null);
    try {
      await props.onLogin(mode, email, password);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const forgot = async () => {
    if (!email.trim()) return setErr('Saisissez d’abord votre adresse e-mail.');
    setBusy(true);
    setErr(null);
    try {
      const fb = await import('../../storage/firebase');
      await fb.resetPassword(email);
      setInfo('Si ce compte existe, un e-mail de réinitialisation vient d’être envoyé.');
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
        <form
          className="col"
          onSubmit={(e) => {
            e.preventDefault();
            void run('email');
          }}
        >
          <input type="email" placeholder="E-mail" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" aria-label="E-mail" data-testid="login-email" />
          <div className="pwd-field">
            <input type={showPwd ? 'text' : 'password'} placeholder="Mot de passe" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" aria-label="Mot de passe" data-testid="login-password" />
            <button
              type="button"
              className="pwd-toggle"
              onClick={() => setShowPwd((v) => !v)}
              aria-label={showPwd ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}
              aria-pressed={showPwd}
              title={showPwd ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}
              data-testid="toggle-password"
            >
              {showPwd ? 'Masquer' : 'Afficher'}
            </button>
          </div>
          <button type="submit" className="primary" disabled={busy || !email || !password} data-testid="login-submit">
            Se connecter
          </button>
          <button type="button" className="ghost small" disabled={busy} onClick={forgot}>
            Mot de passe oublié ?
          </button>
        </form>
      )}
      {err && <div className="issue error">{err}</div>}
      {info && <div className="issue info">{info}</div>}
      <p className="muted" style={{ fontSize: 12 }}>
        Aucune inscription publique. La session est limitée à cet onglet ; pensez à vous déconnecter sur un poste partagé.
      </p>
    </div>
  );
}
