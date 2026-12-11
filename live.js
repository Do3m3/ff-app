/*
 * Live-Abgleich zwischen den iPads über einen S3-Speicher (Hetzner Object Storage). Standardmäßig aus.
 * Jedes iPad legt je Einsatz eine eigene, verschlüsselte Datei ab und liest die Dateien der anderen.
 * Der Adapter legt dort zusätzlich die Stärkemeldung (Rückmeldungen aus GroupAlarm) ab.
 * Verschlüsselung: AES-256-GCM, Schlüssel per PBKDF2 aus dem gemeinsamen Einsatz-Passwort.
 * Zusammenführen: je Eintrag gewinnt die jüngere Änderung, Gelöschtes bleibt gelöscht.
 * Ausnahme: Einträge des Führungs-iPads (ELW) haben Vorrang und können von anderen iPads nicht gelöscht werden.
 * Patientendaten aus dem Reiter Reanimation werden nicht übertragen.
 */
'use strict';

const LIVE_HOST = 'your-objectstorage.com';
const LIVE_ORTE = [['fsn1', 'Falkenstein (fsn1)'], ['nbg1', 'Nürnberg (nbg1)'], ['hel1', 'Helsinki (hel1)']];
const LIVE_SALZ = 'ff-reken-live-v1';
const LIVE_RUNDEN = 200000;
const LIVE_TAKT = 4000;
const LIVE_STUNDEN = 12;
const LIVE_MAX = 4 * 1024 * 1024;
const LIVE_FOTOS_JE_RUNDE = 3; // je Runde höchstens so viele Fotos hoch- bzw. herunterladen (Mobilfunk)
// Patientendaten (Reanimation: Name, Geburtsdatum, Vorerkrankungen …) bleiben auf dem iPad, auf dem sie erfasst wurden
const liveNurLokal = (k) => /^rea_/.test(k);

const live = {
    an: false, cfg: null, geraet: '', schluessel: null, timer: null, laeuft: false, nochmal: false, anstoss: null,
    basis: new Map(), gesehen: new Map(), cache: new Map(), hochgeladen: new Map(), quellen: new Map(),
    status: { ok: null, zeit: 0, text: '' }, ausstehend: null, hooks: {},
};

const liveText = new TextEncoder();
const liveHex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const liveJj = (v) => (v === undefined ? '' : JSON.stringify(v));
const liveKlon = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

// ---------- S3 (Signatur Version 4) ----------
async function liveSha(daten) {
    return liveHex(await crypto.subtle.digest('SHA-256', typeof daten === 'string' ? liveText.encode(daten) : daten));
}
async function liveHmac(key, text) {
    const k = await crypto.subtle.importKey('raw', typeof key === 'string' ? liveText.encode(key) : key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    return crypto.subtle.sign('HMAC', k, liveText.encode(text));
}
const liveUri = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

class LiveFehler extends Error {
    constructor(code, status, text) { super(text || code); this.code = code; this.status = status; }
}

async function s3Anfrage(cfg, methode, key, { query = {}, body = null, typ = '' } = {}) {
    const host = `${cfg.bucket}.${cfg.ort}.${LIVE_HOST}`;
    const pfad = `/${String(key).split('/').map(liveUri).join('/')}`;
    const qs = Object.keys(query).sort().map((k) => `${liveUri(k)}=${liveUri(String(query[k]))}`).join('&');
    const amz = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    const tag = amz.slice(0, 8);
    const daten = body ? new Uint8Array(body) : new Uint8Array(0);
    const ph = await liveSha(daten);
    const signiert = 'host;x-amz-content-sha256;x-amz-date';
    const kanon = [methode, pfad, qs, `host:${host}\nx-amz-content-sha256:${ph}\nx-amz-date:${amz}\n`, signiert, ph].join('\n');
    const bereich = `${tag}/${cfg.ort}/s3/aws4_request`;
    const sts = ['AWS4-HMAC-SHA256', amz, bereich, await liveSha(kanon)].join('\n');
    let k = await liveHmac(`AWS4${cfg.sk}`, tag);
    k = await liveHmac(k, cfg.ort); k = await liveHmac(k, 's3'); k = await liveHmac(k, 'aws4_request');
    const headers = {
        'x-amz-date': amz, 'x-amz-content-sha256': ph,
        Authorization: `AWS4-HMAC-SHA256 Credential=${cfg.ak}/${bereich}, SignedHeaders=${signiert}, Signature=${liveHex(await liveHmac(k, sts))}`,
    };
    if (typ) headers['content-type'] = typ;
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 15000);
    try {
        return await fetch(`https://${host}${pfad}${qs ? `?${qs}` : ''}`, {
            method: methode, headers, body: body ? daten : undefined, cache: 'no-store', credentials: 'omit', mode: 'cors', signal: ctrl.signal,
        });
    } catch (err) {
        throw new LiveFehler(err.name === 'AbortError' ? 'Zeit' : 'Netz', 0);
    } finally { clearTimeout(t); }
}

async function s3Pruefe(r) {
    if (r.ok) return r;
    let code = '';
    try { code = ((await r.text()).match(/<Code>([^<]+)<\/Code>/) || [])[1] || ''; } catch (err) { /* leer */ }
    throw new LiveFehler(code || `HTTP ${r.status}`, r.status);
}

async function s3Liste(cfg, prefix) {
    const r = await s3Pruefe(await s3Anfrage(cfg, 'GET', '', { query: { 'list-type': '2', prefix } }));
    const xml = new DOMParser().parseFromString(await r.text(), 'application/xml');
    const wert = (el, n) => { const x = el.getElementsByTagName(n)[0]; return x ? x.textContent : ''; };
    return [...xml.getElementsByTagName('Contents')].map((c) => ({ key: wert(c, 'Key'), etag: wert(c, 'ETag'), zeit: Date.parse(wert(c, 'LastModified')) || 0 }));
}

function liveFehlerText(err) {
    const c = err && err.code;
    if (c === 'Netz') return 'Keine Verbindung zum Speicher (kein Netz oder die Freigabe für die App fehlt).';
    if (c === 'Zeit') return 'Der Speicher antwortet nicht (Zeitüberschreitung).';
    if (c === 'SignatureDoesNotMatch') return 'Secret Key passt nicht.';
    if (c === 'InvalidAccessKeyId') return 'Access Key unbekannt.';
    if (c === 'RequestTimeTooSkewed') return 'Die Uhrzeit dieses iPads weicht zu stark ab.';
    if (c === 'NoSuchBucket') return 'Bucket nicht gefunden (Name oder Standort prüfen).';
    if (c === 'AccessDenied') return 'Kein Zugriff auf den Bucket (Zugangsdaten aus einem anderen Projekt?).';
    if (c === 'Passwort') return 'Das Einsatz-Passwort passt nicht zu dem der anderen iPads.';
    return `Fehler: ${(err && (err.code || err.message)) || err}`;
}

// ---------- Verschlüsselung ----------
async function liveSchluessel(cfg) {
    const id = `${cfg.pw}\u0000`;
    if (live.schluessel && live.schluessel.id === id) return live.schluessel;
    const basis = await crypto.subtle.importKey('raw', liveText.encode(cfg.pw), 'PBKDF2', false, ['deriveBits']);
    const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: liveText.encode(LIVE_SALZ), iterations: LIVE_RUNDEN }, basis, 512));
    live.schluessel = {
        id,
        aes: await crypto.subtle.importKey('raw', bits.slice(0, 32), 'AES-GCM', false, ['encrypt', 'decrypt']),
        name: await crypto.subtle.importKey('raw', bits.slice(32), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']),
    };
    return live.schluessel;
}

/** Ordner im Bucket für einen Einsatz: verrät weder Einsatznummer noch Stichwort */
async function liveOrdner(id) {
    const s = live.schluessel;
    return `v1/${liveHex(await crypto.subtle.sign('HMAC', s.name, liveText.encode(`einsatz|${id}`))).slice(0, 32)}/`;
}

async function liveStrom(daten, art, packen) {
    const strom = new Blob([daten]).stream().pipeThrough(packen ? new CompressionStream(art) : new DecompressionStream(art));
    return new Uint8Array(await new Response(strom).arrayBuffer());
}

/** Aufbau: "FL1" | 1 Byte (1 = komprimiert) | 12 Byte IV | AES-GCM (Dateiname als Zusatzdaten) */
async function liveVerpacke(obj, key) {
    let roh = liveText.encode(JSON.stringify(obj));
    let art = 0;
    if (typeof CompressionStream !== 'undefined') { roh = await liveStrom(roh, 'deflate', true); art = 1; }
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: liveText.encode(key) }, live.schluessel.aes, roh));
    const aus = new Uint8Array(4 + 12 + ct.length);
    aus.set(liveText.encode('FL1'), 0); aus[3] = art; aus.set(iv, 4); aus.set(ct, 16);
    return aus;
}

async function liveEntpacke(bytes, key) {
    if (bytes.length < 32 || String.fromCharCode(bytes[0], bytes[1], bytes[2]) !== 'FL1') throw new LiveFehler('Format', 0);
    let roh;
    try {
        roh = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(4, 16), additionalData: liveText.encode(key) }, live.schluessel.aes, bytes.slice(16)));
    } catch (err) { throw new LiveFehler('Passwort', 0); }
    if (bytes[3] === 1) roh = await liveStrom(roh, 'deflate', false);
    if (bytes[3] === 2) {
        const n = new DataView(roh.buffer, roh.byteOffset, 4).getUint32(0);
        if (n > roh.length - 4) throw new LiveFehler('Format', 0);
        const meta = JSON.parse(new TextDecoder().decode(roh.subarray(4, 4 + n)));
        return { ...meta, daten: roh.slice(4 + n) };
    }
    return JSON.parse(new TextDecoder().decode(roh));
}

/** Foto: Kopf als JSON, das Bild unverändert dahinter (JPEG lässt sich nicht weiter packen) */
async function liveVerpackeFoto(meta, bild, key) {
    const kopf = liveText.encode(JSON.stringify(meta));
    const roh = new Uint8Array(4 + kopf.length + bild.length);
    new DataView(roh.buffer).setUint32(0, kopf.length);
    roh.set(kopf, 4); roh.set(bild, 4 + kopf.length);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: liveText.encode(key) }, live.schluessel.aes, roh));
    const aus = new Uint8Array(16 + ct.length);
    aus.set(liveText.encode('FL1'), 0); aus[3] = 2; aus.set(iv, 4); aus.set(ct, 16);
    return aus;
}

// ---------- Was wird abgeglichen ----------
const liveId = (x) => String((x && x.id) || JSON.stringify(x)).slice(0, 200);

function liveListen(...es) {
    const listen = [
        { p: 'v:', b: 'ablauf', hole: (e) => e.vorgang, setze: (e, l) => { e.vorgang = l; }, id: liveId },
        { p: 'k:', b: 'ablauf', hole: (e) => e.kraefte, setze: (e, l) => { e.kraefte = l; }, id: (x) => String((x && x.name) || '').trim().toLowerCase() },
        { p: 'm:', b: 'karte', hole: (e) => e.karte && e.karte.elemente, setze: (e, l) => { e.karte = { ...(e.karte || {}), elemente: l }; }, id: liveId },
        // für alle gelöschte Fotos (Kennungen); kommen nur dazu, werden nie entfernt
        { p: 'fw:', b: 'fotos', hole: (e) => e.fotoWeg, setze: (e, l) => { e.fotoWeg = l; }, id: liveId },
        {
            p: 't:', b: 'as', hole: (e) => e.atemschutz && e.atemschutz.trupps, setze: (e, l) => { e.atemschutz = { ...normAs(e.atemschutz), trupps: l }; }, id: liveId,
            // Meldungen und Zeitpunkte (angeschlossen, Ziel, Rückzug, Ende …) eines Trupps nie verlieren,
            // egal welcher Stand gewinnt – auch wenn das ELW Vorrang hat und ein Fahrzeug-iPad überwacht
            mische: (w, anderer) => {
                const m = new Map();
                for (const x of [...(w.meldungen || []), ...(anderer.meldungen || [])]) m.set(`${x.zeit}|${x.tf}|${x.tm}|${x.tm2 || ''}`, x);
                const y = { ...w, meldungen: [...m.values()].sort((a, b) => (a.zeit || 0) - (b.zeit || 0)) };
                for (const k of ['start', 'ziel', 'rueckzug', 'dekon', 'ende', 'zielTf', 'zielTm', 'zielTm2']) {
                    if ((y[k] === undefined || y[k] === null || y[k] === '') && anderer[k] !== undefined && anderer[k] !== null && anderer[k] !== '') y[k] = anderer[k];
                }
                return y;
            },
        },
    ];
    const seiten = new Set();
    for (const e of es) for (const s of Object.keys((e && e.zeichnung) || {})) seiten.add(s);
    for (const s of seiten) {
        listen.push({ p: `z${s}:`, b: 'blatt', hole: (e) => e.zeichnung && e.zeichnung[s], setze: (e, l) => { e.zeichnung = { ...(e.zeichnung || {}), [s]: l }; }, id: liveId });
    }
    return listen;
}

function liveFelder(...es) {
    const felder = [
        { k: 'eb', b: 'karte', hole: (e) => e.karte && e.karte.ebenen, setze: (e, v) => { e.karte = { ...(e.karte || {}) }; if (v === undefined) delete e.karte.ebenen; else e.karte.ebenen = v; } },
        { k: 'as', b: 'as', hole: (e) => (e.atemschutz ? { minuten: normAs(e.atemschutz).minuten, ueberwacher: normAs(e.atemschutz).ueberwacher } : undefined), setze: (e, v) => { if (v) e.atemschutz = { ...normAs(e.atemschutz), ...v }; } },
        { k: 'kb', b: 'ablauf', hole: (e) => (e.kraefteBearbeitet ? true : undefined), setze: (e, v) => { e.kraefteBearbeitet = !!v; } },
    ];
    const keys = new Set();
    for (const e of es) for (const k of Object.keys((e && e.blatt) || {})) if (!liveNurLokal(k)) keys.add(k);
    for (const k of keys) {
        felder.push({ k: `b:${k}`, b: 'blatt', hole: (e) => (e.blatt || {})[k], setze: (e, v) => { e.blatt = { ...(e.blatt || {}) }; if (v === undefined) delete e.blatt[k]; else e.blatt[k] = v; } });
    }
    return felder;
}

/** Vergleicht den Stand mit dem zuletzt abgeglichenen und stempelt jede Änderung mit der Uhrzeit. */
// Zeitstempel: lz/lg = letzte Änderung/Löschung (alle iPads), ez/eg = letzte Änderung/Löschung durch das Führungs-iPad (ELW)
function liveStempel(e, basis, jetzt, fuehrung) {
    for (const k of ['lz', 'lg', 'ez', 'eg']) e[k] = e[k] && typeof e[k] === 'object' ? e[k] : {};
    if (!basis) return false;
    let neu = false;
    const aendern = (key) => { e.lz[key] = jetzt; if (fuehrung) e.ez[key] = jetzt; neu = true; };
    const loeschen = (key) => { e.lg[key] = jetzt; if (fuehrung) e.eg[key] = jetzt; neu = true; };
    for (const d of liveListen(e, basis)) {
        const alt = new Map((d.hole(basis) || []).map((x) => [d.id(x), JSON.stringify(x)]));
        const jetztL = new Map((d.hole(e) || []).map((x) => [d.id(x), JSON.stringify(x)]));
        for (const [id, j] of jetztL) if (alt.get(id) !== j) aendern(d.p + id);
        for (const id of alt.keys()) if (!jetztL.has(id)) loeschen(d.p + id);
    }
    for (const f of liveFelder(e, basis)) if (liveJj(f.hole(e)) !== liveJj(f.hole(basis))) aendern(f.k);
    return neu;
}

/**
 * Führt einen fremden Stand in den eigenen ein. Je Eintrag gewinnt die jüngere Änderung; bei gleicher
 * Zeit entscheidet ein fester Vergleich, damit alle iPads zum selben Ergebnis kommen. Gelöschtes bleibt gelöscht,
 * außer es wurde danach noch einmal geändert.
 */
function liveZusammen(l, f) {
    const z = liveKlon(l);
    const lzL = l.lz || {}, lzF = f.lz || {};
    const ezL = l.ez || {}, ezF = f.ez || {};
    const mische = (a, b) => { const m = { ...(a || {}) }; for (const [k, v] of Object.entries(b || {})) if (!(m[k] >= v)) m[k] = v; return m; };
    const lz = mische(lzL, lzF), lg = mische(l.lg, f.lg), ez = mische(ezL, ezF), eg = mische(l.eg, f.eg);
    const bereiche = new Set();
    let zurueck = 0;
    // Steht die Fassung einer Seite vom ELW (letzte Änderung dort durch das ELW)?
    const vomElw = (lzS, ezS, key) => !!ezS[key] && (lzS[key] || 0) <= ezS[key];
    const wahl = (a, b, key) => {
        const ta = lzL[key] || 0, tb = lzF[key] || 0;
        // ELW gewinnt: hat das ELW den Eintrag geändert, gilt dessen Fassung vor Änderungen normaler iPads
        if (ez[key]) {
            const elwA = vomElw(lzL, ezL, key), elwB = vomElw(lzF, ezF, key);
            if (elwA !== elwB) {
                const w = elwA ? a : b;
                if (w === b && ta > (ezL[key] || 0)) zurueck++;
                lz[key] = Math.max(ezL[key] || 0, ezF[key] || 0);
                return w;
            }
        }
        if (ta !== tb) return tb > ta ? b : a;
        return liveJj(b) > liveJj(a) ? b : a;
    };
    const lebt = (key) => {
        // vom ELW gelöscht (und danach vom ELW nicht wieder geändert): gelöscht
        if (eg[key] && eg[key] >= (ez[key] || 0)) return false;
        // vom ELW angelegt oder geändert: normale iPads können es nicht löschen
        if (ez[key]) return true;
        return !(lg[key] && lg[key] >= (lz[key] || 0));
    };
    for (const d of liveListen(l, f)) {
        const la = d.hole(z) || [], fa = d.hole(f) || [];
        const fm = new Map(fa.map((x) => [d.id(x), x]));
        const aus = [], da = new Set();
        for (const x of la) {
            const id = d.id(x);
            if (da.has(id)) continue;
            da.add(id);
            if (!lebt(d.p + id)) continue;
            const y = fm.get(id);
            let w = y ? wahl(x, y, d.p + id) : x;
            if (y && d.mische) w = d.mische(w, w === x ? y : x);
            aus.push(w);
        }
        for (const y of fa) {
            const id = d.id(y);
            if (da.has(id)) continue;
            da.add(id);
            if (lebt(d.p + id)) {
                aus.push(y);
                // hier gelöscht, aber vom ELW: kommt zurück
                if ((l.lg || {})[d.p + id] && ez[d.p + id] && !(l.eg || {})[d.p + id]) zurueck++;
            }
        }
        if (liveJj(aus) !== liveJj(la)) { d.setze(z, aus); bereiche.add(d.b); }
    }
    for (const fd of liveFelder(l, f)) {
        const a = fd.hole(z), b = fd.hole(f);
        if (liveJj(a) === liveJj(b)) continue;
        if (wahl(a, b, fd.k) === b) { fd.setze(z, liveKlon(b)); bereiche.add(fd.b); }
    }
    if (f.wetter && (!z.wetter || (f.wetter.abgerufen || 0) > (z.wetter.abgerufen || 0))) { z.wetter = f.wetter; bereiche.add('wetter'); }
    if (f.alarm && (!z.alarm || (f.alarm.ts || 0) > (z.alarm.ts || 0))) { z.alarm = f.alarm; bereiche.add('alarm'); }
    if (f.staerke && (!z.staerke || (f.staerke.ts || 0) > (z.staerke.ts || 0))) { z.staerke = f.staerke; bereiche.add('staerke'); }
    // Abschließen bzw. Wiederöffnen durch das Führungs-iPad gilt für alle
    const ab = f.abschlussAlle;
    if (ab && (!z.abschlussAlle || ab.ts > (z.abschlussAlle.ts || 0))) {
        z.abschlussAlle = ab;
        if (!!z.abgeschlossen !== ab.an) {
            z.abgeschlossen = ab.an;
            z.abgeschlossenZeit = ab.an ? ab.ts : 0;
            z.verlauf = [...(Array.isArray(z.verlauf) ? z.verlauf : []), { zeit: Date.now(), text: ab.an ? `Einsatz vom Führungs-iPad (${ab.von}) für alle abgeschlossen` : `Einsatz vom Führungs-iPad (${ab.von}) wieder geöffnet` }];
            bereiche.add('abschluss');
        }
    }
    z.lz = lz; z.lg = lg; z.ez = ez; z.eg = eg;
    return { e: z, bereiche, zurueck };
}

/** Fremden Stand auf eine saubere Form bringen (wie beim AirDrop-Import) */
function liveBereinige(x) {
    const e = bereinigeEinsatz(x);
    const zeiten = (o) => Object.fromEntries(Object.entries(o && typeof o === 'object' ? o : {}).slice(0, 20000)
        .filter(([k, v]) => typeof k === 'string' && k.length < 260 && Number.isFinite(v)).map(([k, v]) => [k, Number(v)]));
    e.lz = zeiten(x.lz); e.lg = zeiten(x.lg); e.ez = zeiten(x.ez); e.eg = zeiten(x.eg);
    const zb = zbSauber(x.zeichnung);
    // Stand von einem iPad mit älterer App: Seite 2 war damals nicht gedreht
    if (!(Number(x.zbV) >= 2) && (zb['2'] || []).length) zb['2'] = zbDrehePunkte(zb['2']);
    e.zeichnung = zb;
    e.zbV = 2;
    e.staerke = liveStaerkeSauber(x.staerke);
    const ab = x.abschlussAlle;
    e.abschlussAlle = ab && typeof ab === 'object' && Number.isFinite(Number(ab.ts))
        ? { an: ab.an === true, ts: Number(ab.ts), von: String(ab.von || 'Führungs-iPad').slice(0, 40) } : undefined;
    e.wetter = x.wetter && typeof x.wetter === 'object'
        ? Object.fromEntries(Object.entries(x.wetter).filter(([k, v]) => /^[a-z]{1,20}$/i.test(k) && Number.isFinite(v))) : undefined;
    if (e.wetter && !Number.isFinite(e.wetter.windAus)) e.wetter = undefined;
    delete e.blattOffen;
    for (const k of Object.keys(e.blatt || {})) if (liveNurLokal(k)) delete e.blatt[k];
    return e;
}

function liveStaerkeSauber(s) {
    if (!s || typeof s !== 'object') return undefined;
    const n = (v) => Math.max(0, Math.min(9999, Math.round(Number(v) || 0)));
    const x = { ja: n(s.ja), nein: n(s.nein), offen: n(s.offen), ts: Number(s.ts) || 0, test: s.test === true };
    // alarmierte Einheiten aller Alarme des Ereignisses (vom Adapter), nur Text
    if (typeof s.einh === 'string' && s.einh.trim()) x.einh = s.einh.replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 500);
    return x;
}

/** Was in die eigene Datei kommt: ohne Patientendaten der Reanimation (Fotos gehen als eigene Dateien) */
function liveTeil(e) {
    const x = liveKlon(e);
    delete x.blattOffen;
    if (x.blatt) for (const k of Object.keys(x.blatt)) if (liveNurLokal(k)) delete x.blatt[k];
    for (const t of ['lz', 'lg', 'ez', 'eg']) if (x[t]) for (const k of Object.keys(x[t])) if (k.startsWith('b:') && liveNurLokal(k.slice(2))) delete x[t][k];
    return x;
}

/**
 * Gemeinsame Prüfdatei: Das erste iPad legt sie mit seinem Einsatz-Passwort an. Lässt sie sich hier nicht
 * entschlüsseln, ist auf diesem iPad ein anderes Passwort eingetragen (sonst sähe es still keine Daten).
 */
async function liveKennungPruefen(cfg, neuAnlegen) {
    const key = 'v1/kennung.bin';
    const r = await s3Anfrage(cfg, 'GET', key);
    if (r.status === 404 || neuAnlegen) {
        await s3Pruefe(await s3Anfrage(cfg, 'PUT', key, { body: await liveVerpacke({ v: 1, art: 'kennung', ts: Date.now() }, key), typ: 'application/octet-stream' }));
        liveLog('info', 'Prüfdatei für das Einsatz-Passwort angelegt');
        return;
    }
    await s3Pruefe(r);
    try { await liveEntpacke(new Uint8Array(await r.arrayBuffer()), key); } catch (err) { throw new LiveFehler('Passwort', 0); }
}

// ---------- Führungs-Passwort (im Adapter hinterlegt) ----------
/**
 * Der Adapter legt einen verschlüsselten Prüfwert ab, wenn dort ein Führungs-Passwort eingetragen ist.
 * Dann hat ein iPad nur Vorrang (und schließt nur für alle ab), wenn dort das Passwort einmal eingegeben wurde.
 * Ohne Datei ist die Rolle frei wählbar.
 */
/** Prüfwert aus dem Speicher holen (null = keine Datei, also kein Passwort im Adapter) */
async function livePruefwertHolen(cfg, key, art) {
    const r = await s3Anfrage(cfg, 'GET', key);
    if (r.status === 404) return null;
    await s3Pruefe(r);
    const o = await liveEntpacke(new Uint8Array(await r.arrayBuffer()), key);
    const b64 = /^[A-Za-z0-9+/=]{16,100}$/;
    if (!o || o.art !== art || !/^[0-9a-f]{16}$/.test(o.id) || !b64.test(o.salz) || !b64.test(o.hash)) throw new LiveFehler('Format', 0);
    return { id: o.id, salz: o.salz, hash: o.hash, runden: Math.min(2000000, Math.max(100000, Number(o.runden) || 200000)) };
}
async function liveFuehrungLaden(cfg) {
    const schutz = await livePruefwertHolen(cfg, 'v1/fuehrung.bin', 'fuehrung');
    // Einrichtungs-Passwort aus dem Adapter (Fehler hier stören den Rest nicht)
    let ein = live.einrichtung === undefined ? null : live.einrichtung;
    try { ein = await livePruefwertHolen(cfg, 'v1/einrichtung.bin', 'einrichtung'); } catch (err) { if (err.code !== 'Passwort' && err.code !== 'Format') throw err; }
    if (JSON.stringify(ein) !== JSON.stringify(live.einrichtung || null)) { live.einrichtung = ein; await DB.setzeEinst('einrichtungSchutz', ein); }
    const anders = JSON.stringify(schutz) !== JSON.stringify(live.schutz || null);
    live.schutz = schutz;
    live.schutzZeit = Date.now();
    if (anders) {
        await DB.setzeEinst('fuehrungSchutz', schutz);
        const x = document.getElementById('e-rolle-schutz');
        if (x && typeof rolleSchutzHtml === 'function') x.innerHTML = rolleSchutzHtml(await DB.einst('rolle'), await DB.einst('fuehrungNachweis'));
        if (typeof zeigeRolle === 'function') zeigeRolle();
    }
    return schutz;
}
/** Passwort gegen einen Prüfwert ({salz, hash, runden}) prüfen */
async function livePasswortPasst(passwort, s) {
    if (!s) return true;
    const bin = (t) => Uint8Array.from(atob(t), (c) => c.charCodeAt(0));
    const basis = await crypto.subtle.importKey('raw', liveText.encode(String(passwort)), 'PBKDF2', false, ['deriveBits']);
    const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: bin(s.salz), iterations: s.runden }, basis, 256));
    const soll = bin(s.hash);
    return bits.length === soll.length && bits.every((b, i) => b === soll[i]);
}
/** Prüfwert für ein eigenes Passwort dieses iPads */
async function livePruefwertNeu(passwort) {
    const salz = crypto.getRandomValues(new Uint8Array(16));
    const runden = 200000;
    const basis = await crypto.subtle.importKey('raw', liveText.encode(String(passwort)), 'PBKDF2', false, ['deriveBits']);
    const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: salz, iterations: runden }, basis, 256));
    const b64 = (u) => btoa(String.fromCharCode(...u));
    return { salz: b64(salz), hash: b64(bits), runden };
}
const liveFuehrungPruefen = (passwort) => livePasswortPasst(passwort, live.schutz);
const liveFuehrungFrei = (nachweis) => !live.schutz || nachweis === live.schutz.id || (nachweis === 'adapter' && live.adapterRolle === 'fuehrung');
async function liveIstFuehrung() {
    return (await DB.einst('rolle')) === 'fuehrung' && liveFuehrungFrei(await DB.einst('fuehrungNachweis'));
}

// ---------- Empfangsbestätigung an den Adapter (Einrichtung, standardmäßig aus) ----------
/**
 * Je iPad eine Datei mit den letzten 10 Alarmen: wann angekommen, angezeigt, gespeichert, erstmals geöffnet.
 * Dateiname aus dem HMAC der Kennung (verrät nichts), Inhalt wie alles andere mit dem Einsatz-Passwort verschlüsselt.
 * Läuft auch im Service Worker (direkt beim Empfang des Alarms, auch bei geschlossener App).
 */
const QUITTUNG_MAX = 10;
const liveQuittungKennung = (endpoint) => String(endpoint || '').replace(/[^A-Za-z0-9]/g, '').slice(-6).toUpperCase();
async function liveQuittungKey(kennung) {
    return `v1/q/${liveHex(await crypto.subtle.sign('HMAC', live.schluessel.name, liveText.encode(`quittung|${kennung}`))).slice(0, 32)}.bin`;
}
/** Eintrag merken (lokal) und – wenn eingeschaltet und Live-Abgleich eingerichtet – die Datei schreiben */
async function liveQuittung(eintrag, { version = '', kennung = '' } = {}) {
    if (!(await DB.einst('quittung'))) return 'aus';
    const liste = (await DB.einst('quittungen')) || [];
    if (eintrag) {
        // derselbe Alarm (gleiche Sendezeit des Adapters) noch einmal: Eintrag aktualisieren und nach vorn
        const i = liste.findIndex((x) => x.id === eintrag.id && x.ts === eintrag.ts);
        liste.unshift(i >= 0 ? { ...liste.splice(i, 1)[0], ...eintrag } : eintrag);
    }
    await DB.setzeEinst('quittungen', liste.slice(0, QUITTUNG_MAX));
    await DB.setzeEinst('quittungOffen', true);
    return liveQuittungSenden({ version, kennung });
}
/** Datei schreiben (nur wenn etwas offen ist). Liefert 'ok', 'aus' oder wirft. */
async function liveQuittungSenden({ version = '', kennung = '' } = {}) {
    if (!(await DB.einst('quittung')) || !(await DB.einst('quittungOffen'))) return 'aus';
    const cfg = (await DB.einst('live')) || null;
    if (!(cfg && cfg.an && cfg.ort && cfg.bucket && cfg.ak && cfg.sk && cfg.pw)) return 'aus';
    if (!kennung) {
        const reg = typeof self !== 'undefined' && self.registration ? self.registration : (await navigator.serviceWorker.ready);
        const abo = reg && reg.pushManager ? await reg.pushManager.getSubscription() : null;
        kennung = liveQuittungKennung(abo && abo.endpoint);
    }
    if (!kennung) return 'aus';
    await liveSchluessel(cfg);
    const key = await liveQuittungKey(kennung);
    const liste = ((await DB.einst('quittungen')) || []).slice(0, QUITTUNG_MAX);
    // faehig: 1 = versteht die Update-Nachricht des Adapters (erst dann schickt der Adapter sie)
    const obj = { v: 1, art: 'quittung', kennung, name: String((await DB.einst('geraetename')) || '').slice(0, 60), version: String(version).slice(0, 30), faehig: 1, ts: Date.now(), liste };
    await s3Pruefe(await s3Anfrage(cfg, 'PUT', key, { body: await liveVerpacke(obj, key), typ: 'application/octet-stream' }));
    await DB.setzeEinst('quittungOffen', false);
    return 'ok';
}
/** In der App: Einsatz erstmals geöffnet (einmal je Alarm) */
async function liveQuittungGeoeffnet(id) {
    if (!(await DB.einst('quittung'))) return;
    const liste = (await DB.einst('quittungen')) || [];
    const x = liste.find((q) => q.id === id && !q.geoeffnet);
    if (!x) return;
    for (const q of liste) if (q.id === id && !q.geoeffnet) q.geoeffnet = Date.now();
    await DB.setzeEinst('quittungen', liste);
    await DB.setzeEinst('quittungOffen', true);
    liveQuittungSenden({ version: typeof APP_VERSION !== 'undefined' ? APP_VERSION : '' }).catch(() => { /* wird in der nächsten Runde nachgeholt */ });
}

// ---------- Einstellungen aus dem Adapter (Einrichtung über den Adapter, standardmäßig aus) ----------
/**
 * Der Adapter legt die Einstellungen für alle iPads verschlüsselt ab und signiert sie mit seinem VAPID-Schlüssel
 * (ECDSA P-256). Den öffentlichen Schlüssel hat jedes iPad ohnehin (Einrichtung → Schlüssel aus dem Adapter).
 * Übernommen wird nur, was nachweislich vom Adapter kommt und nicht älter ist als der zuletzt übernommene Stand.
 */
const KONFIG_KEY = 'v1/konfig.bin';
const KONFIG_KONTEXT = 'ff-reken-konfig-v1\n';
function liveB64u(t) {
    const b = String(t || '').replace(/-/g, '+').replace(/_/g, '/');
    return Uint8Array.from(atob(b + '='.repeat((4 - (b.length % 4)) % 4)), (c) => c.charCodeAt(0));
}
/** Prüft die Signatur. Liefert die Daten oder wirft. */
async function liveKonfigPruefen(o, vapidB64u) {
    if (!o || o.art !== 'konfig' || typeof o.daten !== 'string' || typeof o.sig !== 'string' || o.daten.length > 200000) throw new LiveFehler('Format', 0);
    const pub = liveB64u(vapidB64u);
    if (pub.length !== 65) throw new LiveFehler('Schluessel', 0);
    const k = await crypto.subtle.importKey('raw', pub, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    const sig = liveB64u(o.sig);
    const echt = sig.length === 64 && await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, k, sig, liveText.encode(KONFIG_KONTEXT + o.daten));
    if (!echt) throw new LiveFehler('Signatur', 0);
    const d = JSON.parse(o.daten);
    if (!d || d.v !== 1 || !Number.isFinite(d.ts) || typeof d.geraete !== 'object') throw new LiveFehler('Format', 0);
    if (d.ts > Date.now() + 24 * 3600 * 1000) throw new LiveFehler('Format', 0);
    return d;
}
/** Holt die Einstellungen (alle 5 Minuten aus der Runde). null = keine Datei im Speicher. */
async function liveKonfigLaden(cfg) {
    const r = await s3Anfrage(cfg, 'GET', KONFIG_KEY);
    let d = null;
    if (r.status !== 404) {
        await s3Pruefe(r);
        d = await liveKonfigPruefen(await liveEntpacke(new Uint8Array(await r.arrayBuffer()), KONFIG_KEY), await DB.einst('vapid'));
    }
    let abo = null;
    try { abo = await (await navigator.serviceWorker.ready).pushManager.getSubscription(); } catch (err) { abo = null; }
    const kennung = liveQuittungKennung(abo && abo.endpoint);
    if (typeof konfigAnwenden === 'function') await konfigAnwenden(d, kennung);
    return d;
}

// ---------- Fahrzeugstatus (über den Adapter eingeschaltet, standardmäßig aus) ----------
/**
 * FMS-Status der Fahrzeuge aus CommandX: Die Instanz des Adapters, auf der commandx-fms läuft, legt je Fahrzeug
 * eine Datei ab (Name aus dem HMAC des Anzeigenamens, Inhalt mit dem Einsatz-Passwort verschlüsselt) und jede
 * Minute ein Lebenszeichen. Die iPads lesen nur. Welche Fahrzeuge es gibt, kommt mit den Einstellungen vom Adapter.
 */
const STATUS_TEXT = { 0: 'Priorisierter Sprechwunsch', 1: 'Einsatzbereit über Funk', 2: 'Einsatzbereit auf Wache', 3: 'Einsatz übernommen', 4: 'Am Einsatzort', 5: 'Sprechwunsch', 6: 'Nicht einsatzbereit', 7: 'Patient aufgenommen', 8: 'Am Transportziel', 9: 'Fremdanmeldung / Handquittung' };
const STATUS_LEBEN = '#lebenszeichen';
const STATUS_GRUPPEN = ['Groß Reken', 'Klein Reken', 'Maria Veen'];
/** Kennung „Abschnitt|Anzeigename“ prüfen ('' = ungültig), wie im Adapter */
function statusFzId(t) {
    const x = String(t || '');
    const i = x.indexOf('|');
    return i > 0 && STATUS_GRUPPEN.includes(x.slice(0, i)) && statusFzName(x.slice(i + 1)) === x.slice(i + 1) ? x : '';
}
/** Anzeigename eines Fahrzeugs prüfen ('' = ungültig), wie im Adapter */
function statusFzName(t) {
    const n = String(t === undefined || t === null ? '' : t).replace(/\s+/g, ' ').trim();
    return n.length >= 1 && n.length <= 20 && /^[A-Za-z0-9ÄÖÜäöüß ./-]+$/.test(n) ? n : '';
}
async function liveStatusKey(fz) {
    return `v1/s/${liveHex(await crypto.subtle.sign('HMAC', live.schluessel.name, liveText.encode(`status|${fz}`))).slice(0, 32)}.bin`;
}
/** Eine Statusmeldung prüfen und auf bekannte Felder kürzen; null = unbrauchbar */
function liveStatusSauber(o, fz) {
    if (!o || o.art !== 'status' || o.fz !== fz || !statusFzId(fz)) return null;
    const s = Number(o.s);
    const ts = Number(o.ts);
    if (!Number.isInteger(s) || s < 0 || s > 9 || !Number.isFinite(ts) || ts <= 0 || ts > Date.now() + 24 * 3600 * 1000) return null;
    return { fz, s, ts, quelle: ['fms', 'auto', 'hand'].includes(o.quelle) ? o.quelle : 'hand' };
}
/** Status aller Fahrzeuge und das Lebenszeichen lesen (eine Liste, dann nur geänderte Dateien). true = etwas hat sich geändert */
async function liveStatusLesen(cfg, liste) {
    const sig = JSON.stringify(liste);
    if (!live.statusKeys || live.statusSig !== sig) {
        live.statusKeys = new Map();
        for (const fz of liste) live.statusKeys.set(await liveStatusKey(fz), fz);
        live.statusKeys.set(await liveStatusKey(STATUS_LEBEN), STATUS_LEBEN);
        live.statusEtag = new Map();
        live.statusSig = sig;
    }
    const neu = {};
    let leben = null;
    for (const d of await s3Liste(cfg, 'v1/s/')) {
        const fz = live.statusKeys.get(d.key);
        if (!fz || live.statusEtag.get(d.key) === d.etag) continue;
        const r = await s3Pruefe(await s3Anfrage(cfg, 'GET', d.key));
        let o = null;
        try { o = await liveEntpacke(new Uint8Array(await r.arrayBuffer()), d.key); } catch (err) { o = null; }
        live.statusEtag.set(d.key, d.etag);
        if (fz === STATUS_LEBEN) {
            if (o && o.art === 'leben' && Number.isFinite(Number(o.ts))) leben = { ts: Number(o.ts), ok: o.ok === true };
            continue;
        }
        const x = liveStatusSauber(o, fz);
        if (x && x.quelle === 'fms') neu[fz] = x; // nur Status aus der Leitstelle (alte Dateien der GPS-Automatik bleiben außen vor)
    }
    // erst jetzt lesen und zusammenführen: es gewinnt die jüngere Meldung
    const alle = (await DB.einst('statusAlle')) || {};
    let anders = false;
    for (const [fz, x] of Object.entries(neu)) if (!alle[fz] || alle[fz].quelle !== 'fms' || alle[fz].ts < x.ts) { alle[fz] = x; anders = true; }
    if (anders) await DB.setzeEinst('statusAlle', alle);
    if (leben) {
        const alt = (await DB.einst('statusLeben')) || null;
        if (!alt || alt.ts !== leben.ts || alt.ok !== leben.ok) { await DB.setzeEinst('statusLeben', leben); anders = true; }
    }
    return anders;
}
/** In der Runde: höchstens alle 8 s alles lesen */
async function liveStatusRunde(cfg) {
    const roh = (await DB.einst('statusFz')) || null;
    const liste = Array.isArray(roh) ? roh.filter((x) => x && typeof x === 'object').map((x) => `${x.gruppe}|${x.name}`).filter((x) => statusFzId(x)) : [];
    if (!liste.length) return;
    if (Date.now() - (live.statusZeit || 0) < 8000) return;
    live.statusZeit = Date.now();
    if (await liveStatusLesen(cfg, liste) && typeof statusNeu === 'function') statusNeu();
}

// ---------- Protokoll der Übertragungen (nur auf diesem iPad, die letzten 60) ----------
const LIVE_LOG_KEY = 'ffrLiveLog';
function liveLogLesen() {
    try { const l = JSON.parse(localStorage.getItem(LIVE_LOG_KEY) || '[]'); return Array.isArray(l) ? l : []; } catch (err) { return []; }
}
/** art: 'hoch' | 'runter' | 'fehler' | 'info'; id: Einsatz (für die Anzeige in der Übersicht) */
function liveLog(art, text, id) {
    const l = liveLogLesen();
    if (art === 'fehler' && l[0] && l[0].art === 'fehler' && l[0].text === text) { l[0].zeit = Date.now(); l[0].n = (l[0].n || 1) + 1; } else l.unshift({ zeit: Date.now(), art, text: String(text).slice(0, 200), id: id || '' });
    try { localStorage.setItem(LIVE_LOG_KEY, JSON.stringify(l.slice(0, 60))); } catch (err) { /* egal */ }
}
const liveKb = (n) => (n >= 1024 * 1024 ? `${zahlDe(n / 1048576, 1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
function liveLogHtml(liste) {
    if (!liste.length) return '<p class="klein-text">Noch keine Übertragungen.</p>';
    const zeichen = { hoch: '↑', runter: '↓', fehler: '!', info: '·' };
    return `<table class="tab live-log"><tbody>${liste.map((x) => `<tr class="${x.art}"><td>${datum(x.zeit)} ${uhr(x.zeit)}:${z2(new Date(x.zeit).getSeconds())}</td><td class="pfeil">${zeichen[x.art] || '·'}</td><td>${esc(x.text)}${x.n > 1 ? ` (${x.n}×)` : ''}</td></tr>`).join('')}</tbody></table>`;
}

// ---------- Ablauf ----------
async function liveStarte() {
    const cfg = (await DB.einst('live')) || null;
    live.geraet = (await DB.einst('liveGeraet')) || '';
    if (!live.geraet) {
        live.geraet = liveHex(crypto.getRandomValues(new Uint8Array(8)));
        await DB.setzeEinst('liveGeraet', live.geraet);
    }
    const bereit = !!(cfg && cfg.an && cfg.ort && cfg.bucket && cfg.ak && cfg.sk && cfg.pw);
    const neu = JSON.stringify(cfg) !== JSON.stringify(live.cfg);
    live.cfg = cfg;
    live.an = bereit;
    if (live.schutz === undefined) live.schutz = (await DB.einst('fuehrungSchutz')) || null;
    if (live.einrichtung === undefined) live.einrichtung = (await DB.einst('einrichtungSchutz')) || null;
    if (live.adapterRolle === undefined) { const k = (await DB.einst('adapterKonfig')) || null; live.adapterRolle = (k && k.felder && k.felder.rolle) || ''; }
    if (neu) { live.statusKeys = null; live.statusZeit = 0; live.konfigZeit = 0; live.schutzZeit = 0; live.fotoListeAufgeraeumt = false; live.kennungOk = false; live.cache.clear(); live.gesehen.clear(); live.hochgeladen.clear(); live.quellen.clear(); live.basis.clear(); live.status = { ok: null, zeit: 0, text: '' }; }
    clearTimeout(live.timer);
    live.timer = null;
    if (bereit) liveTakt(300);
    liveZeigeStatus();
}

function liveTakt(ms) {
    clearTimeout(live.timer);
    live.timer = setTimeout(async () => {
        live.timer = null;
        await liveRunde();
        if (live.an) liveTakt(LIVE_TAKT);
    }, ms);
}

/** Nach einer Änderung auf diesem iPad: bald hochladen */
function liveAnstossen() {
    if (!live.an) return;
    clearTimeout(live.anstoss);
    live.anstoss = setTimeout(() => liveTakt(0), 800);
}

async function liveRunde() {
    if (!live.an || document.hidden) return;
    if (live.laeuft) { live.nochmal = true; return; }
    live.laeuft = true;
    try {
        do {
            live.nochmal = false;
            const cfg = live.cfg;
            await liveSchluessel(cfg);
            if (!live.kennungOk) { await liveKennungPruefen(cfg); live.kennungOk = true; }
            if (Date.now() - (live.schutzZeit || 0) > 5 * 60 * 1000) {
                await liveFuehrungLaden(cfg).catch((err) => { if (err.code === 'Passwort' || err.code === 'Format') liveLog('fehler', 'Führungs-Passwort aus dem Adapter nicht lesbar (anderes Einsatz-Passwort im Adapter?)'); else throw err; });
            }
            if (Date.now() - (live.konfigZeit || 0) > 5 * 60 * 1000) {
                live.konfigZeit = Date.now();
                await liveKonfigLaden(cfg).catch((err) => {
                    if (err.code === 'Netz' || err.code === 'Zeit') throw err;
                    liveLog('fehler', err.code === 'Signatur' ? 'Einstellungen im Speicher sind nicht vom Adapter signiert – nicht übernommen' : `Einstellungen aus dem Adapter nicht lesbar (${err.code || err.message})`);
                });
            }
            if (typeof APP_VERSION !== 'undefined' && (await DB.einst('quittung')) && (await DB.einst('quittungVersion')) !== APP_VERSION) {
                // neue App-Version einmal an den Adapter melden (Anzeige im Reiter iPads, Voraussetzung für Updates aus dem Adapter)
                await DB.setzeEinst('quittungOffen', true);
                await DB.setzeEinst('quittungVersion', APP_VERSION);
            }
            if (await DB.einst('quittungOffen')) await liveQuittungSenden({ version: typeof APP_VERSION !== 'undefined' ? APP_VERSION : '' }).catch(() => {});
            await liveStatusRunde(cfg).catch((err) => { if (err.code === 'Netz' || err.code === 'Zeit') throw err; liveLog('fehler', `Fahrzeugstatus: ${liveFehlerText(err)}`); });
            live.fuehrung = await liveIstFuehrung();
            const grenze = Date.now() - LIVE_STUNDEN * 3600 * 1000;
            // offene Einsätze; abgeschlossene nur, wenn das Führungs-iPad sie für alle geschlossen hat
            // (damit das Abschließen und ein späteres Wiederöffnen überall ankommt)
            const liste = (await DB.alle()).filter((e) => {
                const ab = e.abschlussAlle;
                if (e.abgeschlossen && !(ab && ab.an && ab.ts >= grenze)) return false;
                return Math.max(e.geaendert || 0, e.letzterAlarm || 0, e.angelegt || 0, (ab && ab.ts) || 0) >= grenze;
            });
            // Zwischenspeicher nur für Einsätze behalten, die noch abgeglichen werden (Speicher bei Dauerbetrieb)
            const ids = new Set(liste.map((e) => e.id));
            const ordner = await Promise.all(liste.map((e) => liveOrdner(e.id)));
            const imOrdner = (k) => ordner.some((o) => k.startsWith(o));
            for (const m of [live.basis, live.hochgeladen, live.quellen]) for (const k of [...m.keys()]) if (!ids.has(k)) m.delete(k);
            for (const m of [live.cache, live.gesehen]) for (const k of [...m.keys()]) if (!imOrdner(k)) m.delete(k);
            if (!live.fotoListeAufgeraeumt) {
                live.fotoListeAufgeraeumt = true;
                const alleOrdner = await Promise.all((await DB.alle()).map((e) => liveOrdner(e.id)));
                const hoch = (await DB.einst('liveFotoHoch')) || {};
                const rest = Object.fromEntries(Object.entries(hoch).filter(([k]) => alleOrdner.some((o) => k.startsWith(o))));
                if (Object.keys(rest).length !== Object.keys(hoch).length) await DB.setzeEinst('liveFotoHoch', rest);
            }
            let warnung = '';
            for (const e of liste) {
                const w = await liveEinsatz(cfg, e.id);
                if (w) warnung = w;
            }
            live.status = { ok: !warnung, zeit: Date.now(), text: warnung };
        } while (live.nochmal && live.an);
    } catch (err) {
        live.status = { ok: false, zeit: Date.now(), text: liveFehlerText(err) };
        liveLog('fehler', live.status.text);
    } finally {
        live.laeuft = false;
        liveZeigeStatus();
        if (live.ausstehend) liveAnzeigen(live.ausstehend.id, null);
    }
}

async function liveEinsatz(cfg, id) {
    const ordner = await liveOrdner(id);
    const eigen = `${ordner}${live.geraet}.bin`;
    const dateien = await s3Liste(cfg, ordner);
    const fremd = [];
    let warnung = '';
    const quellen = live.quellen.get(id) || new Map();
    for (const d of dateien) {
        if (d.key === eigen || !d.key.endsWith('.bin') || d.key.startsWith(`${ordner}f/`)) continue;
        if (live.gesehen.get(d.key) === d.etag) continue;
        try {
            const r = await s3Pruefe(await s3Anfrage(cfg, 'GET', d.key));
            const bytes = new Uint8Array(await r.arrayBuffer());
            if (bytes.length > LIVE_MAX) throw new LiveFehler('Groesse', 0);
            const obj = await liveEntpacke(bytes, d.key);
            obj.__groesse = bytes.length;
            fremd.push(obj);
            if (obj.art === 'stand') live.cache.set(d.key, obj);
            quellen.set(d.key, { von: String(obj.von || (obj.art === 'staerke' ? 'Adapter' : 'iPad')).slice(0, 40), art: obj.art === 'staerke' ? 'staerke' : 'stand', zeit: Number(obj.ts) || d.zeit });
            live.gesehen.set(d.key, d.etag);
        } catch (err) {
            if (err.code === 'Passwort' || err.code === 'Format') {
                live.gesehen.set(d.key, d.etag);
                warnung = d.key.endsWith('/staerke.bin') ? 'Die Stärkemeldung des Adapters lässt sich nicht entschlüsseln (anderes Einsatz-Passwort im Adapter).' : liveFehlerText(err);
                quellen.set(d.key, { von: '?', art: 'fehler', zeit: d.zeit });
            } else throw err;
        }
    }
    live.quellen.set(id, quellen);

    const basis = live.basis.get(id);
    const bereiche = new Set();
    let zurueck = 0;
    const ergebnis = await DB.aendereWenn(id, (lokal) => {
        const jetzt = Date.now();
        let z = liveKlon(lokal);
        const eigeneAenderung = liveStempel(z, basis, jetzt, live.fuehrung);
        let geaendert = eigeneAenderung || !basis;
        // Normales iPad hat etwas geändert: auch die schon bekannten Stände (z. B. vom ELW) erneut anwenden,
        // damit Einträge des ELW sofort wieder Vorrang bekommen
        const alle = eigeneAenderung && !live.fuehrung
            ? [...[...live.cache.entries()].filter(([k, o]) => k.startsWith(ordner) && !fremd.includes(o)).map(([, o]) => o), ...fremd] : fremd;
        for (const obj of alle) {
            if (obj.art === 'stand' && obj.e && String(obj.e.id) === String(id)) {
                const r = liveZusammen(z, liveBereinige(obj.e));
                z = r.e;
                zurueck += r.zurueck;
                r.bereiche.forEach((b) => bereiche.add(b));
            } else if (obj.art === 'staerke' && String(obj.id) === String(id)) {
                const s = liveStaerkeSauber(obj);
                if (s && (!z.staerke || s.ts > (z.staerke.ts || 0))) { z.staerke = s; bereiche.add('staerke'); }
            }
        }
        if (bereiche.size) { z.geaendert = jetzt; geaendert = true; }
        return geaendert ? z : null;
    });
    const stand = ergebnis || (await DB.hole(id));
    if (!stand) return warnung;
    if (zurueck && !live.fuehrung) {
        if (Date.now() - (live.zurueckHinweis || 0) > 20000) { live.zurueckHinweis = Date.now(); toast('Änderung zurückgesetzt: Einträge des Führungs-iPads (ELW) haben Vorrang'); }
        liveLog('info', `${((stand.alarm || {}).sw || 'Einsatz').slice(0, 40)}: ${zurueck} Änderung(en) an Einträgen des ELW zurückgesetzt (ELW hat Vorrang)`, id);
    }
    const sw = ((stand.alarm || {}).sw || 'Einsatz').slice(0, 40);
    for (const obj of fremd) {
        if (obj.art === 'staerke') liveLog('runter', `${sw}: Stärkemeldung vom Adapter (Komme ${obj.ja}, Komme nicht ${obj.nein}, Offen ${obj.offen})`, id);
        else if (obj.art === 'stand') liveLog('runter', `${sw}: Stand von ${String(obj.von || 'iPad').slice(0, 40)} empfangen (${liveKb(obj.__groesse || 0)})${bereiche.size ? '' : ', nichts Neues'}`, id);
    }
    live.basis.set(id, liveKlon(stand));

    // eigenen Stand hochladen, wenn er sich seit dem letzten Mal geändert hat
    const paket = liveTeil(stand);
    const pruef = await liveSha(JSON.stringify(paket));
    if (live.hochgeladen.get(id) !== pruef) {
        const geraetName = (await DB.einst('geraetename')) || 'iPad';
        const daten = await liveVerpacke({ v: 1, art: 'stand', von: geraetName, ts: Date.now(), e: paket }, eigen);
        if (daten.length > LIVE_MAX) warnung = 'Der Einsatz ist zu groß für den Live-Abgleich.';
        else {
            await s3Pruefe(await s3Anfrage(cfg, 'PUT', eigen, { body: daten, typ: 'application/octet-stream' }));
            live.hochgeladen.set(id, pruef);
            liveLog('hoch', `${sw}: eigener Stand hochgeladen (${liveKb(daten.length)})`, id);
        }
    }
    // Fotos
    try {
        if (await liveFotos(cfg, id, ordner, dateien, sw)) bereiche.add('fotos');
    } catch (err) {
        if (err.code === 'Passwort') warnung = liveFehlerText(err); else throw err;
    }
    if (bereiche.size) liveAnzeigen(id, bereiche);
    return warnung;
}

/**
 * Fotos abgleichen: eigene Fotos je als eigene Datei hochladen (auch nach Änderung der Notiz),
 * fremde herunterladen und mit Absender speichern. Gelöschte eigene Fotos werden auch im Speicher gelöscht.
 * Auf anderen iPads bleiben schon übernommene Fotos erhalten.
 */
async function liveFotos(cfg, id, ordner, dateien, sw = 'Einsatz') {
    let fotos = await DB.fotos(id);
    const hoch = (await DB.einst('liveFotoHoch')) || {};
    let hochNeu = false, neu = false, arbeit = 0;
    const imSpeicher = new Map(dateien.filter((d) => d.key.startsWith(`${ordner}f/`)).map((d) => [d.key, d]));
    const keyVon = (fid) => `${ordner}f/${String(fid).replace(/[^\w-]/g, '').slice(0, 60)}.bin`;
    // für alle gelöscht (vom aufnehmenden iPad oder vom Führungs-iPad): hier löschen, im Speicher löschen, nie wieder holen
    const e = await DB.hole(id);
    const weg = new Set(((e && e.fotoWeg) || []).map((x) => x.id));
    const ausgeblendet = (await DB.einst('fotoAusgeblendet')) || {};
    for (const f of fotos) {
        if (!weg.has(f.id)) continue;
        await DB.loescheFoto(f.id);
        liveLog('info', `${sw}: Foto für alle gelöscht${f.von ? ` (von ${f.von})` : ''}`, id);
        neu = true;
    }
    if (neu) fotos = await DB.fotos(id);
    for (const fid of weg) {
        const key = keyVon(fid);
        if (!imSpeicher.has(key)) continue;
        await s3Anfrage(cfg, 'DELETE', key).catch(() => {});
        imSpeicher.delete(key);
        if (hoch[key]) { delete hoch[key]; hochNeu = true; }
    }
    // eigene hochladen
    for (const f of fotos) {
        if (f.von) continue;
        const key = keyVon(f.id);
        const sig = `${f.zeit}|${f.notiz || ''}|${f.bild ? f.bild.size : 0}`;
        if (hoch[key] === sig && imSpeicher.has(key)) continue;
        if (arbeit >= LIVE_FOTOS_JE_RUNDE) break;
        arbeit++;
        const geraetName = (await DB.einst('geraetename')) || 'iPad';
        const daten = await liveVerpackeFoto({ v: 1, art: 'foto', einsatz: String(id), id: f.id, zeit: f.zeit, w: f.w, h: f.h, notiz: f.notiz || '', von: geraetName, geraet: live.geraet, ts: Date.now() },
            new Uint8Array(await f.bild.arrayBuffer()), key);
        if (daten.length > LIVE_MAX) continue;
        await s3Pruefe(await s3Anfrage(cfg, 'PUT', key, { body: daten, typ: 'application/octet-stream' }));
        liveLog('hoch', `${sw}: Foto ${hoch[key] ? 'mit neuer Notiz ' : ''}hochgeladen (${liveKb(daten.length)})`, id);
        hoch[key] = sig; hochNeu = true;
    }
    // eigene, die hier gelöscht wurden, auch im Speicher löschen
    for (const key of Object.keys(hoch)) {
        if (!key.startsWith(`${ordner}f/`)) continue;
        if (fotos.some((f) => !f.von && keyVon(f.id) === key)) continue;
        await s3Anfrage(cfg, 'DELETE', key).catch(() => {});
        liveLog('info', `${sw}: gelöschtes Foto auch im Speicher gelöscht`, id);
        delete hoch[key]; hochNeu = true;
    }
    // fremde herunterladen (neu oder geändert)
    for (const [key, d] of imSpeicher) {
        if (hoch[key]) continue;
        const fidKey = key.slice(`${ordner}f/`.length, -4);
        if (weg.has(fidKey) || ausgeblendet[`${id}|${fidKey}`]) continue;
        const da = fotos.find((f) => f.von && f.liveKey === key);
        if (da && da.liveEtag === d.etag) continue;
        if (arbeit >= LIVE_FOTOS_JE_RUNDE) break;
        arbeit++;
        const r = await s3Pruefe(await s3Anfrage(cfg, 'GET', key));
        const bytes = new Uint8Array(await r.arrayBuffer());
        if (bytes.length > LIVE_MAX) continue;
        const m = await liveEntpacke(bytes, key);
        if (m.art !== 'foto' || String(m.einsatz) !== String(id) || !m.daten || m.daten.length < 4 || m.daten[0] !== 0xff || m.daten[1] !== 0xd8) continue;
        const fid = String(m.id || '').replace(/[^\w-]/g, '').slice(0, 60);
        if (!fid || fotos.some((f) => f.id === fid && !f.von)) continue;
        // Eigenes Foto, das hier nicht mehr da ist (z. B. derselbe Einsatz neu alarmiert, nachdem er gelöscht wurde):
        // als eigenes wiederherstellen, ohne den Reiter Fotos blinken zu lassen
        const eigenerName = String((await DB.einst('geraetename')) || '').trim();
        const eigenes = m.geraet ? m.geraet === live.geraet : !!eigenerName && String(m.von || '') === eigenerName;
        if (eigenes) {
            const zeit = Number(m.zeit) || Date.now(), notiz = String(m.notiz || '').slice(0, 500);
            await DB.speichereFoto({
                id: fid, einsatz: id, zeit, bild: new Blob([m.daten], { type: 'image/jpeg' }),
                w: Math.max(1, Math.min(10000, Number(m.w) || 1)), h: Math.max(1, Math.min(10000, Number(m.h) || 1)), notiz,
            });
            hoch[key] = `${zeit}|${notiz}|${m.daten.length}`; hochNeu = true;
            liveLog('runter', `${sw}: eigenes Foto aus dem Speicher wiederhergestellt (${liveKb(bytes.length)})`, id);
            neu = true;
            continue;
        }
        await DB.speichereFoto({
            id: fid, einsatz: id, zeit: Number(m.zeit) || Date.now(), bild: new Blob([m.daten], { type: 'image/jpeg' }),
            w: Math.max(1, Math.min(10000, Number(m.w) || 1)), h: Math.max(1, Math.min(10000, Number(m.h) || 1)),
            notiz: String(m.notiz || '').slice(0, 500), von: String(m.von || 'anderes iPad').slice(0, 40), liveKey: key, liveEtag: d.etag,
        });
        liveLog('runter', `${sw}: Foto von ${String(m.von || 'anderes iPad').slice(0, 40)} ${da ? 'aktualisiert' : 'empfangen'} (${liveKb(bytes.length)})`, id);
        if (!da) fotoNeuSetzen(id);
        neu = true;
    }
    if (hochNeu) await DB.setzeEinst('liveFotoHoch', hoch);
    return neu;
}

// ---------- Anzeige ----------
const LIVE_TAB_BEREICHE = {
    uebersicht: ['staerke', 'alarm', 'wetter'], karte: ['karte', 'wetter'], ablauf: ['ablauf'], as: ['as', 'ablauf'],
    blatt: ['blatt', 'wetter'], rea: ['blatt'], funk: ['blatt', 'ablauf'], vu: ['blatt'], prot: ['blatt', 'as'], fotos: ['fotos'],
};

/** Neue Daten von anderen iPads anzeigen, ohne laufende Eingaben zu stören */
async function liveAnzeigen(id, bereiche) {
    const i = einsaetze.findIndex((x) => x.id === id);
    const neu = await DB.hole(id);
    if (!neu) return;
    if (i >= 0) einsaetze[i] = neu;
    if (bereiche && bereiche.has('abschluss')) zeigeListe();
    if (!aktuell || aktuell.id !== id) { live.ausstehend = null; return; }
    const offen = live.ausstehend && live.ausstehend.id === id ? live.ausstehend.bereiche : new Set();
    for (const b of bereiche || []) offen.add(b);
    const tab = (location.hash.split('/')[3] || 'uebersicht');
    // Formularfelder und Zeichnungen in Arbeit nicht überschreiben – dann später
    const fokus = document.activeElement && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName) && $('#inhalt') && $('#inhalt').contains(document.activeElement);
    const grossBild = $('#f-gross') && !$('#f-gross').hidden;
    if (fokus || live.beruehrt || grossBild || document.querySelector('.dlg-hg')) { live.ausstehend = { id, bereiche: offen }; aktuell = { ...neu }; return; }
    live.ausstehend = null;
    aktuell = neu;
    if (offen.has('abschluss')) { zeigeListe(); const y = $('#haupt').scrollTop; zeigeEinsatz(aktuell, tab); $('#haupt').scrollTop = y; return; }
    const relevant = [...offen].some((b) => (LIVE_TAB_BEREICHE[tab] || []).includes(b));
    if (!relevant) return;
    if (tab === 'uebersicht') {
        if (offen.has('alarm')) { const y = $('#haupt').scrollTop; zeigeEinsatz(aktuell, tab); $('#haupt').scrollTop = y; return; }
        if ($('#staerke-box')) $('#staerke-box').outerHTML = staerkeHtml(aktuell);
        if ($('#einh-box') && typeof einheitenHtml === 'function') $('#einh-box').outerHTML = einheitenHtml(aktuell);
        if (offen.has('wetter') && $('#wetter-box')) $('#wetter-box').innerHTML = wetterHtml(aktuell);
        return;
    }
    if (tab === 'karte') { if (live.hooks.karte) live.hooks.karte(aktuell); return; }
    const y = $('#haupt').scrollTop;
    zeigeEinsatz(aktuell, tab);
    $('#haupt').scrollTop = y;
}

function liveStatusHtml(id) {
    if (!live.an) return '';
    const s = live.status;
    const quellen = [...((live.quellen.get(id) || new Map()).values())].sort((a, b) => b.zeit - a.zeit);
    const wann = (t) => (t ? `${uhr(t)}:${z2(new Date(t).getSeconds())}` : '–');
    const ipads = quellen.filter((q) => q.art === 'stand');
    const staerke = quellen.find((q) => q.art === 'staerke');
    return `<div class="live-zeile ${s.ok === false ? 'fehler' : (s.ok ? 'ok' : '')}">
        <b>Live-Abgleich</b> ${s.ok === null ? 'verbindet …' : (s.ok ? `ok, zuletzt ${wann(s.zeit)} Uhr` : esc(s.text))}
        ${(() => { const l = liveLogLesen().filter((x) => x.id === id || (x.art === 'fehler' && !x.id)).slice(0, 4); return l.length ? `<div class="mt">${liveLogHtml(l)}</div>` : ''; })()}
        <div class="klein-text">${ipads.length ? `Mit ${ipads.map((q) => `${esc(q.von)} (${wann(q.zeit)})`).join(', ')}` : 'Noch keine Daten von anderen iPads zu diesem Einsatz.'}${staerke ? ` · Stärkemeldung vom Adapter ${wann(staerke.zeit)}` : ''}</div></div>`;
}

/** Übersicht: nur ein grünes oder rotes Feld (Einzelheiten stehen in der Einrichtung) */
function liveAmpelHtml() {
    const s = live.status;
    const farbe = s.ok === false ? 'rot' : (s.ok ? 'gruen' : 'grau');
    const text = s.ok === false ? 'Live-Abgleich gestört' : (s.ok ? 'Live-Abgleich läuft' : 'Live-Abgleich verbindet …');
    return `<div class="live-ampel ${farbe}" title="${esc(s.ok === false ? s.text : '')}">${text}</div>`;
}

function liveZeigeStatus() {
    const b = $('#live-box');
    if (b) b.innerHTML = liveAmpelHtml();
    const l = $('#l-log');
    if (l) l.innerHTML = liveLogHtml(liveLogLesen().slice(0, 30));
    const st = $('#l-status');
    if (st && live.an && live.status.zeit) st.textContent = live.status.ok === false ? live.status.text : `Eingeschaltet. Zuletzt abgeglichen ${uhr(live.status.zeit)}:${z2(new Date(live.status.zeit).getSeconds())} Uhr.`;
}

/** Verbindungstest für die Einrichtung: schreiben, auflisten, lesen, löschen */
async function liveTest(cfg) {
    const schritte = [];
    const merke = (t) => { schritte.push(t); };
    live.schluessel = null;
    await liveSchluessel(cfg);
    const key = `v1/test/${live.geraet || 'test'}.bin`;
    const inhalt = { v: 1, art: 'test', ts: Date.now() };
    const daten = await liveVerpacke(inhalt, key);
    await s3Pruefe(await s3Anfrage(cfg, 'PUT', key, { body: daten, typ: 'application/octet-stream' })); merke('Schreiben ok');
    const liste = await s3Liste(cfg, 'v1/test/');
    if (!liste.some((x) => x.key === key)) throw new LiveFehler('Liste', 0, 'Datei erscheint nicht in der Liste');
    merke('Auflisten ok');
    const r = await s3Pruefe(await s3Anfrage(cfg, 'GET', key));
    const zurueck = await liveEntpacke(new Uint8Array(await r.arrayBuffer()), key);
    if (zurueck.ts !== inhalt.ts) throw new LiveFehler('Inhalt', 0, 'Gelesener Inhalt stimmt nicht');
    merke('Lesen und Entschlüsseln ok');
    await s3Pruefe(await s3Anfrage(cfg, 'DELETE', key)); merke('Löschen ok');
    await liveKennungPruefen(cfg); merke('Einsatz-Passwort passt');
    return schritte;
}

// Berührungen merken (laufende Striche nicht unterbrechen)
if (typeof document !== 'undefined') document.addEventListener('pointerdown', () => { live.beruehrt = true; }, true);
const liveLos = () => { live.beruehrt = false; if (live.ausstehend) setTimeout(() => live.ausstehend && liveAnzeigen(live.ausstehend.id, null), 400); };
if (typeof document !== 'undefined') document.addEventListener('pointerup', liveLos, true);
if (typeof document !== 'undefined') document.addEventListener('pointercancel', liveLos, true);
if (typeof document !== 'undefined') document.addEventListener('focusout', () => { if (live.ausstehend) setTimeout(() => live.ausstehend && liveAnzeigen(live.ausstehend.id, null), 600); });
if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { if (!document.hidden && live.an) liveTakt(200); });
