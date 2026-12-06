/* Service Worker: Offline-Betrieb und Empfang der Einsatzdaten per Push. */
'use strict';

const VERSION = 'ffr-2026-12-06-7';
const APP = [
    './', './index.html', './app.css', './app.js', './db.js', './blatt.js', './werkzeuge.js', './manifest.webmanifest',
    './icon-192.png', './icon-512.png', './apple-touch-icon.png',
];
const FREMD = [
    'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.css',
    'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.js',
    'https://cdn.jsdelivr.net/npm/jspdf@2.5.2/dist/jspdf.umd.min.js',
];
const KACHELN = 'ffr-kacheln';
const MAX_KACHELN = 3000;
const KACHEL_HOSTS = ['tile.openstreetmap.org', 'sgx.geodatenzentrum.de', 'www.wms.nrw.de', 'tile.opentopomap.org', 'a.tile.opentopomap.org'];

importScripts('./db.js', './werkzeuge.js');

self.addEventListener('install', (event) => {
    event.waitUntil((async () => {
        const c = await caches.open(VERSION);
        await c.addAll(APP);
        // Bibliotheken: Fehler hier verhindern die Installation nicht (z. B. erster Start ohne Netz)
        await Promise.all(FREMD.map((u) => c.add(new Request(u, { mode: 'cors' })).catch(() => {})));
    })());
});

self.addEventListener('activate', (event) => {
    event.waitUntil((async () => {
        for (const k of await caches.keys()) if (k !== VERSION && k !== KACHELN) await caches.delete(k);
        await self.clients.claim();
    })());
});

self.addEventListener('message', (event) => {
    if (event.data === 'update') self.skipWaiting();
});

async function kachel(req) {
    const c = await caches.open(KACHELN);
    const treffer = await c.match(req);
    if (treffer) return treffer;
    const r = await fetch(req);
    if (r.ok) {
        await c.put(req, r.clone());
        const keys = await c.keys();
        if (keys.length > MAX_KACHELN) for (const k of keys.slice(0, keys.length - MAX_KACHELN)) await c.delete(k);
    }
    return r;
}

self.addEventListener('fetch', (event) => {
    const req = event.request;
    if (req.method !== 'GET') return;
    const url = new URL(req.url);
    if (url.pathname.endsWith('/vorlage.enc')) return; // geschützte Vorlage immer frisch aus dem Netz
    if (KACHEL_HOSTS.includes(url.hostname)) {
        event.respondWith(kachel(req).catch(() => new Response('', { status: 504 })));
        return;
    }
    // App und Bibliotheken: zuerst aus dem Speicher (funktioniert ohne Netz), sonst aus dem Netz
    event.respondWith((async () => {
        const c = await caches.open(VERSION);
        const treffer = await c.match(req, { ignoreSearch: url.origin === self.location.origin });
        if (treffer) return treffer;
        try {
            const r = await fetch(req);
            if (r.ok && (url.origin === self.location.origin || url.hostname === 'cdn.jsdelivr.net')) c.put(req, r.clone());
            return r;
        } catch (e) {
            if (req.mode === 'navigate') return (await c.match('./index.html')) || Response.error();
            return Response.error();
        }
    })());
});

// ---------- Push: Einsatzdaten vom ioBroker-Adapter ----------
self.addEventListener('push', (event) => {
    let puffer = null;
    try { puffer = event.data ? event.data.arrayBuffer() : null; } catch (e) { puffer = null; }
    event.waitUntil(verarbeitePush(puffer));
});

/** Eine Push-Nachricht verarbeiten: Einsatz speichern, Mitteilung zeigen, Empfang protokollieren */
async function verarbeitePush(puffer) {
    {
        let n = null, fehler = '';
        const laenge = puffer ? puffer.byteLength : 0;
        try {
            if (puffer) n = await entpackeNachricht(puffer);
        } catch (e) {
            n = null;
            fehler = `nicht lesbar: ${e && e.message}`;
        }
        // iOS verlangt zu JEDER Push-Nachricht eine sichtbare Mitteilung
        if (!n) {
            await self.registration.showNotification('FF Reken', { body: 'Nachricht empfangen, konnte aber nicht gelesen werden.', tag: `x-${Date.now()}` });
            await merkePush({ zeit: Date.now(), bytes: laenge, fehler: fehler || 'leer' });
            return;
        }
        // Einsatz speichern; hängt oder scheitert das, kommt die Mitteilung trotzdem
        let r = null;
        try {
            r = await Promise.race([uebernimmEinsatz(n), new Promise((_, nein) => setTimeout(() => nein(new Error('Speichern dauerte zu lange')), 4000))]);
        } catch (e) {
            fehler = `Speichern: ${e && e.message}`;
            // Ersatz: als eigener Einsatz ablegen, damit nichts verloren geht
            try { r = await uebernimmEinsatz({ ...n, id: `${n.id || 'x'}-${Date.now()}` }); } catch (e2) { fehler += ` / Ersatz: ${e2 && e2.message}`; }
        }
        if (!r) r = { id: String(n.id || ''), erhoeht: false };
        const titel = `${n.t === 1 ? 'TEST: ' : ''}${r.erhoeht ? 'Erhöhung: ' : ''}${n.sw || 'Einsatz'}`;
        const text = [n.so || n.obj || '', n.adr || '', n.aao ? `AAO: ${n.aao}` : ''].filter((x) => x).join('\n');
        // Eigene Kennung je Nachricht: Mit gleicher Kennung ersetzt iOS eine vorhandene Mitteilung stumm (kein Banner, kein Ton)
        await self.registration.showNotification(titel, { body: text, tag: `${r.id}-${Date.now()}`, data: { id: r.id } });
        await merkePush({ zeit: Date.now(), bytes: laenge, id: String(n.id || ''), sw: n.sw || '', test: n.t === 1, neu: !!r.neu, erhoeht: !!r.erhoeht, fehler });
        try { new BroadcastChannel('ffr').postMessage({ typ: 'einsatz', id: r.id }); } catch (e) { /* App nicht offen */ }
        // Wetter an der Einsatzstelle (nur wenn eingeschaltet; Fehler stören den Alarm nicht)
        try {
            const lat = parseFloat(n.lat), lon = parseFloat(n.lon);
            if (await DB.einst('wetterAuto') && Number.isFinite(lat) && Number.isFinite(lon)) {
                const w = await holeWetter(lat, lon, 5000);
                await DB.aendere(r.id, (e) => { if (!e.wetter) { e.wetter = w; e.verlauf.push({ zeit: Date.now(), text: `Wetter abgerufen: Wind aus ${richtung16(w.windAus)}, ${Math.round(w.wind)} km/h, ${String(w.temp).replace('.', ',')} °C` }); } return e; });
                try { new BroadcastChannel('ffr').postMessage({ typ: 'wetter', id: r.id }); } catch (e) { /* egal */ }
            }
        } catch (e) { /* kein Netz o. Ä. – Abruf später über die Übersicht */ }
    }
}

/** Empfangsprotokoll (letzte 20 Nachrichten) zur Fehlersuche, sichtbar unter Einrichtung */
async function merkePush(eintrag) {
    try {
        const alt = (await DB.einst('pushProtokoll')) || [];
        await DB.setzeEinst('pushProtokoll', [eintrag, ...alt].slice(0, 20));
    } catch (e) { /* egal */ }
}

self.addEventListener('notificationclick', (event) => {
    event.notification.close();
    const id = event.notification.data && event.notification.data.id;
    const ziel = new URL(`./#/e/${encodeURIComponent(id || '')}/uebersicht`, self.registration.scope).href;
    event.waitUntil((async () => {
        const fenster = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
        for (const f of fenster) {
            if ('focus' in f) {
                await f.focus();
                f.postMessage({ typ: 'oeffne', id });
                return;
            }
        }
        await self.clients.openWindow(ziel);
    })());
});

self.addEventListener('pushsubscriptionchange', (event) => {
    // Das Gerät hat einen neuen Geräte-Code bekommen: Hinweis in der App anzeigen
    event.waitUntil(DB.setzeEinst('aboGeaendert', Date.now()));
});
