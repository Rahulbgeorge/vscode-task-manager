import { initializeApp } from 'firebase/app';
import { GoogleAuthProvider, getAuth } from 'firebase/auth';
import { doc, getFirestore, setDoc } from 'firebase/firestore';
import { getMessaging, getToken, isSupported } from 'firebase/messaging';

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

export const isFirebaseConfigured = Boolean(
  firebaseConfig.apiKey && firebaseConfig.projectId && firebaseConfig.appId
);

export const app = isFirebaseConfigured ? initializeApp(firebaseConfig) : null;
export const auth = app ? getAuth(app) : null;
export const googleProvider = new GoogleAuthProvider();
export const db = app ? getFirestore(app) : null;

export function getOrCreateDeviceId(): string {
  const key = 'ai_task_manager_device_id';
  let existing = localStorage.getItem(key);
  if (!existing) {
    existing = `dev_${crypto.randomUUID().slice(0, 12)}`;
    localStorage.setItem(key, existing);
  }
  return existing;
}

export async function registerAndroidPushToken(label = 'Android Phone'): Promise<{
  ok: boolean;
  message: string;
}> {
  if (!app || !db) {
    return { ok: false, message: 'Firebase config missing.' };
  }
  const supported = await isSupported();
  if (!supported) {
    return { ok: false, message: 'Web Push is not supported in this browser.' };
  }
  const vapidKey = import.meta.env.VITE_FIREBASE_VAPID_KEY;
  if (!vapidKey) {
    return { ok: false, message: 'Missing VITE_FIREBASE_VAPID_KEY.' };
  }

  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    return { ok: false, message: 'Notification permission was denied.' };
  }

  const swReg = await navigator.serviceWorker.register('/firebase-messaging-sw.js');
  const messaging = getMessaging(app);
  const fcmToken = await getToken(messaging, {
    vapidKey,
    serviceWorkerRegistration: swReg,
  });

  if (!fcmToken) {
    return { ok: false, message: 'Could not obtain FCM token.' };
  }

  const deviceId = getOrCreateDeviceId();
  const now = new Date().toISOString();
  await setDoc(
    doc(db, 'devices', deviceId),
    {
      deviceId,
      label,
      platform: 'android',
      fcmToken,
      enabled: true,
      lastSeenAt: now,
      createdAt: now,
    },
    { merge: true }
  );

  return { ok: true, message: 'Push notifications enabled for this Android device.' };
}
