/**
 * Configuration Web Firebase : publique par nature (ce n'est pas une clé privée).
 * La sécurité repose sur Firebase Authentication + les règles Firestore limitées à l'UID autorisé.
 */
export const firebaseConfig = {
  apiKey: 'AIzaSyBdz377eW3c3--sz4m-2jVwIJPuO8oC9GE',
  authDomain: 'cripon-edt.firebaseapp.com',
  projectId: 'cripon-edt',
  storageBucket: 'cripon-edt.firebasestorage.app',
  messagingSenderId: '370270287172',
  appId: '1:370270287172:web:e867f3c17aa46003b45311',
};

/** Seul compte autorisé (doit correspondre à firestore.rules). */
export const AUTHORIZED_UID = 'o9VGJgBZ8UYoLuGt3Ir7c6QHQvs1';

export const DEMO_MODE = import.meta.env.VITE_DEMO_MODE === 'true';
