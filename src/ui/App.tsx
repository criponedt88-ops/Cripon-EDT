import { useCallback, useEffect, useState } from 'react';
import { DEMO_MODE } from '../storage/config';
import type { Repository } from '../storage/repository';
import { AppProvider, useApp } from './state';
import { go, useHashRoute } from './router';
import { LoginPage } from './pages/LoginPage';
import { HomePage } from './pages/HomePage';
import { DayPage } from './pages/DayPage';
import { HistoryPage } from './pages/HistoryPage';
import { SettingsPage } from './pages/SettingsPage';
import { Toasts } from './components/widgets';

interface Session {
  repo: Repository;
  label: string;
}

async function demoSession(): Promise<Session> {
  const { MemoryRepo } = await import('../storage/memoryRepo');
  const { demoPeople, DEMO_TEMPLATES } = await import('../demo/demoData');
  const { DEFAULT_RULES } = await import('../domain/types');
  const repo = new MemoryRepo();
  const yid = '2026-2027';
  await repo.saveSettings({ activeYearId: yid, options: { showAPourvoir: true } });
  await repo.saveYear({ id: yid, label: '2026–2027', archived: false, createdAt: new Date().toISOString() });
  await repo.saveRules(yid, DEFAULT_RULES);
  await repo.savePeople(yid, demoPeople());
  for (const t of DEMO_TEMPLATES) await repo.saveTemplate(yid, t);
  return { repo, label: 'Démonstration fictive' };
}

export function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    if (DEMO_MODE) {
      setChecking(false);
      return;
    }
    let unsub: (() => void) | undefined;
    void (async () => {
      const fb = await import('../storage/firebase');
      const { FirestoreRepo } = await import('../storage/firestoreRepo');
      unsub = fb.watchAuth((user) => {
        if (user && fb.isAuthorized(user)) setSession({ repo: new FirestoreRepo(fb.firebase().db), label: user.email ?? user.displayName ?? 'Connecté' });
        else setSession(null);
        setChecking(false);
      });
    })();
    return () => unsub?.();
  }, []);

  const onLogin = useCallback(async (mode: 'google' | 'email' | 'demo', email?: string, password?: string) => {
    if (mode === 'demo') {
      setSession(await demoSession());
      return;
    }
    const fb = await import('../storage/firebase');
    const { FirestoreRepo } = await import('../storage/firestoreRepo');
    const user = mode === 'google' ? await fb.loginGoogle() : await fb.loginEmail(email!, password!);
    setSession({ repo: new FirestoreRepo(fb.firebase().db), label: user.email ?? 'Connecté' });
  }, []);

  const onLogout = useCallback(async () => {
    if (!DEMO_MODE) {
      const fb = await import('../storage/firebase');
      await fb.logout();
    }
    setSession(null);
    go('');
  }, []);

  if (checking) return <div className="login muted">Chargement…</div>;
  if (!session) return <LoginPage demo={DEMO_MODE} onLogin={onLogin} />;
  return (
    <AppProvider repo={session.repo} userLabel={session.label} demo={DEMO_MODE} onLogout={onLogout}>
      <Shell />
    </AppProvider>
  );
}

function Shell() {
  const app = useApp();
  const route = useHashRoute();
  const page = route[0] ?? '';
  return (
    <div className="app">
      {app.demo && <div className="demo-banner">Démonstration fictive hors production — aucune donnée réelle, rien n’est enregistré durablement.</div>}
      <div className="topbar">
        <div className="brand">
          CRIPON <span>EDT</span>
        </div>
        <nav className="row">
          <a href="#/" className={page === '' ? 'active' : ''}>
            Accueil
          </a>
          <a href="#/historique" className={page === 'historique' ? 'active' : ''}>
            Historique
          </a>
          <a href="#/parametres" className={page === 'parametres' ? 'active' : ''}>
            Paramètres
          </a>
        </nav>
        <div className="spacer" />
        <span className="muted" style={{ fontSize: 12 }}>
          Année {app.yearId} · {app.userLabel}
        </span>
        <button className="small" onClick={app.logout}>
          Déconnexion
        </button>
      </div>
      <main>
        {!app.ready ? (
          <div className="muted">Chargement des données…</div>
        ) : page === 'jour' && route[1] ? (
          <DayPage key={route[1]} date={route[1]} />
        ) : page === 'historique' ? (
          <HistoryPage />
        ) : page === 'parametres' ? (
          <SettingsPage tab={route[1] ?? 'annee'} />
        ) : (
          <HomePage />
        )}
      </main>
      <Toasts toasts={app.toasts} />
    </div>
  );
}
