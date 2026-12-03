/** Initialisation Firebase (Auth + Firestore) — cache mémoire uniquement, session navigateur. */
import { initializeApp, type FirebaseApp } from 'firebase/app';
import {
  browserSessionPersistence,
  getAuth,
  onAuthStateChanged,
  setPersistence,
  signInWithEmailAndPassword,
  sendPasswordResetEmail,
  signOut,
  type Auth,
  type User,
} from 'firebase/auth';
import { initializeFirestore, memoryLocalCache, terminate, clearIndexedDbPersistence, type Firestore } from 'firebase/firestore';
import { AUTHORIZED_UID, firebaseConfig } from './config';

let app: FirebaseApp | null = null;
let auth: Auth | null = null;
let db: Firestore | null = null;

export function firebase(): { app: FirebaseApp; auth: Auth; db: Firestore } {
  if (!app) {
    app = initializeApp(firebaseConfig);
    auth = getAuth(app);
    db = initializeFirestore(app, { ignoreUndefinedProperties: true, localCache: memoryLocalCache() });
  }
  return { app: app!, auth: auth!, db: db! };
}

export function isAuthorized(user: User | null): boolean {
  return !!user && user.uid === AUTHORIZED_UID;
}

/** Messages d'erreur Firebase Auth en français. */
function authMessage(e: unknown): string {
  const code = (e as { code?: string }).code ?? '';
  if (/invalid-credential|wrong-password|user-not-found|invalid-email|invalid-login/.test(code)) return 'E-mail ou mot de passe incorrect.';
  if (/too-many-requests/.test(code)) return 'Trop de tentatives : réessayez dans quelques minutes.';
  if (/user-disabled/.test(code)) return 'Ce compte est désactivé.';
  if (/operation-not-allowed/.test(code)) return 'Connexion par e-mail désactivée : activez « Adresse e-mail/Mot de passe » dans Firebase Authentication.';
  if (/network-request-failed/.test(code)) return 'Connexion réseau impossible.';
  return (e as Error).message || 'Connexion impossible.';
}

export async function loginEmail(email: string, password: string): Promise<User> {
  const { auth } = firebase();
  await setPersistence(auth, browserSessionPersistence);
  let cred;
  try {
    cred = await signInWithEmailAndPassword(auth, email.trim(), password);
  } catch (e) {
    throw new Error(authMessage(e), { cause: e });
  }
  if (!isAuthorized(cred.user)) {
    await signOut(auth);
    throw new Error('Compte non autorisé pour CRIPON EDT.');
  }
  return cred.user;
}

/** Envoie l'e-mail de réinitialisation du mot de passe (message identique que le compte existe ou non). */
export async function resetPassword(email: string): Promise<void> {
  const { auth } = firebase();
  try {
    await sendPasswordResetEmail(auth, email.trim());
  } catch (e) {
    const code = (e as { code?: string }).code ?? '';
    if (/user-not-found/.test(code)) return;
    throw new Error(authMessage(e), { cause: e });
  }
}

export async function logout(): Promise<void> {
  const fb = firebase();
  await signOut(fb.auth);
  // effacement du cache mémoire
  try {
    await terminate(fb.db);
    await clearIndexedDbPersistence(fb.db);
  } catch {
    /* cache mémoire : rien à effacer */
  }
  app = null;
  auth = null;
  db = null;
}

export function watchAuth(cb: (user: User | null) => void): () => void {
  const { auth } = firebase();
  return onAuthStateChanged(auth, cb);
}
