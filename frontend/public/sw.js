self.addEventListener('push', (event) => {
  let payload = {
    title: 'JFC Chit Fund',
    body: 'You have a new notification.',
    url: 'https://api.whatsapp.com/send?phone=919886913229',
    tag: 'jfc-notification',
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      payload = { ...payload, ...parsed };
    } catch {
      payload.body = event.data.text() || payload.body;
    }
  }

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: '/jfc-logo.png',
      badge: '/jfc-badge.svg',
      tag: payload.tag,
      renotify: true,
      data: { url: payload.url },
      actions: [
        {
          action: 'whatsapp',
          title: '💬 Open WhatsApp',
        },
      ],
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = event.notification?.data?.url || 'https://api.whatsapp.com/send?phone=919886913229';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if (client.url === targetUrl && 'focus' in client) {
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});
