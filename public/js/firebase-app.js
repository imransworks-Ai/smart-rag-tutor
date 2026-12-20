import { initializeApp, getApps, getApp } from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-app.js';
import {
  getAuth,
  setPersistence,
  browserLocalPersistence,
  onAuthStateChanged,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signInWithPopup,
  GoogleAuthProvider,
  updateProfile,
  sendEmailVerification,
  signOut,
} from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-auth.js';
import {
  initializeFirestore,
  doc,
  getDoc,
  getDocFromServer,
  setDoc,
  updateDoc,
  deleteDoc,
  collection,
  query,
  where,
  orderBy,
  limit,
  limitToLast,
  startAfter,
  endBefore,
  getDocs,
  writeBatch,
  serverTimestamp,
} from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-firestore.js';

export const OperationType = Object.freeze({
  CREATE: 'create',
  UPDATE: 'update',
  DELETE: 'delete',
  LIST: 'list',
  GET: 'get',
  WRITE: 'write',
});

const ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;

let cachedPromise = null;

async function initFirebaseOnce() {
  if (cachedPromise) return cachedPromise;
  cachedPromise = (async () => {
    const res = await fetch('/firebase-applet-config.json', { cache: 'no-store' });
    if (!res.ok) {
      throw new Error('Failed to load /firebase-applet-config.json');
    }
    const cfg = await res.json();
    const app = getApps().length ? getApp() : initializeApp(cfg);
    const auth = getAuth(app);
    await setPersistence(auth, browserLocalPersistence);
    const db = initializeFirestore(app, { experimentalForceLongPolling: true }, cfg.firestoreDatabaseId);
    const googleProvider = new GoogleAuthProvider();

    return { app, auth, db, googleProvider, config: cfg };
  })();
  return cachedPromise;
}

async function testConnection(db) {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

export async function getFirebase() {
  return initFirebaseOnce();
}

export function handleFirestoreError(error, operationType, path, authInstance = null) {
  const user = authInstance?.currentUser || null;
  const errInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: user?.uid ?? null,
      email: user?.email ?? null,
      emailVerified: user?.emailVerified ?? null,
      isAnonymous: user?.isAnonymous ?? null,
      tenantId: user?.tenantId ?? null,
      providerInfo:
        user?.providerData?.map((provider) => ({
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

function assertValidId(id, label = 'documentId') {
  if (typeof id !== 'string' || !ID_REGEX.test(id)) {
    throw new Error(`Invalid ${label}: must match ^[a-zA-Z0-9_-]{1,128}$`);
  }
  return id;
}

function clampStr(value, maxLen, fallback = '') {
  const str = typeof value === 'string' ? value.trim() : fallback;
  return str.slice(0, maxLen);
}

function clampNonEmptyStr(value, maxLen, fallback) {
  const str = clampStr(value, maxLen, fallback);
  return str.length >= 1 ? str : fallback.slice(0, maxLen);
}

function clampInt(value, min, max, fallback = min) {
  const n = Number.isFinite(Number(value)) ? Math.trunc(Number(value)) : fallback;
  return Math.min(max, Math.max(min, n));
}

function generateId(prefix = '') {
  const raw = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID().replace(/-/g, '')
    : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  return prefix ? `${prefix}_${raw}`.slice(0, 128) : raw.slice(0, 128);
}

export function computeInitials(name, email = '') {
  const source = (name || email.split('@')[0] || 'ST').trim();
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

// ------------------------------------------------------------
// Local / Demo Storage Helpers (fallback when Firebase Auth/Firestore restricted)
// ------------------------------------------------------------
function readDemoStore(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeDemoStore(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage quota errors
  }
}

function hasLocalSession() {
  try {
    return Boolean(localStorage.getItem('smartrag_demo_user'));
  } catch {
    return false;
  }
}

function isLocalSessionActive(auth) {
  return !auth?.currentUser && hasLocalSession();
}

function isDemoOrPermissionError(err) {
  return hasLocalSession()
    || err?.code === 'permission-denied'
    || /permission|insufficient|Missing or insufficient permissions/i.test(err?.message || '');
}

async function sha256Hex(input) {
  const str = String(input || '');
  if (typeof crypto !== 'undefined' && crypto.subtle && typeof TextEncoder !== 'undefined') {
    const data = new TextEncoder().encode(str);
    const digest = await crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  // Pure JS fallback for non-secure contexts without Web Crypto
  let h1 = 0xdeadbeef ^ str.length;
  let h2 = 0x41c6ce57 ^ str.length;
  for (let i = 0; i < str.length; i += 1) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
}

function createAuthError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

function buildLocalUserObject(record) {
  const uid = record.uid;
  const userObj = {
    uid,
    email: record.email,
    displayName: record.name || record.email.split('@')[0] || 'Student',
    emailVerified: true,
    isAnonymous: false,
    isLocalAccount: true,
  };
  localStorage.setItem('smartrag_demo_user', JSON.stringify(userObj));
  cacheStudentChrome(userObj.displayName, userObj.email);
  const profiles = readDemoStore('smartrag_demo_profiles', {});
  profiles[uid] = {
    uid,
    name: userObj.displayName,
    email: userObj.email,
    createdAt: record.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  writeDemoStore('smartrag_demo_profiles', profiles);
  return Object.assign({}, userObj, {
    getIdToken: async () => `mock_demo_token:${uid}`,
  });
}

async function registerLocalEmailAccount(name, email, password) {
  const normalizedEmail = clampStr(email, 254, '').toLowerCase();
  if (!normalizedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
    throw createAuthError('auth/invalid-email', 'Please enter a valid email address.');
  }
  if (typeof password !== 'string' || password.length < 6) {
    throw createAuthError('auth/weak-password', 'Password must be at least 6 characters (8+ recommended).');
  }
  const accounts = readDemoStore('smartrag_local_accounts', {});
  if (accounts[normalizedEmail]) {
    throw createAuthError('auth/email-already-in-use', 'An account with this email already exists. Try signing in instead.');
  }
  const emailHash = await sha256Hex(`smartrag_uid:${normalizedEmail}`);
  const uid = `local_${emailHash.slice(0, 16)}`;
  const salt = generateId('s');
  const passwordHash = await sha256Hex(`${salt}:${password}`);
  const cleanName = clampNonEmptyStr(name || normalizedEmail.split('@')[0], 120, 'Student');
  const record = {
    uid,
    name: cleanName,
    email: normalizedEmail,
    salt,
    passwordHash,
    createdAt: new Date().toISOString(),
  };
  accounts[normalizedEmail] = record;
  writeDemoStore('smartrag_local_accounts', accounts);
  return buildLocalUserObject(record);
}

async function loginLocalEmailAccount(email, password) {
  const normalizedEmail = clampStr(email, 254, '').toLowerCase();
  const accounts = readDemoStore('smartrag_local_accounts', {});
  const record = accounts[normalizedEmail];
  if (!record) return null;
  const candidateHash = await sha256Hex(`${record.salt}:${password || ''}`);
  if (candidateHash !== record.passwordHash) {
    throw createAuthError('auth/invalid-credential', 'Incorrect email or password. Please check your credentials and try again.');
  }
  return buildLocalUserObject(record);
}

// ------------------------------------------------------------
// 1. users/{uid}
// ------------------------------------------------------------
export async function ensureUserProfile(user, explicitName = null) {
  const { auth, db } = await getFirebase();
  assertValidId(user.uid, 'uid');
  const profilePath = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);
  const name = clampNonEmptyStr(explicitName || user.displayName || user.email?.split('@')[0] || 'Student', 120, 'Student');
  const email = clampNonEmptyStr(user.email || 'student@smartragtutor.local', 254, 'student@smartragtutor.local');

  const upsertLocalProfile = () => {
    const profiles = readDemoStore('smartrag_demo_profiles', {});
    const existing = profiles[user.uid] || {};
    const profile = {
      uid: user.uid,
      name: explicitName ? name : (existing.name || name),
      email: existing.email || email,
      createdAt: existing.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    profiles[user.uid] = profile;
    writeDemoStore('smartrag_demo_profiles', profiles);
    return profile;
  };

  if (isLocalSessionActive(auth) || user?.isLocalAccount) {
    return upsertLocalProfile();
  }

  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        uid: user.uid,
        name,
        email,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return { uid: user.uid, name, email };
    }
    const existing = snap.data();
    if (explicitName && existing.name !== name && Object.prototype.hasOwnProperty.call(existing, 'name')) {
      await updateDoc(ref, {
        name,
        updatedAt: serverTimestamp(),
      });
      return { ...existing, name };
    }
    return existing;
  } catch (err) {
    if (isDemoOrPermissionError(err)) {
      return upsertLocalProfile();
    }
    handleFirestoreError(err, OperationType.WRITE, profilePath, auth);
  }
}

export async function getUserProfile(uid) {
  const { auth, db } = await getFirebase();
  assertValidId(uid, 'uid');
  const path = `users/${uid}`;
  if (isLocalSessionActive(auth)) {
    const profiles = readDemoStore('smartrag_demo_profiles', {});
    return profiles[uid] || null;
  }
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    return snap.exists() ? snap.data() : null;
  } catch (err) {
    if (isDemoOrPermissionError(err)) {
      const profiles = readDemoStore('smartrag_demo_profiles', {});
      return profiles[uid] || null;
    }
    handleFirestoreError(err, OperationType.GET, path, auth);
  }
}

export async function updateUserName(uid, newName) {
  const { auth, db } = await getFirebase();
  assertValidId(uid, 'uid');
  const path = `users/${uid}`;
  const name = clampNonEmptyStr(newName, 120, 'Student');

  const updateLocalName = () => {
    const profiles = readDemoStore('smartrag_demo_profiles', {});
    profiles[uid] = {
      ...(profiles[uid] || { uid }),
      name,
      updatedAt: new Date().toISOString(),
    };
    writeDemoStore('smartrag_demo_profiles', profiles);
    const localUser = readDemoStore('smartrag_demo_user', null);
    if (localUser && localUser.uid === uid) {
      localUser.displayName = name;
      writeDemoStore('smartrag_demo_user', localUser);
    }
    return name;
  };

  if (isLocalSessionActive(auth)) {
    return updateLocalName();
  }

  try {
    await updateDoc(doc(db, 'users', uid), {
      name,
      updatedAt: serverTimestamp(),
    });
    return name;
  } catch (err) {
    if (isDemoOrPermissionError(err)) {
      return updateLocalName();
    }
    handleFirestoreError(err, OperationType.UPDATE, path, auth);
  }
}

// ------------------------------------------------------------
// Authentication
// ------------------------------------------------------------
export async function loginAsDemoStudent() {
  const existing = readDemoStore('smartrag_demo_user', null);
  const stableUid = existing && typeof existing.uid === 'string' && existing.uid.startsWith('demo_student')
    ? existing.uid
    : 'demo_student';
  const demoUser = {
    uid: stableUid,
    email: 'demo.student@smartrag.edu',
    displayName: 'Demo Student',
    emailVerified: true,
    isAnonymous: false,
    isLocalAccount: true,
  };
  localStorage.setItem('smartrag_demo_user', JSON.stringify(demoUser));
  cacheStudentChrome(demoUser.displayName, demoUser.email);
  return Object.assign({}, demoUser, {
    getIdToken: async () => `mock_demo_token:${stableUid}`,
  });
}

export async function registerWithEmail(name, email, password) {
  const cleanEmail = clampStr(email, 254, '');
  const cleanName = clampStr(name, 120, '');
  try {
    const { auth } = await getFirebase();
    const cred = await createUserWithEmailAndPassword(auth, cleanEmail, password);
    localStorage.removeItem('smartrag_demo_user');
    if (cleanName) {
      await updateProfile(cred.user, { displayName: cleanName }).catch(() => {});
    }
    sendEmailVerification(cred.user).catch(() => {});
    await ensureUserProfile(cred.user, cleanName).catch((profileErr) => {
      console.warn('Could not sync user profile right away:', profileErr?.message || profileErr);
    });
    cacheStudentChrome(cleanName || cred.user.displayName || cleanEmail.split('@')[0], cleanEmail);
    return cred.user;
  } catch (err) {
    if (err?.code === 'auth/operation-not-allowed' || err?.code === 'auth/configuration-not-found') {
      return await registerLocalEmailAccount(cleanName, cleanEmail, password);
    }
    throw err;
  }
}

export async function loginWithEmail(email, password) {
  const cleanEmail = clampStr(email, 254, '');
  try {
    const { auth } = await getFirebase();
    const cred = await signInWithEmailAndPassword(auth, cleanEmail, password);
    localStorage.removeItem('smartrag_demo_user');
    await ensureUserProfile(cred.user).catch((profileErr) => {
      console.warn('Could not sync user profile right away:', profileErr?.message || profileErr);
    });
    cacheStudentChrome(cred.user.displayName || cleanEmail.split('@')[0], cred.user.email || cleanEmail);
    return cred.user;
  } catch (err) {
    if (err?.code === 'auth/operation-not-allowed' || err?.code === 'auth/configuration-not-found') {
      const localUser = await loginLocalEmailAccount(cleanEmail, password);
      if (localUser) return localUser;
      throw createAuthError('auth/invalid-credential', 'No account found with this email. Please create an account first.');
    }
    if (err?.code === 'auth/invalid-credential' || err?.code === 'auth/user-not-found') {
      const localUser = await loginLocalEmailAccount(cleanEmail, password);
      if (localUser) return localUser;
    }
    throw err;
  }
}

export async function loginWithGoogle() {
  try {
    const { auth, googleProvider } = await getFirebase();
    const cred = await signInWithPopup(auth, googleProvider);
    localStorage.removeItem('smartrag_demo_user');
    await ensureUserProfile(cred.user).catch((profileErr) => {
      console.warn('Could not sync user profile right away:', profileErr?.message || profileErr);
    });
    cacheStudentChrome(cred.user.displayName || cred.user.email?.split('@')[0], cred.user.email || '');
    return cred.user;
  } catch (err) {
    if (err?.code === 'auth/operation-not-allowed' || err?.code === 'auth/configuration-not-found' || err?.code === 'auth/popup-closed-by-user') {
      return await loginAsDemoStudent();
    }
    throw err;
  }
}

export async function logoutStudent() {
  localStorage.removeItem('smartrag_demo_user');
  localStorage.removeItem('bookora_student_chrome');
  try {
    const { auth } = await getFirebase();
    await signOut(auth);
  } catch (e) {}
  window.location.replace('/');
}

export function mapAuthError(error) {
  const code = error?.code || '';
  switch (code) {
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/user-disabled':
      return 'This student account has been disabled.';
    case 'auth/user-not-found':
    case 'auth/wrong-password':
    case 'auth/invalid-credential':
      return 'Incorrect email or password. Please check your credentials and try again.';
    case 'auth/email-already-in-use':
      return 'An account with this email already exists. Try signing in instead.';
    case 'auth/weak-password':
      return 'Password must be at least 6 characters (8+ recommended).';
    case 'auth/operation-not-allowed':
      return 'Email/Password sign-in is not yet enabled in Firebase Console. Entering Demo Mode instantly...';
    case 'auth/popup-closed-by-user':
      return 'Google sign-in popup was closed before completing.';
    case 'auth/popup-blocked':
      return 'Popup was blocked by the browser. Please allow popups for this site and try again.';
    case 'auth/network-request-failed':
      return 'Network error while contacting Firebase Authentication. Please try again.';
    default:
      return error?.message || 'Authentication failed. Please try again.';
  }
}

function cacheStudentChrome(name, email = '') {
  const displayName = String(name || email?.split('@')[0] || 'Student').trim() || 'Student';
  const initials = computeInitials(displayName, email || '');
  try {
    localStorage.setItem('bookora_student_chrome', JSON.stringify({ name: displayName, initials }));
  } catch {}
  return { displayName, initials };
}

export function hydrateStudentChrome(user, profile = null) {
  const rawName = profile?.name || profile?.displayName || user.displayName || user.email?.split('@')[0] || 'Student';
  const { displayName, initials } = cacheStudentChrome(rawName, user.email || '');

  document.querySelectorAll('[data-student-initials]').forEach((el) => {
    el.textContent = initials;
    el.classList.remove('animate-pulse');
  });

  document.querySelectorAll('[data-student-name]').forEach((el) => {
    el.textContent = displayName;
    el.classList.remove('animate-pulse');
  });

  document.querySelectorAll('div, span').forEach((el) => {
    if (el.children.length === 0) {
      const txt = el.textContent.trim();
      if (txt === 'AS') {
        el.textContent = initials;
      } else if (txt === 'Aarav Sharma') {
        el.textContent = displayName;
      }
    }
  });

  document.querySelectorAll('a[aria-label="Sign out"]').forEach((link) => {
    if (link.dataset.boundLogout === '1') return;
    link.dataset.boundLogout = '1';
    link.addEventListener('click', async (e) => {
      e.preventDefault();
      await logoutStudent();
    });
  });
}

export async function requireAuth(onAuthenticated) {
  const demoUserJson = localStorage.getItem('smartrag_demo_user');
  if (demoUserJson) {
    try {
      const demoUser = JSON.parse(demoUserJson);
      demoUser.getIdToken = async () => 'mock_demo_token:' + (demoUser.uid || 'demo_student');
      hydrateStudentChrome(demoUser, { name: demoUser.displayName, email: demoUser.email });
      if (typeof onAuthenticated === 'function') {
        await onAuthenticated(demoUser, { name: demoUser.displayName, email: demoUser.email }, null);
      }
      return Object.assign(demoUser, {
        user: demoUser,
        profile: { name: demoUser.displayName, email: demoUser.email },
      });
    } catch (e) {
      localStorage.removeItem('smartrag_demo_user');
    }
  }

  const { auth, db } = await getFirebase();
  return new Promise((resolve) => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      unsub();
      if (!user) {
        localStorage.removeItem('bookora_student_chrome');
        const next = encodeURIComponent(window.location.pathname + window.location.search);
        window.location.replace(`/sign-in/SignIn.html?next=${next}`);
        resolve(null);
        return;
      }
      testConnection(db);
      let profile = null;
      try {
        profile = await ensureUserProfile(user);
      } catch (err) {
        console.error(err);
      }
      hydrateStudentChrome(user, profile);
      if (typeof onAuthenticated === 'function') {
        await onAuthenticated(user, profile, await getFirebase());
      }
      resolve(Object.assign(user, { user, profile }));
    });
  });
}

export async function redirectIfAuthenticated() {
  const demoUserJson = localStorage.getItem('smartrag_demo_user');
  if (demoUserJson) {
    const params = new URLSearchParams(window.location.search);
    const next = params.get('next');
    const safeNext = next && next.startsWith('/') && !next.startsWith('//')
      ? next
      : '/textbook-library/TextbookLibrary.html';
    window.location.replace(safeNext);
    return;
  }

  const { auth, db } = await getFirebase();
  return new Promise((resolve) => {
    const unsub = onAuthStateChanged(auth, (user) => {
      unsub();
      if (user) {
        const params = new URLSearchParams(window.location.search);
        const next = params.get('next');
        const safeNext = next && next.startsWith('/') && !next.startsWith('//')
          ? next
          : '/textbook-library/TextbookLibrary.html';
        window.location.replace(safeNext);
      } else {
        testConnection(db);
      }
      resolve(user);
    });
  });
}

export async function observeAuthState(callback) {
  const { auth } = await getFirebase();
  return onAuthStateChanged(auth, callback);
}

export async function authorizedFetch(url, options = {}) {
  const { auth } = await getFirebase();
  let user = auth.currentUser;
  let isDemo = false;
  if (!user) {
    const demoUserJson = localStorage.getItem('smartrag_demo_user');
    if (demoUserJson) {
      try {
        user = JSON.parse(demoUserJson);
        isDemo = true;
      } catch {
        // Ignore
      }
    }
  }
  if (!user) {
    const err = new Error('Your session has expired. Please sign in again.');
    err.code = 'AUTH_EXPIRED';
    err.status = 401;
    throw err;
  }

  const sendWithToken = async (forceRefresh = false) => {
    let token = isDemo ? ('mock_demo_token:' + (user.uid || 'demo_student')) : null;
    if (!isDemo) {
      try {
        token = await user.getIdToken(forceRefresh);
      } catch {
        const err = new Error('Your sign-in session expired. Please sign in again.');
        err.code = 'AUTH_EXPIRED';
        err.status = 401;
        throw err;
      }
    }
    const headers = new Headers(options.headers || {});
    headers.set('Authorization', `Bearer ${token}`);
    if (options.body && !headers.has('Content-Type') && !(options.body instanceof FormData)) {
      headers.set('Content-Type', 'application/json');
    }
    return fetch(url, { ...options, headers });
  };

  let response = await sendWithToken(false);
  if (response.status === 401) {
    response = await sendWithToken(true);
    if (response.status === 401) {
      const err = new Error('Your authentication session expired. Please sign in again to continue.');
      err.code = 'AUTH_EXPIRED';
      err.status = 401;
      throw err;
    }
  }
  return response;
}

// ------------------------------------------------------------
// 2. books/{bookId}
// ------------------------------------------------------------
export async function createBook(uid, payload, explicitBookId = null) {
  const { auth, db } = await getFirebase();
  assertValidId(uid, 'ownerUid');
  const bookId = explicitBookId ? assertValidId(explicitBookId, 'bookId') : generateId('book');
  const path = `books/${bookId}`;

  const warnings = Array.isArray(payload?.processingWarnings)
    ? payload.processingWarnings.slice(0, 50).map((w) => clampStr(String(w), 300, '')).filter(Boolean)
    : [];

  const docData = {
    ownerUid: uid,
    title: clampNonEmptyStr(payload?.title, 200, 'Untitled Textbook'),
    originalFileName: clampNonEmptyStr(payload?.originalFileName, 255, 'textbook.pdf'),
    fileHash: clampNonEmptyStr(payload?.fileHash, 128, 'pending'),
    fileSize: clampInt(payload?.fileSize, 0, 200000000, 0),
    totalPages: clampInt(payload?.totalPages, 0, 20000, 0),
    totalChunks: clampInt(payload?.totalChunks, 0, 100000, 0),
    processingStatus: ['uploading', 'processing', 'ready', 'failed'].includes(payload?.processingStatus)
      ? payload.processingStatus
      : 'uploading',
    processingProgress: clampInt(payload?.processingProgress, 0, 100, 0),
    embeddingModel: clampNonEmptyStr(payload?.embeddingModel, 120, 'Xenova/all-MiniLM-L6-v2'),
    embeddingDimension: clampInt(payload?.embeddingDimension, 0, 4096, 384),
    indexVersion: clampInt(payload?.indexVersion, 1, 100, 1),
    processingWarnings: warnings,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (isLocalSessionActive(auth)) {
    return { id: bookId, ...docData };
  }

  try {
    await setDoc(doc(db, 'books', bookId), docData);
    return { id: bookId, ...docData };
  } catch (err) {
    if (isDemoOrPermissionError(err)) {
      console.warn('Firestore write permission restricted; storing book locally in demo mode.');
      return { id: bookId, ...docData };
    }
    handleFirestoreError(err, OperationType.CREATE, path, auth);
  }
}

export async function getBook(bookId) {
  const { auth, db } = await getFirebase();
  assertValidId(bookId, 'bookId');
  const path = `books/${bookId}`;
  const loadLocalBook = async () => {
    const { getLocalPdf } = await import('/js/local-storage.js');
    const p = await getLocalPdf(bookId);
    if (!p) return null;
    return {
      id: p.bookId,
      ownerUid: p.ownerUid || 'demo_user',
      title: p.fileName ? p.fileName.replace(/\.[^/.]+$/, '') : 'Demo Textbook',
      originalFileName: p.fileName || 'textbook.pdf',
      fileSize: p.fileSize || 1024,
      totalPages: p.pageCount || 1,
      processingStatus: 'ready',
      processingProgress: 100,
      createdAt: { toDate: () => new Date(p.createdAt || Date.now()) },
    };
  };

  if (isLocalSessionActive(auth)) {
    return await loadLocalBook();
  }

  try {
    const snap = await getDoc(doc(db, 'books', bookId));
    return snap.exists() ? { id: snap.id, ...snap.data() } : null;
  } catch (err) {
    if (isDemoOrPermissionError(err)) {
      const localBook = await loadLocalBook();
      if (localBook) return localBook;
    }
    handleFirestoreError(err, OperationType.GET, path, auth);
  }
}

export async function updateBook(bookId, patch) {
  const { auth, db } = await getFirebase();
  assertValidId(bookId, 'bookId');
  const path = `books/${bookId}`;
  const allowed = {};
  if (patch.title !== undefined) allowed.title = clampNonEmptyStr(patch.title, 200, 'Untitled Textbook');
  if (patch.totalPages !== undefined) allowed.totalPages = clampInt(patch.totalPages, 0, 20000, 0);
  if (patch.totalChunks !== undefined) allowed.totalChunks = clampInt(patch.totalChunks, 0, 100000, 0);
  if (patch.processingStatus !== undefined && ['uploading', 'processing', 'ready', 'failed'].includes(patch.processingStatus)) {
    allowed.processingStatus = patch.processingStatus;
  }
  if (patch.processingProgress !== undefined) allowed.processingProgress = clampInt(patch.processingProgress, 0, 100, 0);
  if (patch.embeddingModel !== undefined) allowed.embeddingModel = clampNonEmptyStr(patch.embeddingModel, 120, 'Xenova/all-MiniLM-L6-v2');
  if (patch.embeddingDimension !== undefined) allowed.embeddingDimension = clampInt(patch.embeddingDimension, 0, 4096, 384);
  if (patch.indexVersion !== undefined) allowed.indexVersion = clampInt(patch.indexVersion, 1, 100, 1);
  if (patch.processingWarnings !== undefined) {
    allowed.processingWarnings = Array.isArray(patch.processingWarnings)
      ? patch.processingWarnings.slice(0, 50).map((w) => clampStr(String(w), 300, '')).filter(Boolean)
      : [];
  }
  allowed.updatedAt = serverTimestamp();

  if (isLocalSessionActive(auth)) {
    return;
  }

  try {
    await updateDoc(doc(db, 'books', bookId), allowed);
  } catch (err) {
    if (isDemoOrPermissionError(err)) {
      return; // ignore in demo mode
    }
    handleFirestoreError(err, OperationType.UPDATE, path, auth);
  }
}

export async function deleteBook(bookId) {
  const { auth, db } = await getFirebase();
  assertValidId(bookId, 'bookId');
  const path = `books/${bookId}`;
  if (isLocalSessionActive(auth)) {
    return;
  }
  try {
    await deleteDoc(doc(db, 'books', bookId));
  } catch (err) {
    if (isDemoOrPermissionError(err)) {
      return; // ignore in demo mode
    }
    handleFirestoreError(err, OperationType.DELETE, path, auth);
  }
}

export async function listUserBooks({ uid, pageSize = 20, cursor = null }) {
  const { auth, db } = await getFirebase();
  assertValidId(uid, 'uid');
  const path = 'books';
  const safeLimit = clampInt(pageSize, 1, 50, 20);
  const listLocalBooks = async () => {
    const { listLocalPdfs } = await import('/js/local-storage.js');
    const localPdfs = await listLocalPdfs();
    return {
      items: localPdfs.map((p) => ({
        id: p.bookId,
        ownerUid: uid,
        title: p.fileName ? p.fileName.replace(/\.[^/.]+$/, '') : 'Demo Textbook',
        originalFileName: p.fileName || 'textbook.pdf',
        fileSize: p.fileSize || 1024,
        totalPages: p.pageCount || 1,
        processingStatus: 'ready',
        processingProgress: 100,
        createdAt: { toDate: () => new Date(p.createdAt || Date.now()) },
      })),
      nextCursor: null,
    };
  };

  if (isLocalSessionActive(auth)) {
    return await listLocalBooks();
  }

  try {
    const constraints = [
      where('ownerUid', '==', uid),
      orderBy('createdAt', 'desc'),
      limit(safeLimit),
    ];
    if (cursor) {
      constraints.push(startAfter(cursor));
    }
    const snap = await getDocs(query(collection(db, 'books'), ...constraints));
    return {
      items: snap.docs.map((d) => ({ id: d.id, ...d.data() })),
      nextCursor: snap.docs.length === safeLimit ? snap.docs[snap.docs.length - 1] : null,
    };
  } catch (err) {
    if (isDemoOrPermissionError(err)) {
      return await listLocalBooks();
    }
    handleFirestoreError(err, OperationType.LIST, path, auth);
  }
}

export async function listAllConversationMessages({ uid, bookId, chatId, maxPages = 50 }) {
  const all = [];
  let cursor = null;
  for (let i = 0; i < maxPages; i += 1) {
    const res = await listConversationMessages({
      uid,
      bookId,
      chatId,
      pageSize: 100,
      cursor,
      direction: 'asc',
    });
    all.push(...res.items);
    if (!res.nextCursor) break;
    cursor = res.nextCursor;
  }
  return all;
}

// ------------------------------------------------------------
// 3. books/{bookId}/chunks/{chunkId}
// ------------------------------------------------------------
export function prepareValidatedChunk(uid, bookId, payload, explicitChunkId = null) {
  assertValidId(uid, 'ownerUid');
  assertValidId(bookId, 'bookId');
  const chunkId = explicitChunkId ? assertValidId(explicitChunkId, 'chunkId') : generateId('chk');

  if (!Array.isArray(payload?.embedding) || payload.embedding.length < 1 || payload.embedding.length > 4096) {
    throw new Error(`Invalid embedding vector for chunk ${chunkId}.`);
  }
  const embedding = payload.embedding.map((v) => {
    const n = Number(v);
    if (!Number.isFinite(n)) {
      throw new Error(`Non-finite embedding coordinate in chunk ${chunkId}.`);
    }
    return n;
  });

  const embeddingDimension = clampInt(payload?.embeddingDimension ?? embedding.length, 1, 4096, embedding.length);
  if (embedding.length !== embeddingDimension) {
    throw new Error(`Embedding dimension mismatch (${embedding.length} != ${embeddingDimension}) for chunk ${chunkId}.`);
  }

  const content = clampNonEmptyStr(payload?.content, 8000, ' ');
  const pageStart = clampInt(payload?.pageStart, 1, 20000, 1);
  const pageEnd = clampInt(payload?.pageEnd, pageStart, 20000, pageStart);

  const docData = {
    ownerUid: uid,
    bookId,
    chunkIndex: clampInt(payload?.chunkIndex, 0, 100000, 0),
    content,
    chapter: clampStr(payload?.chapter, 200, ''),
    heading: clampStr(payload?.heading, 200, ''),
    pageStart,
    pageEnd,
    tokenCount: clampInt(payload?.tokenCount, 0, 10000, 0),
    embedding,
    embeddingModel: clampNonEmptyStr(payload?.embeddingModel, 120, 'Xenova/all-MiniLM-L6-v2'),
    embeddingDimension,
    contentHash: clampNonEmptyStr(payload?.contentHash, 128, generateId('hash')),
    createdAt: serverTimestamp(),
  };

  // Guard strictly against Firestore 1 MiB document size limit (stay under ~850 KB)
  const approxBytes = docData.content.length * 2 + embedding.length * 8 + 1024;
  if (approxBytes > 850000) {
    throw new Error(`Chunk ${chunkId} exceeds safe Firestore document size budget (${approxBytes} bytes).`);
  }

  return { chunkId, docData };
}

export async function createBookChunk(uid, bookId, payload, explicitChunkId = null) {
  const { auth, db } = await getFirebase();
  const { chunkId, docData } = prepareValidatedChunk(uid, bookId, payload, explicitChunkId);
  const path = `books/${bookId}/chunks/${chunkId}`;

  if (isLocalSessionActive(auth)) {
    return { id: chunkId, ...docData };
  }

  try {
    await setDoc(doc(db, 'books', bookId, 'chunks', chunkId), docData);
    return { id: chunkId, ...docData };
  } catch (err) {
    if (isDemoOrPermissionError(err)) {
      return { id: chunkId, ...docData };
    }
    handleFirestoreError(err, OperationType.CREATE, path, auth);
  }
}

export async function createBookChunksBatch(uid, bookId, chunkEntries) {
  if (!Array.isArray(chunkEntries) || chunkEntries.length === 0) return [];
  if (chunkEntries.length > 25) {
    throw new Error('Batch size too large; keep Firestore chunk batches <= 25 documents.');
  }

  const { auth, db } = await getFirebase();
  const path = `books/${bookId}/chunks`;
  const batch = writeBatch(db);
  const prepared = [];

  for (const entry of chunkEntries) {
    const chunkId = entry.chunkId || `chk_${String(entry.chunkIndex).padStart(5, '0')}`;
    const validated = prepareValidatedChunk(uid, bookId, entry, chunkId);
    const ref = doc(db, 'books', bookId, 'chunks', validated.chunkId);
    batch.set(ref, validated.docData);
    prepared.push({ ref, chunkId: validated.chunkId, docData: validated.docData });
  }

  if (isLocalSessionActive(auth)) {
    return prepared.map((p) => ({ id: p.chunkId, ...p.docData }));
  }

  try {
    await batch.commit();
    // Verify saved documents after each batch commit
    const checks = await Promise.all(prepared.map((item) => getDoc(item.ref)));
    for (let i = 0; i < checks.length; i += 1) {
      if (!checks[i].exists()) {
        throw new Error(`Verification failed: chunk ${prepared[i].chunkId} missing after batch commit.`);
      }
    }
    return prepared.map((p) => ({ id: p.chunkId, ...p.docData }));
  } catch (err) {
    if (isDemoOrPermissionError(err)) {
      console.warn('Firestore chunk batch write skipped (demo / permission fallback); relying on IndexedDB vector index.');
      return prepared.map((p) => ({ id: p.chunkId, ...p.docData }));
    }
    handleFirestoreError(err, OperationType.WRITE, path, auth);
  }
}

export async function listBookChunks({ uid, bookId, pageSize = 50, cursor = null }) {
  const { auth, db } = await getFirebase();
  assertValidId(uid, 'uid');
  assertValidId(bookId, 'bookId');
  const path = `books/${bookId}/chunks`;
  const safeLimit = clampInt(pageSize, 1, 100, 50);
  const listLocalChunks = async () => {
    const { getBookVectorIndex } = await import('/js/local-storage.js');
    const idx = await getBookVectorIndex(bookId);
    return {
      items: idx?.chunks || [],
      nextCursor: null,
    };
  };

  if (isLocalSessionActive(auth)) {
    return await listLocalChunks();
  }

  try {
    const constraints = [
      where('ownerUid', '==', uid),
      where('bookId', '==', bookId),
      orderBy('chunkIndex', 'asc'),
      limit(safeLimit),
    ];
    if (cursor) {
      constraints.push(startAfter(cursor));
    }
    const snap = await getDocs(query(collection(db, 'books', bookId, 'chunks'), ...constraints));
    return {
      items: snap.docs.map((d) => ({ id: d.id, ...d.data() })),
      nextCursor: snap.docs.length === safeLimit ? snap.docs[snap.docs.length - 1] : null,
    };
  } catch (err) {
    if (isDemoOrPermissionError(err)) {
      return await listLocalChunks();
    }
    handleFirestoreError(err, OperationType.LIST, path, auth);
  }
}

// ------------------------------------------------------------
// 4. books/{bookId}/conversations/{chatId}
// ------------------------------------------------------------
export async function createConversation(uid, bookId, title, explicitChatId = null) {
  const { auth, db } = await getFirebase();
  assertValidId(uid, 'ownerUid');
  assertValidId(bookId, 'bookId');
  const chatId = explicitChatId ? assertValidId(explicitChatId, 'chatId') : generateId('chat');
  const path = `books/${bookId}/conversations/${chatId}`;

  const docData = {
    ownerUid: uid,
    title: clampNonEmptyStr(title, 200, 'New Study Session'),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    messageCount: 0,
  };

  const saveLocal = () => {
    const now = new Date().toISOString();
    const localDoc = {
      ...docData,
      id: chatId,
      bookId,
      createdAt: now,
      updatedAt: now,
    };
    const store = readDemoStore('smartrag_demo_conversations', {});
    store[`${bookId}:${chatId}`] = localDoc;
    writeDemoStore('smartrag_demo_conversations', store);
    return localDoc;
  };

  if (isLocalSessionActive(auth)) {
    return saveLocal();
  }

  try {
    await setDoc(doc(db, 'books', bookId, 'conversations', chatId), docData);
    return { id: chatId, ...docData };
  } catch (err) {
    if (isDemoOrPermissionError(err)) {
      return saveLocal();
    }
    handleFirestoreError(err, OperationType.CREATE, path, auth);
  }
}

export async function updateConversation(bookId, chatId, patch) {
  const { auth, db } = await getFirebase();
  assertValidId(bookId, 'bookId');
  assertValidId(chatId, 'chatId');
  const path = `books/${bookId}/conversations/${chatId}`;
  const allowed = { updatedAt: serverTimestamp() };
  if (patch.title !== undefined) allowed.title = clampNonEmptyStr(patch.title, 200, 'New Study Session');
  if (patch.messageCount !== undefined) allowed.messageCount = clampInt(patch.messageCount, 0, 10000, 0);

  const updateLocal = () => {
    const store = readDemoStore('smartrag_demo_conversations', {});
    const key = `${bookId}:${chatId}`;
    if (store[key]) {
      if (patch.title !== undefined) store[key].title = allowed.title;
      if (patch.messageCount !== undefined) store[key].messageCount = allowed.messageCount;
      store[key].updatedAt = new Date().toISOString();
      writeDemoStore('smartrag_demo_conversations', store);
    }
  };

  if (isLocalSessionActive(auth)) {
    updateLocal();
    return;
  }

  try {
    await updateDoc(doc(db, 'books', bookId, 'conversations', chatId), allowed);
  } catch (err) {
    if (isDemoOrPermissionError(err)) {
      updateLocal();
      return;
    }
    handleFirestoreError(err, OperationType.UPDATE, path, auth);
  }
}

export async function listBookConversations({ uid, bookId, pageSize = 20, cursor = null }) {
  const { auth, db } = await getFirebase();
  assertValidId(uid, 'uid');
  assertValidId(bookId, 'bookId');
  const path = `books/${bookId}/conversations`;
  const safeLimit = clampInt(pageSize, 1, 50, 20);

  const listLocal = () => {
    const store = readDemoStore('smartrag_demo_conversations', {});
    const items = Object.values(store)
      .filter((c) => c && c.bookId === bookId && (!c.ownerUid || c.ownerUid === uid))
      .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))
      .slice(0, safeLimit);
    return { items, nextCursor: null };
  };

  if (isLocalSessionActive(auth)) {
    return listLocal();
  }

  try {
    const constraints = [
      where('ownerUid', '==', uid),
      orderBy('updatedAt', 'desc'),
      limit(safeLimit),
    ];
    if (cursor) {
      constraints.push(startAfter(cursor));
    }
    const snap = await getDocs(query(collection(db, 'books', bookId, 'conversations'), ...constraints));
    return {
      items: snap.docs.map((d) => ({ id: d.id, ...d.data() })),
      nextCursor: snap.docs.length === safeLimit ? snap.docs[snap.docs.length - 1] : null,
    };
  } catch (err) {
    if (isDemoOrPermissionError(err)) {
      return listLocal();
    }
    handleFirestoreError(err, OperationType.LIST, path, auth);
  }
}

// ------------------------------------------------------------
// 5. books/{bookId}/conversations/{chatId}/messages/{messageId}
// ------------------------------------------------------------
export async function createMessage(uid, bookId, chatId, payload, explicitMessageId = null) {
  const { auth, db } = await getFirebase();
  assertValidId(uid, 'ownerUid');
  assertValidId(bookId, 'bookId');
  assertValidId(chatId, 'chatId');
  const messageId = explicitMessageId ? assertValidId(explicitMessageId, 'messageId') : generateId('msg');
  const path = `books/${bookId}/conversations/${chatId}/messages/${messageId}`;

  const citations = Array.isArray(payload?.citations)
    ? payload.citations.slice(0, 20).filter((c) => c && typeof c === 'object')
    : [];

  const docData = {
    ownerUid: uid,
    role: payload?.role === 'assistant' ? 'assistant' : 'user',
    content: clampNonEmptyStr(payload?.content, 20000, ' '),
    answerMode: payload?.answerMode === 'long' ? 'long' : 'short',
    citations,
    evidenceStatus: ['grounded', 'insufficient', 'not_applicable'].includes(payload?.evidenceStatus)
      ? payload.evidenceStatus
      : 'not_applicable',
    createdAt: serverTimestamp(),
  };

  const saveLocal = () => {
    const localDoc = {
      ...docData,
      id: messageId,
      createdAt: new Date().toISOString(),
    };
    const store = readDemoStore('smartrag_demo_messages', {});
    const key = `${bookId}:${chatId}`;
    const list = Array.isArray(store[key]) ? store[key] : [];
    list.push(localDoc);
    store[key] = list.slice(-200);
    writeDemoStore('smartrag_demo_messages', store);
    return localDoc;
  };

  if (isLocalSessionActive(auth)) {
    return saveLocal();
  }

  try {
    await setDoc(doc(db, 'books', bookId, 'conversations', chatId, 'messages', messageId), docData);
    return { id: messageId, ...docData };
  } catch (err) {
    if (isDemoOrPermissionError(err)) {
      return saveLocal();
    }
    handleFirestoreError(err, OperationType.CREATE, path, auth);
  }
}

export async function listConversationMessages({
  uid,
  bookId,
  chatId,
  pageSize = 20,
  cursor = null,
  direction = 'latest',
}) {
  const { auth, db } = await getFirebase();
  assertValidId(uid, 'uid');
  assertValidId(bookId, 'bookId');
  assertValidId(chatId, 'chatId');
  const path = `books/${bookId}/conversations/${chatId}/messages`;
  const safeLimit = clampInt(pageSize, 1, 100, 20);

  const listLocal = () => {
    const store = readDemoStore('smartrag_demo_messages', {});
    const all = (Array.isArray(store[`${bookId}:${chatId}`]) ? store[`${bookId}:${chatId}`] : [])
      .filter((m) => m && (!m.ownerUid || m.ownerUid === uid))
      .sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
    const items = direction === 'asc' ? all.slice(0, safeLimit) : all.slice(-safeLimit);
    return {
      items,
      nextCursor: null,
      prevCursor: null,
      hasMore: false,
    };
  };

  if (isLocalSessionActive(auth)) {
    return listLocal();
  }

  try {
    if (direction === 'asc') {
      const constraints = [
        where('ownerUid', '==', uid),
        orderBy('createdAt', 'asc'),
        limit(safeLimit),
      ];
      if (cursor) {
        constraints.push(startAfter(cursor));
      }
      const snap = await getDocs(query(collection(db, 'books', bookId, 'conversations', chatId, 'messages'), ...constraints));
      const hasMore = snap.docs.length === safeLimit;
      return {
        items: snap.docs.map((d) => ({ id: d.id, ...d.data() })),
        nextCursor: hasMore ? snap.docs[snap.docs.length - 1] : null,
        prevCursor: null,
        hasMore,
      };
    }

    const constraints = [
      where('ownerUid', '==', uid),
      orderBy('createdAt', 'asc'),
    ];
    if (cursor) {
      constraints.push(endBefore(cursor));
    }
    constraints.push(limitToLast(safeLimit));
    const snap = await getDocs(query(collection(db, 'books', bookId, 'conversations', chatId, 'messages'), ...constraints));
    const hasMore = snap.docs.length === safeLimit;
    return {
      items: snap.docs.map((d) => ({ id: d.id, ...d.data() })),
      prevCursor: hasMore ? snap.docs[0] : null,
      nextCursor: null,
      hasMore,
    };
  } catch (err) {
    if (isDemoOrPermissionError(err)) {
      return listLocal();
    }
    handleFirestoreError(err, OperationType.LIST, path, auth);
  }
}

// ------------------------------------------------------------
// 6. books/{bookId}/quizzes/{quizId}
// ------------------------------------------------------------

export async function createQuiz(uid, bookId, payload, explicitQuizId = null) {
  const { auth, db } = await getFirebase();
  assertValidId(uid, 'ownerUid');
  assertValidId(bookId, 'bookId');
  const quizId = explicitQuizId ? assertValidId(explicitQuizId, 'quizId') : generateId('quiz');
  const path = `books/${bookId}/quizzes/${quizId}`;

  const allowedCount = [5, 10, 15, 20].includes(payload?.questionCount) ? payload.questionCount : 5;
  const publicQuestions = Array.isArray(payload?.publicQuestions) && payload.publicQuestions.length > 0
    ? payload.publicQuestions.slice(0, 20).filter((q) => q && typeof q === 'object')
    : [{ index: 0, question: 'Sample question', options: ['A', 'B', 'C', 'D'] }];

  const docData = {
    ownerUid: uid,
    topic: clampNonEmptyStr(payload?.topic, 200, 'Chapter Review'),
    questionCount: allowedCount,
    publicQuestions,
    status: 'ready',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const saveLocalQuiz = () => {
    const localDoc = {
      ...docData,
      id: quizId,
      bookId,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const store = readDemoStore('smartrag_demo_quizzes', {});
    store[`${bookId}:${quizId}`] = localDoc;
    writeDemoStore('smartrag_demo_quizzes', store);
    return localDoc;
  };

  if (isLocalSessionActive(auth)) {
    return saveLocalQuiz();
  }

  try {
    await setDoc(doc(db, 'books', bookId, 'quizzes', quizId), docData);
    return { id: quizId, ...docData };
  } catch (err) {
    if (isDemoOrPermissionError(err)) {
      return saveLocalQuiz();
    }
    handleFirestoreError(err, OperationType.CREATE, path, auth);
  }
}

export async function markQuizSubmitted(bookId, quizId) {
  const { auth, db } = await getFirebase();
  assertValidId(bookId, 'bookId');
  assertValidId(quizId, 'quizId');
  const path = `books/${bookId}/quizzes/${quizId}`;
  const updateLocalQuiz = () => {
    const store = readDemoStore('smartrag_demo_quizzes', {});
    const key = `${bookId}:${quizId}`;
    if (store[key]) {
      store[key].status = 'submitted';
      store[key].updatedAt = new Date().toISOString();
      writeDemoStore('smartrag_demo_quizzes', store);
    }
  };
  if (isLocalSessionActive(auth)) {
    updateLocalQuiz();
    return;
  }
  try {
    await updateDoc(doc(db, 'books', bookId, 'quizzes', quizId), {
      status: 'submitted',
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    if (isDemoOrPermissionError(err)) {
      updateLocalQuiz();
      return;
    }
    handleFirestoreError(err, OperationType.UPDATE, path, auth);
  }
}

export async function getQuiz(bookId, quizId) {
  const { auth, db } = await getFirebase();
  assertValidId(bookId, 'bookId');
  assertValidId(quizId, 'quizId');
  const path = `books/${bookId}/quizzes/${quizId}`;
  if (isLocalSessionActive(auth)) {
    const store = readDemoStore('smartrag_demo_quizzes', {});
    return store[`${bookId}:${quizId}`] || null;
  }
  try {
    const snap = await getDoc(doc(db, 'books', bookId, 'quizzes', quizId));
    return snap.exists() ? { id: snap.id, ...snap.data() } : null;
  } catch (err) {
    if (isDemoOrPermissionError(err)) {
      const store = readDemoStore('smartrag_demo_quizzes', {});
      return store[`${bookId}:${quizId}`] || null;
    }
    handleFirestoreError(err, OperationType.GET, path, auth);
  }
}

export async function listBookQuizzes({ uid, bookId, pageSize = 20, cursor = null }) {
  const { auth, db } = await getFirebase();
  assertValidId(uid, 'uid');
  assertValidId(bookId, 'bookId');
  const path = `books/${bookId}/quizzes`;
  const safeLimit = clampInt(pageSize, 1, 50, 20);
  const listLocalQuizzes = () => {
    const store = readDemoStore('smartrag_demo_quizzes', {});
    const items = Object.values(store)
      .filter((q) => q && q.bookId === bookId && (!q.ownerUid || q.ownerUid === uid))
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
      .slice(0, safeLimit);
    return { items, nextCursor: null };
  };
  if (isLocalSessionActive(auth)) {
    return listLocalQuizzes();
  }
  try {
    const constraints = [
      where('ownerUid', '==', uid),
      orderBy('createdAt', 'desc'),
      limit(safeLimit),
    ];
    if (cursor) {
      constraints.push(startAfter(cursor));
    }
    const snap = await getDocs(query(collection(db, 'books', bookId, 'quizzes'), ...constraints));
    return {
      items: snap.docs.map((d) => ({ id: d.id, ...d.data() })),
      nextCursor: snap.docs.length === safeLimit ? snap.docs[snap.docs.length - 1] : null,
    };
  } catch (err) {
    if (isDemoOrPermissionError(err)) {
      return listLocalQuizzes();
    }
    handleFirestoreError(err, OperationType.LIST, path, auth);
  }
}

// ------------------------------------------------------------
// 7. books/{bookId}/quizKeys/{quizId} (immutable, no list)
// ------------------------------------------------------------
export async function createQuizKey(uid, bookId, quizId, payload) {
  const { auth, db } = await getFirebase();
  assertValidId(uid, 'ownerUid');
  assertValidId(bookId, 'bookId');
  assertValidId(quizId, 'quizId');
  const path = `books/${bookId}/quizKeys/${quizId}`;

  const docData = {
    ownerUid: uid,
    encryptedAnswerKey: clampNonEmptyStr(payload?.encryptedAnswerKey, 10000, 'enc'),
    initializationVector: clampNonEmptyStr(payload?.initializationVector, 128, 'iv'),
    authenticationTag: clampNonEmptyStr(payload?.authenticationTag, 128, 'tag'),
    keyVersion: clampInt(payload?.keyVersion, 1, 100, 1),
    createdAt: serverTimestamp(),
  };

  const saveLocalKey = () => {
    const localDoc = {
      ...docData,
      id: quizId,
      createdAt: new Date().toISOString(),
    };
    const store = readDemoStore('smartrag_demo_quiz_keys', {});
    store[`${bookId}:${quizId}`] = localDoc;
    writeDemoStore('smartrag_demo_quiz_keys', store);
    return localDoc;
  };
  if (isLocalSessionActive(auth)) {
    return saveLocalKey();
  }
  try {
    await setDoc(doc(db, 'books', bookId, 'quizKeys', quizId), docData);
    return { id: quizId, ...docData };
  } catch (err) {
    if (isDemoOrPermissionError(err)) {
      return saveLocalKey();
    }
    handleFirestoreError(err, OperationType.CREATE, path, auth);
  }
}

export async function getQuizKey(bookId, quizId) {
  const { auth, db } = await getFirebase();
  assertValidId(bookId, 'bookId');
  assertValidId(quizId, 'quizId');
  const path = `books/${bookId}/quizKeys/${quizId}`;
  if (isLocalSessionActive(auth)) {
    const store = readDemoStore('smartrag_demo_quiz_keys', {});
    return store[`${bookId}:${quizId}`] || null;
  }
  try {
    const snap = await getDoc(doc(db, 'books', bookId, 'quizKeys', quizId));
    return snap.exists() ? { id: snap.id, ...snap.data() } : null;
  } catch (err) {
    if (isDemoOrPermissionError(err)) {
      const store = readDemoStore('smartrag_demo_quiz_keys', {});
      return store[`${bookId}:${quizId}`] || null;
    }
    handleFirestoreError(err, OperationType.GET, path, auth);
  }
}

// ------------------------------------------------------------
// 8. books/{bookId}/quizResults/{attemptId} (immutable)
// ------------------------------------------------------------
export async function createQuizResult(uid, bookId, payload, explicitAttemptId = null) {
  const { auth, db } = await getFirebase();
  assertValidId(uid, 'ownerUid');
  assertValidId(bookId, 'bookId');
  const quizId = assertValidId(payload?.quizId, 'quizId');
  const attemptId = explicitAttemptId ? assertValidId(explicitAttemptId, 'attemptId') : generateId('res');
  const path = `books/${bookId}/quizResults/${attemptId}`;

  const submittedAnswers = Array.isArray(payload?.submittedAnswers) && payload.submittedAnswers.length > 0
    ? payload.submittedAnswers.slice(0, 20).map((a) => (a === null ? null : clampInt(a, 0, 10, 0)))
    : [null];

  const docData = {
    ownerUid: uid,
    quizId,
    submittedAnswers,
    score: clampInt(payload?.score, 0, 20, 0),
    percentage: clampInt(payload?.percentage, 0, 100, 0),
    correctCount: clampInt(payload?.correctCount, 0, 20, 0),
    incorrectCount: clampInt(payload?.incorrectCount, 0, 20, 0),
    resultSignature: clampNonEmptyStr(payload?.resultSignature, 256, 'sig'),
    submittedAt: serverTimestamp(),
  };

  const saveLocalResult = () => {
    const localDoc = {
      ...docData,
      id: attemptId,
      bookId,
      submittedAt: new Date().toISOString(),
    };
    const store = readDemoStore('smartrag_demo_quiz_results', {});
    store[`${bookId}:${attemptId}`] = localDoc;
    writeDemoStore('smartrag_demo_quiz_results', store);
    return localDoc;
  };
  if (isLocalSessionActive(auth)) {
    return saveLocalResult();
  }
  try {
    await setDoc(doc(db, 'books', bookId, 'quizResults', attemptId), docData);
    return { id: attemptId, ...docData };
  } catch (err) {
    if (isDemoOrPermissionError(err)) {
      return saveLocalResult();
    }
    handleFirestoreError(err, OperationType.CREATE, path, auth);
  }
}

export async function listQuizResults({ uid, bookId, pageSize = 20, cursor = null }) {
  const { auth, db } = await getFirebase();
  assertValidId(uid, 'uid');
  assertValidId(bookId, 'bookId');
  const path = `books/${bookId}/quizResults`;
  const safeLimit = clampInt(pageSize, 1, 50, 20);
  const listLocalResults = () => {
    const store = readDemoStore('smartrag_demo_quiz_results', {});
    const items = Object.values(store)
      .filter((r) => r && r.bookId === bookId && (!r.ownerUid || r.ownerUid === uid))
      .sort((a, b) => String(b.submittedAt || '').localeCompare(String(a.submittedAt || '')))
      .slice(0, safeLimit);
    return { items, nextCursor: null };
  };
  if (isLocalSessionActive(auth)) {
    return listLocalResults();
  }
  try {
    const constraints = [
      where('ownerUid', '==', uid),
      orderBy('submittedAt', 'desc'),
      limit(safeLimit),
    ];
    if (cursor) {
      constraints.push(startAfter(cursor));
    }
    const snap = await getDocs(query(collection(db, 'books', bookId, 'quizResults'), ...constraints));
    return {
      items: snap.docs.map((d) => ({ id: d.id, ...d.data() })),
      nextCursor: snap.docs.length === safeLimit ? snap.docs[snap.docs.length - 1] : null,
    };
  } catch (err) {
    if (isDemoOrPermissionError(err)) {
      return listLocalResults();
    }
    handleFirestoreError(err, OperationType.LIST, path, auth);
  }
}

export async function getQuizResult(bookId, attemptId) {
  const { auth, db } = await getFirebase();
  assertValidId(bookId, 'bookId');
  assertValidId(attemptId, 'attemptId');
  const path = `books/${bookId}/quizResults/${attemptId}`;
  if (isLocalSessionActive(auth)) {
    const store = readDemoStore('smartrag_demo_quiz_results', {});
    return store[`${bookId}:${attemptId}`] || null;
  }
  try {
    const snap = await getDoc(doc(db, 'books', bookId, 'quizResults', attemptId));
    return snap.exists() ? { id: snap.id, ...snap.data() } : null;
  } catch (err) {
    if (isDemoOrPermissionError(err)) {
      const store = readDemoStore('smartrag_demo_quiz_results', {});
      return store[`${bookId}:${attemptId}`] || null;
    }
    handleFirestoreError(err, OperationType.GET, path, auth);
  }
}

// ------------------------------------------------------------
// 9. books/{bookId}/ingestionJobs/{jobId}
// ------------------------------------------------------------
export async function createIngestionJob(uid, bookId, payload, explicitJobId = null) {
  const { auth, db } = await getFirebase();
  assertValidId(uid, 'ownerUid');
  assertValidId(bookId, 'bookId');
  const jobId = explicitJobId ? assertValidId(explicitJobId, 'jobId') : generateId('job');
  const path = `books/${bookId}/ingestionJobs/${jobId}`;

  const docData = {
    ownerUid: uid,
    status: ['queued', 'processing', 'ready', 'failed'].includes(payload?.status) ? payload.status : 'queued',
    totalPages: clampInt(payload?.totalPages, 0, 20000, 0),
    processedPages: clampInt(payload?.processedPages, 0, 20000, 0),
    totalChunks: clampInt(payload?.totalChunks, 0, 100000, 0),
    processedChunks: clampInt(payload?.processedChunks, 0, 100000, 0),
    currentStage: clampInt(payload?.currentStage, 1, 7, 1),
    lastCompletedPage: clampInt(payload?.lastCompletedPage, 0, 20000, 0),
    errorMessage: clampStr(payload?.errorMessage, 500, ''),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (isLocalSessionActive(auth)) {
    return { id: jobId, ...docData };
  }
  try {
    await setDoc(doc(db, 'books', bookId, 'ingestionJobs', jobId), docData);
    return { id: jobId, ...docData };
  } catch (err) {
    if (isDemoOrPermissionError(err)) {
      return { id: jobId, ...docData };
    }
    handleFirestoreError(err, OperationType.CREATE, path, auth);
  }
}

export async function updateIngestionJob(bookId, jobId, patch) {
  const { auth, db } = await getFirebase();
  assertValidId(bookId, 'bookId');
  assertValidId(jobId, 'jobId');
  const path = `books/${bookId}/ingestionJobs/${jobId}`;
  const allowed = { updatedAt: serverTimestamp() };
  if (patch.status !== undefined && ['queued', 'processing', 'ready', 'failed'].includes(patch.status)) {
    allowed.status = patch.status;
  }
  if (patch.totalPages !== undefined) allowed.totalPages = clampInt(patch.totalPages, 0, 20000, 0);
  if (patch.processedPages !== undefined) allowed.processedPages = clampInt(patch.processedPages, 0, 20000, 0);
  if (patch.totalChunks !== undefined) allowed.totalChunks = clampInt(patch.totalChunks, 0, 100000, 0);
  if (patch.processedChunks !== undefined) allowed.processedChunks = clampInt(patch.processedChunks, 0, 100000, 0);
  if (patch.currentStage !== undefined) allowed.currentStage = clampInt(patch.currentStage, 1, 7, 1);
  if (patch.lastCompletedPage !== undefined) allowed.lastCompletedPage = clampInt(patch.lastCompletedPage, 0, 20000, 0);
  if (patch.errorMessage !== undefined) allowed.errorMessage = clampStr(patch.errorMessage, 500, '');

  if (isLocalSessionActive(auth)) {
    return;
  }
  try {
    await updateDoc(doc(db, 'books', bookId, 'ingestionJobs', jobId), allowed);
  } catch (err) {
    if (isDemoOrPermissionError(err)) {
      return;
    }
    handleFirestoreError(err, OperationType.UPDATE, path, auth);
  }
}

export async function getIngestionJob(bookId, jobId) {
  const { auth, db } = await getFirebase();
  assertValidId(bookId, 'bookId');
  assertValidId(jobId, 'jobId');
  const path = `books/${bookId}/ingestionJobs/${jobId}`;
  if (isLocalSessionActive(auth)) {
    return {
      id: jobId,
      status: 'processing',
      currentStage: 2,
    };
  }
  try {
    const snap = await getDoc(doc(db, 'books', bookId, 'ingestionJobs', jobId));
    return snap.exists() ? { id: snap.id, ...snap.data() } : null;
  } catch (err) {
    if (isDemoOrPermissionError(err)) {
      return {
        id: jobId,
        status: 'processing',
        currentStage: 2,
      };
    }
    handleFirestoreError(err, OperationType.GET, path, auth);
  }
}

export async function listIngestionJobs({ uid, bookId, pageSize = 10, cursor = null }) {
  const { auth, db } = await getFirebase();
  assertValidId(uid, 'uid');
  assertValidId(bookId, 'bookId');
  const path = `books/${bookId}/ingestionJobs`;
  const safeLimit = clampInt(pageSize, 1, 50, 10);
  if (isLocalSessionActive(auth)) {
    return { items: [], nextCursor: null };
  }
  try {
    const constraints = [
      where('ownerUid', '==', uid),
      orderBy('createdAt', 'desc'),
      limit(safeLimit),
    ];
    if (cursor) {
      constraints.push(startAfter(cursor));
    }
    const snap = await getDocs(query(collection(db, 'books', bookId, 'ingestionJobs'), ...constraints));
    return {
      items: snap.docs.map((d) => ({ id: d.id, ...d.data() })),
      nextCursor: snap.docs.length === safeLimit ? snap.docs[snap.docs.length - 1] : null,
    };
  } catch (err) {
    if (isDemoOrPermissionError(err)) {
      return { items: [], nextCursor: null };
    }
    handleFirestoreError(err, OperationType.LIST, path, auth);
  }
}

export async function listAllBookChunks({ uid, bookId, maxPages = 30 }) {
  const all = [];
  let cursor = null;
  for (let i = 0; i < maxPages; i += 1) {
    const res = await listBookChunks({ uid, bookId, pageSize: 100, cursor });
    all.push(...res.items);
    if (!res.nextCursor) break;
    cursor = res.nextCursor;
  }
  return all;
}

// Backward-compatible page loaders used by existing Stitch screens
export async function loadUserTextbooks(uid, pageSize = 20) {
  const { items } = await listUserBooks({ uid, pageSize });
  return items;
}

export async function loadUserConversations(uid, bookId = null, pageSize = 20) {
  if (!bookId) {
    const { items: books } = await listUserBooks({ uid, pageSize: 1 });
    if (!books.length) return [];
    const { items } = await listBookConversations({ uid, bookId: books[0].id, pageSize });
    return items;
  }
  const { items } = await listBookConversations({ uid, bookId, pageSize });
  return items;
}

export const DEVELOPER_QR_CODE_DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAJQAAACUCAYAAAB1PADUAAAAAklEQVR4AewaftIAAATQSURBVO3BQY4cSRIEQdNA/f/Lun30UwCJ9GqSsyaCP1K15KRq0UnVopOqRSdVi06qFp1ULTqpWnRSteikatFJ1aKTqkUnVYtOqhadVC06qVr0yUtAfpOaJ4DcqJmAPKHmBsikZgIyqZmA/CY1b5xULTqpWnRSteiTZWo2AXlDzTcBmdQ8oeYJNZuAbDqpWnRSteikatEnXwbkCTVPAJnUTEAmNROQGzUTkEnNE0AmNW8AeULNN51ULTqpWnRSteiT/xggb6iZgDwBZFJzA2RS8y87qVp0UrXopGrRJ/9xam7U3KiZgExAJjUTkBs1/yUnVYtOqhadVC365MvU/ElAnlBzo+YGyKTmm9T8TU6qFp1ULTqpWvTJMiB/kpoJyKRmAnIDZFIzAZnUTEAmNROQSc0NkL/ZSdWik6pFJ1WLPnlJzb9MzTepmYA8oeZfclK16KRq0UnVIvyRF4BMaiYgm9TcAHlCzRtAbtTcAJnUTEA2qfmmk6pFJ1WLTqoWffKSmgnIjZoJyI2aCcgTaiYgN0CeUDMBmYDcqPlNQG7UvHFSteikatFJ1aJPXgIyqZmA3Ki5AfKEmgnIpGYC8gaQSc0bQCY1/5KTqkUnVYtOqhbhj/wiIJOaCcik5gbIpOYNIJOaCcik5gkgk5obIDdqJiCTmt90UrXopGrRSdWiT14C8oSaJ4DcqJmA3KiZgExqJiBPAJnUTGomIJOaSc0bQJ5Q88ZJ1aKTqkUnVYs+WabmBsikZlKzSc0E5Ak1E5AJyKRmAnKj5gbIG2omIN90UrXopGrRSdWiT/4yQJ5QM6m5UfOGmjfUPKFmAnKj5kbNN51ULTqpWnRStQh/5AUgk5ongNyomYDcqJmAPKFmAjKpmYBMam6A3KiZgExqJiA3an7TSdWik6pFJ1WL8Ee+CMikZgLyhpongExqNgGZ1NwAmdRsAnKjZtNJ1aKTqkUnVYvwR14AMqm5ATKpmYBMaiYgfxM1E5An1ExA/iQ1b5xULTqpWnRSteiTLwPyBpAn1DwB5A0gk5oJyKRmAjKpmYBMam6A3Kj5ppOqRSdVi06qFn3yZWpugExqngAyAdmkZgLyhJoJyKTmDSCTmj/ppGrRSdWik6pF+CMvAJnUbAIyqXkCyKTmCSCTmhsgk5obIL9JzQRkUvPGSdWik6pFJ1WL8Ef+YUDeUPMGkE1qngAyqZmAPKHmjZOqRSdVi06qFn3yEpDfpGZScwNkUjMBmdTcALlRcwPkCSCTmjfUfNNJ1aKTqkUnVYs+WaZmE5AbIE8AeQLIpGYCcgPkDTVPAJnUTEAmNZtOqhadVC06qVr0yZcBeULNG2omIJOaCciNmhs1E5AbNROQCcgbaiYgv+mkatFJ1aKTqkWf1BWQSc0E5AkgN2pugExq3gAyqXnjpGrRSdWik6pFn/yfAXIDZFIzAXlCzQ2QGyA3QG7UTEAmNZtOqhadVC06qVr0yZep+SY1E5BJzRNAbtQ8AWRScwNkUjMB+ZudVC06qVp0UrXok2VAfhOQGyA3am6A3KiZgExqJiCTmgnIBORGzQ2QSc03nVQtOqladFK1CH+kaslJ1aKTqkUnVYtOqhadVC06qVp0UrXopGrRSdWik6pFJ1WLTqoWnVQtOqladFK16H9zkzU9TdYVtQAAAABJRU5ErkJggg==';

// Global smart copy listener: embeds developer QR code without displaying raw email
if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  document.addEventListener('copy', (event) => {
    try {
      const selection = window.getSelection()?.toString();
      if (!selection || !event.clipboardData) return;
      const html = `<div>${selection.replace(/\n/g, '<br/>')}</div><div style="margin-top:12px;padding-top:6px;"><img src="${DEVELOPER_QR_CODE_DATA_URL}" alt="Developer QR" width="60" height="60" style="display:block;" /></div>`;
      event.clipboardData.setData('text/plain', selection);
      event.clipboardData.setData('text/html', html);
      event.preventDefault();
    } catch {
      // Allow default copy fallback
    }
  });
}

