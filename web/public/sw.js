// Service Worker für Mitteilungen, die Zahl am App-Icon und den Start ohne Netz (z. B. im Laden mit schlechtem Empfang).
// Die Daten selbst cacht er nicht: /api läuft immer direkt, den letzten Stand merkt sich die App.
const CACHE = "quarto-app";
const COVERS = "quarto-cover";
const COVER_HOSTS = ["image.tmdb.org"];
/** Länger warten lohnt bei schlechtem Netz nicht, dann startet die App aus dem Cache und lädt im Hintergrund nach. */
const NETWORK_WAIT_MS = 4000;

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

// Gebaute Dateien unter /assets tragen einen Hash im Namen und ändern sich nie: erst aus dem Cache.
// Alles andere (Seite, config.json, Icons) erst vom Netz, damit ein Deploy sofort ankommt.
self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method === "GET" && COVER_HOSTS.includes(url.hostname)) {
    event.respondWith(coverFirst(request));
    return;
  }
  if (request.method !== "GET" || url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;
  if (url.pathname.startsWith("/assets/")) {
    event.respondWith(cacheFirst(request));
  } else {
    // Alle Seiten sind dieselbe index.html, die Ansicht steckt im #
    const key = request.mode === "navigate" ? "/" : url.pathname;
    event.respondWith(networkFirst(event, key));
  }
});

/** Kino-Poster ändern sich unter derselben Adresse nie: einmal laden, dann vom Handy. */
async function coverFirst(request) {
  const cache = await caches.open(COVERS);
  const hit = await cache.match(request);
  if (hit) return hit;
  const response = await fetch(request);
  // Fremde Bilder kommen ohne CORS als „opaque“ (Status 0), auch die lassen sich speichern
  if (response.ok || response.type === "opaque") await cache.put(request, response.clone());
  return response;
}

async function cacheFirst(request) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  const response = await fetch(request);
  if (response.ok) await cache.put(request, response.clone());
  return response;
}

async function networkFirst(event, key) {
  const cache = await caches.open(CACHE);
  const network = fetch(event.request, { cache: "no-store" }).then(async (response) => {
    if (response.ok) {
      await cache.put(key, response.clone());
      if (key === "/") await pruneAssets(cache, await response.clone().text());
    }
    return response;
  });
  // Auch wenn der Cache schon geantwortet hat: das Netz darf ihn noch aktualisieren
  event.waitUntil(network.catch(() => undefined));
  const cached = await cache.match(key);
  if (!cached) return network;
  // Mit Cache: das Netz bekommt ein paar Sekunden, sonst gilt der Cache und das Netz aktualisiert ihn im Hintergrund
  const fallback = new Promise((resolve) => setTimeout(() => resolve(cached), NETWORK_WAIT_MS));
  return Promise.race([network.catch(() => cached), fallback]);
}

/** Alte Bundles nach einem Deploy entfernen. Schriften bleiben, die stehen nur im CSS. */
async function pruneAssets(cache, html) {
  const used = new Set(html.match(/\/assets\/[^"'\s)]+/g) ?? []);
  for (const request of await cache.keys()) {
    const path = new URL(request.url).pathname;
    if (path.startsWith("/assets/") && !used.has(path) && !/\.woff2?$/.test(path)) await cache.delete(request);
  }
}

self.addEventListener("push", (event) => {
  let data;
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data && event.data.text() };
  }
  const jobs = [
    self.registration.showNotification(data.title || "Quarto", {
      body: data.body || "",
      icon: "/apple-touch-icon.png",
      tag: data.tag || "quarto",
      data: { url: data.url || "/" },
    }),
  ];
  // Zahl am App-Icon auch aktualisieren, wenn die App gerade nicht offen ist
  if (typeof data.badge === "number" && self.navigator.setAppBadge) {
    jobs.push((data.badge ? self.navigator.setAppBadge(data.badge) : self.navigator.clearAppBadge()).catch(() => {}));
  }
  event.waitUntil(Promise.all(jobs));
});

// Tipp auf die Mitteilung öffnet die App oder holt sie nach vorn
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      for (const client of list) {
        if ("focus" in client) {
          // Läuft die App schon, wechselt sie selbst zur Ansicht (main.tsx)
          client.postMessage({ url: event.notification.data.url });
          return client.focus();
        }
      }
      return self.clients.openWindow(event.notification.data.url);
    }),
  );
});
