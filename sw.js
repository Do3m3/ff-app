/* Service Worker: Offline-Betrieb und Empfang der Einsatzdaten per Push. */
'use strict';

const VERSION = 'ffr-2026-12-10-12';
const APP_STAND = '1.32.2'; // App-Version (für die Meldung an den Adapter)
const FAEHIG = 1; // 1 = versteht die Update-Nachricht des Adapters
const APP = [
    './', './index.html', './app.css', './app.js', './db.js', './blatt.js', './werkzeuge.js', './live.js', './zeichen.js', './manifest.webmanifest',
    './icon-192.png', './icon-512.png', './apple-touch-icon.png',
    './lib/leaflet/leaflet.js', './lib/leaflet/leaflet.css', './lib/jspdf.umd.min.js',
    './lib/leaflet/images/layers.png', './lib/leaflet/images/layers-2x.png',
];
const KACHELN = 'ffr-kacheln';
const MAX_KACHELN = 3000;
let kachelZaehler = 0;
const KACHEL_HOSTS = ['tile.openstreetmap.org', 'sgx.geodatenzentrum.de', 'www.wms.nrw.de', 'tile.opentopomap.org', 'a.tile.opentopomap.org'];

importScripts('./db.js', './werkzeuge.js');
// Live-Abgleich (nur für die Empfangsbestätigung an den Adapter); ein Fehler hier darf den Alarm nie stören
try { importScripts('./live.js'); } catch (e) { /* ohne Empfangsbestätigung weiter */ }

self.addEventListener('install', (event) => {
    event.waitUntil((async () => {
        const c = await caches.open(VERSION);
        // cache: 'reload' – nicht den Browser-Zwischenspeicher nehmen (GitHub Pages hält Dateien bis zu 10 min vor),
        // sonst landet nach einem Update die alte app.js im neuen Speicher
        await c.addAll(APP.map((u) => new Request(u, { cache: 'reload' })));
    })());
});

self.addEventListener('activate', (event) => {
    event.waitUntil((async () => {
        for (const k of await caches.keys()) if (k !== VERSION && k !== KACHELN && k !== EINGANG && k !== OFFLINE) await caches.delete(k);
        await self.clients.claim();
    })());
});

self.addEventListener('message', (event) => {
    if (event.data === 'update') self.skipWaiting();
});

const OFFLINE = 'ffr-offline'; // vorab geladene Karten (Einrichtung → Karten offline), werden nie automatisch gelöscht
async function kachel(req) {
    const vorab = await (await caches.open(OFFLINE)).match(req.url);
    if (vorab) return vorab;
    const c = await caches.open(KACHELN);
    const treffer = await c.match(req);
    if (treffer) return treffer;
    const r = await fetch(req);
    if (r.ok) {
        await c.put(req, r.clone());
        // Größe nur ab und zu prüfen (keys() ist bei vielen Kacheln langsam)
        if (++kachelZaehler % 50 === 0) {
            const keys = await c.keys();
            if (keys.length > MAX_KACHELN) for (const k of keys.slice(0, keys.length - MAX_KACHELN)) await c.delete(k);
        }
    }
    return r;
}

self.addEventListener('fetch', (event) => {
    const req = event.request;
    if (req.method !== 'GET') return;
    const url = new URL(req.url);
    if (url.pathname.endsWith('/vorlage.enc')) return; // geschützte Vorlage immer frisch aus dem Netz
    if (url.hostname.endsWith('.your-objectstorage.com')) return; // Live-Abgleich: nie zwischenspeichern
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
            if (r.ok && url.origin === self.location.origin) c.put(req, r.clone());
            return r;
        } catch (e) {
            if (req.mode === 'navigate') return (await c.match('./index.html')) || Response.error();
            return Response.error();
        }
    })());
});

// ---------- Push: Einsatzdaten ----------
self.addEventListener('push', (event) => {
    let puffer = null;
    try { puffer = event.data ? event.data.arrayBuffer() : null; } catch (e) { puffer = null; }
    event.waitUntil(verarbeitePush(puffer));
});

/**
 * Eine Push-Nachricht verarbeiten. Reihenfolge so gewählt, dass die Mitteilung NICHT von der Datenbank abhängt:
 * 1. Empfang protokollieren und Rohdaten sichern (Cache-Speicher)
 * 2. Entpacken (mit Frist)
 * 3. Mitteilung zeigen
 * 4. Einsatz speichern (mit Frist); klappt das nicht, holt die App ihn beim nächsten Öffnen aus den Rohdaten nach
 */
async function verarbeitePush(puffer) {
    const nr = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const log = { nr, zeit: Date.now(), bytes: puffer ? puffer.byteLength : 0, stufe: 'empfangen', fehler: '' };
    const setze = (x) => { Object.assign(log, x); return frist(eingangMerke({ ...log }), 2500).catch(() => {}); };
    await setze({});
    if (puffer) await frist(eingangRohSichern(nr, puffer), 2500).catch(() => {});

    let n = null;
    try {
        n = puffer ? await frist(entpackeNachricht(puffer), 4000, 'Entpacken dauerte zu lange') : null;
    } catch (e) {
        log.fehler = `nicht lesbar: ${e && e.message}`;
    }
    // iOS verlangt zu JEDER Push-Nachricht eine sichtbare Mitteilung
    if (!n) {
        try { await self.registration.showNotification('FF Reken', { body: 'Nachricht empfangen, konnte aber nicht gelesen werden.', tag: `x-${Date.now()}` }); } catch (e) { /* egal */ }
        await setze({ stufe: 'unlesbar', fehler: log.fehler || 'leer' });
        await frist(eingangRohLoeschen(nr), 2500).catch(() => {});
        return;
    }
    // Update-Auftrag des Adapters: kein Einsatz. Neue Version holen, danach die Mitteilung wieder entfernen.
    if (n.typ === 'update') { await appUpdate(setze); return; }
    const id = String(n.id || '');
    await setze({ id, sw: n.sw || '', test: n.t === 1, stufe: 'entpackt' });

    // Erhöhung? Nur kurz nachsehen – darf die Mitteilung nicht aufhalten
    let vorher = null;
    try { vorher = await frist(DB.hole(id), 1500); } catch (e) { vorher = null; }
    const erhoeht = !!(vorher && vorher.alarm && vorher.alarm.sw && n.sw && vorher.alarm.sw !== n.sw);
    const titel = `${n.t === 1 ? 'TEST: ' : ''}${erhoeht ? 'Erhöhung: ' : ''}${n.sw || 'Einsatz'}`;
    const text = [n.so || n.obj || '', n.adr || '', n.aao ? `AAO: ${n.aao}` : ''].filter((x) => x).join('\n');
    // Empfangsbestätigung für den Adapter (nur wenn eingeschaltet); Zeiten des Adapters und dieses iPads
    const quittung = { id, ts: Number(n.ts) || 0, sw: String(n.sw || '').slice(0, 80), test: n.t === 1, empfangen: log.zeit };
    try {
        // Eigene Kennung je Nachricht: Mit gleicher Kennung ersetzt iOS eine vorhandene Mitteilung stumm (kein Banner, kein Ton)
        await frist(self.registration.showNotification(titel, { body: text, tag: `${id || 'x'}-${Date.now()}`, data: { id } }), 4000, 'Mitteilung dauerte zu lange');
        quittung.angezeigt = Date.now();
        await setze({ stufe: 'angezeigt' });
    } catch (e) {
        quittung.fehler = 'Mitteilung nicht angezeigt';
        await setze({ fehler: `Mitteilung: ${e && e.message}` });
    }

    let r = null;
    try {
        r = await frist(uebernimmEinsatz(n), 6000, 'Speichern dauerte zu lange');
        quittung.gespeichert = Date.now();
        await frist(eingangRohLoeschen(nr), 2500).catch(() => {});
        await setze({ stufe: 'gespeichert', neu: !!r.neu, erhoeht: !!r.erhoeht });
    } catch (e) {
        quittung.fehler = 'Speichern verzögert (wird beim Öffnen nachgeholt)';
        await setze({ fehler: `${log.fehler ? `${log.fehler} / ` : ''}Speichern: ${e && e.message} – wird beim Öffnen der App nachgeholt` });
        await quittungSenden(quittung);
        return;
    }
    await quittungSenden(quittung);
    try { new BroadcastChannel('ffr').postMessage({ typ: 'einsatz', id: r.id }); } catch (e) { /* App nicht offen */ }
    // Wetter an der Einsatzstelle (nur wenn eingeschaltet; Fehler stören den Alarm nicht)
    try {
        const lat = parseFloat(n.lat), lon = parseFloat(n.lon);
        if (await frist(DB.einst('wetterAuto'), 1500) && Number.isFinite(lat) && Number.isFinite(lon)) {
            const w = await holeWetter(lat, lon, 5000);
            await frist(DB.aendere(r.id, (e) => { if (!e.wetter) { e.wetter = w; e.verlauf.push({ zeit: Date.now(), text: `Wetter abgerufen: Wind aus ${richtung16(w.windAus)}, ${Math.round(w.wind)} km/h, ${String(w.temp).replace('.', ',')} °C` }); } return e; }), 3000);
            try { new BroadcastChannel('ffr').postMessage({ typ: 'wetter', id: r.id }); } catch (e) { /* egal */ }
        }
    } catch (e) { /* kein Netz o. Ä. – Abruf später über die Übersicht */ }
}

/**
 * Update-Auftrag aus dem Adapter (App geschlossen oder im Hintergrund): neue Version laden und bereitlegen.
 * Ist die App gerade offen, bleibt die neue Version wartend (die App zeigt dann „Neue Version verfügbar“),
 * damit nichts unter den Fingern wechselt. Die Mitteilung „kein Einsatz“ bleibt stehen (Apple-Vorgabe).
 */
async function appUpdate(setze) {
    const TAG = 'ffr-update';
    try { await self.registration.showNotification('FF Reken', { body: 'App wird aktualisiert – kein Einsatz.', tag: TAG }); } catch (e) { /* egal */ }
    await setze({ stufe: 'update', sw: 'App-Update' });
    let text = 'keine neuere Version', aktivieren = null;
    try {
        await frist(self.registration.update(), 15000, 'Update dauerte zu lange');
        const neu = self.registration.installing || self.registration.waiting;
        if (neu) {
            if (neu.state === 'installing') {
                await frist(new Promise((fertig) => { neu.addEventListener('statechange', () => { if (neu.state !== 'installing') fertig(); }); }), 20000, 'Laden dauerte zu lange');
            }
            if (neu.state === 'installed') {
                const fenster = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
                if (!fenster.length) { aktivieren = neu; text = 'neue Version geladen und aktiv'; } else text = 'neue Version geladen – wird beim nächsten Öffnen aktiv';
            } else if (neu.state === 'redundant') text = 'neue Version fehlerhaft – nicht übernommen';
        }
        await setze({ stufe: 'update', fehler: '', text });
    } catch (e) {
        await setze({ stufe: 'update', fehler: `Update: ${e && e.message}` });
    }
    // Mitteilung bleibt stehen (Apple verlangt eine sichtbare Mitteilung je Push); nur der Text zeigt das Ergebnis
    try { await self.registration.showNotification('FF Reken', { body: aktivieren ? 'App wurde aktualisiert – kein Einsatz.' : text.startsWith('neue Version geladen') ? 'Neue App-Version geladen, aktiv beim nächsten Öffnen – kein Einsatz.' : 'App ist aktuell – kein Einsatz.', tag: TAG }); } catch (e) { /* egal */ }
    // ganz zum Schluss: danach übernimmt die neue Version, dieser Service Worker kann sofort beendet werden
    if (aktivieren) aktivieren.postMessage('update');
}

/** Empfangsbestätigung an den Adapter (über den Speicher des Live-Abgleichs). Fehler stören nie; die App holt sie nach. */
async function quittungSenden(q) {
    try {
        if (typeof liveQuittung !== 'function') return;
        await frist(liveQuittung(q, { version: APP_STAND }), 10000, 'Empfangsbestätigung dauerte zu lange');
    } catch (e) { /* kein Netz o. Ä. – die App sendet sie beim nächsten Öffnen */ }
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
