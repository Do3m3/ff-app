/* Gemeinsame Datenhaltung für App und Service Worker (IndexedDB, nur auf diesem Gerät). */
'use strict';

const DB = (() => {
    const NAME = 'ff-reken-einsatz';
    let dbPromise = null;

    function oeffne() {
        if (dbPromise) return dbPromise;
        dbPromise = new Promise((resolve, reject) => {
            const req = indexedDB.open(NAME, 2);
            req.onupgradeneeded = () => {
                const db = req.result;
                if (!db.objectStoreNames.contains('einsaetze')) db.createObjectStore('einsaetze', { keyPath: 'id' });
                if (!db.objectStoreNames.contains('einst')) db.createObjectStore('einst');
                // Version 2: Fotos getrennt speichern (sonst würde jeder Tastendruck alle Bilder neu schreiben)
                if (!db.objectStoreNames.contains('fotos')) db.createObjectStore('fotos', { keyPath: 'id' }).createIndex('einsatz', 'einsatz');
            };
            req.onblocked = () => console.warn('Datenbank-Update wartet: App in anderem Fenster offen');
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => { dbPromise = null; reject(req.error); };
        });
        return dbPromise;
    }

    async function tx(store, modus, fn) {
        const db = await oeffne();
        return new Promise((resolve, reject) => {
            const t = db.transaction(store, modus);
            const s = t.objectStore(store);
            let ergebnis;
            Promise.resolve(fn(s)).then((r) => { ergebnis = r; }, reject);
            t.oncomplete = () => resolve(ergebnis);
            t.onerror = () => reject(t.error);
            t.onabort = () => reject(t.error);
        });
    }

    const req2p = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

    return {
        alle: () => tx('einsaetze', 'readonly', (s) => req2p(s.getAll())),
        hole: (id) => tx('einsaetze', 'readonly', (s) => req2p(s.get(id))),
        loesche: (id) => tx('einsaetze', 'readwrite', (s) => req2p(s.delete(id))),
        speichere: (e) => tx('einsaetze', 'readwrite', (s) => req2p(s.put(e))),
        /** Liest den aktuellen Stand, ändert ihn mit fn und speichert – in EINER Transaktion (kein Überschreiben fremder Änderungen). */
        aendere: (id, fn) => tx('einsaetze', 'readwrite', async (s) => {
            const alt = await req2p(s.get(id));
            if (!alt) return null;
            const neu = fn(alt) || alt;
            neu.geaendert = Date.now();
            await req2p(s.put(neu));
            return neu;
        }),
        /** Wie aendere, schreibt aber nur, wenn fn einen neuen Stand liefert (null = nichts geändert). */
        aendereWenn: (id, fn) => tx('einsaetze', 'readwrite', async (s) => {
            const alt = await req2p(s.get(id));
            if (!alt) return null;
            const neu = fn(alt);
            if (!neu) return null;
            await req2p(s.put(neu));
            return neu;
        }),
        fotos: (einsatz) => tx('fotos', 'readonly', (s) => req2p(s.index('einsatz').getAll(einsatz))),
        speichereFoto: (f) => tx('fotos', 'readwrite', (s) => req2p(s.put(f))),
        loescheFoto: (id) => tx('fotos', 'readwrite', (s) => req2p(s.delete(id))),
        loescheFotosVon: (einsatz) => tx('fotos', 'readwrite', async (s) => {
            const keys = await req2p(s.index('einsatz').getAllKeys(einsatz));
            for (const k of keys) await req2p(s.delete(k));
            return keys.length;
        }),
        einst: (k) => tx('einst', 'readonly', (s) => req2p(s.get(k))),
        setzeEinst: (k, v) => tx('einst', 'readwrite', (s) => req2p(s.put(v, k))),
    };
})();

/** Übernimmt eine Push-Nachricht des Adapters in die Datenbank. Bearbeitungen (Arbeitsblatt, Karte usw.) bleiben erhalten. */
async function uebernimmEinsatz(n) {
    const jetzt = Date.now();
    const id = String(n.id || `x${jetzt}`);
    const vorhanden = await DB.hole(id);
    if (!vorhanden) {
        await DB.speichere({
            id, quelle: 'push', test: n.t === 1, alarm: n, angelegt: jetzt, geaendert: jetzt, letzterAlarm: jetzt,
            verlauf: [{ zeit: jetzt, text: `Alarm empfangen: ${n.sw || 'ohne Stichwort'}` }],
            vorgang: [], blatt: {}, karte: { elemente: [] }, kraefte: [], abgeschlossen: false, bearbeitet: 0, zbV: 2,
        });
        return { id, neu: true, erhoeht: false };
    }
    let erhoeht = false;
    await DB.aendere(id, (e) => {
        if (!Array.isArray(e.verlauf)) e.verlauf = [];
        const altSw = e.alarm && e.alarm.sw;
        if (altSw !== n.sw) {
            erhoeht = true;
            e.verlauf.push({ zeit: jetzt, text: `Stichwort geändert: ${altSw || '–'} → ${n.sw || '–'}` });
        } else {
            e.verlauf.push({ zeit: jetzt, text: 'Einsatzdaten aktualisiert' });
        }
        if (e.abgeschlossen) {
            e.abgeschlossen = false;
            e.verlauf.push({ zeit: jetzt, text: 'Erneut alarmiert – Einsatz wieder geöffnet' });
        }
        e.alarm = n;
        e.letzterAlarm = jetzt; // Liste: aktualisierte Einsätze nach oben
        return e;
    });
    return { id, neu: false, erhoeht };
}

/** Entpackt die Nutzlast (Kennbyte 0x01 + deflate/zlib JSON). */
/*
 * Eingang der Push-Nachrichten: Protokoll und Rohdaten liegen im Cache-Speicher, nicht in IndexedDB.
 * So bleibt der Empfang sichtbar und nichts geht verloren, auch wenn die Datenbank einmal hängt.
 * Rohdaten bleiben liegen, bis der Einsatz gespeichert ist; die App holt sie sonst beim Öffnen nach.
 */
const EINGANG = 'ffr-eingang';
const EINGANG_PROT = 'eingang/protokoll';
const frist = (p, ms, text) => Promise.race([p, new Promise((_, nein) => setTimeout(() => nein(new Error(text || 'Zeitüberschreitung')), ms))]);

async function eingangProtokoll() {
    try {
        const c = await caches.open(EINGANG);
        const r = await c.match(EINGANG_PROT);
        const l = r ? await r.json() : [];
        return Array.isArray(l) ? l : [];
    } catch (e) { return []; }
}
async function eingangMerke(eintrag) {
    const c = await caches.open(EINGANG);
    const alt = await eingangProtokoll();
    const liste = [{ ...(alt.find((x) => x.nr === eintrag.nr) || {}), ...eintrag }, ...alt.filter((x) => x.nr !== eintrag.nr)]
        .sort((a, b) => b.zeit - a.zeit).slice(0, 30);
    await c.put(EINGANG_PROT, new Response(JSON.stringify(liste), { headers: { 'Content-Type': 'application/json' } }));
}
async function eingangRohSichern(nr, puffer) {
    const c = await caches.open(EINGANG);
    await c.put(`eingang/roh/${nr}`, new Response(puffer.slice(0), { headers: { 'Content-Type': 'application/octet-stream' } }));
}
async function eingangRohLoeschen(nr) {
    const c = await caches.open(EINGANG);
    await c.delete(`eingang/roh/${nr}`);
}

async function entpackeNachricht(buf) {
    const u8 = new Uint8Array(buf);
    if (u8[0] !== 1) throw new Error('Unbekanntes Format');
    const strom = new Blob([u8.slice(1)]).stream().pipeThrough(new DecompressionStream('deflate'));
    return JSON.parse(await new Response(strom).text());
}
