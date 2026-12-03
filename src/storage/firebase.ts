/** Initialisation Firebase (Auth + Firestore) — cache mémoire uniquement, session navigateur. */
import { initializeApp, type FirebaseApp } from 'firebase/app';
import {
  browserSessionPersistence,
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  setPersistence,
  signInWithEmailAndPassword,
  signInWithPopup,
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

export async function loginGoogle(): Promise<User> {
  const { auth } = firebase();
  await setPersistence(auth, browserSessionPersistence);
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const cred = await signInWithPopup(auth, provider);
  if (!isAuthorized(cred.user)) {
    await signOut(auth);
    throw new Error('Compte non autorisé pour CRIPON EDT.');
  }
  return cred.user;
}

export async function loginEmail(email: string, password: string): Promise<User> {
  const { auth } = firebase();
  await setPersistence(auth, browserSessionPersistence);
  const cred = await signInWithEmailAndPassword(auth, email, password);
  if (!isAuthorized(cred.user)) {
    await signOut(auth);
    throw new Error('Compte non autorisé pour CRIPON EDT.');
  }
  return cred.user;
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
