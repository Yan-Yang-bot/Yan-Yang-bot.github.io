self.addEventListener("push", event => {
  let payload = {
    title: "Latent Dynamics",
    body: "There is a booking payment to check.",
    url: "/booking/admin.html"
  };
  if (event.data) {
    try {
      payload = { ...payload, ...event.data.json() };
    } catch (_) {
      payload.body = event.data.text() || payload.body;
    }
  }
  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      tag: payload.tag || "latent-dynamics-booking",
      data: { url: payload.url || "/booking/admin.html" },
      renotify: false
    })
  );
});

self.addEventListener("notificationclick", event => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || "/booking/admin.html", self.location.origin);
  if (target.origin !== self.location.origin) {
    target.href = new URL("/booking/admin.html", self.location.origin).href;
  }
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const client of windows) {
      if ("focus" in client) {
        await client.focus();
        if ("navigate" in client) await client.navigate(target.href);
        return;
      }
    }
    await self.clients.openWindow(target.href);
  })());
});
