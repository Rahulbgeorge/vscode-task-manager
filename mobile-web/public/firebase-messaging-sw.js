/* eslint-disable no-undef */
importScripts('https://www.gstatic.com/firebasejs/11.3.0/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/11.3.0/firebase-messaging-compat.js');

// Replace with your Firebase Web App public config before deploying to Firebase Hosting
firebase.initializeApp({
  apiKey: 'AIzaSyBu6W87yEFn4EQk1FiVFNqQOI8RlepxH-U',
  authDomain: 'ai-task-manager-e1623.firebaseapp.com',
  projectId: 'ai-task-manager-e1623',
  messagingSenderId: '456258046928',
  appId: '1:456258046928:web:f527bbde5c4134008307d5',
});

const messaging = firebase.messaging();

messaging.onBackgroundMessage((payload) => {
  const title = payload.notification?.title || 'AI Task Manager';
  const data = payload.data || {};
  const deepLink = data.deepLink || '/';

  self.registration.showNotification(title, {
    body: payload.notification?.body || '',
    tag: data.taskCode && data.questionId ? `${data.taskCode}:${data.questionId}` : data.taskCode,
    renotify: true,
    requireInteraction: data.type === 'question' || data.type === 'blocker',
    data: { deepLink },
  });
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = event.notification.data?.deepLink || '/';
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if ('focus' in client) {
          client.navigate(targetUrl);
          return client.focus();
        }
      }
      if (clients.openWindow) {
        return clients.openWindow(targetUrl);
      }
    })
  );
});
