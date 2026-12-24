// Forge Board's service worker. It does one job: show a push notice and open
// the board when the notice is tapped. It caches nothing and answers no fetch.
// The server sends { title, body, tag, url } and never a commit, pull request
// or alert title. Hand-written and served as is, so keep it free of syntax a
// current browser would need a build for.

self.addEventListener('push', (event) => {
  let note = {};
  try {
    note = event.data ? event.data.json() : {};
  } catch (_) {
    // Not JSON. A push must still show something, or the browser warns.
  }
  event.waitUntil(
    self.registration.showNotification(note.title || 'Forge Board', {
      body: note.body || '',
      // A later notice with the same tag replaces the earlier one.
      tag: note.tag || undefined,
      icon: '/icons/icon-192.png',
      data: { url: note.url || '/' },
    }),
  );
});

// Only a path on this site. A notice can't send the tap anywhere else.
function target(url) {
  if (typeof url !== 'string') return '/';
  try {
    const parsed = new URL(url, self.location.origin);
    // A path that still begins with two slashes would be read as another
    // site, so it goes to the board instead.
    const path = parsed.pathname + parsed.search + parsed.hash;
    if (parsed.origin === self.location.origin && !path.startsWith('//')) {
      return path;
    }
  } catch (_) {
    // Falls through to the board.
  }
  return '/';
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = target((event.notification.data || {}).url);
  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then(async (windows) => {
        const open = windows.find(
          (w) => new URL(w.url).origin === self.location.origin,
        );
        if (!open) return self.clients.openWindow(url);
        await open.focus();
        // A page loaded before this worker took over refuses to be navigated.
        return open.navigate(url).catch(() => self.clients.openWindow(url));
      }),
  );
});
