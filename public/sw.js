self.addEventListener("push", (event) => {
  const fallback = {
    title: "New Work Request",
    body: "A new request is waiting in the queue.",
    tag: "work-submitted",
    url: "/admin",
  };

  let data = fallback;
  if (event.data) {
    try {
      const parsed = event.data.json();
      if (parsed && typeof parsed === "object") {
        data = {
          title:
            typeof parsed.title === "string" && parsed.title.trim()
              ? parsed.title
              : fallback.title,
          body:
            typeof parsed.body === "string" && parsed.body.trim()
              ? parsed.body
              : fallback.body,
          tag:
            typeof parsed.tag === "string" && parsed.tag.trim()
              ? parsed.tag
              : fallback.tag,
          url:
            typeof parsed.url === "string" && parsed.url.trim()
              ? parsed.url
              : fallback.url,
        };
      }
    } catch {
      const text = event.data.text();
      if (text) {
        data = { ...fallback, body: text };
      }
    }
  }

  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      tag: data.tag,
      renotify: true,
      data: { url: data.url },
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();

  const rawUrl =
    event.notification.data && typeof event.notification.data.url === "string"
      ? event.notification.data.url
      : "/admin";
  const targetUrl = new URL(rawUrl, self.location.origin).href;

  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then((windowClients) => {
        for (const client of windowClients) {
          try {
            const clientUrl = new URL(client.url);
            if (
              clientUrl.origin === self.location.origin &&
              clientUrl.pathname.startsWith("/admin") &&
              !clientUrl.pathname.startsWith("/admin/login")
            ) {
              return client.focus();
            }
          } catch {
            // Ignore malformed client URLs.
          }
        }
        return self.clients.openWindow(targetUrl);
      })
  );
});
