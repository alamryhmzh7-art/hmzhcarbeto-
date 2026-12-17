import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  signOut,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  type User,
} from 'firebase/auth';
import {
  initializeFirestore,
  getFirestore,
  doc,
  setDoc,
  getDoc,
  getDocFromServer,
  type Firestore,
  type FirestoreSettings,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

const app = initializeApp(firebaseConfig);
const databaseId = (firebaseConfig as { firestoreDatabaseId?: string }).firestoreDatabaseId;

// Force HTTP long-polling in browser/WebView environments so proxies, iframes,
// and mobile networks do not fail WebChannel streaming with [code=unavailable].
const firestoreSettings: FirestoreSettings = {
  ...(typeof window !== 'undefined' ? { experimentalForceLongPolling: true } : {}),
  ignoreUndefinedProperties: true,
};

let dbInstance: Firestore;
try {
  dbInstance = initializeFirestore(app, firestoreSettings, databaseId);
} catch {
  dbInstance = getFirestore(app, databaseId);
}

export const db = dbInstance;
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();

export function isFirestorePermissionError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const err = error as { code?: string; message?: string };
  return (
    err.code === 'permission-denied' ||
    (typeof err.message === 'string' &&
      err.message.toLowerCase().includes('missing or insufficient permissions'))
  );
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  if (typeof window === 'undefined') return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

  try {
    await auth.authStateReady().catch(() => {});
    await new Promise((resolve) => setTimeout(resolve, 350));
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    const msg =
      error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
    if (msg.includes('the client is offline') || msg.includes('unavailable')) {
      await new Promise((resolve) => setTimeout(resolve, 3500));
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      try {
        await getDocFromServer(doc(db, 'test', 'connection'));
      } catch (retryError) {
        const retryMsg =
          retryError instanceof Error
            ? retryError.message.toLowerCase()
            : String(retryError).toLowerCase();
        if (retryMsg.includes('the client is offline')) {
          console.error('Please check your Firebase configuration.');
        }
      }
    }
  }
}
void testConnection();

export const PRIMARY_OWNER_EMAIL = 'alamryhmzh7@gmail.com';

export const isPrimaryOwnerEmail = (email?: string | null): boolean => {
  if (!email || typeof email !== 'string') return false;
  return email.trim().toLowerCase() === PRIMARY_OWNER_EMAIL;
};

export const isPrimaryOwnerUser = (
  user: Pick<User, 'email' | 'emailVerified'> | null | undefined,
): boolean => {
  if (!user) return false;
  return isPrimaryOwnerEmail(user.email) && user.emailVerified === true;
};

// Handle redirect result on load
getRedirectResult(auth).then(async (result) => {
  if (result?.user) {
    await initUserProfile(result.user);
  }
}).catch((error) => {
  console.error('Redirect sign-in error:', error);
});

export const loginWithGoogle = async () => {
  try {
    const res = await signInWithPopup(auth, googleProvider);
    await initUserProfile(res.user);
  } catch (error: any) {
    console.warn('Popup sign-in failed or blocked, falling back to redirect:', error);
    await signInWithRedirect(auth, googleProvider);
  }
};

export const registerWithEmail = async (email: string, pass: string) => {
  const res = await createUserWithEmailAndPassword(auth, email, pass);
  await initUserProfile(res.user);
  await sendEmailVerification(res.user);
  return res;
};

export const loginWithEmailProvider = async (email: string, pass: string) => {
  const res = await signInWithEmailAndPassword(auth, email, pass);
  await initUserProfile(res.user);
  return res;
};

export const resetPassword = async (email: string) => {
  return await sendPasswordResetEmail(auth, email);
};

const initUserProfile = async (user: User) => {
  const path = `users/${user.uid}`;
  try {
    const userDocRef = doc(db, 'users', user.uid);
    const timeoutPromise = new Promise<null>((resolve) =>
      setTimeout(() => resolve(null), 8000),
    );
    const userDoc = await Promise.race([getDoc(userDocRef), timeoutPromise]);
    const isOwner = isPrimaryOwnerUser(user);
    if (userDoc && !userDoc.exists()) {
      await setDoc(userDocRef, {
        email: (user.email || '').trim().toLowerCase(),
        role: isOwner ? 'OWNER' : 'USER',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        walletUsdt: 0,
        config: {},
        permissions: {
          canAccess: true,
          canTrade: true,
        },
      });
    } else if (userDoc && userDoc.exists() && isOwner && userDoc.data()?.role !== 'OWNER') {
      await setDoc(
        userDocRef,
        {
          role: 'OWNER',
          updatedAt: Date.now(),
        },
        { merge: true },
      );
    }
  } catch (e) {
    if (isFirestorePermissionError(e)) {
      handleFirestoreError(e, OperationType.WRITE, path);
    }
    console.warn('Firestore user profile initialization notice:', e);
  }
};

export const logout = async () => {
  try {
    localStorage.removeItem('almoharif_cached_session');
    localStorage.removeItem('almoharif_user_uid');
  } catch {
    // ignore storage errors
  }
  await signOut(auth);
  window.location.reload();
};
