/* FF Reken Einsatz – Web-App fürs iPad. Alle Daten bleiben auf dem Gerät. */
'use strict';

const APP_VERSION = '1.32.2';
const REKEN = [51.8297, 7.0497];
const FARBEN = ['#d32f2f', '#1565c0', '#2e7d32', '#111111', '#f9a825'];
// Schnellmeldungen: ein Tipp = Eintrag mit Uhrzeit; frage = kurze Rückfrage, die an den Text angehängt wird
const SCHNELLMELDUNGEN = [
    { t: 'Lage erkundet' }, { t: 'Menschenrettung eingeleitet' }, { t: 'Person(en) gerettet' }, { t: 'Wasserversorgung sichergestellt' },
    { t: 'Angriffstrupp vor' }, { t: 'Wohnungstür gewaltsam geöffnet' }, { t: 'Wohnungstür mittels Ziehfix geöffnet' }, { t: 'Lüftungsmaßnahmen eingeleitet' },
    { t: 'Feuer unter Kontrolle' }, { t: 'Feuer aus' }, { t: 'Nachforderung', frage: 'Was wird nachgefordert?' }, { t: 'Bereitstellungsraum', frage: 'Wo ist der Bereitstellungsraum?' },
    { t: 'Einsatzstelle übergeben', frage: 'An wen übergeben (z. B. Polizei)?' }, { t: 'Einsatzende / Rückfahrt' },
];
const SCHNELL = ['Lagemeldung', 'Nachforderung', 'Menschenrettung', 'Feuer unter Kontrolle', 'Feuer aus', 'Einsatzstelle übergeben'];
const LISTE_KNOPF = '<span class="schmal">‹ Liste</span><span class="breit">☰ Einsätze</span>';
const KARTEN_TEXTE = ['EL', 'BR', 'Hydrant', 'Wasserentnahme', 'Gefahr', 'Absperrung', 'Sammelplatz', 'Patientenablage', 'Atemschutz'];
// Eigene Fahrzeuge: stehen im Werkzeug Text der Karte immer zur Auswahl, auch ohne AAO
const EIGENE_FAHRZEUGE = ['HLF', 'TLF4000', 'TM32', 'ELW', 'LF20', 'MTF', 'GW-L'];
/** Fahrzeuge für die Textauswahl: AAO, Kräfte im Einsatz, dann die eigenen (ohne doppelte wie TM/TM32 oder GWL-2/GW-L) */
function kartenFahrzeuge(e) {
    const norm = (t) => String(t || '').toUpperCase().replace(/\(.*?\)/g, '').replace(/[^A-Z0-9ÄÖÜ]/g, '');
    const gleich = (a, b) => { if (!a || !b) return false; if (a === b) return true; const [k, l] = a.length < b.length ? [a, b] : [b, a]; return l.startsWith(k) && /[0-9]/.test(l.charAt(k.length)); };
    const aus = [];
    for (const f of [...aaoListe(((e && e.alarm) || {}).aao), ...((e && e.kraefte) || []).map((k) => k && k.name), ...EIGENE_FAHRZEUGE]) {
        const t = String(f || '').trim().slice(0, 30);
        if (t && !aus.some((x) => gleich(norm(x), norm(t)))) aus.push(t);
    }
    return aus;
}

// ---------- Hilfen ----------
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (t) => String(t === undefined || t === null ? '' : t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const z2 = (n) => String(n).padStart(2, '0');
const uhr = (ms) => { const d = new Date(ms); return `${z2(d.getHours())}:${z2(d.getMinutes())}`; };
const datum = (ms) => { const d = new Date(ms); return `${z2(d.getDate())}.${z2(d.getMonth() + 1)}.${d.getFullYear()}`; };
const neueId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** Telefonnummern anklickbar machen (Text wird vorher maskiert) */
function mitTelefon(t) {
    return esc(t).replace(/(\+?\d[\d \/\-]{4,}\d)/g, (m) => {
        const nr = m.replace(/[^\d+]/g, '');
        return nr.length >= 6 ? `<a href="tel:${nr}">${m}</a>` : m;
    });
}

/** "Löschwasserversorgung: A | Löschwasserversorgung: B" -> ["A", "B"] */
function teile(text, praefix) {
    if (!text) return [];
    return String(text).split(' | ').map((t) => (praefix ? t.replace(praefix, '') : t).trim()).filter((t) => t);
}

function aaoListe(aao) {
    if (!aao || /^Keine AAO vorhanden/i.test(aao)) return [];
    return aao.split(',').map((x) => x.trim()).filter((x) => x);
}

function toast(text) {
    const t = $('#toast');
    t.textContent = text;
    t.classList.add('sichtbar');
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => t.classList.remove('sichtbar'), 2600);
}

const istApp = () => window.navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;

function schluesselBytes(b64u) {
    const s = b64u.trim().replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(s + '='.repeat((4 - (s.length % 4)) % 4));
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

// ---------- Zustand ----------
let einsaetze = [];
let aktuell = null; // aktueller Einsatz
let karte = null;   // Leaflet-Karte
const speicherTimer = {};

async function ladeListe() {
    const zeitpunkt = (e) => Math.max(e.angelegt || 0, e.letzterAlarm || 0);
    einsaetze = (await DB.alle()).sort((a, b) => zeitpunkt(b) - zeitpunkt(a));
    zeigeListe();
}

function zeigeListe() {
    const el = $('#liste');
    if (einsaetze.length === 0) {
        el.innerHTML = '<div class="leer">Noch keine Einsätze.<br>Neue Einsätze kommen automatisch per Mitteilung.</div>';
        return;
    }
    const aktivId = aktuell && aktuell.id;
    const eintrag = (e) => {
        const a = e.alarm || {};
        const zuletzt = Math.max(e.angelegt || 0, e.letzterAlarm || 0);
        const frisch = Date.now() - zuletzt < 2 * 60 * 60 * 1000 && !e.abgeschlossen;
        const aktualisiert = e.letzterAlarm && e.letzterAlarm - e.angelegt > 60 * 1000 ? ` · neu alarmiert ${datum(e.letzterAlarm) === datum(e.angelegt) ? '' : `${datum(e.letzterAlarm)} `}${uhr(e.letzterAlarm)} Uhr` : '';
        return `<a class="eintrag${e.id === aktivId ? ' aktiv' : ''}" href="#/e/${encodeURIComponent(e.id)}/uebersicht">
            <div class="sw">${esc(a.sw || 'Ohne Stichwort')}
                ${e.test ? '<span class="marke test">Test</span>' : ''}
                ${e.abgeschlossen ? '<span class="marke ab">Abgeschlossen</span>' : (frisch ? '<span class="marke neu">Aktuell</span>' : '')}</div>
            <div class="zeit">${datum(e.angelegt)} · ${uhr(e.angelegt)} Uhr${aktualisiert}${e.quelle === 'manuell' ? ' · von Hand' : ''}</div>
            <div class="ort">${esc(a.so || a.obj || a.adr || '')}</div>
        </a>`;
    };
    const offen = einsaetze.filter((e) => !e.abgeschlossen);
    const archiv = einsaetze.filter((e) => e.abgeschlossen);
    let archivAuf = false;
    try { archivAuf = localStorage.getItem('ffrArchivAuf') === '1'; } catch (err) { /* egal */ }
    if (aktivId && archiv.some((e) => e.id === aktivId)) archivAuf = true;
    el.innerHTML = (offen.length ? offen.map(eintrag).join('') : '<div class="leer klein">Keine offenen Einsätze.</div>')
        + (archiv.length ? `<button type="button" class="archiv-kopf" id="archiv-kopf" aria-expanded="${archivAuf}">${archivAuf ? '▾' : '▸'} Archiv (${archiv.length})</button>
            <div class="archiv"${archivAuf ? '' : ' hidden'}>${archiv.map(eintrag).join('')}</div>` : '');
    const k = $('#archiv-kopf');
    if (k) k.onclick = () => {
        const auf = k.getAttribute('aria-expanded') !== 'true';
        try { localStorage.setItem('ffrArchivAuf', auf ? '1' : '0'); } catch (err) { /* egal */ }
        zeigeListe();
    };
}

// ---------- Speichern (immer frischen Stand lesen, nur das geänderte Feld schreiben) ----------
// auto = true: Änderung ohne eigenes Zutun (Wetter, aufgeklappte Abschnitte, Kräfte aus der AAO, Abschließen).
// Alles andere zählt als Bearbeitung auf diesem iPad: so bearbeitete Einsätze werden archiviert statt gelöscht.
function aendere(fn, sofort, auto) {
    if (!aktuell) return Promise.resolve();
    const id = aktuell.id;
    if (fn.auto) auto = true;
    const fnB = (d) => { const r = fn(d); if (r && !auto) r.bearbeitet = Date.now(); return r; };
    const los = async () => {
        const neu = await DB.aendere(id, fnB);
        if (neu && aktuell && aktuell.id === id) {
            aktuell = neu;
            const i = einsaetze.findIndex((x) => x.id === id);
            if (i >= 0) einsaetze[i] = neu;
        }
        if (neu) liveAnstossen();
        return neu;
    };
    if (sofort) return los();
    // gleiche Änderung kurz sammeln (Tippen)
    const key = fn.key || 'x';
    clearTimeout(speicherTimer[key]);
    return new Promise((res) => { speicherTimer[key] = setTimeout(() => res(los()), 400); });
}

// ---------- Navigation ----------
async function route() {
    const h = decodeURIComponent(location.hash.replace(/^#\/?/, ''));
    const teileH = h.split('/');
    if (karte) { karte.remove(); karte = null; }
    gibFotoUrlsFrei();
    if (teileH[0] !== 'einrichtung') einrichtungOffenBis = 0;
    if (teileH[0] === 'e' && teileH[1]) {
        const e = await DB.hole(teileH[1]);
        if (!e) { location.hash = '#/'; return; }
        aktuell = e;
        document.body.classList.add('detail');
        zeigeEinsatz(e, teileH[2] || 'uebersicht');
    } else if (teileH[0] === 'einrichtung') {
        aktuell = null;
        if (!(await einrichtungFreigeben())) { location.hash = '#/'; return; }
        document.body.classList.add('detail');
        await zeigeEinrichtung();
    } else if (teileH[0] === 'status' && ST.an) {
        aktuell = null;
        document.body.classList.add('detail');
        $('#haupt').innerHTML = `<div class="kopf"><div class="zeile"><a class="knopf zweit klein zurueck" href="#/">${LISTE_KNOPF}</a><div class="titel"><h1>Fahrzeugstatus</h1></div></div></div><div class="inhalt" id="inhalt"></div>`;
        await statusSeite($('#inhalt'));
    } else if (teileH[0] === 'neu') {
        aktuell = null;
        document.body.classList.add('detail');
        zeigeNeu();
    } else {
        aktuell = null;
        document.body.classList.remove('detail');
        if (ST.an) {
            // Fahrzeugstatus eingeschaltet: Startseite zeigt das eigene Fahrzeug und alle anderen
            $('#haupt').innerHTML = `<div class="kopf"><div class="zeile"><div class="titel"><h1>Fahrzeugstatus</h1></div></div></div>
                <div class="inhalt"><p class="klein-text">${einsaetze.length ? 'Für einen Einsatz links den Einsatz antippen.' : 'Noch keine Einsätze vorhanden.'}</p><div id="inhalt"></div></div>`;
            await statusSeite($('#inhalt'));
        } else $('#haupt').innerHTML = einsaetze.length
            ? '<div class="leerseite"><div><h2>Einsatz auswählen</h2><p>Links einen Einsatz antippen.</p></div></div>'
            : `<div class="leerseite"><div><h2>Willkommen</h2><p>Noch keine Einsätze vorhanden.</p>
               <p><a class="knopf" href="#/einrichtung">Einrichtung öffnen</a></p></div></div>`;
    }
    zeigeListe();
    bildschirmAn();
}

function kopf(e, tab) {
    const a = e.alarm || {};
    const reiter = [['uebersicht', 'Übersicht'], ...(ST.an ? [['status', 'Status']] : []), ['karte', 'Karte'], ['ablauf', 'Ablauf'], ['blatt', 'Arbeitsblatt'], ['rea', 'Reanimation'], ['vu', 'VU'], ['fotos', 'Fotos'], ['as', 'Atemschutz'], ['funk', 'Funk'], ['prot', 'Protokoll'], ['mehr', 'Export']];
    if (tab === 'fotos') fotoNeuWeg(e.id);
    const fotoNeu = tab !== 'fotos' && fotoNeuDa(e.id);
    return `<div class="kopf">
        <div class="zeile">
            <a class="knopf zweit klein zurueck" href="#/">${LISTE_KNOPF}</a>
            <div class="titel">
                <h1>${esc(a.sw || 'Ohne Stichwort')} ${e.test ? '<span class="marke test">Test</span>' : ''}</h1>
                <div class="unter">${datum(e.angelegt)} · ${uhr(e.angelegt)} Uhr${a.enr ? ` · ENR ${esc(a.enr)}` : ''}${e.abgeschlossen ? ' · abgeschlossen' : ''}</div>
            </div>
        </div>
        <nav class="reiter">${reiter.map(([k, l]) => `<a href="#/e/${encodeURIComponent(e.id)}/${k}" class="${k === tab ? 'aktiv' : ''}${(k === 'rea' && /reanimation|rea\b/i.test(a.sw || '')) || (k === 'vu' && /\bvu\b|verkehrsunfall|eingekl/i.test(a.sw || '')) || (k === 'as' && truppsAktiv(e)) ? ' hervor' : ''}${k === 'fotos' && fotoNeu ? ' blinkt' : ''}">${l}</a>`).join('')}</nav>
    </div>`;
}

const truppsAktiv = (e) => ((e.atemschutz && e.atemschutz.trupps) || []).some((t) => t.start && !t.ende);

function zeigeEinsatz(e, tab) {
    const haupt = $('#haupt');
    const inhalte = { uebersicht, status: statusTab, karte: karteTab, ablauf, as: asTab, funk: funkTab, blatt: blattTab, vu: vuTab, rea: reaTab, prot: protTab, fotos: fotosTab, mehr };
    const f = inhalte[tab] || uebersicht;
    haupt.innerHTML = kopf(e, tab) + '<div class="inhalt" id="inhalt"></div>';
    haupt.scrollTop = 0;
    f(e, $('#inhalt'));
    if (typeof liveQuittungGeoeffnet === 'function') liveQuittungGeoeffnet(e.id).catch(() => {});
}

// ---------- Übersicht ----------
function box(titel, html, klasse = '') {
    return html ? `<section class="karte-box ${klasse}"><h3>${esc(titel)}</h3>${html}</section>` : '';
}
function punkte(liste, telefon) {
    if (liste.length === 0) return '';
    if (liste.length === 1) return `<div class="wert">${telefon ? mitTelefon(liste[0]) : esc(liste[0])}</div>`;
    return `<ul class="liste-punkte">${liste.map((x) => `<li class="wert">${telefon ? mitTelefon(x) : esc(x)}</li>`).join('')}</ul>`;
}

/** Stichwort ist ein Gefahrgut-Einsatz (GSG …) – nur wenn in der Einrichtung eingeschaltet */
const istGsg = (a) => !!appStart.ggStichwort && /\bGSG/i.test(String(a.sw || ''));
function ggKachelHtml(a) {
    const stoffe = a.gg ? teile(a.gg, /^Gefahrstoff:\s*/) : [];
    if (!stoffe.length && !istGsg(a)) return '';
    return `<section class="karte-box gg-kachel"><h3>Gefahrgut${istGsg(a) ? ` – ${esc(a.sw)}` : ''}</h3>
        <div class="warnung">${stoffe.length ? stoffe.map(esc).join('<br>') : 'Gefahrgut-Einsatz – Stoff laut Alarm noch unbekannt (UN-Nummer im Arbeitsblatt unter Gefahrgut eintragen).'}</div>
        <div class="reihe mt"><button type="button" class="knopf" data-gg-app>Gefahrgut-App öffnen</button></div></section>`;
}

// ---------- Unwetterwarnungen des DWD (über Bright Sky), in der Einrichtung einschaltbar ----------
const DWD_REKEN = { lat: 51.828, lon: 7.04 };
const dwdCache = new Map(); // Ort → { zeit, warnungen }
async function dwdWarnungen(lat, lon) {
    const key = `${lat.toFixed(2)},${lon.toFixed(2)}`;
    const c = dwdCache.get(key);
    if (c && Date.now() - c.zeit < 10 * 60 * 1000) return c.warnungen;
    const r = await fetch(`https://api.brightsky.dev/alerts?lat=${lat.toFixed(4)}&lon=${lon.toFixed(4)}`, { cache: 'no-store' });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const j = await r.json();
    const jetzt = Date.now();
    const warnungen = (Array.isArray(j.alerts) ? j.alerts : [])
        .filter((w) => w && (!w.expires || Date.parse(w.expires) > jetzt))
        .map((w) => ({ titel: String(w.headline_de || w.event_de || w.headline_en || 'Warnung').slice(0, 200), text: String(w.description_de || '').slice(0, 600), stufe: String(w.severity || '').toLowerCase(), von: Date.parse(w.onset || w.effective || '') || 0, bis: Date.parse(w.expires || '') || 0 }));
    dwdCache.set(key, { zeit: jetzt, warnungen });
    return warnungen;
}
function dwdHtml(warnungen) {
    if (!warnungen.length) return '';
    const farbe = { minor: 'gelb', moderate: 'orange', severe: 'rot', extreme: 'violett' };
    const zeit = (t) => (t ? `${datum(t)} ${uhr(t)}` : '');
    return `<section class="karte-box dwd">
        <h3>Unwetterwarnung</h3>
        ${warnungen.map((w) => `<div class="dwd-w dwd-${farbe[w.stufe] || 'gelb'}"><b>${esc(w.titel)}</b>${w.von || w.bis ? `<div class="klein-text">${w.von ? `ab ${esc(zeit(w.von))}` : ''}${w.bis ? ` bis ${esc(zeit(w.bis))}` : ''}</div>` : ''}${w.text ? `<div>${esc(w.text)}</div>` : ''}</div>`).join('')}
        <div class="klein-text mt">Quelle: Daten des Deutschen Wetterdienstes über Bright Sky, ohne Gewähr. Verbindlich sind die Warnungen auf dwd.de bzw. in der WarnWetter-App.</div></section>`;
}
async function zeigeDwd(e) {
    if (!(await DB.einst('dwdAn'))) return;
    const a = e.alarm || {};
    const lat = parseFloat(a.lat), lon = parseFloat(a.lon);
    const ort = Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : DWD_REKEN;
    try {
        const w = await dwdWarnungen(ort.lat, ort.lon);
        const x = $('#dwd-box');
        if (x) x.innerHTML = dwdHtml(w);
    } catch (err) { /* ohne Netz: keine Anzeige */ }
}

function uebersicht(e, el) {
    const a = e.alarm || {};
    const aao = aaoListe(a.aao);
    const ohneAao = a.aao && /^Keine AAO vorhanden/i.test(a.aao);
    const objekt = [a.tobj, a.obj].filter((x) => x).join(' im ');
    const lat = parseFloat(a.lat), lon = parseFloat(a.lon);
    const nav = Number.isFinite(lat) && Number.isFinite(lon)
        ? `<div class="reihe mt"><a class="knopf klein" href="https://maps.apple.com/?daddr=${lat},${lon}&dirflg=d">Navigation starten</a>
           <a class="knopf klein zweit" href="#/e/${encodeURIComponent(e.id)}/karte">Karte</a>
           <button class="knopf klein zweit" data-hydranten>Hydranten (Field Maps)</button></div>` : '';
    el.innerHTML = `
        ${a.gk ? '<div class="info mt" style="margin:0 0 12px">Einige lange Texte wurden für die Übertragung gekürzt (mit … markiert).</div>' : ''}
        ${e.test ? '<div class="info" style="margin:0 0 12px">Test-Einsatz – kein echter Alarm.</div>' : ''}
        <div id="dwd-box"></div>
        <div class="raster">
            ${ST.an && ST.fz ? '<div class="voll" id="status-box"></div>' : ''}
            <section class="karte-box voll">
                <h3>Ausrückefolge (AAO)</h3>
                ${aao.length ? `<div class="aao">${aao.map((x) => `<span>${esc(x)}</span>`).join('')}</div>` : ''}
                ${ohneAao ? `<div class="warnung">${esc(a.aao)}</div>` : ''}
                ${!a.aao ? '<div class="klein-text">Keine Angabe</div>' : ''}
            </section>
            ${staerkeHtml(e)}
            <section class="karte-box">
                <h3>Einsatzort</h3>
                ${a.so ? `<div class="wert gross">${esc(a.so)}</div>` : (objekt ? `<div class="wert gross">${esc(objekt)}</div>` : '')}
                ${a.so && objekt && objekt !== a.so ? `<div class="wert">${esc(objekt)}</div>` : ''}
                <div class="wert">${esc(a.adr || 'Keine Adresse')}</div>
                ${a.ot ? `<div class="klein-text">Ortsteil ${esc(a.ot)}</div>` : ''}
                ${nav}
            </section>
            ${box('Alarmtext', a.txt ? `<div class="wert">${esc(a.txt)}</div>` : '')}
            ${box('Sonderobjekt', [a.soap ? `<div class="wert">${mitTelefon(a.soap)}</div>` : '', a.bma ? `<div class="wert gross">${esc(a.bma)}</div><div class="reihe mt"><button type="button" class="knopf klein" data-bma-app>BMA-App öffnen</button></div>` : ''].join(''))}
            ${box('Löschwasser', punkte(teile(a.lw, /^Löschwasserversorgung:\s*/)) + (a.lwap ? `<div class="mt">${punkte(teile(a.lwap), true)}</div>` : ''))}
            ${box('Anfahrt', punkte(teile(a.anf, /^Anfahrtsweg:\s*/)))}
            ${box('Bereitstellungsraum', punkte(teile(a.br, /^Bereitstellungsraum:\s*/)))}
            ${box('Hinweise / Sperrungen', punkte(teile(a.hw, /^Hinweis:\s*/)))}
            ${ggKachelHtml(a)}
            ${box('Alarmierte Einheiten', a.einh ? `<div class="wert">${esc(a.einh)}</div>` : '')}
            <section class="karte-box" id="wetter-box">${wetterHtml(e)}</section>
            ${live.an ? `<div class="voll" id="live-box">${liveAmpelHtml()}</div>` : ''}
        </div>
        <div class="kamera-platz"></div>
        <label class="kamera-knopf" aria-label="Foto aufnehmen" title="Foto aufnehmen">
            <svg viewBox="0 0 24 24" width="30" height="30" aria-hidden="true"><path fill="currentColor" d="M9 3 7.2 5H4a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-3.2L15 3H9zm3 5a5 5 0 1 1 0 10 5 5 0 0 1 0-10zm0 2a3 3 0 1 0 0 6 3 3 0 0 0 0-6z"/></svg>
            <input type="file" id="u-kamera" accept="image/*" capture="environment" hidden></label>`;
    $('#u-kamera').onchange = (ev) => { const d = [...ev.target.files]; ev.target.value = ''; fotosAufnehmen(d); };
    wetterVerhalten(e);
    const hy = $('[data-hydranten]', el);
    if (hy) hy.onclick = () => oeffneHydranten(lat, lon);
    const bm = $('[data-bma-app]', el);
    if (bm) bm.onclick = () => oeffneBma(a.bma);
    zeigeDwd(e);
    statusNeu();
    const gg = $('[data-gg-app]', el);
    if (gg) gg.onclick = () => oeffneGefahrgut(e);
}

// ---------- Stärkemeldung (Rückmeldungen aus GroupAlarm, vom Adapter) ----------
function staerkeDaten(e) {
    if (e.staerke && e.staerke.ts) return { ...e.staerke, quelle: 'live' };
    const a = e.alarm || {};
    const m = String(a.rm || '').match(/Komme:\s*(\d+)\s*\|\s*Komme nicht:\s*(\d+)\s*\|\s*Offen:\s*(\d+)/i);
    if (m) return { ja: Number(m[1]), nein: Number(m[2]), offen: Number(m[3]), ts: a.ts || 0, quelle: 'alarm' };
    return null;
}
function staerkeText(e) {
    const s = staerkeDaten(e);
    if (!s) return (e.alarm || {}).rm || '';
    return `Komme: ${s.ja} | Komme nicht: ${s.nein} | Offen: ${s.offen} (Stand ${uhr(s.ts)} Uhr)`;
}
function staerkeHtml(e) {
    const s = staerkeDaten(e);
    const roh = (e.alarm || {}).rm;
    let inhalt;
    if (s) {
        inhalt = `<div class="staerke">
            <div class="ja"><b>${s.ja}</b><small>Komme</small></div>
            <div class="nein"><b>${s.nein}</b><small>Komme nicht</small></div>
            <div class="offen"><b>${s.offen}</b><small>Offen</small></div></div>
            <div class="klein-text mt">${s.quelle === 'live'
        ? `Stand ${uhr(s.ts)} Uhr, wird laufend vom Adapter aktualisiert${s.test ? ' (Testwerte)' : ''}.`
        : `Stand beim Versand des Alarms${s.ts ? ` (${uhr(s.ts)} Uhr)` : ''}.${live.an ? '' : ' Laufend aktuell mit dem Live-Abgleich (Einrichtung).'}`}</div>`;
    } else if (roh) {
        inhalt = `<div class="wert">${esc(roh)}</div>`;
    } else {
        inhalt = '<div class="klein-text">Keine Rückmeldungen übermittelt. Dafür muss im Adapter die Sekundärverbindung eingeschaltet sein.</div>';
    }
    return `<section class="karte-box voll" id="staerke-box"><h3>Stärkemeldung (Rückmeldungen GroupAlarm)</h3>${inhalt}</section>`;
}

// ---------- Wetter an der Einsatzstelle (Open-Meteo, frei, ohne Schlüssel) ----------
function einsatzOrt(e) {
    const a = e.alarm || {};
    const lat = parseFloat(a.lat), lon = parseFloat(a.lon);
    return Number.isFinite(lat) && Number.isFinite(lon) ? [lat, lon] : null;
}
const zahlDe = (n, st = 0) => (Number.isFinite(n) ? n.toFixed(st).replace('.', ',') : '');

function wetterHtml(e) {
    const w = e.wetter;
    const ort = einsatzOrt(e);
    const knopf = ort ? `<button class="knopf klein zweit" id="wetter-holen">${w ? 'Aktualisieren' : 'Wetter abrufen'}</button>` : '';
    if (!w) {
        return `<h3>Wetter an der Einsatzstelle</h3>
            <div class="klein-text">${ort ? 'Noch nicht abgerufen. Braucht Internet.' : 'Keine Koordinaten im Alarm – kein Abruf möglich.'}</div>
            <div class="reihe mt">${knopf}</div>`;
    }
    const schwach = w.wind < 5;
    return `<h3>Wetter an der Einsatzstelle</h3>
        <div class="wetter">
            <div><b>${esc(richtung16(w.windAus))}</b><small>Wind aus (${Math.round(w.windAus)}°)</small></div>
            <div><b>${zahlDe(w.wind)} km/h</b><small>${beaufort(w.wind)} Bft${Number.isFinite(w.boeen) ? `, Böen ${zahlDe(w.boeen)}` : ''}</small></div>
            <div><b>${zahlDe(w.temp, 1)} °C</b><small>Temperatur</small></div>
            <div><b>${zahlDe(w.niederschlag, 1)} l/m²</b><small>Niederschlag</small></div>
            <div><b>${Number.isFinite(w.bewoelkung) ? `${Math.round(w.bewoelkung / 12.5)}/8` : '–'}</b><small>Bewölkung</small></div>
            <div><b>${zahlDe(w.druck)}</b><small>Luftdruck mbar</small></div>
        </div>
        ${schwach ? '<div class="warnung mt">Schwacher Wind: Richtung unzuverlässig, Ausbreitung in alle Richtungen möglich.</div>' : ''}
        <div class="klein-text mt">Stand ${uhr(w.abgerufen)} Uhr, Modellwerte von Open-Meteo – vor Ort prüfen (Windsack, Rauch).</div>
        <div class="reihe mt">${knopf}<button class="knopf klein zweit" id="wetter-blatt">Ins Arbeitsblatt übernehmen</button></div>`;
}

/** Felder des Arbeitsblatts (Wetterdaten) aus den abgerufenen Werten */
function wetterFelder(w) {
    const f = {
        w_temp: zahlDe(w.temp, 1), w_kmh: zahlDe(w.wind), w_bft: String(beaufort(w.wind)), w_richtung: richtung8(w.windAus),
        w_druck: zahlDe(w.druck), w_bewoelkung: Number.isFinite(w.bewoelkung) ? String(Math.round(w.bewoelkung / 12.5)) : '', w_niederschlag: zahlDe(w.niederschlag, 1),
        w_dtg: `${uhr(w.abgerufen)} Uhr (${dtg(w.abgerufen)})`,
    };
    return Object.fromEntries(Object.entries(f).filter(([, v]) => v !== '' && v !== undefined));
}

async function holeEinsatzWetter(e) {
    const ort = einsatzOrt(e);
    if (!ort) throw new Error('Keine Koordinaten im Alarm');
    const w = await holeWetter(ort[0], ort[1]);
    await aendere((d) => { d.wetter = w; d.verlauf.push({ zeit: Date.now(), text: `Wetter abgerufen: Wind aus ${richtung16(w.windAus)}, ${zahlDe(w.wind)} km/h, ${zahlDe(w.temp, 1)} °C` }); return d; }, true, true);
    return w;
}

function wetterVerhalten(e) {
    const b = $('#wetter-box');
    if (!b) return;
    b.addEventListener('click', async (ev) => {
        const k = ev.target.closest('button');
        if (!k) return;
        if (k.id === 'wetter-holen') {
            k.disabled = true; k.textContent = 'Wird abgerufen …';
            try { await holeEinsatzWetter(aktuell); toast('Wetter abgerufen'); } catch (err) { alert(`Wetter konnte nicht abgerufen werden: ${err.name === 'AbortError' ? 'keine Antwort (Netz?)' : err.message}`); }
            b.innerHTML = wetterHtml(aktuell);
        }
        if (k.id === 'wetter-blatt') {
            const neu = wetterFelder(aktuell.wetter);
            const alt = aktuell.blatt || {};
            const anders = Object.keys(neu).filter((x) => alt[x] && String(alt[x]).trim() && alt[x] !== neu[x]);
            if (anders.length && !confirm(`${anders.length} Wetterfeld(er) im Arbeitsblatt sind schon ausgefüllt. Überschreiben?`)) return;
            await aendere((d) => { d.blatt = { ...(d.blatt || {}), ...neu }; return d; }, true);
            toast('Wetterdaten ins Arbeitsblatt übernommen');
        }
    });
    // Automatisch abrufen, wenn eingeschaltet und noch nichts da ist
    if (!e.wetter && einsatzOrt(e) && !e.abgeschlossen && navigator.onLine !== false) {
        DB.einst('wetterAuto').then(async (an) => {
            if (!an || !aktuell || aktuell.id !== e.id || aktuell.wetter) return;
            try { await holeEinsatzWetter(e); if ($('#wetter-box')) $('#wetter-box').innerHTML = wetterHtml(aktuell); } catch (err) { /* still */ }
        });
    }
}

// ---------- Karte mit Zeichnen ----------
const KARTEN = {
    osm: { name: 'Straße (OSM)', url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', nativ: 19, cors: true, attr: '© OpenStreetMap-Mitwirkende' },
    basemap: { name: 'Amtlich (basemap.de)', url: 'https://sgx.geodatenzentrum.de/wmts_basemapde/tile/1.0.0/de_basemapde_web_raster_farbe/default/GLOBAL_WEBMERCATOR/{z}/{y}/{x}.png', nativ: 18, attr: '© GeoBasis-DE / BKG (2026) CC BY 4.0' },
    luftbild: { name: 'Luftbild NRW', wms: 'https://www.wms.nrw.de/geobasis/wms_nw_dop', layer: 'nw_dop_rgb', nativ: 20, attr: '© Geobasis NRW (dl-de/zero-2-0)' },
    topo: { name: 'Topografisch', url: 'https://a.tile.opentopomap.org/{z}/{x}/{y}.png', nativ: 17, attr: '© OpenStreetMap-Mitwirkende, SRTM | Darstellung © OpenTopoMap (CC-BY-SA)' },
};

/** Adresse einer Kachel (z/x/y) für die gewählte Karte – auch für WMS (Luftbild) */
function kachelUrl(k, z, x, y) {
    if (k.wms) {
        const R = 20037508.342789244, g = (2 * R) / 2 ** z;
        const x0 = -R + x * g, y1 = R - y * g;
        return `${k.wms}?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=${k.layer}&STYLES=&CRS=EPSG:3857&BBOX=${x0},${y1 - g},${x0 + g},${y1}&WIDTH=256&HEIGHT=256&FORMAT=image/jpeg`;
    }
    return k.url.replace('{z}', z).replace('{x}', x).replace('{y}', y);
}

function kartenEbene(k) {
    const opt = { maxZoom: 20, maxNativeZoom: k.nativ, attribution: k.attr };
    if (k.cors) opt.crossOrigin = true;
    // WMS (Luftbild) über dieselben Kachel-Adressen wie beim Offline-Laden, damit gespeicherte Kacheln gefunden werden
    if (k.wms) {
        const Wms = L.TileLayer.extend({ getTileUrl: (c) => kachelUrl(k, c.z, c.x, c.y) });
        return new Wms('', opt);
    }
    return L.tileLayer(k.url, opt);
}

// ---------- Karten offline (Reken und Umgebung) ----------
// Nur amtliche Karten mit offener Lizenz; OSM und OpenTopoMap erlauben kein Vorab-Laden ganzer Gebiete.
const OFFLINE_GEBIET = { s: 51.745, n: 51.885, w: 6.93, o: 7.21 }; // Gemeinde Reken plus etwa 3 km Rand
const OFFLINE_KARTEN = { basemap: { bis: 17, kb: 15 }, luftbild: { bis: 16, kb: 30 } };
const OFFLINE_CACHE = 'ffr-offline';
const offline = { laeuft: false, abbruch: false, fertig: 0, gesamt: 0, fehler: 0 };
function offlineKacheln(id) {
    const g = OFFLINE_GEBIET, liste = [];
    const tx = (lon, z) => Math.floor(((lon + 180) / 360) * 2 ** z);
    const ty = (lat, z) => { const r = (lat * Math.PI) / 180; return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z); };
    for (let z = 11; z <= OFFLINE_KARTEN[id].bis; z++) {
        for (let x = tx(g.w, z); x <= tx(g.o, z); x++) for (let y = ty(g.n, z); y <= ty(g.s, z); y++) liste.push(kachelUrl(KARTEN[id], z, x, y));
    }
    return liste;
}
function offlineSchaetzung(ids) {
    let n = 0, mb = 0;
    for (const id of ids) { const k = offlineKacheln(id).length; n += k; mb += (k * OFFLINE_KARTEN[id].kb) / 1024; }
    return { n, mb: Math.round(mb) };
}
async function offlineStand() {
    const st = (await DB.einst('offlineKarten')) || {};
    let platz = '';
    try { if (navigator.storage && navigator.storage.estimate) { const e = await navigator.storage.estimate(); platz = `${Math.round((e.usage || 0) / 1048576)} MB von etwa ${Math.round((e.quota || 0) / 1048576)} MB belegt`; } } catch (err) { /* egal */ }
    return { st, platz };
}
function offlineHtml(stand) {
    const { st, platz } = stand;
    const wahl = st.ebenen || ['basemap', 'luftbild'];
    const sch = offlineSchaetzung(wahl);
    const zeile = st.zeit ? `Gespeichert am ${datum(st.zeit)} um ${uhr(st.zeit)} Uhr: ${st.ebenen.map((i) => KARTEN[i].name).join(', ')} (${st.anzahl} Kacheln${st.fehler ? `, ${st.fehler} fehlgeschlagen` : ''}).` : 'Noch keine Karten offline gespeichert.';
    return `<div class="chips">${Object.keys(OFFLINE_KARTEN).map((id) => `<button type="button" class="chip${wahl.includes(id) ? ' an' : ''}" data-off-ebene="${id}">${esc(KARTEN[id].name)}</button>`).join('')}</div>
        <div class="reihe mt">${offline.laeuft ? '<button type="button" class="knopf zweit" id="off-stopp">Abbrechen</button>' : `<button type="button" class="knopf" id="off-laden">${st.zeit ? 'Aktualisieren' : 'Herunterladen'}</button>${st.zeit ? '<button type="button" class="knopf zweit" id="off-weg">Offline-Karten löschen</button>' : ''}`}</div>
        <div id="off-fortschritt"${offline.laeuft ? '' : ' hidden'}><progress max="1" value="0"></progress> <span></span></div>
        <small>${esc(zeile)} Auswahl: etwa ${sch.n} Kacheln, etwa ${sch.mb} MB. Am besten im WLAN laden, dauert je nach Verbindung 10 bis 30 Minuten; die App muss dabei geöffnet bleiben. Abgebrochenes Laden macht beim nächsten Mal dort weiter. ${platz ? esc(platz) + '.' : ''} Straßenkarte (OSM) und Topografisch erlauben kein Vorab-Laden und sind nur so weit offline, wie sie schon einmal angesehen wurden.</small>`;
}
function offlineFortschritt() {
    const f = $('#off-fortschritt');
    if (!f) return;
    f.hidden = !offline.laeuft;
    $('progress', f).max = offline.gesamt || 1;
    $('progress', f).value = offline.fertig;
    $('span', f).textContent = `${offline.fertig} von ${offline.gesamt}${offline.fehler ? ` (${offline.fehler} fehlgeschlagen)` : ''}`;
}
async function offlineLaden(ebenen, nachher) {
    if (offline.laeuft) return;
    Object.assign(offline, { laeuft: true, abbruch: false, fertig: 0, fehler: 0 });
    try { if (navigator.storage && navigator.storage.persist) await navigator.storage.persist(); } catch (err) { /* egal */ }
    const urls = ebenen.flatMap((id) => offlineKacheln(id));
    offline.gesamt = urls.length;
    const c = await caches.open(OFFLINE_CACHE);
    let i = 0;
    const holen = async (u) => {
        try { const r = await fetch(u, { mode: 'cors' }); if (r.ok) return r; } catch (err) { /* Server ohne CORS */ }
        const r = await fetch(u, { mode: 'no-cors' });
        return r.type === 'opaque' || r.ok ? r : null;
    };
    const arbeiter = async () => {
        while (!offline.abbruch && i < urls.length) {
            const u = urls[i++];
            try {
                if (!(await c.match(u))) {
                    const r = await holen(u);
                    if (r) await c.put(u, r); else offline.fehler++;
                }
            } catch (err) { offline.fehler++; }
            offline.fertig++;
            if (offline.fertig % 20 === 0 || offline.fertig === urls.length) offlineFortschritt();
        }
    };
    await Promise.all([arbeiter(), arbeiter(), arbeiter(), arbeiter()]);
    const komplett = !offline.abbruch;
    offline.laeuft = false;
    if (komplett) await DB.setzeEinst('offlineKarten', { zeit: Date.now(), ebenen, anzahl: urls.length - offline.fehler, fehler: offline.fehler });
    toast(komplett ? (offline.fehler ? `Offline-Karten gespeichert, ${offline.fehler} Kacheln fehlgeschlagen – „Aktualisieren“ versucht sie erneut` : 'Offline-Karten gespeichert') : 'Laden abgebrochen – beim nächsten Mal geht es dort weiter');
    if (nachher) nachher();
}

// ---------- Ebenen der Karte: Absperrbereich und Ausbreitungskeule ----------
const RADIEN = [25, 50, 100, 200, 500, 1000];
const KEULE_LAENGEN = [100, 200, 500, 1000, 2000, 5000];
const KEULE_WINKEL = [30, 45, 60, 90];
const FARBE_ABSPERR = '#d32f2f', FARBE_KEULE = '#ef6c00', FARBE_MASS = '#6a1b9a';
const meterText = (m) => (m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(2).replace('.', ',')} km`);

function normEbenen(eb) {
    const x = eb || {};
    return {
        mitte: Array.isArray(x.mitte) ? x.mitte : null,
        absperr: { an: !!(x.absperr && x.absperr.an), radien: (x.absperr && Array.isArray(x.absperr.radien)) ? x.absperr.radien : [50, 100] },
        keule: {
            an: !!(x.keule && x.keule.an),
            quelle: (x.keule && x.keule.quelle) || 'wetter',    // 'wetter' | 'hand' | 'um' (umlaufend)
            windAus: x.keule && Number.isFinite(x.keule.windAus) ? x.keule.windAus : null,
            laenge: (x.keule && x.keule.laenge) || 500,
            winkel: (x.keule && x.keule.winkel) || 60,
        },
    };
}

/** Windrichtung (aus) für die Keule: aus den Wetterdaten oder von Hand. null = unbekannt, 'um' = umlaufend */
function keuleWind(eb, wetter) {
    const k = eb.keule;
    if (k.quelle === 'um') return { aus: 'um', schwach: true, text: 'umlaufender Wind' };
    if (k.quelle === 'hand') return Number.isFinite(k.windAus) ? { aus: k.windAus, schwach: false, text: `Wind aus ${richtung16(k.windAus)} (von Hand)` } : null;
    if (wetter && Number.isFinite(wetter.windAus)) {
        return { aus: wetter.windAus, schwach: wetter.wind < 5, text: `Wind aus ${richtung16(wetter.windAus)} (${Math.round(wetter.windAus)}°), ${zahlDe(wetter.wind)} km/h – Wetter ${uhr(wetter.abgerufen)} Uhr` };
    }
    return null;
}

/** Formen der eingeschalteten Ebenen – für die Karte und für die Skizze im PDF gleich */
function ebenenFormen(eb, mitte, wetter) {
    const f = [];
    if (!mitte) return f;
    if (eb.absperr.an) {
        for (const r of [...eb.absperr.radien].sort((a, b) => b - a)) f.push({ typ: 'kreis', mitte, r, farbe: FARBE_ABSPERR, text: meterText(r), textP: geoZiel(mitte, 0, r), p: geoKreis(mitte, r) });
    }
    if (eb.keule.an) {
        const w = keuleWind(eb, wetter);
        if (w) {
            const L0 = eb.keule.laenge;
            if (w.aus !== 'um') {
                const k = geoKeule(mitte, w.aus, L0, eb.keule.winkel);
                f.push({ typ: 'flaeche', p: k.polygon, farbe: FARBE_KEULE, text: `Ausbreitung ${meterText(L0)}`, textP: geoZiel(mitte, k.zug, L0 * 1.06) });
            }
            // Bei schwachem oder umlaufendem Wind kann sich der Stoff in alle Richtungen ausbreiten
            if (w.schwach) f.push({ typ: 'kreis', mitte, r: L0, farbe: FARBE_KEULE, gestrichelt: true, text: `rundum ${meterText(L0)}`, textP: geoZiel(mitte, 180, L0), p: geoKreis(mitte, L0) });
        }
    }
    return f;
}

// ---------- Pumpenrechner: Wasserförderung über lange Wegstrecke ----------
function pumpenDialog(laengeStart) {
    const alt = $('#pumpen-dlg');
    if (alt) alt.remove();
    const d = document.createElement('div');
    d.id = 'pumpen-dlg';
    d.className = 'dlg-hg';
    d.innerHTML = `<div class="dlg" role="dialog" aria-label="Pumpenrechner">
        <div class="dlg-kopf"><h2>Wasserförderung lange Wegstrecke</h2><button class="knopf zweit klein" data-zu>Schließen</button></div>
        <div class="formular">
            <label class="feld"><span>Förderstrecke (m)</span><input id="p-laenge" inputmode="decimal" value="${laengeStart ? Math.round(laengeStart) : ''}" placeholder="z. B. 1200"></label>
            <label class="feld"><span>Höhenunterschied (m), + bergauf / – bergab</span><input id="p-hoehe" inputmode="decimal" value="0"></label>
            <div class="feld ganz"><span>Förderstrom gesamt (l/min)</span><div class="chips">${[400, 800, 1200, 1600, 2400].map((v) => `<button type="button" class="chip${v === 800 ? ' an' : ''}" data-strom="${v}">${v}</button>`).join('')}<input id="p-strom" inputmode="decimal" value="800" style="width:90px"></div></div>
            <div class="feld"><span>B-Leitungen parallel</span><div class="chips">${[1, 2, 3].map((v) => `<button type="button" class="chip${v === 1 ? ' an' : ''}" data-leitungen="${v}">${v}</button>`).join('')}</div></div>
            <label class="feld"><span>Pumpenausgangsdruck (bar)</span><input id="p-aus" inputmode="decimal" value="10"></label>
            <label class="feld"><span>Mindest-Eingangsdruck nächste Pumpe (bar)</span><input id="p-ein" inputmode="decimal" value="1,5"></label>
        </div>
        <div id="p-ergebnis" class="mt"></div>
        <p class="klein-text">Faustwerte: Reibungsverlust B-Schlauch 1,1 bar je 100 m bei 800 l/min (steigt mit dem Quadrat des Förderstroms), Höhe 1 bar je 10 m, höchstens 1200 l/min je B-Leitung, Reserve eine Pumpe je vier Pumpen und ein B-Schlauch je 100 m. Ersetzt nicht die Beurteilung vor Ort – Eingangsdrücke an den Pumpen beobachten.</p>
        <div class="reihe"><button class="knopf" id="p-notiz">In Notizen übernehmen</button></div>
    </div>`;
    document.body.appendChild(d);
    let leitungen = 1, letztes = null;
    const zahl = (id) => parseFloat(String($(id, d).value).replace(',', '.'));
    const rechne = () => {
        const r = foerderung({ laenge: zahl('#p-laenge'), hoehe: zahl('#p-hoehe') || 0, strom: zahl('#p-strom'), leitungen, ausgang: zahl('#p-aus'), eingang: zahl('#p-ein') });
        letztes = r;
        const z = $('#p-ergebnis', d);
        if (!r.ok) { z.innerHTML = `<div class="warnung">${r.warnungen.map(esc).join('<br>')}</div>`; return; }
        if (!r.laenge) { z.innerHTML = '<div class="klein-text">Förderstrecke eingeben (oder auf der Karte messen).</div>'; return; }
        z.innerHTML = `<div class="wetter">
                <div><b>${Number.isFinite(r.abstand) ? `${r.abstand} m` : '–'}</b><small>max. Abstand der Pumpen</small></div>
                <div><b>${r.pumpen}</b><small>Pumpen gesamt (inkl. Wasserentnahme)</small></div>
                <div><b>${r.verstaerker}</b><small>davon Verstärkerpumpen</small></div>
                <div><b>+ ${r.reservePumpen}</b><small>Reservepumpen</small></div>
                <div><b>${r.schlaeuche}</b><small>B-Schläuche (20 m)</small></div>
                <div><b>+ ${r.reserveSchlaeuche}</b><small>Reserve-B-Schläuche</small></div>
            </div>
            <div class="klein-text mt">Verlust ${zahlDe(r.reibung, 2)} bar Reibung je 100 m${r.hoehe ? `, gesamt mit Steigung ${zahlDe(r.verlust100, 2)} bar je 100 m` : ''}; nutzbar ${zahlDe(r.verfuegbar, 1)} bar je Pumpe; ${zahlDe(r.proLeitung)} l/min je Leitung.</div>
            ${r.warnungen.length ? `<div class="warnung mt">${r.warnungen.map(esc).join('<br>')}</div>` : ''}`;
    };
    d.addEventListener('input', rechne);
    d.addEventListener('click', async (ev) => {
        if (ev.target === d || ev.target.closest('[data-zu]')) { d.remove(); return; }
        const b = ev.target.closest('button');
        if (!b) return;
        if (b.dataset.strom) { $('#p-strom', d).value = b.dataset.strom; $$('[data-strom]', d).forEach((x) => x.classList.toggle('an', x === b)); rechne(); }
        if (b.dataset.leitungen) { leitungen = Number(b.dataset.leitungen); $$('[data-leitungen]', d).forEach((x) => x.classList.toggle('an', x === b)); rechne(); }
        if (b.id === 'p-notiz') {
            const r = letztes;
            if (!r || !r.ok || !r.laenge) { toast('Zuerst eine Förderstrecke eingeben'); return; }
            if (!aktuell) return;
            const text = `Wasserförderung: ${meterText(r.laenge)}${r.hoehe ? `, ${r.hoehe > 0 ? '+' : ''}${zahlDe(r.hoehe)} m Höhe` : ''}, ${zahlDe(r.strom)} l/min über ${r.leitungen} B-Leitung(en) – Pumpenabstand max. ${Number.isFinite(r.abstand) ? `${r.abstand} m` : '–'}, ${r.pumpen} Pumpen (${r.verstaerker} Verstärker) + ${r.reservePumpen} Reserve, ${r.schlaeuche} + ${r.reserveSchlaeuche} B-Schläuche`;
            await aendere((x) => { x.vorgang = [...(x.vorgang || []), { id: neueId(), typ: 'notiz', zeit: uhr(Date.now()), text }]; return x; }, true);
            toast('In Notizen (Reiter Ablauf) übernommen');
            d.remove();
        }
    });
    rechne();
}

// ---------- Gemeinsame Werkzeugleiste (Karte und Arbeitsblatt) ----------
// Oben bzw. unten die Werkzeuge (immer genau eins aktiv), daneben nur die Optionen des gewählten Werkzeugs.
const WL_ICON = {
    ansehen: '<path d="M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3"/>',
    stift: '<path d="M4 20h4L19 9l-4-4L4 16v4z"/><path d="M13.5 6.5l4 4"/>',
    zeichen: '<path d="M5 21V4h12l-2.5 4L17 12H5"/>',
    text: '<path d="M5 7V4h14v3M12 4v16M9 20h6"/>',
    messen: '<path d="M3 17L17 3l4 4L7 21z"/><path d="M7.5 12.5l2 2M10.5 9.5l2 2M13.5 6.5l2 2"/>',
    radierer: '<path d="M8 20h12"/><path d="M4.6 15.4l9-9a2 2 0 012.8 0l2.2 2.2a2 2 0 010 2.8L12 18H7.2z"/><path d="M9 10l5 5"/>',
    zurueck: '<path d="M9 14L4 9l5-5"/><path d="M4 9h11a5 5 0 010 10h-3"/>',
    mehr: '<circle cx="5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/>',
    hilfe: '<circle cx="12" cy="12" r="9"/><path d="M9.6 9.2a2.5 2.5 0 114 2.1c-1 .6-1.6 1.2-1.6 2.4M12 17h.01"/>',
    finger: '<path d="M8 13V5.5a1.5 1.5 0 013 0V12M11 11.5v-2a1.5 1.5 0 013 0V12M14 10.5a1.5 1.5 0 013 0V12M17 11.5a1.5 1.5 0 013 0V16a5 5 0 01-5 5h-2a6 6 0 01-5-2.7L5 14.5a1.5 1.5 0 012.5-1.6l.5.6"/>',
};
const wlIcon = (n) => `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${WL_ICON[n] || ''}</svg>`;
const wlKnopf = (attr, icon, name, extra = '') => `<button type="button" class="wz" ${attr} ${extra}>${wlIcon(icon)}<span>${esc(name)}</span></button>`;
const WL_FORMEN = [['frei', 'Frei'], ['gerade', 'Gerade'], ['pfeil', 'Pfeil'], ['kreis', 'Kreis'], ['rechteck', 'Rechteck']];
const wlFormenHtml = (attr, form, gestrichelt) => `${WL_FORMEN.map(([k, n]) => `<button type="button" class="chip${k === form ? ' an' : ''}" ${attr}="${k}">${n}</button>`).join('')}`
    + `<span class="trenner"></span><button type="button" class="chip${gestrichelt ? ' an' : ''}" ${attr === 'data-form' ? 'data-strich' : 'data-zb-strich'}="gestrichelt" title="gestrichelt = geplant">gestrichelt</button>`;
/** Nur die Optionen des gewählten Werkzeugs zeigen; bedingt[id] = false blendet eine Gruppe zusätzlich aus */
function wlOptionen(root, modus, bedingt = {}) {
    let sichtbar = false;
    $$('[data-fuer]', root).forEach((g) => {
        const an = g.dataset.fuer.split(' ').includes(modus) && bedingt[g.id] !== false;
        g.hidden = !an;
        if (an) sichtbar = true;
    });
    const o = $('.wl-optionen', root);
    if (o) o.hidden = !sichtbar;
}
/** Punkte einer Form in Bildschirm-Pixeln (a = Startpunkt, b = aktueller Punkt) */
function formPunkteXY(form, ax, ay, bx, by) {
    if (form === 'gerade') return [[ax, ay], [bx, by]];
    if (form === 'pfeil') {
        const w = Math.atan2(by - ay, bx - ax), l = Math.min(28, Math.max(12, Math.hypot(bx - ax, by - ay) * 0.25));
        return [[ax, ay], [bx, by], [bx - l * Math.cos(w - 0.45), by - l * Math.sin(w - 0.45)], [bx, by], [bx - l * Math.cos(w + 0.45), by - l * Math.sin(w + 0.45)]];
    }
    if (form === 'rechteck') return [[ax, ay], [bx, ay], [bx, by], [ax, by], [ax, ay]];
    if (form === 'kreis') {
        const r = Math.hypot(bx - ax, by - ay), aus = [];
        for (let i = 0; i <= 48; i++) { const w = (i / 48) * 2 * Math.PI; aus.push([ax + r * Math.cos(w), ay + r * Math.sin(w)]); }
        return aus;
    }
    return null;
}

// ----- Taktische Zeichen: Auswahl und Dialoge (Karte und Arbeitsblatt) -----
/** Auswahl: Gruppen als Reiter, darunter ein waagerechter Streifen mit den Zeichen. st = { gruppe, aktiv } */
function tzPaletteHtml(st) {
    const g = TZ_VORLAGEN[st.gruppe] || TZ_VORLAGEN[0];
    return `<div class="tz-reiter">${TZ_VORLAGEN.map((x, i) => `<button type="button" class="chip klein${i === st.gruppe ? ' an' : ''}" data-tzg="${i}">${esc(x.gruppe)}</button>`).join('')}<button type="button" class="chip klein${st.aktiv && st.aktiv.vorlage === 'eigen' ? ' an' : ''}" data-tz="eigen">Eigenes Zeichen …</button></div>
        <div class="tz-liste">${g.liste.map((v, i) => `<button type="button" class="tz-knopf${st.aktiv && st.aktiv.vorlage === `${st.gruppe}-${i}` ? ' an' : ''}" data-tz="${st.gruppe}-${i}" title="${esc(v.name)}">${tzSvg(v.z, 34)}<span>${esc(v.name)}</span></button>`).join('')}</div>`;
}
/** Klick in der Auswahl auswerten. Liefert true, wenn st geändert wurde (dann neu zeichnen). */
async function tzPaletteKlick(ev, st, wo) {
    const r = ev.target.closest('[data-tzg]');
    if (r) { st.gruppe = Number(r.dataset.tzg); return true; }
    const b = ev.target.closest('[data-tz]');
    if (!b) return false;
    if (b.dataset.tz === 'eigen') {
        const z = await tzBauenDialog(st.aktiv && st.aktiv.vorlage === 'eigen' ? st.aktiv.z : null);
        if (z) { st.aktiv = { vorlage: 'eigen', z }; toast(`Jetzt auf ${wo} tippen`); }
        return true;
    }
    const [gi, i] = b.dataset.tz.split('-').map(Number);
    const v = TZ_VORLAGEN[gi] && TZ_VORLAGEN[gi].liste[i];
    if (!v) return false;
    st.aktiv = { vorlage: b.dataset.tz, z: tzSauber(v.z), frage: v.frage, vor: v.vor || '' };
    toast(`${v.name}: jetzt auf ${wo} tippen`);
    return true;
}
/** Vor dem Setzen je nach Vorlage nach Beschriftung, Anzahl oder Kurztext fragen. Liefert das Zeichen oder null (Abbruch). */
function tzSetzenFragen(aktiv) {
    const z = { ...aktiv.z };
    const fr = { b: ['Beschriftung (z. B. HLF 1), leer = ohne:', 'b'], n: ['Anzahl (z. B. 2 oder ?3), leer = ohne:', 'n'], t: ['Kurztext im Zeichen (z. B. GS, Gas), leer = ohne:', 't'] }[aktiv.frage];
    if (fr) { const t = prompt(fr[0], aktiv.vor); if (t === null) return null; z[fr[1]] = t.trim(); }
    return tzSauber(z);
}
/** Gesetztes Zeichen ändern. Liefert { aktion: 'ok' | 'weg', z } oder null. */
function tzAendernDialog(z0) {
    return new Promise((fertig) => {
        let z = tzSauber(z0);
        const d = document.createElement('div');
        d.className = 'dlg-hg';
        d.innerHTML = `<div class="dlg" role="dialog" aria-label="Taktisches Zeichen"><div class="dlg-kopf"><h2>${esc(tzName(z))}</h2><button class="knopf zweit klein" data-d="zu">Schließen</button></div>
            <div class="tz-vorschau">${tzSvg(z, 72)}</div>
            <label class="feld"><span>Beschriftung</span><input id="tz-b" maxlength="30" value="${esc(z.b || '')}" autocomplete="off"></label>
            ${z.g === 'person' ? `<label class="feld"><span>Anzahl</span><input id="tz-n" maxlength="6" value="${esc(z.n || '')}" autocomplete="off"></label>` : ''}
            <div class="reihe mt"><button class="knopf" data-d="ok">Übernehmen</button>
                ${['fahrzeug', 'einheit'].includes(z.g) ? `<button class="knopf zweit" data-d="anf">${z.anf ? 'Im Einsatz' : 'Auf Anfahrt'}</button>` : ''}
                <button class="knopf zweit rot-text" data-d="weg">Löschen</button></div></div>`;
        document.body.appendChild(d);
        d.addEventListener('click', (ev) => {
            const b = ev.target.closest('button');
            if (ev.target === d || (b && b.dataset.d === 'zu')) { d.remove(); fertig(null); return; }
            if (!b) return;
            const felder = () => ({ ...z, b: $('#tz-b', d).value.trim(), n: $('#tz-n', d) ? $('#tz-n', d).value.trim() : z.n });
            d.remove();
            if (b.dataset.d === 'weg') fertig({ aktion: 'weg', z });
            if (b.dataset.d === 'anf') fertig({ aktion: 'ok', z: tzSauber({ ...felder(), anf: !z.anf }) });
            if (b.dataset.d === 'ok') fertig({ aktion: 'ok', z: tzSauber(felder()) });
        });
    });
}
/** Eigenes Zeichen nach dem Aufbau zusammenstellen. Liefert das Zeichen oder null. */
function tzBauenDialog(start) {
    return new Promise((fertig) => {
        let z = tzSauber(start || { g: 'einheit', o: 'fw' });
        const opt = (tab, wert) => Object.entries(tab).map(([k, n]) => `<option value="${k}"${k === wert ? ' selected' : ''}>${esc(n)}</option>`).join('');
        const d = document.createElement('div');
        d.className = 'dlg-hg';
        const zeichne = () => {
            d.innerHTML = `<div class="dlg" role="dialog" aria-label="Eigenes Zeichen"><div class="dlg-kopf"><h2>Eigenes Zeichen</h2><button class="knopf zweit klein" data-d="ab">Abbrechen</button></div>
                <div class="tz-vorschau">${tzSvg(z, 90)}</div>
                <div class="formular">
                <label class="feld halb"><span>Grundzeichen</span><select data-k="g">${opt(TZ_GRUND, z.g)}</select></label>
                ${z.g === 'symbol' ? `<label class="feld halb"><span>Darstellung</span><select data-k="s">${opt(TZ_SYMBOL, z.s)}</select></label>` : ''}
                ${['einheit', 'befehl', 'stelle', 'fahrzeug'].includes(z.g) ? `<label class="feld halb"><span>Organisation (Farbe)</span><select data-k="o">${opt(Object.fromEntries(Object.entries(TZ_ORG).map(([k, v]) => [k, v.name])), z.o)}</select></label>
                    <label class="feld halb"><span>Fähigkeit</span><select data-k="f">${opt(TZ_FAEHIG, z.f)}</select></label>
                    <label class="feld halb"><span>Größe</span><select data-k="gr">${opt(TZ_GROESSE, z.gr)}</select></label>` : ''}
                ${z.g === 'person' ? `<label class="feld halb"><span>Zustand</span><select data-k="zu">${opt(TZ_ZUSTAND, z.zu)}</select></label>
                    <label class="feld halb"><span>Anzahl (z. B. ?3)</span><input data-k="n" maxlength="6" value="${esc(z.n)}" autocomplete="off"></label>` : ''}
                ${z.g !== 'symbol' && z.g !== 'person' ? `<label class="feld halb"><span>Text im Zeichen (kurz)</span><input data-k="t" maxlength="6" value="${esc(z.t)}" autocomplete="off"></label>` : ''}
                <label class="feld"><span>Beschriftung darunter</span><input data-k="b" maxlength="30" value="${esc(z.b)}" autocomplete="off"></label>
                </div>
                <div class="reihe mt"><button class="knopf" data-d="ok">Auswählen</button></div></div>`;
        };
        zeichne();
        document.body.appendChild(d);
        // nur Auswahllisten bauen das Formular neu (Textfelder ändern nur die Vorschau, sonst geht der nächste Tipp verloren)
        d.addEventListener('change', (ev) => { const k = ev.target.dataset.k; if (!k || ev.target.tagName !== 'SELECT') return; z = tzSauber({ ...z, [k]: ev.target.value }); zeichne(); });
        d.addEventListener('input', (ev) => { const k = ev.target.dataset.k; if (!k || ev.target.tagName !== 'INPUT') return; z = tzSauber({ ...z, [k]: ev.target.value }); const v = $('.tz-vorschau', d); if (v) v.innerHTML = tzSvg(z, 90); });
        d.addEventListener('click', (ev) => {
            const b = ev.target.closest('button');
            if (b && b.dataset.d === 'ab') { d.remove(); fertig(null); }
            if (b && b.dataset.d === 'ok') { d.remove(); fertig(z); }
        });
    });
}

function karteTab(e, el) {
    const a = e.alarm || {};
    el.style.padding = '0';
    el.style.maxWidth = 'none';
    const texte = [...new Set([...kartenFahrzeuge(e), ...KARTEN_TEXTE])];
    const ebeneId = (e.karte && e.karte.layer && KARTEN[e.karte.layer]) ? e.karte.layer : 'osm';
    el.innerHTML = `<div class="karte-wrap">
        <div id="karte"></div>
        <div class="karte-hinweis" id="karte-hinweis" hidden></div>
        <select id="kartenwahl" class="kartenwahl" aria-label="Kartenart">${Object.entries(KARTEN).map(([id, k]) => `<option value="${id}" ${id === ebeneId ? 'selected' : ''}>${esc(k.name)}</option>`).join('')}</select>
        <div class="werkzeuge wl" id="werkzeuge">
            <div class="ebenen-panel" id="ebenen-panel" hidden></div>
            <div class="klein-text wl-hilfe" id="modus-hilfe" hidden></div>
            <div class="wl-optionen" hidden>
                <div class="wl-gruppe" id="formwahl" data-fuer="stift">${wlFormenHtml('data-form', 'frei', false)}</div>
                <div class="wl-gruppe" data-fuer="stift text">${FARBEN.map((f, i) => `<button type="button" class="farbe${i === 0 ? ' an' : ''}" data-farbe="${f}" style="background:${f}" aria-label="Farbe"></button>`).join('')}</div>
                <div class="wl-gruppe" data-fuer="stift"><button type="button" class="chip" data-breite="3">dünn</button><button type="button" class="chip an" data-breite="6">dick</button></div>
                <div class="wl-gruppe" id="textwahl" data-fuer="text">${texte.map((t) => `<button type="button" class="chip" data-text="${esc(t)}">${esc(t)}</button>`).join('')}<button type="button" class="chip" data-text="">Eigener Text …</button></div>
                <div class="mess-leiste wl-gruppe" id="mess-leiste" data-fuer="messen"></div>
                <div class="tz-wahl wl-gruppe" id="zeichenwahl" data-fuer="zeichen"></div>
            </div>
            <div class="wl-werkzeuge" role="toolbar" aria-label="Werkzeuge">
                ${wlKnopf('data-modus="ansehen"', 'ansehen', 'Verschieben')}
                ${wlKnopf('data-modus="stift"', 'stift', 'Zeichnen')}
                ${wlKnopf('data-modus="zeichen"', 'zeichen', 'Zeichen', 'hidden')}
                ${wlKnopf('data-modus="text"', 'text', 'Text')}
                ${wlKnopf('data-modus="messen"', 'messen', 'Messen')}
                ${wlKnopf('data-modus="radierer"', 'radierer', 'Radierer')}
                <span class="wl-luecke"></span>
                ${wlKnopf('data-aktion="zurueck"', 'zurueck', 'Zurück')}
                ${wlKnopf('data-aktion="hilfe"', 'hilfe', 'Hilfe')}
                ${wlKnopf('data-aktion="mehr"', 'mehr', 'Mehr', 'aria-haspopup="menu"')}
            </div>
            <div class="wl-mehr" id="wl-mehr" role="menu" hidden>
                <button type="button" data-aktion="ebenen" id="ebenen-knopf">Ebenen (Absperrung, Keule)</button>
                <button type="button" data-aktion="pumpen">Pumpenrechner</button>
                <button type="button" data-aktion="hydranten">Hydranten (Field Maps)</button>
                <button type="button" data-aktion="zentrieren">Zum Einsatzort</button>
                <button type="button" class="rot-text" data-aktion="leeren">Alles löschen</button>
            </div>
        </div>
    </div>`;
    if (!window.L) {
        $('#karte').innerHTML = '<div class="leerseite"><div><h2>Karte nicht verfügbar</h2><p>Die Kartenbibliothek konnte nicht geladen werden. Beim ersten Start wird einmal Internet gebraucht.</p></div></div>';
        $('#werkzeuge').hidden = true;
        $('#kartenwahl').hidden = true;
        return;
    }
    const lat = parseFloat(a.lat), lon = parseFloat(a.lon);
    const hatOrt = Number.isFinite(lat) && Number.isFinite(lon);
    const mitte = hatOrt ? [lat, lon] : REKEN;
    karte = L.map('karte', { zoomSnap: 1, tap: false, attributionControl: true, maxZoom: 20 }).setView(mitte, hatOrt ? 17 : 13);
    let ebene = kartenEbene(KARTEN[ebeneId]).addTo(karte);
    const ebenenSchicht = L.layerGroup().addTo(karte);
    if (hatOrt) {
        L.circleMarker(mitte, { radius: 11, color: '#fff', weight: 3, fillColor: '#d32f2f', fillOpacity: 1 }).addTo(karte)
            .bindTooltip('Einsatzstelle', { permanent: false });
    } else {
        const h = $('#karte-hinweis'); h.hidden = false; h.textContent = 'Keine Koordinaten im Alarm – Karte zeigt Reken';
    }
    const schicht = L.layerGroup().addTo(karte);
    let elemente = ((e.karte && e.karte.elemente) || []).map((x) => (x.id ? x : { ...x, id: neueId() }));
    let eb = normEbenen(e.karte && e.karte.ebenen);
    let modus = 'ansehen', farbe = FARBEN[0], breite = 6, textWahl = null;
    let mess = null; // laufende Messung { p: [[lat, lon], …] }
    const hilfe = {
        ansehen: 'Finger verschiebt die Karte, der Apple Pencil zeichnet. Beschriftungen lassen sich mit dem Finger verschieben, antippen zum Ändern oder Löschen. Messung antippen = Pumpenrechner.',
        stift: 'Finger und Stift zeichnen. Zum Verschieben der Karte auf „Verschieben“ wechseln. Gestrichelt bedeutet „geplant“.',
        text: 'Text auswählen und auf die Karte tippen. Vorhandene Beschriftung antippen = ändern oder löschen.',
        messen: 'Punkte der Strecke nacheinander antippen (z. B. entlang der Straße). Länge und B-Schläuche erscheinen sofort.',
        radierer: 'Strich, Messung oder Beschriftung antippen, um sie zu löschen.',
        mitte: 'Auf die Karte tippen: dort liegt der Mittelpunkt für Absperrbereich und Ausbreitungskeule (z. B. Austrittsstelle).',
        zeichen: 'Zeichen auswählen und auf die Karte tippen. Gesetzte Zeichen im Modus „Verschieben“ mit dem Finger ziehen, antippen = Beschriftung, auf Anfahrt / im Einsatz, löschen.',
    };
    let form = 'frei', gestrichelt = false, zeichenAn = false; // Formen und taktische Zeichen (Einrichtung → Karte)

    // Speichern schreibt nur die eigenen Änderungen in den frischen Stand (Elemente von anderen iPads bleiben erhalten)
    let geladen = JSON.parse(JSON.stringify(elemente)), ebGeladen = JSON.stringify(eb);
    const mitId = (liste) => (liste || []).map((x) => (x.id ? x : { ...x, id: neueId() }));
    const sichere = () => {
        const vorher = new Map(geladen.map((x) => [x.id, JSON.stringify(x)]));
        const ids = new Set(elemente.map((x) => x.id));
        const weg = new Set([...vorher.keys()].filter((id) => !ids.has(id)));
        const neu = elemente.filter((x) => vorher.get(x.id) !== JSON.stringify(x)).map((x) => JSON.parse(JSON.stringify(x)));
        const ebNeu = JSON.stringify(eb) !== ebGeladen;
        const layer = $('#kartenwahl') ? $('#kartenwahl').value : ebeneId;
        return aendere((d) => {
            const k = d.karte || {};
            const frisch = (k.elemente || []).filter((x) => x.id && !weg.has(x.id));
            const aus = frisch.map((x) => neu.find((y) => y.id === x.id) || x);
            for (const x of neu) if (!frisch.some((y) => y.id === x.id)) aus.push(x);
            d.karte = { ...k, elemente: aus, ebenen: ebNeu || !k.ebenen ? JSON.parse(JSON.stringify(eb)) : k.ebenen, layer };
            return d;
        }, true).then((r) => {
            if (r && r.karte) {
                // Elemente anderer iPads übernehmen (die eigenen Objekte bleiben, damit Verschieben und Ändern weiter greifen)
                const dbIds = (r.karte.elemente || []).map((x) => x.id).sort().join('|');
                const hierIds = elemente.map((x) => x.id).sort().join('|');
                if (dbIds !== hierIds && zeiger === null) { elemente = mitId(r.karte.elemente); zeichneAlles(); }
                geladen = JSON.parse(JSON.stringify(elemente));
                if (JSON.stringify(normEbenen(r.karte.ebenen)) !== JSON.stringify(eb)) { eb = normEbenen(r.karte.ebenen); zeichneEbenen(); }
                ebGeladen = JSON.stringify(eb);
            }
            return r;
        });
    };
    // Neue Daten von anderen iPads (Live-Abgleich): Karte neu zeichnen, ohne Ausschnitt und Werkzeug zu ändern
    live.hooks.karte = (neuE) => {
        if (!box.isConnected || zeiger !== null) return;
        elemente = mitId(neuE.karte && neuE.karte.elemente); geladen = JSON.parse(JSON.stringify(elemente));
        eb = normEbenen(neuE.karte && neuE.karte.ebenen); ebGeladen = JSON.stringify(eb);
        zeichneAlles(); zeichneEbenen();
        if (!$('#ebenen-panel').hidden) ebenenPanel();
    };
    const ebMitte = () => eb.mitte || (hatOrt ? mitte : null);

    const textAendern = (id) => {
        const x = elemente.find((y) => y.id === id);
        if (!x || x.typ !== 'text') return;
        const neu = prompt('Beschriftung ändern (leer lassen = löschen):', x.t);
        if (neu === null) return;
        if (!neu.trim()) elemente = elemente.filter((y) => y.id !== id);
        else x.t = neu.trim().slice(0, 40);
        zeichneAlles(); sichere();
    };

    // ----- Taktische Zeichen -----
    const zeichenAendern = async (id) => {
        const x = elemente.find((y) => y.id === id);
        if (!x || x.typ !== 'zeichen') return;
        const r = await tzAendernDialog(x.z);
        if (!r) return;
        if (r.aktion === 'weg') elemente = elemente.filter((y) => y.id !== id);
        else x.z = r.z;
        zeichneAlles(); sichere();
    };
    const tz = { gruppe: 0, aktiv: null };
    const zeichenWahl = () => { $('#zeichenwahl').innerHTML = tzPaletteHtml(tz); };
    $('#zeichenwahl').addEventListener('click', async (ev) => {
        ev.stopPropagation();
        if (await tzPaletteKlick(ev, tz, 'die Karte')) zeichenWahl();
    });
    // Formen: Punkte für Gerade, Pfeil, Kreis und Rechteck (aus Bildschirmpunkten a, b)
    const formPunkte = (a, b) => {
        const pts = formPunkteXY(form, a.x, a.y, b.x, b.y);
        return pts && pts.map(([x, y]) => { const p = karte.containerPointToLatLng(L.point(x, y)); return [+p.lat.toFixed(7), +p.lng.toFixed(7)]; });
    };

    const massLabel = (x, laufend) => {
        const l = geoLaenge(x.p);
        const html = `<span ${laufend ? '' : `data-el="${esc(x.id)}" data-mass="${Math.round(l)}"`} style="color:${FARBE_MASS};border-color:${FARBE_MASS}">${meterText(l)} · ${Math.ceil(l / 20)} B</span>`;
        return L.marker(x.p[x.p.length - 1], { interactive: !laufend, keyboard: false, icon: L.divIcon({ className: 'kt km', html, iconSize: null }) });
    };

    function zeichneEbenen() {
        ebenenSchicht.clearLayers();
        for (const f of ebenenFormen(eb, ebMitte(), aktuell && aktuell.wetter)) {
            const stil = { color: f.farbe, weight: 3, interactive: false, dashArray: f.gestrichelt ? '10 8' : null };
            if (f.typ === 'kreis') L.circle(f.mitte, { ...stil, radius: f.r, fillOpacity: f.gestrichelt ? 0 : 0.06 }).addTo(ebenenSchicht);
            else L.polygon(f.p, { ...stil, fillOpacity: 0.22 }).addTo(ebenenSchicht);
            L.marker(f.textP, { interactive: false, keyboard: false, icon: L.divIcon({ className: 'kt ke', html: `<span style="color:${f.farbe};border-color:${f.farbe}">${esc(f.text)}</span>`, iconSize: null }) }).addTo(ebenenSchicht);
        }
        if (eb.mitte && (eb.absperr.an || eb.keule.an)) L.circleMarker(eb.mitte, { radius: 7, color: '#fff', weight: 2, fillColor: FARBE_KEULE, fillOpacity: 1, interactive: false }).addTo(ebenenSchicht);
    }

    function zeichneAlles() {
        schicht.clearLayers();
        for (const x of elemente) {
            if (x.typ === 'linie') L.polyline(x.p, { color: x.f, weight: x.w, lineCap: 'round', lineJoin: 'round', interactive: false, dashArray: x.d ? `${x.w * 2.5} ${x.w * 2}` : null }).addTo(schicht);
            if (x.typ === 'zeichen') {
                const m = L.marker(x.p, {
                    draggable: modus === 'ansehen', autoPan: true, keyboard: false,
                    icon: L.divIcon({ className: 'kt kz', html: `<div data-el="${esc(x.id)}">${tzSvg(x.z, 46)}${x.z.b ? `<span>${esc(x.z.b)}</span>` : ''}</div>`, iconSize: null }),
                }).addTo(schicht);
                m.on('dragend', () => { const p = m.getLatLng(); x.p = [+p.lat.toFixed(7), +p.lng.toFixed(7)]; sichere(); });
                m.on('click', () => { if (modus === 'ansehen') zeichenAendern(x.id); });
            }
            if (x.typ === 'mass' && x.p.length > 1) {
                L.polyline(x.p, { color: FARBE_MASS, weight: 4, dashArray: '10 7', interactive: false }).addTo(schicht);
                const m = massLabel(x).addTo(schicht);
                m.on('click', () => { if (modus === 'ansehen') pumpenDialog(geoLaenge(x.p)); });
            }
            if (x.typ === 'text') {
                const m = L.marker(x.p, {
                    draggable: modus === 'ansehen', autoPan: true, keyboard: false,
                    icon: L.divIcon({ className: 'kt', html: `<span data-el="${esc(x.id)}" style="color:${esc(x.f)};border-color:${esc(x.f)}">${esc(x.t)}</span>`, iconSize: null }),
                }).addTo(schicht);
                m.on('dragend', () => { const p = m.getLatLng(); x.p = [+p.lat.toFixed(7), +p.lng.toFixed(7)]; sichere(); });
                m.on('click', () => { if (modus === 'ansehen') textAendern(x.id); });
            }
        }
        if (mess && mess.p.length) {
            L.polyline(mess.p, { color: FARBE_MASS, weight: 4, dashArray: '10 7', interactive: false }).addTo(schicht);
            mess.p.forEach((p) => L.circleMarker(p, { radius: 5, color: '#fff', weight: 2, fillColor: FARBE_MASS, fillOpacity: 1, interactive: false }).addTo(schicht));
            if (mess.p.length > 1) massLabel(mess, true).addTo(schicht);
        }
    }

    // ----- Messen -----
    const messLeiste = () => {
        const z = $('#mess-leiste');
        if (modus !== 'messen') return;
        const l = mess ? geoLaenge(mess.p) : 0;
        z.innerHTML = `<b>${mess && mess.p.length > 1 ? `${meterText(l)} · ca. ${Math.ceil(l / 20)} B-Schläuche (20 m)` : 'Ersten und weitere Punkte antippen'}</b>
            <button class="chip" data-mess="zurueck">Punkt zurück</button>
            <button class="chip" data-mess="fertig">Speichern</button>
            <button class="chip" data-mess="verwerfen">Verwerfen</button>
            <button class="chip" data-mess="pumpen">Pumpen berechnen</button>`;
    };
    const messSpeichern = () => {
        if (mess && mess.p.length > 1) { elemente.push({ id: neueId(), typ: 'mass', p: mess.p }); sichere(); toast(`Messung gespeichert: ${meterText(geoLaenge(mess.p))}`); }
        mess = null;
    };

    // ----- Ebenen-Panel -----
    function ebenenPanel() {
        const p = $('#ebenen-panel');
        const m = ebMitte();
        const w = keuleWind(eb, aktuell && aktuell.wetter);
        const k = eb.keule;
        p.innerHTML = `
            <div class="eb-zeile"><button class="chip${eb.absperr.an ? ' an' : ''}" data-eb="absperr">${eb.absperr.an ? '☑' : '☐'} Absperrbereich</button>
                ${RADIEN.map((r) => `<button class="chip klein${eb.absperr.radien.includes(r) ? ' an' : ''}" data-radius="${r}">${meterText(r)}</button>`).join('')}</div>
            <div class="eb-zeile"><button class="chip${k.an ? ' an' : ''}" data-eb="keule">${k.an ? '☑' : '☐'} Ausbreitungskeule</button>
                <span class="klein-text">Länge</span>${KEULE_LAENGEN.map((v) => `<button class="chip klein${k.laenge === v ? ' an' : ''}" data-klaenge="${v}">${meterText(v)}</button>`).join('')}
                <span class="klein-text">Öffnung</span>${KEULE_WINKEL.map((v) => `<button class="chip klein${k.winkel === v ? ' an' : ''}" data-kwinkel="${v}">${v}°</button>`).join('')}</div>
            <div class="eb-zeile"><span class="klein-text">Wind aus</span>
                <button class="chip klein${k.quelle === 'wetter' ? ' an' : ''}" data-kwind="wetter">Wetterdaten</button>
                ${RICHTUNGEN8.map((r, i) => `<button class="chip klein${k.quelle === 'hand' && k.windAus === i * 45 ? ' an' : ''}" data-kwind="${i * 45}">${r}</button>`).join('')}
                <button class="chip klein${k.quelle === 'um' ? ' an' : ''}" data-kwind="um">umlaufend</button></div>
            <div class="eb-zeile klein-text">${k.an ? (w ? esc(w.text) : (k.quelle === 'wetter' ? 'Noch keine Wetterdaten – Richtung von Hand wählen oder <button class="chip klein" data-eb="wetter">Wetter abrufen</button>' : 'Windrichtung wählen')) : ''}
                ${k.an && w && w.schwach ? '<b style="color:#b71c1c">Schwacher Wind: Gefahr rundum möglich, Kreis beachten.</b>' : ''}</div>
            <div class="eb-zeile"><span class="klein-text">Mittelpunkt: ${eb.mitte ? 'gesetzt' : (hatOrt ? 'Einsatzstelle' : 'nicht gesetzt')}</span>
                <button class="chip klein${modus === 'mitte' ? ' an' : ''}" data-eb="mitte">Mittelpunkt setzen</button>
                ${eb.mitte && hatOrt ? '<button class="chip klein" data-eb="mitte-weg">Zurück auf Einsatzstelle</button>' : ''}
                ${!m && (eb.absperr.an || k.an) ? '<b style="color:#b71c1c">Mittelpunkt auf der Karte setzen</b>' : ''}</div>`;
        $('#ebenen-knopf').classList.toggle('an', !p.hidden || eb.absperr.an || eb.keule.an);
        $('[data-aktion="mehr"]').classList.toggle('punkt', eb.absperr.an || eb.keule.an);
    }
    $('#ebenen-panel').addEventListener('click', async (ev) => {
        const b = ev.target.closest('button');
        if (!b) return;
        ev.stopPropagation();
        if (b.dataset.eb === 'absperr') { eb.absperr.an = !eb.absperr.an; if (eb.absperr.an && !eb.absperr.radien.length) eb.absperr.radien = [100]; }
        if (b.dataset.eb === 'keule') eb.keule.an = !eb.keule.an;
        if (b.dataset.radius) {
            const r = Number(b.dataset.radius);
            eb.absperr.radien = eb.absperr.radien.includes(r) ? eb.absperr.radien.filter((x) => x !== r) : [...eb.absperr.radien, r];
            eb.absperr.an = eb.absperr.radien.length > 0;
        }
        if (b.dataset.klaenge) { eb.keule.laenge = Number(b.dataset.klaenge); eb.keule.an = true; }
        if (b.dataset.kwinkel) { eb.keule.winkel = Number(b.dataset.kwinkel); eb.keule.an = true; }
        if (b.dataset.kwind) {
            const v = b.dataset.kwind;
            if (v === 'wetter' || v === 'um') eb.keule.quelle = v;
            else { eb.keule.quelle = 'hand'; eb.keule.windAus = Number(v); }
            eb.keule.an = true;
        }
        if (b.dataset.eb === 'wetter') {
            b.disabled = true; b.textContent = 'Wird abgerufen …';
            try { await holeEinsatzWetter(aktuell); } catch (err) { alert(`Wetter konnte nicht abgerufen werden: ${err.name === 'AbortError' ? 'keine Antwort (Netz?)' : err.message}`); }
        }
        if (b.dataset.eb === 'mitte') { setzeModus(modus === 'mitte' ? 'ansehen' : 'mitte'); return; }
        if (b.dataset.eb === 'mitte-weg') eb.mitte = null;
        if ((eb.absperr.an || eb.keule.an) && !ebMitte()) setzeModus('mitte');
        ebenenPanel(); zeichneEbenen(); sichere();
    });
    zeichneEbenen();
    zeichneAlles();
    ebenenPanel();
    $('#modus-hilfe').textContent = hilfe.ansehen;
    DB.einst('kartenZeichen').then((an) => {
        zeichenAn = !!an;
        const k = $('[data-modus="zeichen"]');
        if (k) k.hidden = !zeichenAn;
        zeigeOptionen();
    });
    const zeigeOptionen = () => wlOptionen($('#werkzeuge'), modus, { formwahl: zeichenAn });

    let panelWarOffen = false;
    const setzeModus = (m) => {
        if (modus === 'messen' && m !== 'messen') messSpeichern();
        // Zum Setzen des Mittelpunkts die Ebenen-Auswahl einklappen, damit die Karte frei ist
        if (m === 'mitte' && modus !== 'mitte') { panelWarOffen = !$('#ebenen-panel').hidden; $('#ebenen-panel').hidden = true; }
        if (modus === 'mitte' && m !== 'mitte' && panelWarOffen) $('#ebenen-panel').hidden = false;
        modus = m;
        if (m === 'messen' && !mess) mess = { p: [] };
        $$('[data-modus]').forEach((b) => b.classList.toggle('an', b.dataset.modus === m));
        zeigeOptionen();
        if (m === 'zeichen') zeichenWahl();
        $('#modus-hilfe').textContent = hilfe[m];
        $('#wl-mehr').hidden = true;
        if (m === 'ansehen') { karte.dragging.enable(); karte.touchZoom.enable(); } else { karte.dragging.disable(); karte.touchZoom.disable(); }
        messLeiste();
        ebenenPanel();
        zeichneAlles();
    };

    $('#kartenwahl').addEventListener('change', (ev) => {
        karte.removeLayer(ebene);
        ebene = kartenEbene(KARTEN[ev.target.value]).addTo(karte);
        ebene.bringToBack && ebene.bringToBack();
        DB.setzeEinst('karteStandard', ev.target.value);
        sichere();
    });

    $('#werkzeuge').addEventListener('click', (ev) => {
        const b = ev.target.closest('button');
        if (!b || b.closest('#ebenen-panel')) return;
        if (b.dataset.aktion === 'mehr') { $('#wl-mehr').hidden = !$('#wl-mehr').hidden; b.classList.toggle('an', !$('#wl-mehr').hidden); return; }
        if (b.closest('#wl-mehr')) { $('#wl-mehr').hidden = true; $('[data-aktion="mehr"]').classList.remove('an'); }
        if (b.dataset.aktion === 'hilfe') { const h = $('#modus-hilfe'); h.hidden = !h.hidden; b.classList.toggle('an', !h.hidden); }
        if (b.dataset.modus) setzeModus(b.dataset.modus);
        if (b.dataset.farbe) { farbe = b.dataset.farbe; $$('.farbe').forEach((x) => x.classList.toggle('an', x === b)); }
        if (b.dataset.breite) { breite = Number(b.dataset.breite); $$('[data-breite]').forEach((x) => x.classList.toggle('an', x === b)); }
        if (b.dataset.form) { form = b.dataset.form; $$('[data-form]').forEach((x) => x.classList.toggle('an', x === b)); }
        if (b.dataset.strich) { gestrichelt = !gestrichelt; b.classList.toggle('an', gestrichelt); }
        if (b.dataset.text !== undefined) {
            textWahl = b.dataset.text;
            $$('[data-text]').forEach((x) => x.classList.toggle('an', x === b));
            toast('Jetzt auf die Karte tippen');
        }
        if (b.dataset.mess === 'zurueck' && mess) { mess.p.pop(); zeichneAlles(); messLeiste(); }
        if (b.dataset.mess === 'verwerfen') { mess = { p: [] }; zeichneAlles(); messLeiste(); }
        if (b.dataset.mess === 'fertig') { messSpeichern(); mess = { p: [] }; zeichneAlles(); messLeiste(); }
        if (b.dataset.mess === 'pumpen') pumpenDialog(mess && mess.p.length > 1 ? geoLaenge(mess.p) : 0);
        if (b.dataset.aktion === 'hydranten') { const c = karte.getCenter ? karte.getCenter() : null; oeffneHydranten(c ? c.lat : mitte[0], c ? c.lng : mitte[1]); }
        if (b.dataset.aktion === 'pumpen') {
            const letzte = [...elemente].reverse().find((x) => x.typ === 'mass');
            pumpenDialog(mess && mess.p.length > 1 ? geoLaenge(mess.p) : (letzte ? geoLaenge(letzte.p) : 0));
        }
        if (b.dataset.aktion === 'ebenen') { $('#ebenen-panel').hidden = !$('#ebenen-panel').hidden; ebenenPanel(); }
        if (b.dataset.aktion === 'zurueck' && elemente.length) { elemente.pop(); zeichneAlles(); sichere(); }
        if (b.dataset.aktion === 'leeren' && elemente.length && confirm('Alle Zeichnungen, Messungen und Beschriftungen löschen? (Ebenen bleiben)')) { elemente = []; zeichneAlles(); sichere(); }
        if (b.dataset.aktion === 'zentrieren') karte.setView(mitte, hatOrt ? 17 : 13);
    });

    // Abstand eines Bildschirmpunkts zu einem Strich (in Pixeln)
    const abstand = (pt, x) => {
        let min = Infinity;
        const q = x.p.map((p) => karte.latLngToContainerPoint(L.latLng(p[0], p[1])));
        for (let i = 0; i < q.length; i++) {
            const a1 = q[i], a2 = q[Math.min(i + 1, q.length - 1)];
            const dx = a2.x - a1.x, dy = a2.y - a1.y, l2 = dx * dx + dy * dy;
            const t = l2 ? Math.max(0, Math.min(1, ((pt.x - a1.x) * dx + (pt.y - a1.y) * dy) / l2)) : 0;
            min = Math.min(min, Math.hypot(pt.x - (a1.x + t * dx), pt.y - (a1.y + t * dy)));
        }
        return min;
    };

    // Zeichnen: im Modus "Zeichnen" mit Finger oder Stift, im Modus "Verschieben" zeichnet der Apple Pencil trotzdem
    const box = karte.getContainer();
    let strich = null, linie = null, zeiger = null, rahmen = 0;
    const cpunkt = (ev) => { const r = box.getBoundingClientRect(); return L.point(ev.clientX - r.left, ev.clientY - r.top); };
    const punkt = (ev) => karte.containerPointToLatLng(cpunkt(ev));
    const rund = (p) => [+p.lat.toFixed(7), +p.lng.toFixed(7)];
    box.addEventListener('pointerdown', (ev) => {
        if (!$('#wl-mehr').hidden) { $('#wl-mehr').hidden = true; $('[data-aktion="mehr"]').classList.remove('an'); }
        if (ev.target.closest('.leaflet-control')) return;
        const label = ev.target.closest('[data-el]') || (ev.target.closest('.kt') && ev.target.closest('.kt').querySelector('[data-el]'));
        if (modus === 'radierer') {
            ev.stopPropagation(); ev.preventDefault();
            let weg = label ? label.dataset.el : null;
            if (!weg) {
                const pt = cpunkt(ev);
                let best = 16;
                for (const x of elemente) if (x.typ === 'linie' || x.typ === 'mass') { const d = abstand(pt, x); if (d < best) { best = d; weg = x.id; } }
            }
            if (weg) { elemente = elemente.filter((x) => x.id !== weg); zeichneAlles(); sichere(); }
            return;
        }
        if (modus === 'mitte') {
            ev.stopPropagation(); ev.preventDefault();
            eb.mitte = rund(punkt(ev));
            sichere();
            setzeModus('ansehen');
            zeichneEbenen(); ebenenPanel();
            toast('Mittelpunkt gesetzt');
            return;
        }
        if (modus === 'messen') {
            ev.stopPropagation(); ev.preventDefault();
            if (!mess) mess = { p: [] };
            mess.p.push(rund(punkt(ev)));
            zeichneAlles(); messLeiste();
            return;
        }
        if (modus === 'zeichen') {
            ev.stopPropagation(); ev.preventDefault();
            if (label) { const x = elemente.find((y) => y.id === label.dataset.el); if (x && x.typ === 'zeichen') { zeichenAendern(x.id); return; } }
            if (!tz.aktiv) { toast('Zuerst ein Zeichen auswählen'); return; }
            const pos = rund(punkt(ev));
            const z = tzSetzenFragen(tz.aktiv);
            if (!z) return;
            elemente.push({ id: neueId(), typ: 'zeichen', z, p: pos });
            zeichneAlles(); sichere();
            return;
        }
        if (modus === 'text') {
            ev.stopPropagation(); ev.preventDefault();
            if (label) { textAendern(label.dataset.el); return; }
            let t = textWahl;
            if (t === null) { toast('Zuerst einen Text auswählen'); return; }
            if (t === '') t = prompt('Text für die Karte:') || '';
            t = t.trim();
            if (!t) return;
            elemente.push({ id: neueId(), typ: 'text', t: t.slice(0, 40), f: farbe, p: rund(punkt(ev)) });
            zeichneAlles(); sichere();
            return;
        }
        if (modus !== 'stift' && ev.pointerType !== 'pen') return;
        if (modus === 'ansehen' && label) return; // Beschriftung mit dem Stift verschieben
        if (zeiger !== null) return;
        ev.stopPropagation(); ev.preventDefault();
        zeiger = ev.pointerId;
        box.setPointerCapture && box.setPointerCapture(ev.pointerId);
        strich = { id: neueId(), typ: 'linie', f: farbe, w: breite, p: [rund(punkt(ev))] };
        if (zeichenAn && gestrichelt) strich.d = true;
        strich.form = zeichenAn && modus === 'stift' && form !== 'frei' ? form : null;
        strich.start = cpunkt(ev);
        linie = L.polyline(strich.p, { color: farbe, weight: breite, lineCap: 'round', lineJoin: 'round', interactive: false, dashArray: strich.d ? `${breite * 2.5} ${breite * 2}` : null }).addTo(schicht);
    }, true);
    box.addEventListener('pointermove', (ev) => {
        if (ev.pointerId !== zeiger || !strich) return;
        ev.stopPropagation(); ev.preventDefault();
        if (strich.form) {
            const pts = formPunkte(strich.start, cpunkt(ev));
            if (pts) { strich.p = pts; if (!rahmen) rahmen = requestAnimationFrame(() => { rahmen = 0; linie && linie.setLatLngs(strich.p); }); }
            return;
        }
        const p = punkt(ev);
        const letzter = strich.p[strich.p.length - 1];
        const a1 = karte.latLngToContainerPoint(L.latLng(letzter[0], letzter[1])), a2 = karte.latLngToContainerPoint(p);
        if (a1.distanceTo(a2) < 2) return;
        strich.p.push(rund(p));
        if (!rahmen) rahmen = requestAnimationFrame(() => { rahmen = 0; linie && linie.setLatLngs(strich.p); });
    }, true);
    const ende = (ev) => {
        if (ev.pointerId !== zeiger) return;
        ev.stopPropagation();
        zeiger = null;
        if (strich) { delete strich.form; delete strich.start; }
        if (strich && strich.p.length > 1) { elemente.push(strich); sichere(); } else if (linie) schicht.removeLayer(linie);
        strich = null; linie = null;
        zeichneAlles();
    };
    box.addEventListener('pointerup', ende, true);
    box.addEventListener('pointercancel', ende, true);
    // Leaflet hört zusätzlich auf touchstart/mousedown: beim Zeichnen, Beschriften, Messen, Radieren und mit dem Apple Pencil nicht weitergeben,
    // sonst verschiebt sich die Karte unter dem Stift. Ausnahme: Beschriftung im Modus "Verschieben" (zum Ziehen).
    box.addEventListener('touchstart', (ev) => {
        if (ev.target.closest('.leaflet-control')) return;
        if (modus === 'ansehen' && ev.target.closest('.kt')) return;
        if (modus !== 'ansehen' || zeiger !== null || [...ev.changedTouches].some((t) => t.touchType === 'stylus')) ev.stopPropagation();
    }, { capture: true, passive: true });
    box.addEventListener('mousedown', (ev) => {
        if (modus === 'ansehen' && ev.target.closest('.kt')) return;
        if (zeiger !== null || modus !== 'ansehen') ev.stopPropagation();
    }, true);
    // Laufende Messung nicht verlieren, wenn der Reiter gewechselt wird
    const einsatzId = e.id;
    window.addEventListener('hashchange', () => {
        if (!mess || mess.p.length < 2) return;
        const neu = { id: neueId(), typ: 'mass', p: mess.p };
        mess = null;
        DB.aendere(einsatzId, (d) => { d.karte = { ...(d.karte || {}), elemente: [...((d.karte && d.karte.elemente) || []), neu] }; return d; });
    }, { once: true });
}

// ---------- Ablauf: Führungskreislauf (FwDV 100), Notizen, Kräfte ----------
const BEDROHT = ['Menschen', 'Tiere', 'Umwelt', 'Sachwerte', 'Mannschaft', 'Gerät'];
const GEFAHREN = ['Atemgifte', 'Angstreaktion', 'Ausbreitung', 'Atomare Strahlung', 'Chemische Stoffe', 'Erkrankung / Verletzung', 'Explosion', 'Elektrizität', 'Einsturz'];
const PRIOS = ['hoch', 'mittel', 'niedrig'];

/** Ältere Einträge (vor 1.5) einordnen: "Rückmeldung / Notiz" = Notiz, alles andere = Führungsvorgang */
const istNotiz = (v) => v.typ === 'notiz' || (!v.typ && v.art === 'Rückmeldung / Notiz');
/** Früher automatisch erzeugte Ankunftsmeldungen ("HLF an Einsatzstelle") werden nicht mehr angezeigt */
const istAltAnkunft = (v) => !v.typ && v.art === 'Rückmeldung / Notiz' && v.erledigt === true && / an Einsatzstelle$/.test(v.text || '');
const fvListe = (e) => (e.vorgang || []).filter((v) => !istNotiz(v));
const notizListe = (e) => (e.vorgang || []).filter((v) => istNotiz(v) && !istAltAnkunft(v));

/** Text eines Führungsvorgangs für Liste und PDF */
function fvTeile(v) {
    if (!v.typ) return { lage: '', gefahr: '', beurteilung: '', entschluss: v.text || '', befehl: '' };
    const b = v.befehl || {};
    const befehl = [['Einheit', b.einheit], ['Auftrag', b.auftrag], ['Mittel', b.mittel], ['Ziel', b.ziel], ['Weg', b.weg]]
        .filter(([, w]) => w).map(([l, w]) => `${l}: ${w}`).join(' · ');
    return {
        lage: [(v.bedroht || []).join(', '), v.wer, v.wo ? `Wo: ${v.wo}` : ''].filter((x) => x).join(' – '),
        gefahr: [(v.gefahr || []).join(', '), v.wirkung].filter((x) => x).join(' – '),
        beurteilung: v.beurteilung || '',
        entschluss: v.entschluss || '',
        befehl,
    };
}

function ablauf(e, el) {
    if (!Array.isArray(e.kraefte) || (e.kraefte.length === 0 && !e.kraefteBearbeitet)) {
        const fz = aaoListe((e.alarm || {}).aao).map((n) => ({ id: neueId(), name: n, ankunft: null }));
        if (fz.length) { e.kraefte = fz; aendere((d) => { d.kraefte = fz; return d; }, true, true); }
    }
    const jetztHM = () => { const n = new Date(); return `${z2(n.getHours())}:${z2(n.getMinutes())}`; };
    const chips = (gruppe, liste, mehrfach) => `<div class="chips">${liste.map((o) => `<button type="button" class="chip" data-fk-${mehrfach ? 'mehr' : 'wahl'}="${gruppe}" data-wert="${esc(o)}">${esc(o)}</button>`).join('')}</div>`;
    el.innerHTML = `
        <div id="schnell-box"></div>
        <section class="karte-box fk" id="fk-form">
            <div class="reihe" style="justify-content:space-between"><h3 style="margin:0">Führungskreislauf – neuer Durchlauf</h3>
                <label class="reihe klein-text">Uhrzeit <input type="time" id="fk-zeit" value="${jetztHM()}" style="width:auto"></label></div>
            <div class="fk-schritt fk-1"><div class="fk-kopf"><span class="fk-nr">1</span>Lagefeststellung <small>Erkundung / Kontrolle</small></div>
                <div class="formular">
                    <div class="feld ganz"><span>Bedroht</span>${chips('bedroht', BEDROHT, true)}</div>
                    <label class="feld"><span>Wer / Was?</span><input id="fk-wer" placeholder="z. B. 2 Personen im 1. OG"></label>
                    <label class="feld"><span>Wo?</span><input id="fk-wo" placeholder="z. B. Treppenraum, Rückseite"></label>
                    <div class="feld ganz"><span>Gefahr (Gefahrenmatrix)</span>${chips('gefahr', GEFAHREN, true)}</div>
                    <label class="feld ganz"><span>Wirkung / Lage</span><input id="fk-wirkung" placeholder="z. B. Rauch breitet sich ins DG aus"></label>
                </div></div>
            <div class="fk-schritt fk-2"><div class="fk-kopf"><span class="fk-nr">2</span>Planung <small>Beurteilung / Entschluss</small></div>
                <div class="formular">
                    <div class="feld ganz"><span>Priorität</span>${chips('prio', PRIOS, false)}</div>
                    <label class="feld ganz"><span>Beurteilung (Möglichkeiten, Abwägung)</span><input id="fk-beurteilung"></label>
                    <label class="feld ganz"><span>Entschluss / Maßnahme</span><input id="fk-entschluss" placeholder="z. B. Menschenrettung über Drehleiter"></label>
                </div></div>
            <div class="fk-schritt fk-3"><div class="fk-kopf"><span class="fk-nr">3</span>Befehlsgebung <small>Einheit – Auftrag – Mittel – Ziel – Weg</small></div>
                <div class="formular">
                    <label class="feld ganz"><span>Einheit</span><input id="fk-einheit"><div class="chips mt" id="fk-einheiten"></div></label>
                    <label class="feld ganz"><span>Auftrag</span><input id="fk-auftrag"></label>
                    <label class="feld"><span>Mittel</span><input id="fk-mittel"></label>
                    <label class="feld"><span>Ziel</span><input id="fk-ziel"></label>
                    <label class="feld ganz"><span>Weg</span><input id="fk-weg"></label>
                </div></div>
            <div class="reihe" style="justify-content:flex-end"><button class="knopf zweit" id="fk-leeren">Leeren</button><button class="knopf" id="fk-add">Eintragen</button></div>
        </section>
        <section class="karte-box"><h3>Führungsvorgang</h3><p class="klein-text" style="margin-top:0">Offene Punkte nach Priorität. Abhaken = Kontrolle mit Uhrzeit. „Lage neu“ startet den nächsten Durchlauf mit den Angaben dieser Zeile.</p><div id="v-liste"></div></section>
        <section class="karte-box">
            <h3>Rückmeldungen / Benachrichtigungen / Notizen</h3>
            <div class="eingabe-vorgang">
                <input type="time" id="n-zeit" value="${jetztHM()}" aria-label="Uhrzeit">
                <input id="n-text" placeholder="z. B. Rückmeldung Leitstelle, Polizei vor Ort">
                <div class="reihe ganz">${SCHNELL.map((s) => `<button class="chip" data-schnell="${esc(s)}">${esc(s)}</button>`).join('')}<span style="flex:1"></span><button class="knopf" id="n-add">Eintragen</button></div>
            </div>
            <div id="n-liste" class="mt"></div>
        </section>
        <section class="karte-box"><h3>Kräfte</h3><div id="k-liste"></div>
            <div class="mit-knopf mt"><input id="k-neu" placeholder="Fahrzeug oder Einheit hinzufügen (z. B. REK-01-HLF20-1)"><button class="knopf zweit" id="k-add">Hinzufügen</button></div>
        </section>
        <section class="karte-box"><h3>Automatisches Protokoll</h3><div id="p-liste"></div></section>`;

    const form = $('#fk-form');
    const wahl = { bedroht: [], gefahr: [], prio: '' };
    const zeigeChips = () => {
        $$('[data-fk-mehr]', form).forEach((c) => c.classList.toggle('an', wahl[c.dataset.fkMehr].includes(c.dataset.wert)));
        $$('[data-fk-wahl]', form).forEach((c) => c.classList.toggle('an', wahl[c.dataset.fkWahl] === c.dataset.wert));
    };
    const zeigeEinheiten = () => {
        $('#fk-einheiten').innerHTML = (aktuell.kraefte || []).map((k) => `<button type="button" class="chip" data-fk-einheit="${esc(k.name)}">${esc(k.name)}</button>`).join('');
    };
    const leereForm = () => {
        ['wer', 'wo', 'wirkung', 'beurteilung', 'entschluss', 'einheit', 'auftrag', 'mittel', 'ziel', 'weg'].forEach((k) => { $(`#fk-${k}`).value = ''; });
        wahl.bedroht = []; wahl.gefahr = []; wahl.prio = '';
        $('#fk-zeit').value = jetztHM();
        zeigeChips();
    };
    const prioRang = (p) => { const i = PRIOS.indexOf(p); return i < 0 ? 9 : i; };

    const zeigeVorgang = () => {
        const v = fvListe(aktuell).slice().sort((x, y) => (!!x.erledigt - !!y.erledigt) || (x.erledigt ? 0 : prioRang(x.prio) - prioRang(y.prio)) || x.zeit.localeCompare(y.zeit));
        $('#v-liste').innerHTML = v.length ? `<table class="tab fk-tab"><thead><tr><th>Zeit</th><th>Lage (bedroht, Wer/Was, Wo)</th><th>Gefahr / Wirkung</th><th>Prio</th><th>Entschluss / Befehl</th><th>Kontrolle</th></tr></thead><tbody>
            ${v.map((x) => {
        const t = fvTeile(x);
        return `<tr class="${x.erledigt ? 'erledigt' : ''}"><td class="z">${esc(x.zeit)}</td>
                <td class="wert">${x.von ? `<span class="marke">${esc(x.von)}</span> ` : ''}${esc(t.lage) || '–'}</td>
                <td class="wert">${esc(t.gefahr)}</td>
                <td class="${x.prio === 'hoch' ? 'prio-hoch' : ''}">${esc(x.prio || '')}</td>
                <td class="wert">${t.beurteilung ? `<span class="klein-text">${esc(t.beurteilung)}</span><br>` : ''}${esc(t.entschluss)}${t.befehl ? `<br><span class="klein-text">${esc(t.befehl)}</span>` : ''}</td>
                <td class="k"><div class="reihe" style="gap:6px;flex-wrap:nowrap"><input type="checkbox" class="haken" data-erl="${esc(x.id)}" ${x.erledigt ? 'checked' : ''} aria-label="erledigt">
                    <span class="klein-text">${x.erledigt && x.erledigtZeit ? esc(x.erledigtZeit) : ''}</span>
                    <button class="mini" data-neu="${esc(x.id)}" title="Lage neu feststellen">Lage neu</button>
                    <button class="mini" data-del="${esc(x.id)}" aria-label="Löschen">✕</button></div></td></tr>`;
    }).join('')}</tbody></table>` : '<div class="klein-text">Noch kein Durchlauf eingetragen.</div>';
    };
    const zeigeNotizen = () => {
        const n = notizListe(aktuell).slice().sort((x, y) => x.zeit.localeCompare(y.zeit));
        $('#n-liste').innerHTML = n.length ? n.map((x) => `<div class="fz"><span class="name">${esc(x.zeit)}</span><span class="zeit wert" style="color:var(--text)">${esc(x.text)}</span><button class="mini" data-del="${esc(x.id)}" aria-label="Löschen">✕</button></div>`).join('') : '<div class="klein-text">Noch keine Einträge.</div>';
    };
    const zeigeKraefte = () => {
        const k = aktuell.kraefte || [];
        $('#k-liste').innerHTML = k.length ? k.map((f) => `<div class="fz"><span class="name">${esc(f.name)}</span>
            <span class="zeit">${f.ankunft ? `an Einsatzstelle ${uhr(f.ankunft)} Uhr` : 'unterwegs / nicht gemeldet'}</span>
            ${f.ankunft ? `<button class="mini" data-k-zurueck="${esc(f.id)}">Zurücksetzen</button>` : `<button class="knopf klein" data-k-an="${esc(f.id)}">Ankunft</button>`}
            <button class="mini" data-k-del="${esc(f.id)}" aria-label="Entfernen">✕</button></div>`).join('') : '<div class="klein-text">Keine Kräfte eingetragen.</div>';
        zeigeEinheiten();
    };
    const zeigeProtokoll = () => {
        $('#p-liste').innerHTML = (aktuell.verlauf || []).map((v) => `<div class="fz"><span class="name">${uhr(v.zeit)}</span><span class="zeit">${esc(v.text)}</span></div>`).join('') || '<div class="klein-text">Leer</div>';
    };
    zeigeChips(); zeigeVorgang(); zeigeNotizen(); zeigeKraefte(); zeigeProtokoll();

    DB.einst('schnellAn').then((an) => {
        const x = $('#schnell-box', el);
        if (an && x) x.innerHTML = `<section class="karte-box schnell"><h3>Schnellmeldungen</h3><div class="chips">${SCHNELLMELDUNGEN.map((m, i) => `<button type="button" class="chip" data-sm="${i}">${esc(m.t)}${m.frage ? ' …' : ''}</button>`).join('')}</div>
            <p class="klein-text" style="margin-bottom:0">Ein Tipp: Eintrag mit aktueller Uhrzeit unter Rückmeldungen/Notizen, im Einsatzbericht und auf allen iPads.</p></section>`;
    });
    el.addEventListener('click', async (ev) => {
        const b = ev.target.closest('button, input[type=checkbox]');
        if (!b) return;
        if (b.dataset.fkMehr) { const g = b.dataset.fkMehr, w = b.dataset.wert; wahl[g] = wahl[g].includes(w) ? wahl[g].filter((x) => x !== w) : [...wahl[g], w]; zeigeChips(); }
        if (b.dataset.fkWahl) { const g = b.dataset.fkWahl; wahl[g] = wahl[g] === b.dataset.wert ? '' : b.dataset.wert; zeigeChips(); }
        if (b.dataset.fkEinheit) { const i = $('#fk-einheit'); i.value = i.value ? `${i.value}, ${b.dataset.fkEinheit}` : b.dataset.fkEinheit; }
        if (b.id === 'fk-leeren') leereForm();
        if (b.id === 'fk-add') {
            const wert = (k) => $(`#fk-${k}`).value.trim();
            const x = {
                id: neueId(), typ: 'fv', zeit: $('#fk-zeit').value || jetztHM(),
                bedroht: wahl.bedroht.slice(), wer: wert('wer'), wo: wert('wo'), gefahr: wahl.gefahr.slice(), wirkung: wert('wirkung'),
                prio: wahl.prio, beurteilung: wert('beurteilung'), entschluss: wert('entschluss'),
                befehl: { einheit: wert('einheit'), auftrag: wert('auftrag'), mittel: wert('mittel'), ziel: wert('ziel'), weg: wert('weg') },
                erledigt: false,
            };
            if (!x.wer && !x.wo && !x.bedroht.length && !x.entschluss && !x.befehl.auftrag) { toast('Bitte mindestens Lage oder Entschluss angeben'); return; }
            await aendere((d) => { d.vorgang = [...(d.vorgang || []), x]; return d; }, true);
            leereForm(); zeigeVorgang();
            toast('Eingetragen');
        }
        if (b.dataset.erl) {
            const id = b.dataset.erl, an = b.checked, zeit = jetztHM();
            await aendere((d) => { (d.vorgang || []).forEach((x) => { if (x.id === id) { x.erledigt = an; x.erledigtZeit = an ? zeit : ''; } }); return d; }, true);
            zeigeVorgang();
        }
        if (b.dataset.neu) {
            const x = (aktuell.vorgang || []).find((y) => y.id === b.dataset.neu);
            if (x) {
                leereForm();
                wahl.bedroht = (x.bedroht || []).slice(); wahl.gefahr = (x.gefahr || []).slice();
                $('#fk-wer').value = x.wer || ''; $('#fk-wo').value = x.wo || '';
                zeigeChips();
                form.scrollIntoView({ behavior: 'smooth', block: 'start' });
                toast('Kontrolle: Lage neu feststellen');
            }
        }
        if (b.dataset.del && confirm('Eintrag löschen?')) {
            const id = b.dataset.del;
            await aendere((d) => { d.vorgang = (d.vorgang || []).filter((x) => x.id !== id); return d; }, true);
            zeigeVorgang(); zeigeNotizen();
        }
        if (b.dataset.sm !== undefined) {
            const m = SCHNELLMELDUNGEN[Number(b.dataset.sm)];
            if (!m) return;
            let text = m.t;
            if (m.frage) {
                const z = prompt(m.frage, '');
                if (z === null) return;
                if (z.trim()) text = `${m.t}: ${z.trim().slice(0, 200)}`;
            }
            const x = { id: neueId(), typ: 'notiz', zeit: jetztHM(), text };
            await aendere((d) => { d.vorgang = [...(d.vorgang || []), x]; return d; }, true);
            toast(`${x.zeit} Uhr: ${text}`);
            zeigeNotizen();
            return;
        }
        if (b.dataset.schnell) {
            const t = $('#n-text');
            t.value = t.value ? `${t.value}; ${b.dataset.schnell}` : `${b.dataset.schnell}: `;
            t.focus();
        }
        if (b.id === 'n-add') {
            const text = $('#n-text').value.trim();
            if (!text) { toast('Bitte einen Text eingeben'); return; }
            const x = { id: neueId(), typ: 'notiz', zeit: $('#n-zeit').value || jetztHM(), text };
            await aendere((d) => { d.vorgang = [...(d.vorgang || []), x]; return d; }, true);
            $('#n-text').value = ''; $('#n-zeit').value = jetztHM();
            zeigeNotizen();
        }
        if (b.dataset.kAn) {
            const id = b.dataset.kAn, zeit = Date.now();
            const f = (aktuell.kraefte || []).find((x) => x.id === id);
            await aendere((d) => {
                (d.kraefte || []).forEach((x) => { if (x.id === id) x.ankunft = zeit; });
                d.kraefteBearbeitet = true;
                d.verlauf = [...(d.verlauf || []), { zeit, text: `${f ? f.name : 'Fahrzeug'} an Einsatzstelle` }];
                return d;
            }, true);
            zeigeKraefte(); zeigeProtokoll();
        }
        if (b.dataset.kZurueck) {
            const id = b.dataset.kZurueck;
            await aendere((d) => { (d.kraefte || []).forEach((x) => { if (x.id === id) x.ankunft = null; }); return d; }, true);
            zeigeKraefte();
        }
        if (b.dataset.kDel) {
            const id = b.dataset.kDel;
            await aendere((d) => { d.kraefte = (d.kraefte || []).filter((x) => x.id !== id); d.kraefteBearbeitet = true; return d; }, true);
            zeigeKraefte();
        }
        if (b.id === 'k-add') {
            const name = $('#k-neu').value.trim();
            if (!name) return;
            await aendere((d) => { d.kraefte = [...(d.kraefte || []), { id: neueId(), name, ankunft: null }]; d.kraefteBearbeitet = true; return d; }, true);
            $('#k-neu').value = '';
            zeigeKraefte();
        }
    });
}

// ---------- Taktisches Arbeitsblatt ----------
function feldWert(e, f) {
    const b = e.blatt || {};
    if (b[f.k] !== undefined) return b[f.k];
    return f.vor ? (f.vor(e.alarm || {}, e) || '') : (f.t === 'mehr' || f.t === 'tabelle' ? [] : '');
}

function feldHtml(e, f) {
    const w = feldWert(e, f);
    const ganz = f.halb ? '' : ' ganz';
    const id = `f-${f.k}`;
    switch (f.t) {
        case 'area':
            return `<label class="feld${ganz}"><span>${esc(f.l)}</span><textarea id="${id}" data-k="${f.k}">${esc(w)}</textarea></label>`;
        case 'zahl': {
            const h = f.hinweis ? f.hinweis(parseFloat(String(w).replace(',', '.'))) : '';
            return `<label class="feld${ganz}"><span>${esc(f.l)}</span><input id="${id}" data-k="${f.k}" inputmode="decimal" value="${esc(w)}"${f.ph ? ` placeholder="${esc(f.ph)}"` : ''}><small data-hinweis="${f.k}">${esc(h)}</small></label>`;
        }
        case 'zeit':
            return `<label class="feld${ganz}"><span>${esc(f.l)}</span><div class="mit-knopf"><input id="${id}" data-k="${f.k}" value="${esc(w)}"><button type="button" class="knopf zweit klein" data-jetzt="${f.k}">Jetzt</button></div></label>`;
        case 'wahl': {
            const opt = f.frei && w && !f.opt.includes(w) ? [...f.opt, w] : f.opt;
            return `<div class="feld${ganz}"><span>${esc(f.l)}</span><div class="chips">${opt.map((o) => `<button type="button" class="chip${w === o ? ' an' : ''}" data-wahl="${f.k}" data-wert="${esc(o)}">${esc(o)}</button>`).join('')}${f.frei ? `<button type="button" class="chip" data-frei-wahl="${f.k}">+ Eigener …</button>` : ''}</div></div>`;
        }
        case 'mehr': {
            const liste = Array.isArray(w) ? w : [];
            const opt = [...f.opt, ...liste.filter((v) => !f.opt.includes(v))];
            return `<div class="feld ganz"><span>${esc(f.l)}</span><div class="chips">${opt.map((o) => `<button type="button" class="chip${liste.includes(o) ? ' an' : ''}" data-mehr="${f.k}" data-wert="${esc(o)}">${esc(o)}</button>`).join('')}<button type="button" class="chip" data-frei-mehr="${f.k}">+ Eigener …</button></div></div>`;
        }
        case 'tabelle': {
            const zeilen = Array.isArray(w) ? w : [];
            return `<div class="feld ganz"><span>${esc(f.l)}</span>
                <table class="tab"><thead><tr>${f.spalten.map((s) => `<th>${esc(s.l)}</th>`).join('')}<th></th></tr></thead>
                <tbody>${zeilen.map((z, i) => `<tr>${f.spalten.map((s) => `<td>${s.opt
                    ? `<select data-tab="${f.k}" data-zeile="${i}" data-spalte="${s.k}">${[...s.opt, ...(z[s.k] && !s.opt.includes(z[s.k]) ? [z[s.k]] : [])].map((o) => `<option${z[s.k] === o ? ' selected' : ''}>${esc(o)}</option>`).join('')}<option value="__andere">Andere …</option></select>`
                    : `<input data-tab="${f.k}" data-zeile="${i}" data-spalte="${s.k}" value="${esc(z[s.k] || '')}">`}</td>`).join('')}
                    <td class="k"><button type="button" class="mini" data-tab-del="${f.k}" data-zeile="${i}" aria-label="Zeile löschen">✕</button></td></tr>`).join('')}</tbody></table>
                ${schnellHtml(e, f, zeilen)}
                <div><button type="button" class="knopf zweit klein mt" data-tab-add="${f.k}">+ Zeile</button></div></div>`;
        }
        default:
            return `<label class="feld${ganz}"><span>${esc(f.l)}</span><input id="${id}" data-k="${f.k}" value="${esc(w)}"${f.ph ? ` placeholder="${esc(f.ph)}"` : ''}></label>`;
    }
}

/** Auswahlknöpfe unter einer Tabelle: legen eine Zeile mit diesem Eintrag an */
function schnellHtml(e, f, zeilen) {
    const liste = typeof f.schnell === 'function' ? f.schnell(e) : (f.schnell || []);
    if (!liste.length) return '';
    const sp = f.spalten[0].k;
    const vorhanden = new Set(zeilen.map((z) => z[sp]));
    return `<div class="chips mt">${liste.map((o) => `<button type="button" class="chip klein${f.einmalig && vorhanden.has(o) ? ' an' : ''}" data-tab-schnell="${f.k}" data-wert="${esc(o)}">+ ${esc(o)}</button>`).join('')}</div>`;
}

function ausgefuellt(e, abschnitt) {
    return abschnitt.felder.filter((f) => {
        const w = feldWert(e, f);
        return Array.isArray(w) ? w.length > 0 : String(w).trim() !== '';
    }).length;
}

function blattTab(e, el) {
    const offen = aktuell.blattOffen || ['kopf', 'lage'];
    el.innerHTML = `<p class="klein-text" style="margin-top:0">Nach dem Taktischen Arbeitsblatt Führungsstufe A + B (IdF NRW). Felder aus dem Alarm sind vorausgefüllt. Alles wird sofort auf dem iPad gespeichert.</p>
        ${BLATT.map((s) => `<details class="abschnitt karte-box" data-abschnitt="${s.id}" ${offen.includes(s.id) ? 'open' : ''}>
            <summary>${esc(s.titel)} <span class="zahl" data-zahl="${s.id}">${ausgefuellt(e, s) || ''}</span></summary>
            ${s.id === 'bma' ? `<div class="reihe gg-app"><button type="button" class="knopf" data-bma-app>BMA-App öffnen</button>
                <span class="klein-text">${(e.alarm || {}).bma ? `Die BMA-Nummer aus dem Alarm (${esc(e.alarm.bma)}) wird dabei in die Zwischenablage kopiert.` : 'Im Alarm wurde keine BMA-Nummer erkannt.'}</span></div>` : ''}
            ${s.id === 'gefahrgut' ? `<div class="reihe gg-app"><button type="button" class="knopf" data-gg-app>Gefahrgut-App öffnen</button>
                <span class="klein-text">UN-Nummer und Stoffname werden dabei in die Zwischenablage kopiert.</span></div>` : ''}
            <div class="formular">${s.felder.map((f) => feldHtml(e, f)).join('')}</div>
        </details>`).join('')}`;
    $$('.zahl', el).forEach((z) => { if (!z.textContent) z.hidden = true; });
    const gg = $('[data-gg-app]', el);
    if (gg) gg.onclick = () => oeffneGefahrgut(aktuell);
    const bm = $('[data-bma-app]', el);
    if (bm) bm.onclick = () => oeffneBma((aktuell.alarm || {}).bma);
    zeichenblatt(el).catch((err) => console.error(err));
    formularVerhalten(el, BLATT, true);
}

/** Eingaben, Auswahlknöpfe, Jetzt-Knöpfe und Tabellen eines Formulars speichern (Arbeitsblatt, Reanimation) */
function formularVerhalten(el, abschnitte, merkeOffen) {
    const feldDef = (k) => { for (const s of abschnitte) for (const f of s.felder) if (f.k === k) return { s, f }; return {}; };
    const zaehle = (k) => {
        const { s } = feldDef(k);
        if (!s) return;
        const z = $(`[data-zahl="${s.id}"]`, el);
        if (!z) return;
        const n = ausgefuellt(aktuell, s);
        z.textContent = n || ''; z.hidden = !n;
    };
    const setze = (k, wert, sofort) => {
        aktuell.blatt = { ...(aktuell.blatt || {}), [k]: wert };
        const fn = (d) => { d.blatt = { ...(d.blatt || {}), [k]: wert }; return d; };
        fn.key = `blatt-${k}`;
        zaehle(k);
        return aendere(fn, sofort);
    };

    el.addEventListener('input', (ev) => {
        const t = ev.target;
        if (t.dataset.k) {
            setze(t.dataset.k, t.value);
            const { f } = feldDef(t.dataset.k);
            if (f && f.hinweis) $(`[data-hinweis="${f.k}"]`, el).textContent = f.hinweis(parseFloat(t.value.replace(',', '.')));
        }
        if (t.dataset.tab) {
            if (t.value === '__andere') return; // wird beim "change" abgefragt
            const k = t.dataset.tab;
            const { f } = feldDef(k);
            const zeilen = JSON.parse(JSON.stringify(feldWert(aktuell, f)));
            zeilen[Number(t.dataset.zeile)][t.dataset.spalte] = t.value;
            setze(k, zeilen);
        }
    });
    const neuZeichnen = (k) => {
        const { s: sec } = feldDef(k);
        const box = sec && $(`[data-abschnitt="${sec.id}"] .formular`, el);
        if (box) box.innerHTML = sec.felder.map((x) => feldHtml(aktuell, x)).join('');
    };
    el.addEventListener('change', async (ev) => {
        const t = ev.target;
        if (t.tagName !== 'SELECT') return;
        if (t.value === '__andere') {
            const n = (prompt('Eigener Eintrag:') || '').trim().slice(0, 60);
            const k = t.dataset.tab, { f } = feldDef(k);
            if (n && f) {
                const zeilen = JSON.parse(JSON.stringify(feldWert(aktuell, f)));
                zeilen[Number(t.dataset.zeile)][t.dataset.spalte] = n;
                await setze(k, zeilen, true);
            }
            neuZeichnen(k);
            return;
        }
        t.dispatchEvent(new Event('input', { bubbles: true }));
    });
    el.addEventListener('click', async (ev) => {
        const b = ev.target.closest('button');
        if (!b) return;
        if (b.dataset.wahl) {
            const k = b.dataset.wahl, wert = b.classList.contains('an') ? '' : b.dataset.wert;
            $$(`[data-wahl="${k}"]`, el).forEach((x) => x.classList.toggle('an', x === b && wert !== ''));
            setze(k, wert, true);
        }
        if (b.dataset.freiMehr || b.dataset.freiWahl) {
            const k = b.dataset.freiMehr || b.dataset.freiWahl;
            const n = (prompt('Eigener Eintrag:') || '').trim().slice(0, 60);
            if (!n) return;
            const { f } = feldDef(k);
            if (b.dataset.freiMehr) { const l = feldWert(aktuell, f); await setze(k, [...(Array.isArray(l) ? l : []).filter((x) => x !== n), n], true); } else await setze(k, n, true);
            neuZeichnen(k);
            return;
        }
        if (b.dataset.mehr) {
            const k = b.dataset.mehr;
            b.classList.toggle('an');
            setze(k, $$(`[data-mehr="${k}"].an`, el).map((x) => x.dataset.wert), true);
        }
        if (b.dataset.jetzt) {
            const k = b.dataset.jetzt, inp = $(`[data-k="${k}"]`, el), { f } = feldDef(k), n = Date.now();
            inp.value = f && f.jetzt === 'uhr' ? `${uhr(n)} Uhr` : f && f.jetzt === 'datumuhr' ? `${datum(n)}, ${uhr(n)} Uhr` : `${uhr(n)} Uhr (${dtg(n)})`;
            setze(k, inp.value, true);
        }
        if (b.dataset.tabAdd || b.dataset.tabDel || b.dataset.tabSchnell) {
            const k = b.dataset.tabAdd || b.dataset.tabDel || b.dataset.tabSchnell;
            const { f } = feldDef(k);
            let zeilen = JSON.parse(JSON.stringify(feldWert(aktuell, f)));
            if (b.dataset.tabAdd) zeilen.push(f.jetztSpalte ? { [f.jetztSpalte]: uhr(Date.now()) } : {});
            else if (b.dataset.tabSchnell) {
                const sp = f.spalten[0].k;
                if (f.einmalig && zeilen.some((z) => z[sp] === b.dataset.wert)) { toast(`${b.dataset.wert} steht schon in der Liste`); return; }
                zeilen.push({ [sp]: b.dataset.wert });
            } else zeilen = zeilen.filter((_, i) => i !== Number(b.dataset.zeile));
            await setze(k, zeilen, true);
            const det = b.closest('[data-abschnitt]');
            const sec = abschnitte.find((s) => s.id === det.dataset.abschnitt);
            $('.formular', det).innerHTML = sec.felder.map((x) => feldHtml(aktuell, x)).join('');
        }
    });
    if (merkeOffen) el.addEventListener('toggle', () => {
        const offenNeu = $$('details[open]', el).map((d) => d.dataset.abschnitt);
        aktuell.blattOffen = offenNeu;
        const fn = (d) => { d.blattOffen = offenNeu; return d; }; fn.key = 'offen'; fn.auto = true;
        aendere(fn);
    }, true);
}

// ---------- Reanimation (eigenes Protokoll mit eigenem PDF) ----------
/** Wurde im Reanimationsprotokoll etwas eingetragen? (Vorbelegung Einsatzort zählt nicht) */
const reaAusgefuellt = (e) => REA.some((sct) => sct.felder.some((f) => {
    const w = (e.blatt || {})[f.k];
    return f.k !== 'rea_ort' && w !== undefined && (Array.isArray(w) ? w.length > 0 : String(w).trim() !== '');
}));

function reaTab(e, el) {
    el.innerHTML = `
        <div class="warnung" style="margin-bottom:12px">Während der Reanimation: Maßnahmen haben Vorrang vor der Informationsaufnahme.</div>
        ${REA.map((s) => `<section class="karte-box abschnitt" data-abschnitt="${s.id}" style="padding:0">
            <div style="padding:14px 16px 4px"><h2>${esc(s.titel)}</h2><div class="klein-text">${esc(s.unter)}</div></div>
            <div class="formular" style="padding:8px 16px 16px">${s.felder.map((f) => feldHtml(e, f)).join('')}</div>
        </section>`).join('')}
        <div class="info mt">Hinweis: Eine Patientenverfügung unverzüglich zur ärztlichen Prüfung vorlegen. Ihr Vorliegen allein bedeutet keinen automatischen Verzicht auf Reanimation.</div>
        <section class="karte-box mt">
            <h3>Protokoll weitergeben</h3>
            <p class="klein-text" style="margin-top:0">Eigenes PDF nur mit diesem Protokoll. Enthält Gesundheitsdaten des Patienten – nur an Rettungsdienst / Notarzt bzw. die zuständige Stelle weitergeben. Im allgemeinen Einsatzbericht steht nur, dass ein Protokoll erstellt wurde.</p>
            <div class="reihe"><button class="knopf" id="rea-pdf">PDF erstellen</button><button class="knopf gefahr" id="rea-leeren">Protokoll leeren</button></div>
            <div id="rea-fertig" hidden class="mt">
                <p class="klein-text" id="rea-name"></p>
                <div class="reihe">
                    <button class="knopf" id="rea-mail">Per Mail senden</button>
                    <button class="knopf zweit" id="rea-ansehen">Ansehen</button>
                    <button class="knopf zweit" id="rea-teilen">AirDrop / Drucken / Speichern</button>
                </div>
            </div>
        </section>`;
    formularVerhalten(el, REA);

    let pdf = null;
    $('#rea-pdf').onclick = async () => {
        const k = $('#rea-pdf');
        k.disabled = true; k.textContent = 'PDF wird erstellt …';
        try {
            await new Promise((r) => setTimeout(r, 450)); // laufende Eingaben zuerst speichern
            pdf = await erstelleReaPdf(await DB.hole(aktuell.id));
            $('#rea-name').textContent = `Fertig: ${pdf.name}`;
            $('#rea-fertig').hidden = false;
            k.textContent = 'PDF neu erstellen';
        } catch (err) { alert(`PDF konnte nicht erstellt werden: ${err.message}`); k.textContent = 'PDF erstellen'; }
        k.disabled = false;
    };
    $('#rea-mail').onclick = () => {
        const a = aktuell.alarm || {};
        const betreff = `Reanimationsprotokoll vom ${datum(aktuell.angelegt)}`;
        teileDatei(pdf.blob, pdf.name, { title: betreff, text: `${betreff}, ${uhr(aktuell.angelegt)} Uhr${a.enr ? `, Einsatznummer ${a.enr}` : ''}\n\nDas Protokoll ist als PDF angehängt. Es enthält Gesundheitsdaten – bitte vertraulich behandeln.` });
    };
    $('#rea-ansehen').onclick = () => {
        const url = URL.createObjectURL(pdf.blob);
        const l = document.createElement('a'); l.href = url; l.target = '_blank'; l.rel = 'noopener';
        document.body.appendChild(l); l.click(); l.remove();
        setTimeout(() => URL.revokeObjectURL(url), 5 * 60 * 1000);
    };
    $('#rea-teilen').onclick = () => teileDatei(pdf.blob, pdf.name);
    $('#rea-leeren').onclick = async () => {
        if (!confirm('Alle Angaben im Reanimationsprotokoll löschen?')) return;
        const keys = REA.flatMap((s) => s.felder.map((f) => f.k));
        await aendere((d) => { const b = { ...(d.blatt || {}) }; keys.forEach((k) => delete b[k]); d.blatt = b; return d; }, true);
        zeigeEinsatz(aktuell, 'rea');
    };
}

async function erstelleReaPdf(e) {
    if (!window.jspdf) await ladeSkript('lib/jspdf.umd.min.js');
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ unit: 'mm', format: 'a4' });
    const pdfText = (t) => String(t).replace(/→/g, '->').replace(/[^\n\x20-\x7E\xA0-\xFF€‚„…†‡‰‹›‘’“”•–—™]/g, '?');
    const L0 = 18, B = 174;
    let y = 0;
    const kopf = (titel, unter, seite) => {
        doc.setFillColor(183, 28, 28); doc.rect(0, 0, 210, 22, 'F');
        doc.setTextColor(255, 255, 255); doc.setFont('helvetica', 'bold'); doc.setFontSize(9);
        doc.text('FEUERWEHR REKEN', L0, 8);
        doc.setFontSize(15); doc.text(pdfText(titel), L0, 16);
        doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.text(`Seite ${seite} / 2`, 210 - L0, 8, { align: 'right' });
        doc.setTextColor(90, 90, 90); doc.setFontSize(10); doc.text(pdfText(unter), L0, 30);
        doc.setTextColor(0, 0, 0);
        y = 40;
    };
    const kaestchen = (opt, gewaehlt) => opt.map((o) => `${(Array.isArray(gewaehlt) ? gewaehlt.includes(o) : gewaehlt === o) ? '[X]' : '[  ]'} ${o}`).join('     ');
    const feld = (f) => {
        let w = feldWert(e, f);
        if (f.t === 'wahl' || f.t === 'mehr') w = kaestchen(f.opt, w);
        w = String(Array.isArray(w) ? w.join(', ') : (w || ''));
        doc.setFont('helvetica', 'bold'); doc.setFontSize(9.5); doc.setTextColor(60, 60, 60);
        doc.text(pdfText(f.l), L0, y); y += 5;
        doc.setFont('helvetica', 'normal'); doc.setFontSize(11); doc.setTextColor(0, 0, 0);
        const zeilen = doc.splitTextToSize(pdfText(w || ' '), B - 4);
        const h = Math.max(f.t === 'area' ? 16 : 8, zeilen.length * 5 + 3);
        if (y + h > 278) { doc.addPage(); y = 20; doc.setFont('helvetica', 'bold'); doc.setFontSize(9.5); doc.setTextColor(60, 60, 60); doc.text(pdfText(`${f.l} (Fortsetzung)`), L0, y); y += 5; doc.setFont('helvetica', 'normal'); doc.setFontSize(11); doc.setTextColor(0, 0, 0); }
        doc.setDrawColor(190, 190, 190); doc.rect(L0, y - 1, B, h);
        doc.text(zeilen, L0 + 2, y + 4);
        y += h + 5;
    };
    kopf('Reanimation | Informationsaufnahme', REA[0].unter, 1);
    REA[0].felder.forEach(feld);
    doc.setFillColor(253, 236, 234); doc.rect(L0, y, B, 10, 'F');
    doc.setFont('helvetica', 'bold'); doc.setFontSize(9.5); doc.setTextColor(142, 0, 0);
    doc.text(pdfText('Während der Reanimation: Maßnahmen haben Vorrang vor der Informationsaufnahme.'), L0 + 3, y + 6.5);
    doc.addPage();
    kopf('Reanimation | Zeitangaben & Übergabe', REA[1].unter, 2);
    REA[1].felder.forEach(feld);
    doc.setFillColor(232, 241, 251); doc.rect(L0, y, B, 13, 'F');
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(13, 60, 110);
    doc.text(doc.splitTextToSize(pdfText('Hinweis: Eine Patientenverfügung unverzüglich zur ärztlichen Prüfung vorlegen. Ihr Vorliegen allein bedeutet keinen automatischen Verzicht auf Reanimation.'), B - 6), L0 + 3, y + 5);
    const geraet = (await DB.einst('geraetename')) || '';
    for (let i = 1; i <= doc.getNumberOfPages(); i++) {
        doc.setPage(i); doc.setFontSize(8); doc.setTextColor(120, 120, 120);
        doc.text(pdfText(`Einsatz ${datum(e.angelegt)} ${uhr(e.angelegt)} Uhr · erstellt ${datum(Date.now())} ${uhr(Date.now())}${geraet ? ` auf ${geraet}` : ''} · vertraulich (Gesundheitsdaten)`), L0, 290);
    }
    return { blob: doc.output('blob'), name: `Reanimationsprotokoll ${datum(e.angelegt)} ${uhr(e.angelegt).replace(':', '-')}.pdf` };
}

// ---------- Field Maps (Hydrantenkarte) ----------
let fieldMapsLink = '';
/** Link auf die eigene Field-Maps-Karte, mittig auf den Punkt. Eingabe: Link aus Field Maps/ArcGIS oder nur die Karten-ID */
function fieldMapsUrl(eingabe, lat, lon) {
    const t = String(eingabe || '').trim();
    if (!t) return '';
    let itemID = '', portal = '';
    const id = t.match(/[?&]itemI[dD]=([0-9a-fA-F]{32})/) || t.match(/[?&]id=([0-9a-fA-F]{32})/) || t.match(/(?:^|\/)([0-9a-fA-F]{32})(?:$|[/?#&])/);
    if (id) itemID = id[1];
    const p = t.match(/[?&]portalURL=([^&#]+)/);
    if (p) portal = decodeURIComponent(p[1]);
    // Kein Karten-ID gefunden, aber eine Web-Adresse (z. B. Kartenportal des Kreises): unverändert öffnen
    if (!itemID) return /^https:\/\/[^\s]+$/i.test(t) ? t : '';
    const q = new URLSearchParams({ referenceContext: 'center', itemID });
    if (portal) q.set('portalURL', portal);
    if (Number.isFinite(lat) && Number.isFinite(lon)) { q.set('center', `${lat.toFixed(6)},${lon.toFixed(6)}`); q.set('scale', '2500'); }
    return `https://fieldmaps.arcgis.app/?${q.toString()}`;
}
function fmHinweis(v) {
    const u = fieldMapsUrl(v, 0, 0);
    if (!u) return 'Kein gültiger Link. Link aus Field Maps (Teilen) oder die Adresse des Kartenportals einfügen.';
    if (u.startsWith('https://fieldmaps.arcgis.app/?referenceContext=center')) return 'Erkannt – öffnet Field Maps mittig auf der Einsatzstelle. Anmeldung (Benutzername/Passwort) macht Field Maps selbst, beim ersten Mal.';
    return 'Keine Karten-ID im Link – die Adresse wird unverändert geöffnet (ohne Zentrierung auf die Einsatzstelle).';
}
function oeffneExtern(url) {
    const l = document.createElement('a'); l.href = url; l.target = '_blank'; l.rel = 'noopener';
    document.body.appendChild(l); l.click(); l.remove();
}
/*
 * Andere Apps öffnen. Aus der Web-App heraus öffnet iPadOS Links nach https:// nur im Browser, nicht in der App.
 * Deshalb: Field Maps über seine eigene Adresse (arcgis-fieldmaps://) oder über einen Kurzbefehl,
 * Euro Rescue (hat keine eigene Adresse) über einen Kurzbefehl in der Kurzbefehle-App.
 */
let appStart = {};
const kurzbefehlUrl = (name, text) => `shortcuts://run-shortcut?name=${encodeURIComponent(name)}${text ? `&input=text&text=${encodeURIComponent(text)}` : ''}`;
function starteApp(url) { location.href = url; }
/** Field Maps: nur über einen Kurzbefehl („App öffnen“ → Field Maps). Die Koordinaten kommen in die Zwischenablage. */
function oeffneHydranten(lat, lon) {
    const la = Number(lat), lo = Number(lon);
    if (Number.isFinite(la) && Number.isFinite(lo) && navigator.clipboard) {
        navigator.clipboard.writeText(`${la.toFixed(6)}, ${lo.toFixed(6)}`).then(() => { if (appStart.fmKurz) toast('Koordinaten kopiert – in Field Maps in die Suche einfügen'); }, () => {});
    }
    if (appStart.fmKurz) return starteApp(kurzbefehlUrl(appStart.fmKurz));
    kurzbefehlHilfe('Field Maps', 'e-fm-kurz', null);
}
/** BMA: Nummer in die Zwischenablage, dann die hinterlegte App per Kurzbefehl */
function oeffneBma(bma) {
    const t = String(bma || '').trim();
    const nr = (t.match(/\d[\d./-]*\d|\d/) || [''])[0] || t;
    if (nr && navigator.clipboard) navigator.clipboard.writeText(nr).then(() => { if (appStart.bmaKurz) toast(`BMA-Nummer ${nr} kopiert`); }, () => {});
    if (appStart.bmaKurz) return starteApp(kurzbefehlUrl(appStart.bmaKurz));
    kurzbefehlHilfe('BMA', 'e-bma-kurz', null, 'die App für Brandmeldeanlagen');
}
/** Anleitung, wenn für eine App noch kein Kurzbefehl eingetragen ist */
function kurzbefehlHilfe(app, feld, store, appText) {
    const welche = appText || app;
    const d = document.createElement('div');
    d.className = 'dlg-hg';
    d.innerHTML = `<div class="dlg" role="dialog" aria-label="${esc(app)}">
        <div class="dlg-kopf"><h2>${esc(app)} öffnen</h2><button class="knopf zweit klein" data-d="ab">Schließen</button></div>
        <p>${esc(welche.charAt(0).toUpperCase() + welche.slice(1))} lässt sich aus der Einsatz-App nur über einen Kurzbefehl starten. Einmal je iPad einrichten:</p>
        <ol><li>App „Kurzbefehle“ öffnen, oben rechts „+“.</li><li>Nur die Aktion „App öffnen“ hinzufügen und ${esc(welche)} wählen.</li>
            <li>Den Kurzbefehl „${esc(app)}“ nennen.</li><li>Hier unter Einrichtung bei „Name des Kurzbefehls für ${esc(app)}“ denselben Namen eintragen.</li></ol>
        <div class="reihe mt"><button class="knopf" data-d="einr">Zur Einrichtung</button>${store ? '<button class="knopf zweit" data-d="store">Im App Store anzeigen</button>' : ''}</div></div>`;
    document.body.appendChild(d);
    d.addEventListener('click', (ev) => {
        const b = ev.target.closest('button');
        if (ev.target === d || (b && b.dataset.d === 'ab')) d.remove();
        if (b && b.dataset.d === 'einr') { d.remove(); location.hash = '#/einrichtung'; setTimeout(() => { const f = document.getElementById(feld); if (f) { f.scrollIntoView({ block: 'center' }); f.focus(); } }, 400); }
        if (b && b.dataset.d === 'store' && store) { d.remove(); oeffneExtern(store); }
    });
}
/** Gefahrgut-App (z. B. ERI-Cards, Gefahrstoffdatenbank) über einen Kurzbefehl; UN-Nummer und Stoff in die Zwischenablage */
function oeffneGefahrgut(e) {
    const g = (k) => { for (const s of BLATT) for (const f of s.felder) if (f.k === k) return String(feldWert(e, f) || '').trim(); return ''; };
    const un = g('g_un'), stoff = g('g_stoff');
    const text = [un && `UN ${un}`, stoff].filter((x) => x).join(' – ');
    if (text && navigator.clipboard) navigator.clipboard.writeText(text).then(() => { if (appStart.ggKurz) toast(`${text} kopiert`); }, () => {});
    if (appStart.ggKurz) return starteApp(kurzbefehlUrl(appStart.ggKurz));
    kurzbefehlHilfe('Gefahrgut', 'e-gg-kurz', null, 'die Gefahrgut-App');
}
/** Betreff und Text der Mail zum Einsatzbericht */
function berichtMailText(e) {
    const a = e.alarm || {};
    const betreff = `Einsatzbericht ${a.sw || ''} vom ${datum(e.angelegt)}`.replace(/\s+/g, ' ').trim();
    const text = [`${betreff}, ${uhr(e.angelegt)} Uhr`, a.enr ? `Einsatznummer ${a.enr}` : '', a.adr ? `Einsatzort: ${a.so ? `${a.so}, ` : ''}${a.adr}` : '', '', 'Der Bericht ist als PDF angehängt.'].filter((x, i) => x || i === 3).join('\n');
    return { betreff, text };
}
function blobBase64(blob) {
    return new Promise((res, rej) => {
        const r = new FileReader();
        r.onload = () => res(String(r.result).replace(/^data:[^,]*,/, ''));
        r.onerror = () => rej(r.error);
        r.readAsDataURL(blob);
    });
}
const MAIL_OK = (t) => /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(t);
/**
 * Einsatzbericht per Kurzbefehl an die feste Adresse: Adresse, Betreff, Text, Dateiname und das PDF (Base64)
 * kommen als JSON in die Zwischenablage, dann wird der Kurzbefehl gestartet. Er baut daraus die Mail
 * und leert am Ende die Zwischenablage.
 */
function sendeEinsatzbericht(e, pdf) {
    const an = String(appStart.berichtAn || '').trim();
    if (!an || !MAIL_OK(an)) return berichtHilfe(an ? 'Die E-Mail-Adresse für Einsatzberichte in der Einrichtung ist ungültig.' : 'In der Einrichtung ist noch keine E-Mail-Adresse für Einsatzberichte eingetragen.', 'e-bericht-an');
    if (!appStart.berichtKurz) return berichtHilfe('', 'e-bericht-kurz');
    if (!pdf || !pdf.b64 || !navigator.clipboard) { toast('PDF noch nicht bereit – bitte neu erstellen'); return; }
    const { betreff, text } = berichtMailText(e);
    const daten = JSON.stringify({ an, betreff, text, name: pdf.name, pdf: pdf.b64 });
    const url = kurzbefehlUrl(appStart.berichtKurz); // der Kurzbefehl holt sich den Bericht selbst aus der Zwischenablage
    // Erst wenn der Bericht sicher in der Zwischenablage liegt, den Kurzbefehl starten.
    // Bleibt iPadOS dabei stehen, startet der Knopf in der Leiste den Kurzbefehl von Hand.
    navigator.clipboard.writeText(daten).then(() => {
        berichtBereit(url, pdf.name);
        starteApp(url);
    }, (err) => alert(`Der Bericht konnte nicht in die Zwischenablage gelegt werden (${err && err.message ? err.message : 'abgelehnt'}). Bitte „An Einsatzberichte senden“ noch einmal antippen.`));
}
function berichtBereit(url, name) {
    const alt = $('#teilen-bereit');
    if (alt) alt.remove();
    const d = document.createElement('div');
    d.id = 'teilen-bereit';
    d.className = 'teilen-bereit';
    d.innerHTML = `<span>${esc(name)} liegt für den Kurzbefehl bereit.</span><button class="knopf">Kurzbefehl starten</button><button class="knopf zweit">Schließen</button>`;
    document.body.appendChild(d);
    const [los, zu] = $$('button', d);
    los.onclick = () => starteApp(url);
    zu.onclick = () => d.remove();
    setTimeout(() => d.remove(), 120000);
}
function berichtHilfe(grund, feld) {
    const d = document.createElement('div');
    d.className = 'dlg-hg';
    d.innerHTML = `<div class="dlg" role="dialog" aria-label="Einsatzberichte">
        <div class="dlg-kopf"><h2>Einsatzberichte per Mail</h2><button class="knopf zweit klein" data-d="ab">Schließen</button></div>
        ${grund ? `<p class="rot-text">${esc(grund)}</p>` : ''}
        <p>Der Knopf startet einen Kurzbefehl, der die Mail mit Empfänger, Betreff und PDF fertig erstellt. Einmal je iPad einrichten:</p>
        <ol><li>App „Kurzbefehle“ öffnen, oben rechts „+“, Name „Einsatzbericht senden“.</li>
            <li>Aktion „Wörterbuch abrufen“ hinzufügen, als Eingabe „Kurzbefehl-Eingabe“ wählen.</li>
            <li>Aktion „Wörterbuchwert abrufen“: Wert für Schlüssel <b>pdf</b>.</li>
            <li>Aktion „Base64-Codierung“ auf <b>Decodieren</b> stellen.</li>
            <li>Aktion „Name festlegen“: Name = Variable „Wörterbuch“ antippen und Schlüssel <b>name</b> eintragen.</li>
            <li>Aktion „E-Mail senden“: Inhalt = „Datei mit neuem Namen“, Empfänger = Variable „Wörterbuch“ mit Schlüssel <b>an</b>, Betreff = Variable „Wörterbuch“ mit Schlüssel <b>betreff</b>. „Beim Ausführen anzeigen“ an lassen, dann kann vor dem Senden noch geprüft werden.</li>
            <li>Zum Schluss Aktion „In Zwischenablage kopieren“ mit einem Leerzeichen – das löscht den Bericht wieder aus der Zwischenablage.</li>
            <li>Hier unter Einrichtung bei „Name des Kurzbefehls für Einsatzberichte“ denselben Namen eintragen.</li>
            <li>In den iPad-Einstellungen unter Apps → Kurzbefehle „Aus anderen Apps einsetzen“ auf <b>Erlauben</b> stellen. Sonst bekommt der Kurzbefehl den Bericht nicht und Mail öffnet sich leer.</li></ol>
        <p class="klein-text">Der Mailtext steht zusätzlich unter dem Schlüssel <b>text</b> bereit.</p>
        <div class="reihe mt"><button class="knopf" data-d="einr">Zur Einrichtung</button></div></div>`;
    document.body.appendChild(d);
    d.addEventListener('click', (ev) => {
        const b = ev.target.closest('button');
        if (ev.target === d || (b && b.dataset.d === 'ab')) d.remove();
        if (b && b.dataset.d === 'einr') { d.remove(); location.hash = '#/einrichtung'; setTimeout(() => { const f = document.getElementById(feld); if (f) { f.scrollIntoView({ block: 'center' }); f.focus(); } }, 400); }
    });
}
function oeffneEuroRescue() {
    if (appStart.erKurz) return starteApp(kurzbefehlUrl(appStart.erKurz));
    kurzbefehlHilfe('Euro Rescue', 'e-er-kurz', EURO_RESCUE);
}

// ---------- Verkehrsunfall ----------
const VU_HINWEISE = {
    Elektro: 'Elektro: Fahrzeug als unter Spannung stehend betrachten. Zündung aus, Schlüssel mindestens 5 m entfernen, Hochvolt-Abschaltung laut Rettungskarte. Orange Leitungen und Batterie nicht beschädigen. Batterie mit Wärmebildkamera auf Erwärmung prüfen; Brand braucht viel Wasser und lange Nachkontrolle.',
    Hybrid: 'Hybrid: wie Elektro – Hochvolt-System vorhanden. Fahrzeug kann lautlos „bereit“ sein. Abschaltung laut Rettungskarte.',
    'Gas (LPG/CNG)': 'Gas: auf Zischen oder Geruch achten, Zündquellen fernhalten, Ex-Messung. Bei Brand Behälter-Berstgefahr – Abstand, kühlen.',
    Wasserstoff: 'Wasserstoff: Flamme ist fast unsichtbar – Wärmebildkamera nutzen. Druckentlastung des Tanks möglich, Abstand halten. Abschaltung laut Rettungskarte.',
};
const EURO_RESCUE = 'https://apps.apple.com/de/app/euro-rescue/id1516807765';

function vuObenHtml(e) {
    const fz = feldWert(e, VU[0].felder[0]) || [];
    const antriebe = [...new Set(fz.map((z) => z.antrieb).filter((x) => VU_HINWEISE[x]))];
    const funkspruch = vuFunkspruch(e);
    return `<section class="karte-box">
            <h3>Rettungsdatenblatt</h3>
            <div class="reihe"><button class="knopf" data-vu="rescue">Euro Rescue öffnen</button></div>
            <p class="klein-text">Euro Rescue (kostenlos) enthält die Rettungskarten der Hersteller, auch offline. Die Abfrage über das Kennzeichen macht die Leitstelle.</p>
            ${funkspruch ? `<div class="info mt">${esc(funkspruch.text)}</div><div class="reihe mt"><button class="knopf zweit klein" data-vu="kopieren">Funkspruch kopieren</button><button class="knopf zweit klein" data-vu="protokoll">Ins Funkprotokoll</button></div>`
        : '<p class="klein-text">Kennzeichen unten eintragen – dann steht hier ein fertiger Funkspruch für die Kennzeichenabfrage.</p>'}
        </section>
        ${antriebe.length ? `<section class="karte-box mt"><h3>Hinweise zum Antrieb</h3>${antriebe.map((x) => `<div class="warnung mt">${esc(VU_HINWEISE[x])}</div>`).join('')}<p class="klein-text">Allgemeine Hinweise – maßgeblich ist die Rettungskarte des Fahrzeugs.</p></section>` : ''}`;
}
function vuFunkspruch(e) {
    const fz = feldWert(e, VU[0].felder[0]) || [];
    const kennz = fz.map((z) => String(z.kennz || '').trim()).filter((x) => x);
    if (!kennz.length) return null;
    const b = e.blatt || {};
    const ls = b.fu_leitstelle || 'Leitstelle', von = b.fu_el || 'Einsatzleitung';
    return { ls, von, kennz, text: `${ls} von ${von}: Erbitte Kennzeichenabfrage für Rettungsdatenblatt – ${kennz.join(', ')}. Kommen.` };
}

function vuTab(e, el) {
    el.innerHTML = `
        <p class="klein-text" style="margin-top:0">Verkehrsunfall: Fahrzeuge, Gefahren, Maßnahmen und Zeiten. Alles wird sofort gespeichert und kommt in den Einsatzbericht.</p>
        <div id="vu-oben">${vuObenHtml(e)}</div>
        ${VU.map((s) => `<section class="karte-box abschnitt mt" data-abschnitt="${s.id}" style="padding:0">
            <div style="padding:14px 16px 4px"><h2>${esc(s.titel)}</h2>${s.unter ? `<div class="klein-text">${esc(s.unter)}</div>` : ''}</div>
            <div class="formular" style="padding:8px 16px 16px">${s.felder.map((f) => feldHtml(e, f)).join('')}</div>
        </section>`).join('')}`;
    formularVerhalten(el, VU);
    const oben = () => { const o = $('#vu-oben', el); if (o) o.innerHTML = vuObenHtml(aktuell); };
    el.addEventListener('click', async (ev) => {
        const b = ev.target.closest('[data-vu]');
        if (!b) {
            if (ev.target.closest('[data-tab-del="vu_fz"], [data-tab-add="vu_fz"]')) setTimeout(oben, 300);
            return;
        }
        const fs = vuFunkspruch(aktuell);
        if (b.dataset.vu === 'rescue') oeffneEuroRescue();
        if (b.dataset.vu === 'kopieren' && fs) {
            try { await navigator.clipboard.writeText(fs.text); toast('Funkspruch kopiert'); } catch (err) { toast('Kopieren nicht möglich'); }
        }
        if (b.dataset.vu === 'protokoll' && fs) {
            await aendere((d) => { d.blatt = { ...(d.blatt || {}), fu_log: [...((d.blatt || {}).fu_log || []), { zeit: uhr(Date.now()), von: fs.von, an: fs.ls, inhalt: `Kennzeichenabfrage: ${fs.kennz.join(', ')}` }] }; return d; }, true);
            toast('Im Funkprotokoll (Reiter Funk) eingetragen');
        }
    });
    // Kennzeichen oder Antrieb geändert: Funkspruch und Hinweise auffrischen
    el.addEventListener('input', (ev) => { if (ev.target.dataset.tab === 'vu_fz') oben(); });
}

// ---------- Funk ----------
const FMS = [['1', 'Einsatzbereit über Funk'], ['2', 'Einsatzbereit auf Wache'], ['3', 'Einsatz übernommen'], ['4', 'Am Einsatzort'], ['5', 'Sprechwunsch'], ['6', 'Nicht einsatzbereit'], ['7', 'Patient aufgenommen'], ['8', 'Am Transportziel'], ['0', 'Priorisierter Sprechwunsch']];

/** Vorlage aus der Einrichtung: je Zeile "Zweck; Rufgruppe; TMO/DMO" */
function leseFunkVorlage(text) {
    return String(text || '').split('\n').map((z) => z.split(';').map((x) => x.trim())).filter((t) => t[0] || t[1])
        .map(([zweck, rg, art]) => ({ zweck: zweck || '', rg: rg || '', art: /dmo/i.test(art || '') ? 'DMO' : /tmo/i.test(art || '') ? 'TMO' : '' }));
}

async function funkTab(e, el) {
    const vorlage = leseFunkVorlage(await DB.einst('funkVorlage'));
    const leitstelle = (await DB.einst('funkLeitstelle')) || '';
    if (leitstelle && !(e.blatt || {}).fu_leitstelle) {
        await aendere((d) => { d.blatt = { ...(d.blatt || {}), fu_leitstelle: (d.blatt || {}).fu_leitstelle || leitstelle }; return d; }, true);
        e = aktuell;
    }
    el.innerHTML = `
        <p class="klein-text" style="margin-top:0">Rufnamen, Rufgruppen und Funksprüche dieses Einsatzes. ${vorlage.length ? '' : 'Feste Rufgruppen lassen sich unter Einrichtung → Funk als Vorlage hinterlegen.'}</p>
        ${vorlage.length ? `<div class="reihe"><button class="knopf zweit klein" id="fu-vorlage">Standard-Rufgruppen übernehmen (${vorlage.length})</button></div>` : ''}
        ${FUNK.map((s) => `<section class="karte-box abschnitt mt" data-abschnitt="${s.id}" style="padding:0">
            <div style="padding:14px 16px 4px"><h2>${esc(s.titel)}</h2>${s.unter ? `<div class="klein-text">${esc(s.unter)}</div>` : ''}</div>
            <div class="formular" style="padding:8px 16px 16px">${s.felder.map((f) => feldHtml(e, f)).join('')}</div>
        </section>`).join('')}
        <section class="karte-box mt"><h3>FMS-Status</h3>
            <table class="tab"><tbody>${FMS.map(([n, t]) => `<tr><td style="width:40px"><b>${n}</b></td><td>${esc(t)}</td></tr>`).join('')}</tbody></table>
        </section>`;
    formularVerhalten(el, FUNK);
    if ($('#fu-vorlage')) $('#fu-vorlage').onclick = async () => {
        let neu = 0;
        await aendere((d) => {
            const alt = (d.blatt || {}).fu_rg || [];
            const liste = [...alt];
            for (const v of vorlage) if (!liste.some((z) => z.zweck === v.zweck && z.rg === v.rg)) { liste.push(v); neu++; }
            d.blatt = { ...(d.blatt || {}), fu_rg: liste };
            return d;
        }, true);
        toast(neu ? `${neu} Rufgruppe(n) übernommen` : 'Schon alle vorhanden');
        const det = $('[data-abschnitt="fu2"]', el);
        $('.formular', det).innerHTML = FUNK[1].felder.map((f) => feldHtml(aktuell, f)).join('');
    };
}

// ---------- Atemschutzüberwachung (FwDV 7) ----------
const AS_ZEITEN = [20, 25, 30, 40];
const AS_NAMEN = ['Angriffstrupp', 'Wassertrupp', 'Schlauchtrupp', 'Sicherheitstrupp', 'CSA-Trupp', 'Dekontrupp'];
/** Gerätearten mit vorgeschlagener Einsatzzeit (je Trupp änderbar). PA = übernimmt die allgemeine Einstellung */
const AS_GERAETE = { PA: { name: 'Pressluftatmer', min: null }, MFG: { name: 'Mehrflaschengerät', min: 60 }, CSA: { name: 'CSA', min: 20 } };
const AS_TRUPPZEITEN = [15, 20, 25, 30, 40, 50, 60];
const truppMinuten = (t, minuten) => t.minuten || minuten;
const mmss = (ms) => { const s = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const bar = (x) => { const n = parseFloat(String(x || '').replace(',', '.')); return Number.isFinite(n) ? n : null; };

// Personen im Trupp: Truppführer, Truppmann und (bei Dreiertrupps) Truppmann 2
const AS_PERS = { tf: { lang: 'Truppführer', kurz: 'TF' }, tm: { lang: 'Truppmann', kurz: 'TM' }, tm2: { lang: 'Truppmann 2', kurz: 'TM2' } };
const asWer = (t) => (t && (t.drei === true || (t.drei !== false && t.tm2)) ? ['tf', 'tm', 'tm2'] : ['tf', 'tm']);
const asKurz = (wer) => AS_PERS[wer].kurz;
/** Drücke einer Meldung als Text: „TF 250 / TM 240 / TM2 260 bar“ */
const asDruckText = (t, d) => `${asWer(t).map((w) => `${asKurz(w)} ${(d && d[w]) || '–'}`).join(' / ')} bar`;
const asHatDruck = (t, d) => asWer(t).some((w) => d && d[w]);
const asZielKey = (w) => `ziel${w.charAt(0).toUpperCase()}${w.slice(1)}`;

function normAs(x) {
    const a = x || {};
    return { minuten: a.minuten || 30, ueberwacher: a.ueberwacher || '', trupps: Array.isArray(a.trupps) ? a.trupps : [] };
}

/** Rückzugsdruck nach dem Grundsatz „Rückweg braucht doppelt so viel Luft wie der Hinweg“ (je Person, höchster Wert zählt) */
function rueckzugsDruck(t) {
    const werte = asWer(t).map((w) => [bar(t[`${w}0`]), bar(t[asZielKey(w)])])
        .filter(([a, z]) => a !== null && z !== null && a >= z).map(([a, z]) => 2 * (a - z));
    return werte.length ? Math.max(...werte) : null;
}
function letzterDruck(t) {
    const m = [...(t.meldungen || [])].reverse().find((x) => asWer(t).some((w) => bar(x[w]) !== null));
    if (!m) return null;
    return Math.min(...asWer(t).map((w) => bar(m[w])).filter((x) => x !== null));
}

/** Zustand eines Trupps: Text, Farbe und fällige Erinnerung */
/** Druckwerte einer Person (tf/tm) in zeitlicher Reihenfolge: [{zeit, bar}] inkl. Anfangsdruck */
function druckReihe(t, wer) {
    const r = [];
    const p0 = bar(t[`${wer}0`]);
    if (p0 !== null && t.start) r.push({ zeit: t.start, bar: p0 });
    for (const m of t.meldungen || []) { const v = bar(m[wer]); if (v !== null) r.push({ zeit: m.zeit, bar: v }); }
    return r;
}

const AS_RESTDRUCK = 60;      // ab hier Restdruckbereich (Warnsignal der Geräte liegt um 55 bar)
const AS_VERBRAUCH_FAKTOR = 1.3; // „hoher Verbrauch“ ab 30 % über dem Verbrauch, den die erwartete Einsatzzeit zulässt

/**
 * Prüft einen Trupp und liefert alle Hinweise (rot/gelb) plus Verbrauch und Prognose je Person.
 * Grundlage: Druckabfrage bei 1/3 und 2/3 der erwarteten Einsatzzeit, Rückweg braucht doppelt so viel Luft wie der Hinweg.
 */
function truppPruefung(t, minutenAlle, jetzt) {
    const minuten = truppMinuten(t, minutenAlle);
    const hinweise = [];
    const werte = {};
    if (!t.start || t.ende) return { minuten, hinweise, werte };
    const T = minuten * 60000, lauf = jetzt - t.start;
    const rz = rueckzugsDruck(t);
    const rot = (text, marke) => hinweise.push({ stufe: 'rot', text, marke });
    const gelb = (text, marke) => hinweise.push({ stufe: 'gelb', text, marke });
    for (const wer of asWer(t)) {
        const reihe = druckReihe(t, wer);
        if (!reihe.length) continue;
        const kurz = asKurz(wer);
        const p0 = reihe[0].bar, letzt = reihe[reihe.length - 1];
        // Ablesefehler: Druck darf nicht steigen
        for (let i = 1; i < reihe.length; i++) {
            if (reihe[i].bar > reihe[i - 1].bar + 5) gelb(`${kurz}: Druck gestiegen (${reihe[i - 1].bar} → ${reihe[i].bar} bar) – Ablesefehler? Nachfragen`, `steigt-${wer}-${i}`);
        }
        if (reihe.length < 2) continue;
        const min = (letzt.zeit - t.start) / 60000;
        const rate = min > 0.5 ? (p0 - letzt.bar) / min : null; // bar pro Minute
        const erwartet = (p0 - AS_RESTDRUCK) / minuten;
        const grenze = rz !== null ? Math.max(rz, AS_RESTDRUCK) : AS_RESTDRUCK;
        let prognose = null;
        if (rate && rate > 0) prognose = (letzt.bar - grenze) / rate - (jetzt - letzt.zeit) / 60000;
        werte[wer] = { letzt: letzt.bar, rate, erwartet, prognose };
        if (letzt.bar <= AS_RESTDRUCK) rot(`${kurz}: nur noch ${letzt.bar} bar – Restdruckbereich, Trupp sofort zurück`, `rest-${wer}`);
        else if (rz !== null && letzt.bar <= rz && !t.rueckzug) rot(`RÜCKZUG! ${kurz}: ${letzt.bar} bar ≤ Rückzugsdruck ${rz} bar`, `rz-${wer}`);
        else if (!t.ziel && !t.rueckzug && letzt.bar <= p0 / 2) rot(`${kurz}: Hälfte der Luft verbraucht (${letzt.bar} von ${p0} bar), Ziel nicht gemeldet – Rückzug einleiten`, `halb-${wer}`);
        if (rate && min >= 2 && rate > erwartet * AS_VERBRAUCH_FAKTOR) gelb(`${kurz}: hoher Luftverbrauch ${zahlDe(rate, 1)} bar/min (passend zur Einsatzzeit wären ≈ ${zahlDe(erwartet, 1)})`, `verbrauch-${wer}-${reihe.length}`);
        if (prognose !== null && prognose <= 5 && !t.rueckzug && letzt.bar > grenze) gelb(`${kurz}: erreicht in ca. ${Math.max(0, Math.round(prognose))} min ${rz !== null ? 'den Rückzugsdruck' : 'den Restdruckbereich'}`, `prognose-${wer}`);
    }
    // Unterschied zwischen den Trägern bei derselben Meldung
    const m = [...(t.meldungen || [])].reverse().find((x) => asWer(t).filter((w) => bar(x[w]) !== null).length >= 2);
    if (m) {
        const da = asWer(t).filter((w) => bar(m[w]) !== null);
        const ws = da.map((w) => bar(m[w]));
        if (Math.max(...ws) - Math.min(...ws) >= 50) gelb(`Großer Unterschied ${da.map(asKurz).join('/')} (${da.map((w) => m[w]).join(' / ')} bar) – Verbrauch des Trupps richtet sich nach dem Schwächeren`, `diff-${m.zeit}`);
    }
    // Zeit
    const gemeldetNach = (ms) => (t.meldungen || []).some((x) => x.zeit >= t.start + ms - 60000);
    if (lauf >= T) rot(`Erwartete Einsatzzeit (${minuten} min) erreicht – Trupp ansprechen`, 'ende');
    else if (lauf >= (2 * T) / 3 && !gemeldetNach((2 * T) / 3)) gelb('Druck abfragen (2/3 der Einsatzzeit)', '23');
    else if (lauf >= T / 3 && !gemeldetNach(T / 3)) gelb('Druck abfragen (1/3 der Einsatzzeit)', '13');
    return { minuten, hinweise, werte };
}

/** Zustand eines Trupps: wichtigster Hinweis als Text und Farbe */
function truppZustand(t, minutenAlle, jetzt) {
    if (!t.start) return { text: 'Noch nicht angeschlossen', farbe: 'grau', hinweise: [] };
    if (t.ende) return { text: `Beendet nach ${mmss(t.ende - t.start)} min`, farbe: 'grau', hinweise: [] };
    const p = truppPruefung(t, minutenAlle, jetzt);
    const erster = p.hinweise.find((h) => h.stufe === 'rot') || p.hinweise.find((h) => h.stufe === 'gelb');
    if (erster) return { text: erster.text, farbe: erster.stufe, marke: erster.marke, hinweise: p.hinweise, werte: p.werte };
    const text = t.dekon ? 'In der Dekontamination' : t.rueckzug ? (t.geraet === 'CSA' ? 'Auf dem Rückzug – Dekon bereithalten' : 'Auf dem Rückzug') : t.ziel ? 'Am Einsatzziel' : 'Im Einsatz';
    return { text, farbe: 'gruen', hinweise: [], werte: p.werte };
}

// ---------- Atemschutz: Reiter blinkt bei Erinnerung/Warnung – nur auf dem iPad, das die Überwachung führt ----------
// „Überwacht hier“ = auf diesem iPad wurde im Reiter Atemschutz etwas eingetragen (nur lokal, wird nicht abgeglichen)
function asHierLesen() { try { return JSON.parse(localStorage.getItem('ffrAsHier') || '{}'); } catch (err) { return {}; } }
function asHierMerken(id) {
    const m = asHierLesen();
    m[id] = Date.now();
    for (const k of Object.keys(m)) if (Date.now() - m[k] > 7 * 86400000) delete m[k];
    try { localStorage.setItem('ffrAsHier', JSON.stringify(m)); } catch (err) { /* egal */ }
}
function asWarnungAktiv(e) {
    const as = normAs(e.atemschutz), jetzt = Date.now();
    return as.trupps.some((t) => t.start && !t.ende && truppZustand(t, as.minuten, jetzt).hinweise.length > 0);
}
setInterval(() => {
    if (document.hidden || !aktuell) return;
    const a = $('.reiter a[href$="/as"]');
    if (!a) return;
    const an = !a.classList.contains('aktiv') && !!asHierLesen()[aktuell.id] && asWarnungAktiv(aktuell);
    a.classList.toggle('blinkt', an);
}, 1000);

let asTon = null;
function piep() {
    try {
        asTon = asTon || new (window.AudioContext || window.webkitAudioContext)();
        const o = asTon.createOscillator(), g = asTon.createGain();
        o.frequency.value = 880; g.gain.value = 0.25;
        o.connect(g); g.connect(asTon.destination);
        o.start(); o.stop(asTon.currentTime + 0.35);
    } catch (err) { /* ohne Ton */ }
}

const AS_DRUECKE = Array.from({ length: 26 }, (_, i) => 300 - i * 10); // 300 … 50 bar
const AS_ANFANG = ['300', '270', '200'];
const AS_TAETIGKEIT = ['Menschenrettung', 'Brandbekämpfung', 'Erkundung', 'Absuchen', 'Belüftung', 'Bereitstellung', 'Technische Hilfe', 'Gefahrstoff'];
const AS_ORT = ['EG', '1. OG', '2. OG', '3. OG', 'DG', 'Keller', 'Tiefgarage', 'Halle', 'Außen'];

/** Auswahl der Drücke je Träger per Antippen. Ergebnis: {tf, tm[, tm2]} oder null (abgebrochen) */
function druckDialog(titel, vorschlag, ohneErlaubt, wer = ['tf', 'tm']) {
    return new Promise((fertig) => {
        const alt = $('#druck-dlg'); if (alt) alt.remove();
        const wahl = Object.fromEntries(wer.map((w) => [w, vorschlag && vorschlag[w] ? String(vorschlag[w]) : '']));
        const d = document.createElement('div');
        d.id = 'druck-dlg'; d.className = 'dlg-hg';
        const raster = (wer) => `<div class="druck-raster">${AS_DRUECKE.map((v) => `<button type="button" class="chip${wahl[wer] === String(v) ? ' an' : ''}" data-wer="${wer}" data-bar="${v}">${v}</button>`).join('')}</div>`;
        d.innerHTML = `<div class="dlg" role="dialog" aria-label="${esc(titel)}">
            <div class="dlg-kopf"><h2>${esc(titel)}</h2><button class="knopf zweit klein" data-d="ab">Abbrechen</button></div>
            ${wer.map((w, i) => `<h3${i ? ' class="mt"' : ''}>${AS_PERS[w].lang} (bar) <input class="druck-hand" data-hand="${w}" inputmode="numeric" placeholder="eintippen" value="${esc(wahl[w])}">${i ? ` <button type="button" class="chip klein" data-gleich="${w}">wie TF</button>` : ''}</h3>${raster(w)}`).join('')}
            <div class="reihe mt"><button class="knopf" data-d="ok">Übernehmen</button>${ohneErlaubt ? '<button class="knopf zweit" data-d="ohne">Ohne Druck</button>' : ''}</div>
        </div>`;
        document.body.appendChild(d);
        const zeige = () => {
            $$('[data-wer]', d).forEach((b) => b.classList.toggle('an', wahl[b.dataset.wer] === b.dataset.bar));
            $$('[data-hand]', d).forEach((i) => { if (document.activeElement !== i) i.value = wahl[i.dataset.hand]; });
        };
        d.addEventListener('input', (ev) => {
            const i = ev.target.closest('[data-hand]');
            if (!i) return;
            const v = i.value.replace(/[^\d]/g, '').slice(0, 3);
            if (i.value !== v) i.value = v;
            wahl[i.dataset.hand] = v;
            zeige();
        });
        d.addEventListener('click', (ev) => {
            const b = ev.target.closest('button');
            if (!b) return;
            if (b.dataset.wer) { wahl[b.dataset.wer] = wahl[b.dataset.wer] === b.dataset.bar ? '' : b.dataset.bar; zeige(); return; }
            if (b.dataset.gleich) { wahl[b.dataset.gleich] = wahl.tf; zeige(); return; }
            if (b.dataset.d === 'ab') { d.remove(); fertig(null); return; }
            if (b.dataset.d === 'ohne') { d.remove(); fertig(Object.fromEntries(wer.map((w) => [w, '']))); return; }
            if (b.dataset.d === 'ok') {
                if (!wer.some((w) => wahl[w]) && !ohneErlaubt) { toast('Druck antippen oder eintippen'); return; }
                if (wer.some((w) => wahl[w] && (Number(wahl[w]) < 0 || Number(wahl[w]) > 350))) { toast('Druck zwischen 0 und 350 bar'); return; }
                d.remove(); fertig({ ...wahl });
            }
        });
    });
}

async function asTab(e, el) {
    let as = normAs(e.atemschutz);
    // Atemschutzgeräteträger: Gruppen aus dem Adapter (Groß Reken, Klein Reken, Maria Veen …), sonst die Liste dieses iPads
    const agtGruppen = (await DB.einst('agtGruppen')) || [];
    const abc = (a, b) => a.localeCompare(b, 'de', { sensitivity: 'base' });
    for (const g of agtGruppen) g.namen = [...g.namen].sort(abc);
    const agt = agtGruppen.length ? [...new Set(agtGruppen.flatMap((g) => g.namen))] : [...new Set(String((await DB.einst('agtListe')) || '').split('\n').map((x) => x.trim()).filter((x) => x))].sort(abc);
    const agtOffen = new Map(); // je Feld (Trupp + Truppführer/Truppmann, Überwachung) die angetippte Gruppe
    /** Namen zur Auswahl: bei Gruppen erst die Gruppe antippen, dann erscheinen ihre Namen (je Feld für sich) */
    const agtChips = (aktiv, chip, feldKey) => {
        if (!agtGruppen.length) return agt.map(chip).join('');
        const offen = agtOffen.has(feldKey) ? agtOffen.get(feldKey) : -1;
        const g = agtGruppen[offen];
        const gewaehlt = aktiv.filter((n) => n && !(g && g.namen.includes(n)) && agt.includes(n));
        return agtGruppen.map((x, i) => `<button type="button" class="chip agt-gruppe${i === offen ? ' an' : ''}" data-agtg="${i}" data-agtk="${esc(feldKey)}" aria-expanded="${i === offen}">${esc(x.name)} <small>${x.namen.length}</small></button>`).join('')
            + (g ? `<div class="agt-namen">${g.namen.length ? g.namen.map(chip).join('') : '<span class="klein-text">Keine Namen in dieser Gruppe.</span>'}</div>` : '')
            + gewaehlt.map(chip).join('');
    };
    const gemeldet = new Set(); // Erinnerungen, die schon gepiept haben
    const bearbeiten = new Set(); // laufende Trupps, deren Angaben gerade geändert werden
    let neuGeraet = 'PA';
    let asPdf = null;
    const trupp = (x, id) => x.trupps.find((t) => t.id === id);
    const speichere = async (fn, text) => {
        asHierMerken(aktuell.id);
        await aendere((d) => {
            const x = normAs(d.atemschutz);
            x.ueberwacher = as.ueberwacher;
            fn(x);
            d.atemschutz = x;
            if (text) d.verlauf.push({ zeit: Date.now(), text: `Atemschutz: ${text}` });
            return d;
        }, true);
        as = normAs(aktuell.atemschutz);
        zeichne();
    };
    const personen = (t) => asWer(t).filter((w) => t[w]).map((w) => `${asKurz(w)} ${t[w]}`).join(', ');
    const fahrzeuge = () => [...new Set([...(aktuell.kraefte || []).map((k) => k.name), ...aaoListe((aktuell.alarm || {}).aao)])];
    const auftragText = (t) => [t.taetigkeit, t.ort, t.frei].filter((y) => y).join(' · ');
    const imEinsatz = () => new Set(as.trupps.filter((t) => !t.ende).flatMap((t) => asWer(t).map((w) => t[w])).filter((y) => y));

    const chipsWahl = (feld, liste, wert, id, klein, frei) => [...liste, ...(wert && !liste.includes(wert) && frei ? [wert] : [])].map((v) => `<button type="button" class="chip${klein ? ' klein' : ''}${wert === v ? ' an' : ''}" data-setze="${feld}" data-wert="${esc(v)}" data-id="${esc(id)}">${esc(v)}</button>`).join('')
        + (frei ? `<button type="button" class="chip${klein ? ' klein' : ''}" data-frei="${feld}" data-id="${esc(id)}">${esc(frei)}</button>` : '');

    function vorbereitungHtml(t) {
        const belegt = imEinsatz();
        const namen = (feld) => {
            const andere = asWer(t).filter((w) => w !== feld).map((w) => t[w]);
            return `${agtChips([t[feld]], (n) => `<button type="button" class="chip${t[feld] === n ? ' an' : ''}${andere.includes(n) || (belegt.has(n) && t[feld] !== n) ? ' aus' : ''}" data-setze="${feld}" data-wert="${esc(n)}" data-id="${esc(t.id)}">${esc(n)}</button>`, `${t.id}|${feld}`)}
                <button type="button" class="chip" data-frei="${feld}" data-id="${esc(t.id)}">${t[feld] && !agt.includes(t[feld]) ? esc(t[feld]) : 'Name …'}</button>`;
        };
        const fz = fahrzeuge();
        return `<div class="as-wahl mt">
            <div><span>Truppführer</span><div class="chips">${namen('tf')}</div></div>
            <div><span>Truppmann</span><div class="chips">${namen('tm')}</div></div>
            ${asWer(t).includes('tm2') ? `<div><span>Truppmann 2</span><div class="chips">${namen('tm2')}<button type="button" class="chip klein" data-drei="aus" data-id="${esc(t.id)}">3. Träger entfernen</button></div></div>`
        : `<div><span>Dreiertrupp</span><div class="chips"><button type="button" class="chip" data-drei="an" data-id="${esc(t.id)}">+ 3. Atemschutzgeräteträger</button></div></div>`}
            ${agt.length || agtGruppen.length ? '' : '<p class="klein-text">Tipp: Namen der Atemschutzgeräteträger unter Einrichtung hinterlegen – dann nur noch antippen.</p>'}
            <div><span>Einsatzzeit dieses Trupps</span><div class="chips">${[...AS_TRUPPZEITEN, ...(AS_TRUPPZEITEN.includes(truppMinuten(t, as.minuten)) ? [] : [truppMinuten(t, as.minuten)])].map((m) => `<button type="button" class="chip klein${truppMinuten(t, as.minuten) === m ? ' an' : ''}" data-tminuten="${m}" data-id="${esc(t.id)}">${m} min</button>`).join('')}<button type="button" class="chip klein" data-tminuten-frei="${esc(t.id)}">andere …</button></div></div>
            <div><span>Anfangsdruck TF</span><div class="chips">${chipsWahl('tf0', AS_ANFANG, t.tf0, t.id)}<button type="button" class="chip${t.tf0 && !AS_ANFANG.includes(t.tf0) ? ' an' : ''}" data-anfang="tf0" data-id="${esc(t.id)}">${t.tf0 && !AS_ANFANG.includes(t.tf0) ? `${esc(t.tf0)} bar` : 'anderer'}</button></div></div>
            ${asWer(t).filter((w) => w !== 'tf').map((w) => `<div><span>Anfangsdruck ${asKurz(w)}</span><div class="chips">${chipsWahl(`${w}0`, AS_ANFANG, t[`${w}0`], t.id)}<button type="button" class="chip${t[`${w}0`] && !AS_ANFANG.includes(t[`${w}0`]) ? ' an' : ''}" data-anfang="${w}0" data-id="${esc(t.id)}">${t[`${w}0`] && !AS_ANFANG.includes(t[`${w}0`]) ? `${esc(t[`${w}0`])} bar` : 'anderer'}</button></div></div>`).join('')}
            <div><span>Fahrzeug</span><div class="chips">${chipsWahl('fz', fz, t.fz, t.id, true, '+ anderes …')}</div></div>
            <div><span>Auftrag</span><div class="chips">${chipsWahl('taetigkeit', AS_TAETIGKEIT, t.taetigkeit, t.id, true, '+ eigener …')}</div></div>
            <div><span>Wo</span><div class="chips">${chipsWahl('ort', AS_ORT, t.ort, t.id, true, '+ eigener …')}<button type="button" class="chip klein" data-frei="frei" data-id="${esc(t.id)}">${t.frei ? esc(t.frei) : 'Zusatz …'}</button></div></div>
        </div>
        ${t.start ? '' : '<div class="reihe mt"><button class="knopf" data-as="start">Angeschlossen – Zeit läuft</button><button class="knopf zweit klein" data-as="weg">Trupp löschen</button></div>'}`;
    }
    const geraetHtml = (t) => `<div class="as-wahl mt"><div><span>Gerät</span><div class="chips">${Object.entries(AS_GERAETE).map(([k, g]) => `<button type="button" class="chip${(t.geraet || 'PA') === k ? ' an' : ''}" data-geraet="${k}" data-id="${esc(t.id)}">${esc(g.name)}</button>`).join('')}</div></div></div>`;
    const hinweiseHtml = (z) => {
        const weitere = (z.hinweise || []).filter((h) => h.text !== z.text);
        const w = z.werte || {};
        const verbrauch = ['tf', 'tm', 'tm2'].filter((k) => w[k] && w[k].rate).map((k) => `${asKurz(k)} ${w[k].letzt} bar · ${zahlDe(w[k].rate, 1)} bar/min${w[k].prognose !== null && w[k].prognose < 60 ? ` · Grenze in ca. ${Math.max(0, Math.round(w[k].prognose))} min` : ''}`);
        return `${weitere.map((h) => `<div class="as-hinweis ${h.stufe}">${esc(h.text)}</div>`).join('')}${verbrauch.length ? `<div class="klein-text">${esc(verbrauch.join('   |   '))}</div>` : ''}`;
    };

    function truppHtml(t) {
        const z = truppZustand(t, as.minuten, Date.now());
        const rz = rueckzugsDruck(t);
        const T = truppMinuten(t, as.minuten) * 60000;
        const anteil = t.start ? Math.min(1, ((t.ende || Date.now()) - t.start) / T) : 0;
        const laeuft = t.start && !t.ende;
        return `<section class="karte-box as-trupp as-${z.farbe}" data-trupp="${esc(t.id)}">
            <div class="as-kopf">
                <div><h2><button type="button" class="as-name" data-umbenennen="${esc(t.id)}" title="Umbenennen">${esc(t.name)} ✎</button>${t.st ? ' <span class="marke">Sicherheitstrupp</span>' : ''}${t.geraet && t.geraet !== 'PA' ? ` <span class="marke ${t.geraet === 'CSA' ? 'csa' : 'mfg'}">${esc(AS_GERAETE[t.geraet].name)}</span>` : ''} <span class="klein-text">${truppMinuten(t, as.minuten)} min</span></h2>
                    <div class="klein-text">${esc([t.ruf, auftragText(t)].filter((y) => y).join(' · ') || (t.start ? '' : 'Antippen: Personen, Druck, Auftrag'))}</div></div>
                <div class="as-uhr" data-uhr="${esc(t.id)}">${t.start ? mmss((t.ende || Date.now()) - t.start) : '–:––'}</div>
            </div>
            <div class="as-balken"><div style="width:${(anteil * 100).toFixed(1)}%"></div><i style="left:33.3%"></i><i style="left:66.6%"></i></div>
            <div class="as-zustand" data-zustand="${esc(t.id)}">${esc(z.text)}</div>
            <div class="as-hinweise" data-hinweise="${esc(t.id)}">${hinweiseHtml(z)}</div>
            ${!t.ende ? geraetHtml(t) : ''}
            ${!t.start || bearbeiten.has(t.id) ? vorbereitungHtml(t) : ''}
            ${laeuft ? `<div class="as-druck mt">
                <button class="knopf" data-as="druck">Druck melden</button>
                ${!t.ziel ? '<button class="knopf zweit" data-as="ziel">Am Ziel</button>' : ''}
                ${!t.rueckzug ? '<button class="knopf zweit" data-as="rueckzug">Rückzug</button>' : ''}
                ${t.geraet === 'CSA' && !t.dekon ? '<button class="knopf zweit" data-as="dekon">Dekon begonnen</button>' : ''}
                <button class="knopf gefahr" data-as="ende">${t.geraet === 'CSA' ? 'Dekon fertig, abgelegt' : 'Atemschutz abgelegt'}</button>
                <button class="knopf zweit klein" data-as="bearbeiten">${bearbeiten.has(t.id) ? 'Fertig' : 'Bearbeiten'}</button>
            </div>` : ''}
            ${t.geraet === 'CSA' && t.start && !t.ende ? '<div class="warnung mt">CSA: Luft für Rückweg UND Dekontamination einplanen. Dekonplatz und Dekontrupp vor dem Rückzug bereit?</div>' : ''}
            ${t.start ? `<div class="klein-text mt">${esc(personen(t))}${asWer(t).some((w) => t[`${w}0`]) ? ` · Anfangsdruck ${esc(asWer(t).map((w) => t[`${w}0`] || '–').join(' / '))} bar` : ''}${rz !== null ? ` · <b>Rückzug spätestens bei ${rz} bar</b>` : ''}</div>
            <table class="tab mt"><tbody>
                <tr><td>${uhr(t.start)}</td><td>Angeschlossen</td></tr>
                ${(t.meldungen || []).map((m) => `<tr><td>${uhr(m.zeit)}</td><td>${esc(m.text || 'Druck')}${asHatDruck(t, m) ? `: ${esc(asDruckText(t, m))}` : ''}</td></tr>`).join('')}
                ${t.ende ? `<tr><td>${uhr(t.ende)}</td><td>Atemschutz abgelegt (${mmss(t.ende - t.start)} min)</td></tr>` : ''}
            </tbody></table>` : ''}
        </section>`;
    }

    function zeichne() {
        const y = $('#haupt').scrollTop;
        const aktiv = as.trupps.filter((t) => t.start && !t.ende).length;
        const nachweis = as.trupps.filter((t) => t.start && t.ende);
        el.innerHTML = `
            <section class="karte-box">
                <div class="as-oben">
                    <h2>Atemschutzüberwachung</h2>
                    <div class="as-export">
                        ${asPdf ? '<button class="knopf klein" data-asteilen="mail">Per Mail</button><button class="knopf zweit klein" data-asteilen="ansehen">Ansehen</button><button class="knopf zweit klein" data-asteilen="teilen">AirDrop / Drucken</button>' : ''}
                        <button class="knopf klein" data-aspdf>${asPdf ? 'PDF neu erstellen' : 'Protokoll als PDF'}</button>
                    </div>
                </div>
                <div class="as-wahl mt">
                    <div><span>Erwartete Einsatzzeit Pressluftatmer (Vorgabe für neue Trupps)</span><div class="chips">${[...AS_ZEITEN, ...(AS_ZEITEN.includes(as.minuten) ? [] : [as.minuten])].map((m) => `<button type="button" class="chip${as.minuten === m ? ' an' : ''}" data-minuten="${m}">${m} min</button>`).join('')}<button type="button" class="chip" data-minuten-frei>andere …</button></div></div>
                    <div><span>Überwachung durch</span><div class="chips">${agtGruppen.length
        ? agtChips([as.ueberwacher], (n) => `<button type="button" class="chip klein${as.ueberwacher === n ? ' an' : ''}" data-ueberwacher="${esc(n)}">${esc(n)}</button>`, 'ueberwacher') + (as.ueberwacher && !agt.includes(as.ueberwacher) ? `<button type="button" class="chip klein an" data-ueberwacher="${esc(as.ueberwacher)}">${esc(as.ueberwacher)}</button>` : '')
        : [...new Set([...agt, as.ueberwacher].filter((x) => x))].map((n) => `<button type="button" class="chip klein${as.ueberwacher === n ? ' an' : ''}" data-ueberwacher="${esc(n)}">${esc(n)}</button>`).join('')}<button type="button" class="chip klein" data-ueberwacher-frei>Name …</button></div></div>
                    <div><span>Gerät für neue Trupps</span><div class="chips">${Object.entries(AS_GERAETE).map(([k, g]) => `<button type="button" class="chip${neuGeraet === k ? ' an' : ''}" data-neugeraet="${k}">${esc(g.name)}</button>`).join('')}</div></div>
                    <div><span>Trupp anlegen</span><div class="chips">${AS_NAMEN.map((n) => `<button type="button" class="chip" data-neu="${esc(n)}">+ ${esc(n)}</button>`).join('')}
                        <button type="button" class="chip" data-neu-frei>+ Eigener Trupp …</button>
                        ${as.trupps.length ? '' : '<button type="button" class="chip" data-standard>+ Angriffs-, Wasser- und Sicherheitstrupp</button>'}</div></div>
                </div>
                <p class="klein-text">${aktiv ? `${aktiv} Trupp(s) unter Atemschutz. ` : ''}Erinnerung zur Druckabfrage bei 1/3 und 2/3, Warnung bei Ablauf. Nur solange die App offen ist; Ton nur, wenn das iPad nicht stumm ist.</p>
            </section>
            ${as.trupps.map(truppHtml).join('')}
            ${nachweis.length ? `<section class="karte-box mt"><h3>Atemschutznachweis</h3><table class="tab"><thead><tr><th>Name</th><th>Trupp</th><th>Datum</th><th>Dauer</th></tr></thead><tbody>
                ${nachweis.flatMap((t) => asWer(t).map((w) => t[w]).filter((p) => p).map((p) => `<tr><td>${esc(p)}</td><td>${esc(t.name)}</td><td>${datum(t.start)} ${uhr(t.start)}</td><td>${mmss(t.ende - t.start)} min</td></tr>`)).join('')}
            </tbody></table></section>` : ''}`;
        $('#haupt').scrollTop = y;
    }
    zeichne();

    // Uhr und Erinnerungen jede Sekunde
    const takt = setInterval(() => {
        if (!el.isConnected) { clearInterval(takt); return; }
        const jetzt = Date.now();
        for (const t of as.trupps) {
            if (!t.start || t.ende) continue;
            const u = $(`[data-uhr="${CSS.escape(t.id)}"]`, el);
            if (u) u.textContent = mmss(jetzt - t.start);
            const z = truppZustand(t, as.minuten, jetzt);
            const zs = $(`[data-zustand="${CSS.escape(t.id)}"]`, el);
            const hw = $(`[data-hinweise="${CSS.escape(t.id)}"]`, el);
            if (hw) { const h = hinweiseHtml(z); if (hw.innerHTML !== h) hw.innerHTML = h; }
            if (zs && zs.textContent !== z.text) {
                zs.textContent = z.text;
                const sec = zs.closest('.as-trupp');
                sec.className = `karte-box as-trupp as-${z.farbe}`;
                const bal = $('.as-balken div', sec);
                if (bal) bal.style.width = `${Math.min(100, ((jetzt - t.start) / (truppMinuten(t, as.minuten) * 60000)) * 100).toFixed(1)}%`;
            }
            for (const h of z.hinweise || []) {
                if (h.marke && !gemeldet.has(`${t.id}|${h.marke}`)) { gemeldet.add(`${t.id}|${h.marke}`); piep(); if (h.stufe === 'rot') setTimeout(piep, 450); toast(`${t.name}: ${h.text}`); }
            }
        }
    }, 1000);

    const neuerTrupp = (a, typ) => {
        const gleich = a.trupps.filter((t) => t.name.startsWith(typ)).length;
        const geraet = typ === 'CSA-Trupp' ? 'CSA' : neuGeraet;
        a.trupps.push({ id: neueId(), name: `${typ}${gleich ? ` ${gleich + 1}` : ''}`, st: typ === 'Sicherheitstrupp', geraet, minuten: AS_GERAETE[geraet].min || a.minuten, tf0: '300', tm0: '300', taetigkeit: typ === 'Sicherheitstrupp' ? 'Bereitstellung' : typ === 'CSA-Trupp' ? 'Gefahrstoff' : '', meldungen: [] });
    };
    const setzeFeld = (id, feld, wert) => speichere((a) => {
        const y = trupp(a, id); if (!y) return;
        y[feld] = y[feld] === wert && !['tf0', 'tm0', 'tm20'].includes(feld) ? '' : wert;
        if (feld === 'fz') y.ruf = y.fz ? `${y.name} ${y.fz}` : '';
        y.auftrag = [y.taetigkeit, y.ort, y.frei].filter((v) => v).join(' · ');
    });

    el.addEventListener('click', async (ev) => {
        const b = ev.target.closest('button');
        if (!b) return;
        try { asTon = asTon || new (window.AudioContext || window.webkitAudioContext)(); if (asTon.state === 'suspended') asTon.resume(); } catch (err) { /* ohne Ton */ }
        if (b.dataset.minuten) { const m = Number(b.dataset.minuten); await speichere((a) => { a.minuten = m; a.trupps.forEach((y) => { if (!y.start && (y.geraet || 'PA') === 'PA') y.minuten = m; }); }); return; }
        if (b.dataset.agtg !== undefined) { const i = Number(b.dataset.agtg), k = b.dataset.agtk || ''; if (agtOffen.get(k) === i) agtOffen.delete(k); else agtOffen.set(k, i); zeichne(); return; }
        if (b.dataset.ueberwacher !== undefined) { as.ueberwacher = as.ueberwacher === b.dataset.ueberwacher ? '' : b.dataset.ueberwacher; await speichere(() => {}); return; }
        if (b.hasAttribute('data-ueberwacher-frei')) { const n = prompt('Atemschutzüberwachung durch:', as.ueberwacher || ''); if (n !== null) { as.ueberwacher = n.trim(); await speichere(() => {}); } return; }
        if (b.dataset.neu) { await speichere((a) => neuerTrupp(a, b.dataset.neu)); return; }
        if (b.hasAttribute('data-neu-frei')) {
            const n = (prompt('Name des Trupps (z. B. Rettungstrupp, 2. Angriffstrupp DLK):') || '').trim().slice(0, 40);
            if (n) await speichere((a) => { neuerTrupp(a, n); a.trupps[a.trupps.length - 1].name = n; });
            return;
        }
        const minFrage = (alt) => { const m = parseInt(prompt('Einsatzzeit in Minuten:', alt || '') || '', 10); return Number.isFinite(m) && m >= 5 && m <= 240 ? m : null; };
        if (b.hasAttribute('data-minuten-frei')) { const m = minFrage(as.minuten); if (m) await speichere((a) => { a.minuten = m; a.trupps.forEach((y) => { if (!y.start && (y.geraet || 'PA') === 'PA') y.minuten = m; }); }); return; }
        if (b.dataset.tminutenFrei) { const id = b.dataset.tminutenFrei; const m = minFrage(truppMinuten(trupp(as, id), as.minuten)); if (m) await speichere((a) => { trupp(a, id).minuten = m; }); return; }
        if (b.hasAttribute('data-standard')) { await speichere((a) => ['Angriffstrupp', 'Wassertrupp', 'Sicherheitstrupp'].forEach((n) => neuerTrupp(a, n))); return; }
        if (b.dataset.setze) { await setzeFeld(b.dataset.id, b.dataset.setze, b.dataset.wert); return; }
        if (b.dataset.drei) {
            const an = b.dataset.drei === 'an';
            const t = trupp(as, b.dataset.id);
            if (!an && t.start && (t.meldungen || []).some((m) => m.tm2) && !confirm('Dritten Träger entfernen? Seine Druckwerte bleiben im Protokoll, werden aber nicht mehr angezeigt.')) return;
            await speichere((a) => { const y = trupp(a, b.dataset.id); y.drei = an; if (an) { if (!y.tm20) y.tm20 = y.tm0 || '300'; } else { y.tm2 = ''; y.tm20 = ''; } });
            return;
        }
        if (b.hasAttribute('data-aspdf')) {
            b.disabled = true; b.textContent = 'PDF wird erstellt …';
            try { asPdf = await erstelleAsPdf(await DB.hole(aktuell.id)); toast(`Fertig: ${asPdf.name}`); } catch (err) { console.error(err); alert(`PDF konnte nicht erstellt werden: ${err.message}`); }
            zeichne();
            return;
        }
        if (b.dataset.asteilen && asPdf) {
            const a = aktuell.alarm || {};
            if (b.dataset.asteilen === 'mail') {
                const betreff = `Atemschutzüberwachung ${a.sw || ''} vom ${datum(aktuell.angelegt)}`.replace(/\s+/g, ' ').trim();
                teileDatei(asPdf.blob, asPdf.name, { title: betreff, text: `${betreff}, ${uhr(aktuell.angelegt)} Uhr${a.enr ? `, Einsatznummer ${a.enr}` : ''}\n\nDas Protokoll der Atemschutzüberwachung ist als PDF angehängt.` });
            } else if (b.dataset.asteilen === 'ansehen') {
                const url = URL.createObjectURL(asPdf.blob);
                const l = document.createElement('a'); l.href = url; l.target = '_blank'; l.rel = 'noopener';
                document.body.appendChild(l); l.click(); l.remove();
                setTimeout(() => URL.revokeObjectURL(url), 5 * 60 * 1000);
            } else teileDatei(asPdf.blob, asPdf.name);
            return;
        }
        if (b.dataset.neugeraet) { neuGeraet = b.dataset.neugeraet; zeichne(); return; }
        if (b.dataset.umbenennen) {
            const t = trupp(as, b.dataset.umbenennen);
            const n = prompt('Name des Trupps (z. B. Angriffstrupp 2, 1. Angriffstrupp HLF):', t.name);
            if (n && n.trim()) await speichere((a) => { const y = trupp(a, t.id); y.name = n.trim().slice(0, 40); if (y.fz) y.ruf = `${y.name} ${y.fz}`; });
            return;
        }
        if (b.dataset.geraet) { const g = b.dataset.geraet; await speichere((a) => { const y = trupp(a, b.dataset.id); y.geraet = g; y.minuten = AS_GERAETE[g].min || a.minuten; }); return; }
        if (b.dataset.tminuten) { const m = Number(b.dataset.tminuten); await speichere((a) => { trupp(a, b.dataset.id).minuten = m; }); return; }
        if (b.dataset.frei) {
            const t = trupp(as, b.dataset.id), f = b.dataset.frei;
            const frage = { frei: 'Zusatz zum Auftrag (z. B. Raum, Treppenraum B):', tf: 'Name Truppführer:', tm: 'Name Truppmann:', tm2: 'Name Truppmann 2:', fz: 'Fahrzeug:', taetigkeit: 'Auftrag:', ort: 'Wo (z. B. 4. OG, Dachboden):' }[f] || 'Eigener Eintrag:';
            const n = prompt(frage, ['frei', 'tf', 'tm', 'tm2'].includes(f) ? (t[f] || '') : '');
            if (n !== null) await setzeFeld(t.id, f, n.trim().slice(0, 60));
            return;
        }
        if (b.dataset.anfang) {
            const t = trupp(as, b.dataset.id);
            const r = await druckDialog('Anfangsdruck', Object.fromEntries(asWer(t).map((w) => [w, t[`${w}0`]])), false, asWer(t));
            if (r) await speichere((a) => { const y = trupp(a, b.dataset.id); for (const w of asWer(t)) if (r[w]) y[`${w}0`] = r[w]; });
            return;
        }
        const sec = b.closest('[data-trupp]');
        if (!sec || !b.dataset.as) return;
        const id = sec.dataset.trupp;
        const t = trupp(as, id);
        const wer = asWer(t);
        const letzte = [...(t.meldungen || [])].reverse().find((m) => wer.some((w) => m[w])) || Object.fromEntries(wer.map((w) => [w, t[`${w}0`]]));
        const mit = (d) => (asHatDruck(t, d) ? ` (${asDruckText(t, d)})` : '');
        const dd = (titel, ohne) => druckDialog(titel, letzte, ohne, wer);
        const jetzt = Date.now();
        switch (b.dataset.as) {
            case 'bearbeiten':
                if (bearbeiten.has(id)) bearbeiten.delete(id); else bearbeiten.add(id);
                zeichne();
                break;
            case 'start':
                if (!wer.some((w) => t[w]) && !confirm('Noch keine Namen ausgewählt. Trotzdem starten?')) return;
                await speichere((a) => { trupp(a, id).start = jetzt; }, `${t.name} angeschlossen${mit(Object.fromEntries(wer.map((w) => [w, t[`${w}0`]])))}${t.auftrag ? ` – ${t.auftrag}` : ''}`);
                break;
            case 'druck': {
                const d = await dd(`${t.name}: Druck melden`);
                if (!d) return;
                await speichere((a) => { trupp(a, id).meldungen.push({ zeit: Date.now(), ...d, text: 'Druck' }); }, `${t.name} Druck${mit(d)}`);
                break;
            }
            case 'ziel': {
                const d = await dd(`${t.name}: am Einsatzziel`, true);
                if (!d) return;
                await speichere((a) => { const y = trupp(a, id); y.ziel = Date.now(); for (const w of wer) y[asZielKey(w)] = d[w]; y.meldungen.push({ zeit: Date.now(), ...d, text: 'Am Einsatzziel' }); }, `${t.name} am Einsatzziel${mit(d)}`);
                break;
            }
            case 'rueckzug': {
                const d = await dd(`${t.name}: Rückzug`, true);
                if (!d) return;
                await speichere((a) => { const y = trupp(a, id); y.rueckzug = Date.now(); y.meldungen.push({ zeit: Date.now(), ...d, text: 'Rückzug angetreten' }); }, `${t.name} Rückzug${mit(d)}`);
                break;
            }
            case 'dekon': {
                const d = await dd(`${t.name}: Dekontamination begonnen`, true);
                if (!d) return;
                await speichere((a) => { const y = trupp(a, id); y.dekon = Date.now(); y.meldungen.push({ zeit: Date.now(), ...d, text: 'Dekontamination begonnen' }); }, `${t.name} Dekontamination begonnen${mit(d)}`);
                break;
            }
            case 'ende': {
                const d = await dd(`${t.name}: Atemschutz abgelegt – Enddruck`, true);
                if (!d) return;
                const ende = Date.now();
                await speichere((a) => { const y = trupp(a, id); y.ende = ende; if (asHatDruck(t, d)) y.meldungen.push({ zeit: ende, ...d, text: 'Enddruck' }); }, `${t.name} Atemschutz abgelegt nach ${mmss(ende - t.start)} min${mit(d)}`);
                break;
            }
            case 'weg':
                if (!confirm(`${t.name} löschen?`)) return;
                await speichere((a) => { a.trupps = a.trupps.filter((y) => y.id !== id); });
                break;
            default:
        }
    });
}

// ---------- Atemschutzüberwachung als eigenes PDF ----------
async function erstelleAsPdf(e) {
    if (!window.jspdf) await ladeSkript('lib/jspdf.umd.min.js');
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ unit: 'mm', format: 'a4' });
    const a = e.alarm || {};
    const as = normAs(e.atemschutz);
    const pdfText = (t) => String(t).replace(/→/g, '->').replace(/≤/g, '<=').replace(/≈/g, 'ca.').replace(/[^\n\x20-\x7E\xA0-\xFF€‚„…†‡‰‹›‘’“”•–—™]/g, '?');
    const L0 = 15, B = 180, UNTEN = 280;
    let y = 0;
    const kopf = () => {
        doc.setFillColor(183, 28, 28); doc.rect(0, 0, 210, 22, 'F');
        doc.setTextColor(255, 255, 255); doc.setFont('helvetica', 'bold'); doc.setFontSize(9);
        doc.text('FEUERWEHR REKEN', L0, 8);
        doc.setFontSize(15); doc.text(pdfText(`Atemschutzüberwachung: ${a.sw || 'ohne Stichwort'}${e.test ? ' (TEST)' : ''}`), L0, 16);
        doc.setTextColor(0, 0, 0); y = 30;
    };
    const platz = (h) => { if (y + h > UNTEN) { doc.addPage(); kopf(); } };
    const text = (t, gr = 10, fett = false, farbe = [0, 0, 0]) => {
        doc.setFont('helvetica', fett ? 'bold' : 'normal'); doc.setFontSize(gr); doc.setTextColor(...farbe);
        const z = doc.splitTextToSize(pdfText(t), B);
        platz(z.length * gr * 0.42 + 2);
        doc.text(z, L0, y); y += z.length * gr * 0.42 + 1.5;
    };
    const tabelle = (spalten, zeilen) => {
        const summe = spalten.reduce((p, q) => p + q.w, 0);
        const br = spalten.map((sp) => (B * sp.w) / summe);
        const kz = () => {
            platz(14);
            doc.setFillColor(238, 238, 238); doc.rect(L0, y, B, 7, 'F');
            doc.setFont('helvetica', 'bold'); doc.setFontSize(9); doc.setTextColor(50, 50, 50);
            let x = L0; spalten.forEach((sp, i) => { doc.text(pdfText(sp.l), x + 1.5, y + 4.8); x += br[i]; });
            y += 7;
        };
        kz();
        for (const z of zeilen) {
            doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.setTextColor(0, 0, 0);
            const inh = z.map((v, i) => doc.splitTextToSize(pdfText(v || ''), br[i] - 3));
            const h = Math.max(7, ...inh.map((t) => t.length * 4.6 + 2.5));
            if (y + h > UNTEN) { doc.addPage(); kopf(); kz(); doc.setFont('helvetica', 'normal'); doc.setFontSize(10); }
            let x = L0; doc.setDrawColor(200, 200, 200);
            z.forEach((v, i) => { doc.rect(x, y, br[i], h); doc.text(inh[i], x + 1.5, y + 4.8); x += br[i]; });
            y += h;
        }
        y += 5;
    };
    kopf();
    text([`${datum(e.angelegt)} ${uhr(e.angelegt)} Uhr`, a.enr ? `ENR ${a.enr}` : '', [a.so || a.obj, a.adr].filter((x) => x).join(', ')].filter((x) => x).join(' · '), 10, false, [60, 60, 60]);
    text(`Atemschutzüberwachung durch: ${as.ueberwacher || '______________________'}`, 10);
    y += 2;
    const trupps = as.trupps.filter((t) => t.start || asWer(t).some((w) => t[w]));
    if (!trupps.length) text('Keine Trupps erfasst.', 10);
    for (const t of trupps) {
        platz(40);
        text(`${t.name}${t.ruf ? `  (${t.ruf})` : ''}`, 12, true, [150, 0, 0]);
        const rz = rueckzugsDruck(t);
        text([`Gerät: ${AS_GERAETE[t.geraet || 'PA'].name}, erwartete Einsatzzeit ${truppMinuten(t, as.minuten)} min`,
            asWer(t).map((w) => `${AS_PERS[w].lang}: ${t[w] || '–'} (${t[`${w}0`] || '–'} bar)`).join(' · '),
            t.auftrag ? `Auftrag: ${t.auftrag}` : '',
            rz !== null ? `Rückzugsdruck (doppelte Luft des Hinwegs): ${rz} bar` : '',
            t.start && t.ende ? `Dauer unter Atemschutz: ${mmss(t.ende - t.start)} min` : (t.start ? 'Nicht beendet' : 'Nicht angeschlossen')].filter((x) => x).join('\n'), 10);
        const zeilen = [];
        const wer = asWer(t);
        if (t.start) zeilen.push([uhr(t.start), 'Angeschlossen', ...wer.map((w) => t[`${w}0`] || '')]);
        for (const m of t.meldungen || []) zeilen.push([uhr(m.zeit), m.text || 'Druck', ...wer.map((w) => m[w] || '')]);
        if (t.ende) zeilen.push([uhr(t.ende), 'Atemschutz abgelegt', ...wer.map(() => '')]);
        if (zeilen.length) tabelle([{ l: 'Uhrzeit', w: 1 }, { l: 'Ereignis', w: wer.length === 3 ? 2.6 : 3 }, ...wer.map((w) => ({ l: `${asKurz(w)} (bar)`, w: 1 }))], zeilen);
    }
    const nw = as.trupps.filter((t) => t.start && t.ende).flatMap((t) => asWer(t).map((w) => t[w]).filter((p) => p).map((p) => [p, t.name, AS_GERAETE[t.geraet || 'PA'].name, `${datum(t.start)} ${uhr(t.start)}`, `${mmss(t.ende - t.start)} min`]));
    if (nw.length) {
        platz(20);
        text('Atemschutznachweis', 12, true, [150, 0, 0]);
        tabelle([{ l: 'Name', w: 2 }, { l: 'Trupp', w: 2 }, { l: 'Gerät', w: 1.6 }, { l: 'Beginn', w: 1.6 }, { l: 'Dauer', w: 1 }], nw);
    }
    platz(24); y += 8;
    doc.setDrawColor(120, 120, 120); doc.line(L0, y + 10, L0 + 80, y + 10);
    doc.setFontSize(8.5); doc.setTextColor(90, 90, 90); doc.text('Datum, Unterschrift Atemschutzüberwachung', L0, y + 14);
    const n = doc.getNumberOfPages();
    for (let i = 1; i <= n; i++) {
        doc.setPage(i); doc.setFontSize(8); doc.setTextColor(120, 120, 120);
        doc.text(pdfText(`Einsatz ${datum(e.angelegt)} ${uhr(e.angelegt)} Uhr · erstellt ${datum(Date.now())} ${uhr(Date.now())} · Seite ${i} von ${n}`), L0, 290);
    }
    const name = `Atemschutzueberwachung ${datum(e.angelegt)} ${a.sw || ''}.pdf`.replace(/[^\wäöüÄÖÜß .-]/g, '').replace(/\s+/g, ' ').replace(' .pdf', '.pdf');
    return { blob: doc.output('blob'), name };
}

// ---------- Einsatzprotokoll (Nachbereitung, eigenes PDF) ----------
const protAusgefuellt = (e) => EP.some((sct) => sct.felder.some((f) => {
    const w = (e.blatt || {})[f.k];
    return w !== undefined && (Array.isArray(w) ? w.length > 0 : String(w).trim() !== '');
}));

function protTab(e, el) {
    el.innerHTML = `
        <p class="klein-text" style="margin-top:0">Für die Nachbereitung: Zeiten, Fahrten mit Sonderrechten, Verbrauchsmaterial, Defekte, Reinigung und besondere Vorkommnisse. Vorbelegte Felder kommen aus Alarm, Kräften und Arbeitsblatt.</p>
        ${EP.map((s) => `<section class="karte-box abschnitt" data-abschnitt="${s.id}" style="padding:0">
            <div style="padding:14px 16px 4px"><h2>${esc(s.titel)}</h2><div class="klein-text">${esc(s.unter)}</div></div>
            <div class="formular" style="padding:8px 16px 16px">${s.felder.map((f) => feldHtml(e, f)).join('')}</div>
        </section>`).join('')}
        <section class="karte-box mt">
            <h3>Protokoll weitergeben</h3>
            <p class="klein-text" style="margin-top:0">Eigenes PDF nur mit diesem Protokoll (z. B. für Wehrführung, Gerätewart, Abrechnung). Kann Angaben zum Verursacher enthalten – nur an die zuständige Stelle weitergeben.</p>
            <div class="reihe"><button class="knopf" id="prot-pdf">PDF erstellen</button><button class="knopf gefahr" id="prot-leeren">Protokoll leeren</button></div>
            <div id="prot-fertig" hidden class="mt">
                <p class="klein-text" id="prot-name"></p>
                <div class="reihe">
                    <button class="knopf" id="prot-mail">Per Mail senden</button>
                    <button class="knopf zweit" id="prot-ansehen">Ansehen</button>
                    <button class="knopf zweit" id="prot-teilen">AirDrop / Drucken / Speichern</button>
                </div>
            </div>
        </section>`;
    formularVerhalten(el, EP);

    let pdf = null;
    $('#prot-pdf').onclick = async () => {
        const k = $('#prot-pdf');
        k.disabled = true; k.textContent = 'PDF wird erstellt …';
        try {
            await new Promise((r) => setTimeout(r, 450)); // laufende Eingaben zuerst speichern
            pdf = await erstelleProtPdf(await DB.hole(aktuell.id));
            $('#prot-name').textContent = `Fertig: ${pdf.name}`;
            $('#prot-fertig').hidden = false;
            k.textContent = 'PDF neu erstellen';
        } catch (err) { console.error(err); alert(`PDF konnte nicht erstellt werden: ${err.message}`); k.textContent = 'PDF erstellen'; }
        k.disabled = false;
    };
    $('#prot-mail').onclick = () => {
        const a = aktuell.alarm || {};
        const betreff = `Einsatzprotokoll ${a.sw || ''} vom ${datum(aktuell.angelegt)}`.replace(/\s+/g, ' ').trim();
        teileDatei(pdf.blob, pdf.name, { title: betreff, text: `${betreff}, ${uhr(aktuell.angelegt)} Uhr${a.enr ? `, Einsatznummer ${a.enr}` : ''}\n\nDas Protokoll ist als PDF angehängt.` });
    };
    $('#prot-ansehen').onclick = () => {
        const url = URL.createObjectURL(pdf.blob);
        const l = document.createElement('a'); l.href = url; l.target = '_blank'; l.rel = 'noopener';
        document.body.appendChild(l); l.click(); l.remove();
        setTimeout(() => URL.revokeObjectURL(url), 5 * 60 * 1000);
    };
    $('#prot-teilen').onclick = () => teileDatei(pdf.blob, pdf.name);
    $('#prot-leeren').onclick = async () => {
        if (!confirm('Alle Angaben im Einsatzprotokoll löschen? Vorbelegte Felder werden wieder aus dem Einsatz übernommen.')) return;
        const keys = EP.flatMap((s) => s.felder.map((f) => f.k));
        await aendere((d) => { const b = { ...(d.blatt || {}) }; keys.forEach((k) => delete b[k]); d.blatt = b; return d; }, true);
        zeigeEinsatz(aktuell, 'prot');
    };
}

async function erstelleProtPdf(e) {
    if (!window.jspdf) await ladeSkript('lib/jspdf.umd.min.js');
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ unit: 'mm', format: 'a4' });
    const a = e.alarm || {};
    const pdfText = (t) => String(t).replace(/→/g, '->').replace(/[^\n\x20-\x7E\xA0-\xFF€‚„…†‡‰‹›‘’“”•–—™]/g, '?');
    const L0 = 15, B = 180, UNTEN = 280;
    let y = 0;
    const kopf = () => {
        doc.setFillColor(183, 28, 28); doc.rect(0, 0, 210, 22, 'F');
        doc.setTextColor(255, 255, 255); doc.setFont('helvetica', 'bold'); doc.setFontSize(9);
        doc.text('FEUERWEHR REKEN', L0, 8);
        doc.setFontSize(15); doc.text(pdfText(`Einsatzprotokoll: ${a.sw || 'ohne Stichwort'}${e.test ? ' (TEST)' : ''}`), L0, 16);
        doc.setTextColor(0, 0, 0);
        y = 30;
    };
    const platz = (h) => { if (y + h > UNTEN) { doc.addPage(); kopf(); } };
    const titel = (t, unter) => {
        platz(16);
        y += 2;
        doc.setFont('helvetica', 'bold'); doc.setFontSize(12); doc.setTextColor(150, 0, 0);
        doc.text(pdfText(t), L0, y);
        if (unter) { doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.setTextColor(110, 110, 110); doc.text(pdfText(unter), L0 + B, y, { align: 'right' }); }
        y += 2; doc.setDrawColor(200, 200, 200); doc.line(L0, y, L0 + B, y); y += 5;
        doc.setTextColor(0, 0, 0);
    };
    const wertText = (f) => {
        const w = feldWert(e, f);
        if (f.t === 'wahl') return f.opt.map((o) => `${w === o ? '[X]' : '[  ]'} ${o}`).join('    ');
        if (f.t === 'mehr') return (Array.isArray(w) ? w : []).join(', ');
        return String(w || '');
    };
    // Felder in zwei Spalten, wenn "halb", sonst über die ganze Breite
    const felder = (liste) => {
        let i = 0;
        while (i < liste.length) {
            const paar = liste[i].halb && liste[i + 1] && liste[i + 1].halb ? [liste[i], liste[i + 1]] : [liste[i]];
            const bw = paar.length === 2 ? (B - 6) / 2 : B;
            const inhalte = paar.map((f) => doc.splitTextToSize(pdfText(wertText(f) || ' '), bw - 4));
            const h = Math.max(...inhalte.map((z, j) => Math.max(paar[j].t === 'area' ? 14 : 7.5, z.length * 4.8 + 2.5)));
            platz(h + 10);
            paar.forEach((f, j) => {
                const x = L0 + j * (bw + 6);
                doc.setFont('helvetica', 'bold'); doc.setFontSize(8.5); doc.setTextColor(70, 70, 70);
                doc.text(pdfText(f.l), x, y);
                doc.setDrawColor(190, 190, 190); doc.rect(x, y + 1.5, bw, h);
                doc.setFont('helvetica', 'normal'); doc.setFontSize(10.5); doc.setTextColor(0, 0, 0);
                doc.text(inhalte[j], x + 2, y + 6);
            });
            y += h + 7;
            i += paar.length;
        }
    };
    const tabelle = (f) => {
        const zeilen = (feldWert(e, f) || []).filter((z) => f.spalten.some((s) => String(z[s.k] || '').trim()));
        const gewicht = f.spalten.map((s) => (s.k === 'bem' ? 2.2 : s.opt || s.k === 'km' || s.k === 'menge' || s.k === 'anzahl' ? 0.8 : 1.5));
        const summe = gewicht.reduce((p, q) => p + q, 0);
        const breiten = gewicht.map((g) => (B * g) / summe);
        const kopfzeile = () => {
            platz(16);
            doc.setFillColor(238, 238, 238); doc.rect(L0, y, B, 7, 'F');
            doc.setFont('helvetica', 'bold'); doc.setFontSize(9); doc.setTextColor(50, 50, 50);
            let x = L0;
            f.spalten.forEach((s, i) => { doc.text(pdfText(s.l), x + 1.5, y + 4.8); x += breiten[i]; });
            y += 7;
        };
        kopfzeile();
        doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.setTextColor(0, 0, 0);
        const liste = zeilen.length ? zeilen : [{}, {}]; // leere Zeilen zum Nachtragen von Hand
        for (const z of liste) {
            const inhalte = f.spalten.map((s, i) => doc.splitTextToSize(pdfText(z[s.k] || ''), breiten[i] - 3));
            const h = Math.max(7, ...inhalte.map((t) => t.length * 4.6 + 2.5));
            if (y + h > UNTEN) { doc.addPage(); kopf(); kopfzeile(); doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.setTextColor(0, 0, 0); }
            let x = L0;
            doc.setDrawColor(200, 200, 200);
            f.spalten.forEach((s, i) => { doc.rect(x, y, breiten[i], h); doc.text(inhalte[i], x + 1.5, y + 4.8); x += breiten[i]; });
            y += h;
        }
        y += 6;
    };
    kopf();
    doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.setTextColor(60, 60, 60);
    doc.text(pdfText([`${datum(e.angelegt)} ${uhr(e.angelegt)} Uhr`, a.enr ? `ENR ${a.enr}` : '', [a.so || a.obj, a.adr].filter((x) => x).join(', ')].filter((x) => x).join(' · ')), L0, y);
    y += 6; doc.setTextColor(0, 0, 0);
    for (const s of EP) {
        titel(s.titel, s.unter);
        const normal = s.felder.filter((f) => f.t !== 'tabelle');
        if (normal.length) felder(normal);
        s.felder.filter((f) => f.t === 'tabelle').forEach(tabelle);
    }
    platz(24);
    y += 6;
    doc.setDrawColor(120, 120, 120);
    doc.line(L0, y + 10, L0 + 80, y + 10); doc.line(L0 + 100, y + 10, L0 + B, y + 10);
    doc.setFontSize(8.5); doc.setTextColor(90, 90, 90);
    doc.text('Datum, Unterschrift Ersteller', L0, y + 14); doc.text('Kenntnis genommen (Wehrführung)', L0 + 100, y + 14);
    const n = doc.getNumberOfPages();
    const geraet = (await DB.einst('geraetename')) || '';
    for (let i = 1; i <= n; i++) {
        doc.setPage(i); doc.setFontSize(8); doc.setTextColor(120, 120, 120);
        doc.text(pdfText(`Einsatz ${datum(e.angelegt)} ${uhr(e.angelegt)} Uhr · erstellt ${datum(Date.now())} ${uhr(Date.now())}${geraet ? ` auf ${geraet}` : ''} · Seite ${i} von ${n}`), L0, 290);
    }
    const name = `Einsatzprotokoll ${datum(e.angelegt)} ${a.sw || ''}.pdf`.replace(/[^\wäöüÄÖÜß .-]/g, '').replace(/\s+/g, ' ').replace(' .pdf', '.pdf');
    return { blob: doc.output('blob'), name };
}

// ---------- Arbeitsblatt zum Zeichnen (Vorlage + Apple Pencil) ----------
const ZB_FARBEN = ['#111111', '#d32f2f', '#1565c0', '#2e7d32'];
const ZB_STANDARD = 842 / 596; // A4 quer

/** Taktisches Zeichen als Bild (für Canvas und PDF), ohne Schrägstellung */
const tzBildCache = new Map();
function tzBild(z) {
    const svg = tzSvg({ ...tzSauber(z), anf: false, b: '' }, 128);
    if (!tzBildCache.has(svg)) {
        if (tzBildCache.size > 200) tzBildCache.clear();
        tzBildCache.set(svg, new Promise((res) => {
            const img = new Image();
            img.onload = () => res(img); img.onerror = () => res(null);
            img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
        }));
    }
    return tzBildCache.get(svg);
}
const ZB_TZ = 0.06; // Breite eines Zeichens auf dem Arbeitsblatt (Anteil der Seitenbreite)
/** Zeichen auf das Canvas (nur mit vorgeladenem Bild, für das PDF; auf dem Bildschirm liegen die Zeichen als Elemente über dem Blatt) */
function zbZeichen(g, s, b, h, bild) {
    const z = tzSauber(s.z), w = ZB_TZ * b, hh = w * 60 / 64, px = s.x * b, py = s.y * h;
    g.save(); g.translate(px, py); if (z.anf) g.rotate((-25 * Math.PI) / 180);
    g.drawImage(bild, -w / 2, -hh / 2, w, hh); g.restore();
    if (z.b) {
        const fs = Math.max(8, b * 0.013);
        g.save();
        g.font = `bold ${fs}px ${ZB_TEXT_SCHRIFT}`; g.textAlign = 'center'; g.textBaseline = 'middle';
        const tw = g.measureText(z.b).width + fs * 0.6;
        g.fillStyle = 'rgba(255,255,255,.92)'; g.fillRect(px - tw / 2, py + hh / 2, tw, fs * 1.4);
        g.fillStyle = '#111111'; g.fillText(z.b, px, py + hh / 2 + fs * 0.7);
        g.restore();
    }
}

/** Zeichnet die Striche einer Seite auf ein Canvas (Koordinaten 0..1, Strichstärke bezogen auf 1000 px Breite) */
function zbStriche(g, striche, b, h, bilder) {
    g.lineCap = 'round'; g.lineJoin = 'round';
    for (const s of striche || []) {
        if (s.typ === 'text') { zbText(g, s, b, h); continue; }
        if (s.typ === 'zeichen') { const bild = bilder && bilder.get(s.id); if (bild) zbZeichen(g, s, b, h, bild); continue; }
        if (!s.p || !s.p.length) continue;
        g.strokeStyle = s.f; g.lineWidth = Math.max(0.6, s.w * b / 1000);
        g.setLineDash(s.d ? [g.lineWidth * 2.5, g.lineWidth * 2] : []);
        g.beginPath();
        s.p.forEach((q, i) => { if (i) g.lineTo(q[0] * b, q[1] * h); else g.moveTo(q[0] * b, q[1] * h); });
        if (s.p.length === 1) g.lineTo(s.p[0][0] * b + 0.1, s.p[0][1] * h);
        g.stroke();
    }
    g.setLineDash([]);
}

const ZB_TEXT_SCHRIFT = '-apple-system, "Helvetica Neue", Arial, sans-serif';
/** Schriftgröße eines Textes in Pixeln (g = Anteil der Seitenbreite) */
const zbTextPx = (s, b) => Math.max(6, (Number(s.g) || 0.022) * b);
function zbText(g, s, b, h) {
    const px = zbTextPx(s, b);
    g.save();
    g.fillStyle = s.f || '#111111';
    g.font = `${px}px ${ZB_TEXT_SCHRIFT}`;
    g.textBaseline = 'top';
    String(s.t || '').split('\n').forEach((z, i) => g.fillText(z, s.x * b, s.y * h + i * px * 1.25));
    g.restore();
}
/** Rahmen eines Textes in Pixeln (zum Antippen und Radieren) */
function zbTextRahmen(s, b, h) {
    const px = zbTextPx(s, b);
    const zeilen = String(s.t || '').split('\n');
    const breite = Math.max(...zeilen.map((z) => z.length)) * px * 0.56;
    return { x0: s.x * b - 6, y0: s.y * h - 6, x1: s.x * b + breite + 6, y1: s.y * h + zeilen.length * px * 1.25 + 6 };
}

/** Text auf dem Blatt eingeben oder ändern (mehrzeilig). Liefert den Text, '' zum Löschen oder null (Abbruch). */
function zbTextDialog(alt) {
    return new Promise((fertig) => {
        const d = document.createElement('div');
        d.className = 'dlg-hg';
        d.innerHTML = `<div class="dlg" role="dialog" aria-label="Text">
            <div class="dlg-kopf"><h2>${alt ? 'Text ändern' : 'Text auf das Blatt'}</h2><button class="knopf zweit klein" data-d="ab">Abbrechen</button></div>
            <textarea id="zb-text-ein" rows="4" placeholder="Text eingeben (Zeilenumbruch möglich)">${esc(alt || '')}</textarea>
            <div class="reihe mt"><button class="knopf" data-d="ok">Übernehmen</button>${alt ? '<button class="knopf gefahr" data-d="weg">Text löschen</button>' : ''}</div></div>`;
        document.body.appendChild(d);
        const ein = $('#zb-text-ein', d);
        setTimeout(() => ein.focus(), 50);
        const zu = (wert) => { d.remove(); fertig(wert); };
        d.addEventListener('click', (ev) => {
            const b = ev.target.closest('button');
            if (ev.target === d) return zu(null);
            if (!b) return;
            if (b.dataset.d === 'ab') zu(null);
            if (b.dataset.d === 'weg') zu('');
            if (b.dataset.d === 'ok') zu(ein.value.replace(/\s+$/, '').slice(0, 2000));
        });
    });
}

// Seiten des Arbeitsblatts: die Vorlage (Seite 2 um 90 Grad nach links gedreht) und ein leeres Notizblatt
const ZB_DREHEN = { 2: -90 };
const ZB_NOTIZ = 'notiz';
const ZB_NOTIZ_RATIO = 842 / 596;
const zbDrehCache = new Map();
async function zbGedreht(v, grad) {
    const key = `${grad}|${v.w}|${v.h}|${v.src.length}|${v.src.slice(-64)}`;
    if (zbDrehCache.has(key)) return zbDrehCache.get(key);
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = v.src; });
    const c = document.createElement('canvas');
    c.width = v.h; c.height = v.w;
    const g = c.getContext('2d');
    g.translate(c.width / 2, c.height / 2);
    g.rotate((grad * Math.PI) / 180);
    g.drawImage(img, -v.w / 2, -v.h / 2, v.w, v.h);
    const neu = { ...v, src: c.toDataURL('image/jpeg', 0.9), w: v.h, h: v.w };
    zbDrehCache.set(key, neu);
    return neu;
}
async function zbSeiten() {
    const vorlage = (await DB.einst('vorlage')) || [];
    const roh = vorlage.length ? vorlage : [null, null];
    const seiten = [];
    for (let i = 0; i < roh.length; i++) {
        const nr = String(i + 1);
        let v = roh[i];
        if (v && ZB_DREHEN[nr]) { try { v = await zbGedreht(v, ZB_DREHEN[nr]); } catch (err) { /* ungedreht */ } }
        const ratio = v ? v.w / v.h : (ZB_DREHEN[nr] ? 1 / ZB_STANDARD : ZB_STANDARD);
        seiten.push({ nr, titel: `Seite ${nr}`, bild: v, ratio });
    }
    seiten.push({ nr: ZB_NOTIZ, titel: 'Notizblatt', bild: null, ratio: ZB_NOTIZ_RATIO });
    return seiten;
}

/** Zeichnungen des Arbeitsblatts von einem anderen iPad (Live-Abgleich, AirDrop) auf eine saubere Form bringen */
function zbSauber(roh) {
    const zb = {};
    const farbe = (f, std) => (/^#[0-9a-f]{3,8}$/i.test(f) ? f : std);
    const zahl01 = (n) => Math.min(1, Math.max(0, Number(n) || 0));
    for (const [s, liste] of Object.entries(roh && typeof roh === 'object' ? roh : {})) {
        if (!/^(\d{1,2}|notiz)$/.test(s) || !Array.isArray(liste)) continue;
        zb[s] = liste.filter((st) => st && typeof st === 'object' && st.id && (Array.isArray(st.p) || st.typ === 'text' || st.typ === 'zeichen')).map((st) => {
            const id = String(st.id).slice(0, 100);
            if (st.typ === 'text') return { id, typ: 'text', t: String(st.t || '').slice(0, 2000), x: zahl01(st.x), y: zahl01(st.y), f: farbe(st.f, '#111111'), g: Math.min(0.1, Math.max(0.005, Number(st.g) || 0.022)) };
            if (st.typ === 'zeichen') return { id, typ: 'zeichen', z: tzSauber(st.z), x: zahl01(st.x), y: zahl01(st.y) };
            const y = {
                id, f: farbe(st.f, '#1565c0'), w: Math.min(20, Math.max(0.2, Number(st.w) || 1.6)),
                p: st.p.filter((q) => Array.isArray(q) && q.length === 2 && q.every((n) => Number.isFinite(Number(n)))).map((q) => [Number(q[0]), Number(q[1])]),
            };
            if (st.d === true) y.d = true;
            return y;
        });
    }
    return zb;
}

/** Ältere Zeichnungen auf Seite 2 an die gedrehte Seite anpassen (einmal je Einsatz) */
function zbDrehePunkte(liste) {
    return (liste || []).map((s) => (s.typ === 'text' || s.typ === 'zeichen' ? { ...s, x: s.y, y: 1 - s.x } : { ...s, p: (s.p || []).map((q) => [q[1], +(1 - q[0]).toFixed(4)]) }));
}
async function migriereZeichnungen() {
    for (const e of await DB.alle()) {
        if (e.zbV >= 2) continue;
        await DB.aendere(e.id, (d) => {
            if (d.zeichnung && (d.zeichnung['2'] || []).length) d.zeichnung = { ...d.zeichnung, 2: zbDrehePunkte(d.zeichnung['2']) };
            d.zbV = 2;
            return d;
        });
    }
}

/** Seite als Bild (Vorlage + Zeichnung) für den PDF-Bericht */
async function zbSeitenBild(vorlage, striche, breite = 2200, ratioOhne = ZB_STANDARD) {
    const ratio = vorlage ? vorlage.w / vorlage.h : ratioOhne;
    const c = document.createElement('canvas');
    c.width = breite; c.height = Math.round(breite / ratio);
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    if (vorlage) {
        await new Promise((res) => { const img = new Image(); img.onload = () => { g.drawImage(img, 0, 0, c.width, c.height); res(); }; img.onerror = res; img.src = vorlage.src; });
    }
    const bilder = new Map();
    for (const st of striche || []) if (st.typ === 'zeichen') bilder.set(st.id, await tzBild(st.z));
    zbStriche(g, striche, c.width, c.height, bilder);
    return { bild: c.toDataURL('image/jpeg', 0.85), ratio };
}

async function zeichenblatt(el) {
    const vorlage = (await DB.einst('vorlage')) || [];
    const seiten = await zbSeiten();
    const finger = (await DB.einst('zbFinger')) === true;
    const zeichenAn = !!(await DB.einst('kartenZeichen')); // Formen und taktische Zeichen (Einrichtung, standardmäßig aus)
    const hilfe = {
        stift: 'Mit dem Apple Pencil direkt auf das Blatt schreiben. Der Finger scrollt die Seite (außer „Finger“ ist an). Zum genauen Schreiben mit zwei Fingern hineinzoomen. Gestrichelt bedeutet „geplant“.',
        text: 'Auf die Stelle tippen und mit der Tastatur schreiben. Einen vorhandenen Text antippen, um ihn zu ändern.',
        zeichen: 'Zeichen auswählen und auf das Blatt tippen. Gesetzte Zeichen mit dem Finger verschieben, antippen = Beschriftung, auf Anfahrt / im Einsatz, löschen.',
        radierer: 'Strich, Text oder Zeichen antippen, um es zu löschen.',
    };
    const sec = document.createElement('section');
    sec.className = 'karte-box zb';
    sec.innerHTML = `<h3>Arbeitsblatt zum Zeichnen</h3>
        ${vorlage.length ? '' : '<div class="info" style="margin-bottom:10px">Noch keine Vorlage auf diesem iPad. Unter <a href="#/einrichtung">Einrichtung</a> → „Vorlage Arbeitsblatt“ mit dem Zugangswort freischalten (oder die Bilder von Hand einlesen). Bis dahin ist die Fläche leer.</div>'}
        <div class="zb-werkzeuge wl">
            <div class="wl-werkzeuge" role="toolbar" aria-label="Werkzeuge">
                ${wlKnopf('data-zb-stift', 'stift', 'Zeichnen')}
                ${zeichenAn ? wlKnopf('data-zb-zeichen', 'zeichen', 'Zeichen') : ''}
                ${wlKnopf('data-zb-text', 'text', 'Text')}
                ${wlKnopf('data-zb-radierer', 'radierer', 'Radierer')}
            </div>
            <div class="wl-optionen" hidden>
                <div class="wl-gruppe" id="zb-formen" data-fuer="stift">${wlFormenHtml('data-zb-form', 'frei', false)}</div>
                <div class="wl-gruppe" data-fuer="stift text">${ZB_FARBEN.map((f, i) => `<button type="button" class="farbe${i === 0 ? ' an' : ''}" data-zb-farbe="${f}" style="background:${f}" aria-label="Farbe"></button>`).join('')}</div>
                <div class="wl-gruppe" data-fuer="stift text"><button type="button" class="chip an" data-zb-breite="1.6">fein</button><button type="button" class="chip" data-zb-breite="4">dick</button></div>
                <div class="tz-wahl wl-gruppe" id="zb-zeichenwahl" data-fuer="zeichen"></div>
            </div>
            <div class="wl-werkzeuge wl-rechts">
                ${wlKnopf('data-zb-finger', 'finger', 'Finger', `aria-pressed="${finger}"`)}
                ${wlKnopf('data-zb-zurueck', 'zurueck', 'Zurück')}
                ${wlKnopf('data-zb-hilfe', 'hilfe', 'Hilfe')}
            </div>
            <div class="klein-text wl-hilfe" id="zb-hilfe" hidden></div>
        </div>
        ${seiten.map((sd) => `<div class="zb-seite"><div class="zb-flaeche${sd.nr === ZB_NOTIZ ? ' notiz' : ''}" data-seite="${sd.nr}" style="aspect-ratio:${sd.ratio}">
            ${sd.bild ? `<img src="${sd.bild.src}" alt="Arbeitsblatt ${esc(sd.titel)}" draggable="false">` : ''}<canvas></canvas><div class="zb-tz-ebene"></div></div>
            <div class="reihe klein-text" style="justify-content:space-between"><span>${esc(sd.titel)}</span><button class="mini" data-zb-leeren="${sd.nr}">Seite leeren</button></div></div>`).join('')}`;
    el.appendChild(sec);
    // Werkzeugleiste klebt beim Scrollen direkt unter dem Kopf (Farbe usw. auf jeder Seite erreichbar)
    const leiste = $('.zb-werkzeuge', sec);
    const leisteOben = () => { const k = $('#haupt .kopf'); if (leiste.isConnected) leiste.style.top = `${k ? k.offsetHeight : 0}px`; };
    leisteOben();
    window.addEventListener('resize', leisteOben);

    let farbe = ZB_FARBEN[0], breite = 1.6, fingerAn = finger, modus = 'stift', form = 'frei', gestrichelt = false;
    const tz = { gruppe: 0, aktiv: null };
    const verlaufStack = [];
    const striche = () => (aktuell.zeichnung || {});
    // nur die eigenen Änderungen schreiben: Striche von anderen iPads (Live-Abgleich) bleiben erhalten
    const sichere = (seite, liste) => {
        const alt = (aktuell.zeichnung || {})[seite] || [];
        const neuIds = new Set(liste.map((x) => x.id)), altIds = new Set(alt.map((x) => x.id));
        const weg = new Set(alt.filter((x) => !neuIds.has(x.id)).map((x) => x.id));
        const dazu = liste.filter((x) => !altIds.has(x.id));
        aktuell.zeichnung = { ...(aktuell.zeichnung || {}), [seite]: liste };
        return aendere((d) => {
            const frisch = ((d.zeichnung || {})[seite] || []).filter((x) => !weg.has(x.id));
            const da = new Set(frisch.map((x) => x.id));
            d.zeichnung = { ...(d.zeichnung || {}), [seite]: [...frisch, ...dazu.filter((x) => !da.has(x.id))] };
            return d;
        }, true);
    };

    const flaechen = $$('.zb-flaeche', sec);
    // Zeichen liegen als Elemente über dem Blatt (scharf, zum Antippen und Verschieben)
    const zeichneTz = (fl) => {
        const r = fl.getBoundingClientRect();
        const ebene = $('.zb-tz-ebene', fl);
        ebene.innerHTML = (striche()[fl.dataset.seite] || []).filter((s) => s.typ === 'zeichen').map((s) => {
            const z = tzSauber(s.z);
            return `<div class="zb-tz" data-tz-id="${esc(s.id)}" style="left:${s.x * 100}%;top:${s.y * 100}%;width:${ZB_TZ * 100}%;font-size:${Math.max(8, r.width * 0.013).toFixed(1)}px">${tzSvg(z, 64)}${z.b ? `<span>${esc(z.b)}</span>` : ''}</div>`;
        }).join('');
    };
    const zeichne = (fl) => {
        const c = $('canvas', fl), r = fl.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
        if (c.width !== Math.round(r.width * dpr) || c.height !== Math.round(r.height * dpr)) { c.width = Math.round(r.width * dpr); c.height = Math.round(r.height * dpr); }
        const g = c.getContext('2d');
        g.clearRect(0, 0, c.width, c.height);
        zbStriche(g, striche()[fl.dataset.seite], c.width, c.height);
        zeichneTz(fl);
    };
    const setzeTouch = () => flaechen.forEach((fl) => { fl.style.touchAction = fingerAn || modus === 'zeichen' ? 'none' : 'pan-x pan-y pinch-zoom'; });
    const setzeModus = (m) => {
        modus = m;
        $$('[data-zb-stift], [data-zb-zeichen], [data-zb-text], [data-zb-radierer]', sec).forEach((b) => b.classList.toggle('an',
            (m === 'stift' && b.hasAttribute('data-zb-stift')) || (m === 'zeichen' && b.hasAttribute('data-zb-zeichen')) || (m === 'text' && b.hasAttribute('data-zb-text')) || (m === 'radierer' && b.hasAttribute('data-zb-radierer'))));
        wlOptionen(leiste, m, { 'zb-formen': zeichenAn });
        if (m === 'zeichen') $('#zb-zeichenwahl', sec).innerHTML = tzPaletteHtml(tz);
        flaechen.forEach((fl) => fl.classList.toggle('text-modus', m === 'text'));
        sec.classList.toggle('zb-tzmodus', m === 'zeichen' || m === 'radierer');
        $('#zb-hilfe', sec).textContent = hilfe[m];
        setzeTouch();
    };
    setzeModus('stift');
    $('[data-zb-finger]', sec).classList.toggle('an', fingerAn);
    requestAnimationFrame(() => flaechen.forEach(zeichne));
    $$('img', sec).forEach((img) => img.addEventListener('load', () => flaechen.forEach(zeichne)));
    const beiGroesse = () => { if (sec.isConnected) flaechen.forEach(zeichne); else window.removeEventListener('resize', beiGroesse); };
    window.addEventListener('resize', beiGroesse);

    sec.addEventListener('click', async (ev) => {
        if (ev.target.closest('#zb-zeichenwahl')) {
            if (await tzPaletteKlick(ev, tz, 'das Blatt')) $('#zb-zeichenwahl', sec).innerHTML = tzPaletteHtml(tz);
            return;
        }
        const b = ev.target.closest('button');
        if (!b) return;
        // Werkzeug nochmals antippen = zurück zum Stift
        const werkzeug = b.hasAttribute('data-zb-stift') ? 'stift' : b.hasAttribute('data-zb-zeichen') ? 'zeichen' : b.hasAttribute('data-zb-text') ? 'text' : b.hasAttribute('data-zb-radierer') ? 'radierer' : null;
        if (werkzeug) setzeModus(modus === werkzeug ? 'stift' : werkzeug);
        if (b.dataset.zbFarbe) { farbe = b.dataset.zbFarbe; $$('[data-zb-farbe]', sec).forEach((x) => x.classList.toggle('an', x === b)); }
        if (b.dataset.zbBreite) { breite = Number(b.dataset.zbBreite); $$('[data-zb-breite]', sec).forEach((x) => x.classList.toggle('an', x === b)); }
        if (b.dataset.zbForm) { form = b.dataset.zbForm; $$('[data-zb-form]', sec).forEach((x) => x.classList.toggle('an', x === b)); }
        if (b.dataset.zbStrich) { gestrichelt = !gestrichelt; b.classList.toggle('an', gestrichelt); }
        if (b.hasAttribute('data-zb-hilfe')) { const h = $('#zb-hilfe', sec); h.hidden = !h.hidden; b.classList.toggle('an', !h.hidden); }
        if (b.hasAttribute('data-zb-finger')) { fingerAn = !fingerAn; b.classList.toggle('an', fingerAn); b.setAttribute('aria-pressed', String(fingerAn)); setzeTouch(); DB.setzeEinst('zbFinger', fingerAn); }
        if (b.hasAttribute('data-zb-zurueck')) {
            const letzter = verlaufStack.pop();
            if (!letzter) { toast('Nichts zum Rückgängigmachen'); return; }
            await sichere(letzter.seite, (striche()[letzter.seite] || []).filter((s) => s.id !== letzter.id));
            flaechen.forEach(zeichne);
        }
        if (b.dataset.zbLeeren && confirm(`Alle Zeichnungen, Texte und Zeichen auf ${b.dataset.zbLeeren === ZB_NOTIZ ? 'dem Notizblatt' : `Seite ${b.dataset.zbLeeren}`} löschen?`)) {
            await sichere(b.dataset.zbLeeren, []);
            flaechen.forEach(zeichne);
        }
    });

    for (const fl of flaechen) {
        const seite = fl.dataset.seite;
        let strich = null, zeiger = null;
        const pos = (ev) => { const r = fl.getBoundingClientRect(); return [Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (ev.clientY - r.top) / r.height))]; };
        const darf = (ev) => ev.pointerType === 'pen' || ev.pointerType === 'mouse' || fingerAn;
        const textBei = (ev) => {
            const [x, y] = pos(ev), r = fl.getBoundingClientRect();
            const px = x * r.width, py = y * r.height;
            return [...(striche()[seite] || [])].reverse().find((s) => {
                if (s.typ !== 'text') return false;
                const k = zbTextRahmen(s, r.width, r.height);
                return px >= k.x0 && px <= k.x1 && py >= k.y0 && py <= k.y1;
            });
        };
        // Text und Zeichen: Antippen (Finger, Stift oder Maus) setzt ein neues oder ändert ein vorhandenes
        let tipp = null, zug = null;
        fl.addEventListener('pointerdown', (ev) => {
            if (modus === 'text') tipp = { x: ev.clientX, y: ev.clientY, t: Date.now() };
            if (modus !== 'zeichen') return;
            ev.preventDefault();
            const tzEl = ev.target.closest('.zb-tz');
            if (tzEl) {
                zug = { id: tzEl.dataset.tzId, el: tzEl, x: ev.clientX, y: ev.clientY, zeiger: ev.pointerId, weit: false };
                fl.setPointerCapture && fl.setPointerCapture(ev.pointerId);
            } else tipp = { x: ev.clientX, y: ev.clientY, t: Date.now() };
        }, true);
        fl.addEventListener('pointermove', (ev) => {
            if (!zug || ev.pointerId !== zug.zeiger) return;
            ev.preventDefault();
            if (Math.hypot(ev.clientX - zug.x, ev.clientY - zug.y) > 8) zug.weit = true;
            if (zug.weit) { const [x, y] = pos(ev); zug.el.style.left = `${x * 100}%`; zug.el.style.top = `${y * 100}%`; }
        });
        fl.addEventListener('pointerup', async (ev) => {
            if (zug && ev.pointerId === zug.zeiger) {
                const z0 = zug; zug = null;
                const liste = striche()[seite] || [];
                const s = liste.find((x) => x.id === z0.id);
                if (!s) { zeichne(fl); return; }
                if (z0.weit) {
                    // verschoben: als neues Element speichern (das alte fällt weg), damit andere iPads die Änderung übernehmen
                    const [x, y] = pos(ev);
                    const neu = { ...s, id: neueId(), x: +x.toFixed(4), y: +y.toFixed(4) };
                    await sichere(seite, liste.map((q) => (q.id === s.id ? neu : q)));
                } else {
                    const r = await tzAendernDialog(s.z);
                    if (r) await sichere(seite, r.aktion === 'weg' ? liste.filter((q) => q.id !== s.id) : liste.map((q) => (q.id === s.id ? { ...s, id: neueId(), z: r.z } : q)));
                }
                zeichne(fl);
                return;
            }
            if (!tipp || (modus !== 'text' && modus !== 'zeichen')) { tipp = null; return; }
            const war = tipp; tipp = null;
            if (Math.hypot(ev.clientX - war.x, ev.clientY - war.y) > 12 || Date.now() - war.t > 1500) return;
            ev.preventDefault();
            const [x, y] = pos(ev);
            if (modus === 'zeichen') {
                if (!tz.aktiv) { toast('Zuerst ein Zeichen auswählen'); return; }
                const z = tzSetzenFragen(tz.aktiv);
                if (!z) return;
                const s = { id: neueId(), typ: 'zeichen', z, x: +x.toFixed(4), y: +y.toFixed(4) };
                verlaufStack.push({ seite, id: s.id });
                await sichere(seite, [...(striche()[seite] || []), s]);
                zeichne(fl);
                return;
            }
            const vorhanden = textBei(ev);
            const t = await zbTextDialog(vorhanden ? vorhanden.t : '');
            if (t === null || (!vorhanden && !t.trim())) return;
            const liste = striche()[seite] || [];
            if (vorhanden) {
                const neu = t.trim() ? liste.map((s) => (s.id === vorhanden.id ? { ...s, id: neueId(), t } : s)) : liste.filter((s) => s.id !== vorhanden.id);
                await sichere(seite, neu);
            } else {
                const s = { id: neueId(), typ: 'text', t, x: +x.toFixed(4), y: +y.toFixed(4), f: farbe, g: breite > 2 ? 0.032 : 0.022 };
                verlaufStack.push({ seite, id: s.id });
                await sichere(seite, [...liste, s]);
            }
            zeichne(fl);
        });
        fl.addEventListener('pointerdown', (ev) => {
            if (modus === 'text' || modus === 'zeichen' || zeiger !== null) return;
            const tzEl = ev.target.closest('.zb-tz');
            if (modus === 'radierer' && tzEl) {
                ev.preventDefault();
                const liste = striche()[seite] || [];
                sichere(seite, liste.filter((s) => s.id !== tzEl.dataset.tzId)).then(() => zeichne(fl));
                return;
            }
            if (!darf(ev)) return;
            ev.preventDefault();
            if (modus === 'radierer') {
                const [x, y] = pos(ev), r = fl.getBoundingClientRect();
                const liste = striche()[seite] || [];
                let best = 14, weg = null;
                const t = textBei(ev);
                if (t) weg = t.id;
                else for (const s of liste) {
                    const pts = s.p || [];
                    for (let i = 0; i < pts.length; i++) {
                        // Abstand zur Strecke (bei Formen liegen die Punkte weit auseinander)
                        const a1 = pts[i], a2 = pts[Math.min(i + 1, pts.length - 1)];
                        const ax = a1[0] * r.width, ay = a1[1] * r.height, dx = a2[0] * r.width - ax, dy = a2[1] * r.height - ay, l2 = dx * dx + dy * dy;
                        const px = x * r.width, py = y * r.height;
                        const k = l2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0;
                        const d = Math.hypot(px - (ax + k * dx), py - (ay + k * dy));
                        if (d < best) { best = d; weg = s.id; }
                    }
                }
                if (weg) { sichere(seite, liste.filter((s) => s.id !== weg)).then(() => zeichne(fl)); }
                return;
            }
            zeiger = ev.pointerId;
            fl.setPointerCapture && fl.setPointerCapture(ev.pointerId);
            strich = { id: neueId(), f: farbe, w: breite, p: [pos(ev)] };
            if (zeichenAn && gestrichelt) strich.d = true;
            if (zeichenAn && form !== 'frei') strich.form = form;
        });
        fl.addEventListener('pointermove', (ev) => {
            if (ev.pointerId !== zeiger || !strich) return;
            ev.preventDefault();
            const c = $('canvas', fl), g = c.getContext('2d');
            if (strich.form) {
                // Form: Vorschau aus Startpunkt und aktuellem Punkt neu zeichnen
                const r = fl.getBoundingClientRect(), [x, y] = pos(ev), a0 = strich.p[0];
                const pts = formPunkteXY(strich.form, a0[0] * r.width, a0[1] * r.height, x * r.width, y * r.height);
                strich.formP = pts.map(([px, py]) => [Math.min(1, Math.max(0, px / r.width)), Math.min(1, Math.max(0, py / r.height))]);
                g.clearRect(0, 0, c.width, c.height);
                zbStriche(g, [...(striche()[seite] || []), { ...strich, p: strich.formP }], c.width, c.height);
                return;
            }
            const evs = ev.getCoalescedEvents ? ev.getCoalescedEvents() : [ev];
            g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = strich.f; g.lineWidth = Math.max(0.6, strich.w * c.width / 1000);
            g.setLineDash(strich.d ? [g.lineWidth * 2.5, g.lineWidth * 2] : []);
            for (const e2 of (evs.length ? evs : [ev])) {
                const p = pos(e2), l = strich.p[strich.p.length - 1];
                if (Math.abs(p[0] - l[0]) * c.width < 1 && Math.abs(p[1] - l[1]) * c.height < 1) continue;
                g.beginPath(); g.moveTo(l[0] * c.width, l[1] * c.height); g.lineTo(p[0] * c.width, p[1] * c.height); g.stroke();
                strich.p.push(p);
            }
            g.setLineDash([]);
        });
        const ende = (ev) => {
            if (ev.pointerId !== zeiger) return;
            zeiger = null;
            if (!strich) return;
            const roh = strich.form ? strich.formP : strich.p;
            const s = { id: strich.id, f: strich.f, w: strich.w, p: (roh || []).map((q) => [+q[0].toFixed(4), +q[1].toFixed(4)]) };
            if (strich.d) s.d = true;
            strich = null;
            if (!s.p.length) { zeichne(fl); return; }
            verlaufStack.push({ seite, id: s.id });
            sichere(seite, [...(striche()[seite] || []), s]).then(() => zeichne(fl));
        };
        fl.addEventListener('pointerup', ende);
        fl.addEventListener('pointercancel', ende);
        // Apple Pencil soll nicht scrollen; im Fingermodus und beim Setzen von Zeichen auch der Finger nicht
        const stopp = (ev) => { if (fingerAn || modus === 'zeichen' || [...ev.touches].some((t) => t.touchType === 'stylus')) ev.preventDefault(); };
        fl.addEventListener('touchstart', stopp, { passive: false });
        fl.addEventListener('touchmove', stopp, { passive: false });
    }
}

/** Vorlage-Bilder einlesen (verkleinert auf max. 2400 px, als JPEG gespeichert) */
async function leseVorlage(dateien) {
    const liste = [...dateien].filter((f) => f.type.startsWith('image/')).sort((a, b) => a.name.localeCompare(b.name, 'de', { numeric: true }));
    const aus = [];
    for (const f of liste) {
        const url = URL.createObjectURL(f);
        const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
        const s = Math.min(1, 2400 / Math.max(img.naturalWidth, img.naturalHeight));
        const c = document.createElement('canvas');
        c.width = Math.round(img.naturalWidth * s); c.height = Math.round(img.naturalHeight * s);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        aus.push({ src: c.toDataURL('image/jpeg', 0.88), w: c.width, h: c.height, name: f.name });
        URL.revokeObjectURL(url);
    }
    return aus;
}

// ---------- Geschützte Vorlage (verschlüsselt im Repository, Zugangswort nur bei der Feuerwehr) ----------
const TRESOR_DATEI = 'vorlage.enc';
const TRESOR_RUNDEN = 310000;

function b64AusBytes(u8) {
    let s = '';
    for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
    return btoa(s);
}
const bytesAusB64 = (b) => Uint8Array.from(atob(b), (c) => c.charCodeAt(0));

async function tresorSchluessel(wort, salt, runden) {
    const basis = await crypto.subtle.importKey('raw', new TextEncoder().encode(wort.normalize('NFC')), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: runden, hash: 'SHA-256' }, basis, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

/** Verschlüsselt die Vorlage mit dem Zugangswort (PBKDF2 + AES-256-GCM) */
async function verschluesseleVorlage(vorlage, wort) {
    const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
    const k = await tresorSchluessel(wort, salt, TRESOR_RUNDEN);
    const daten = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k, new TextEncoder().encode(JSON.stringify(vorlage))));
    return new Blob([JSON.stringify({ format: 'ff-reken-vorlage', v: 1, runden: TRESOR_RUNDEN, salt: b64AusBytes(salt), iv: b64AusBytes(iv), daten: b64AusBytes(daten) })], { type: 'application/octet-stream' });
}

/** Entschlüsselt; bei falschem Zugangswort wird ein Fehler geworfen */
async function entschluesseleVorlage(t, wort) {
    const d = typeof t === 'string' ? JSON.parse(t) : t;
    if (d.format !== 'ff-reken-vorlage') throw new Error('Unbekannte Datei');
    const k = await tresorSchluessel(wort, bytesAusB64(d.salt), d.runden);
    let klar;
    try { klar = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytesAusB64(d.iv) }, k, bytesAusB64(d.daten)); } catch (err) { throw new Error('Zugangswort falsch'); }
    const v = JSON.parse(new TextDecoder().decode(klar));
    if (!Array.isArray(v) || !v.length || !v[0].src) throw new Error('Vorlage beschädigt');
    return v;
}

/** Liegt eine geschützte Vorlage im Repository? (nur mit Netz prüfbar) */
async function tresorVorhanden() {
    try {
        const r = await fetch(TRESOR_DATEI, { method: 'HEAD', cache: 'no-store' });
        return r.ok;
    } catch (err) { return false; }
}

// ---------- Mehrere iPads: Stand senden und zusammenführen ----------
async function sendeStand(e) {
    const geraet = (await DB.einst('geraetename')) || 'iPad';
    const fotos = await Promise.all((await DB.fotos(e.id)).map(async (f) => ({ ...f, bild: await blobZuDataUrl(f.bild) })));
    const d = new Blob([JSON.stringify({ format: 'ff-reken-einsatz', version: 1, geraet, gesendet: Date.now(), einsatz: e, fotos }, null, 1)], { type: 'application/json' });
    const a = e.alarm || {};
    await teileDatei(d, `Stand ${geraet} ${datum(Date.now())} ${uhr(Date.now()).replace(':', '-')} ${a.sw || ''}.json`.replace(/[^\wäöüÄÖÜß .-]/g, '').replace(/\s+/g, ' '));
}

/**
 * Führt den Stand eines anderen iPads in den eigenen Einsatz zusammen. Nichts wird überschrieben:
 * neue Einträge kommen dazu, leere Felder werden ergänzt, abweichende Werte als Notiz übernommen.
 */
function fuehreZusammen(ziel, q, von) {
    const z = JSON.parse(JSON.stringify(ziel));
    const zahl = { vorgang: 0, karte: 0, zeichnung: 0, kraefte: 0, felder: 0 };
    const jetzt = Date.now();
    // Führungsvorgang
    const ids = new Set((z.vorgang || []).map((x) => x.id));
    for (const v of q.vorgang || []) {
        if (ids.has(v.id)) { const x = z.vorgang.find((y) => y.id === v.id); if (v.erledigt && !x.erledigt) { x.erledigt = true; x.erledigtZeit = v.erledigtZeit || ''; } continue; }
        if (istAltAnkunft(v)) continue;
        z.vorgang = [...(z.vorgang || []), v.typ === 'fv' ? { ...v, von: v.von || von } : { ...v, text: `[${von}] ${v.text}` }]; zahl.vorgang++;
    }
    // Atemschutz: Trupps nach Kennung, Meldungen ergänzen, fehlende Zeiten übernehmen
    if (q.atemschutz && Array.isArray(q.atemschutz.trupps)) {
        const za = normAs(z.atemschutz);
        for (const t of q.atemschutz.trupps) {
            const y = za.trupps.find((x) => x.id === t.id);
            if (!y) { za.trupps.push(t); zahl.vorgang++; continue; }
            for (const k of ['start', 'ziel', 'zielTf', 'zielTm', 'zielTm2', 'rueckzug', 'dekon', 'ende', 'tf', 'tm', 'tm2', 'drei', 'tf0', 'tm0', 'tm20', 'ruf', 'auftrag', 'fz', 'taetigkeit', 'ort', 'frei', 'geraet', 'minuten']) if (!y[k] && t[k]) y[k] = t[k];
            const sch = new Set((y.meldungen || []).map((m) => `${m.zeit}|${m.tf}|${m.tm}|${m.tm2 || ''}`));
            for (const m of t.meldungen || []) if (!sch.has(`${m.zeit}|${m.tf}|${m.tm}|${m.tm2 || ''}`)) { y.meldungen = [...(y.meldungen || []), m]; }
            y.meldungen = (y.meldungen || []).sort((p, r) => p.zeit - r.zeit);
        }
        if (!za.ueberwacher && q.atemschutz.ueberwacher) za.ueberwacher = q.atemschutz.ueberwacher;
        z.atemschutz = za;
    }
    // Kräfte (gleicher Name = gleiches Fahrzeug, frühere Ankunft zählt)
    z.kraefte = z.kraefte || [];
    for (const k of q.kraefte || []) {
        const x = z.kraefte.find((y) => y.name.trim().toLowerCase() === k.name.trim().toLowerCase());
        if (!x) { z.kraefte.push(k); zahl.kraefte++; } else if (k.ankunft && (!x.ankunft || k.ankunft < x.ankunft)) { x.ankunft = k.ankunft; zahl.kraefte++; }
    }
    // Karte
    const schluessel = (x) => x.id || JSON.stringify([x.typ, x.t, x.p]);
    z.karte = z.karte || { elemente: [] };
    const kIds = new Set((z.karte.elemente || []).map(schluessel));
    for (const x of ((q.karte && q.karte.elemente) || [])) if (!kIds.has(schluessel(x))) { z.karte.elemente = [...(z.karte.elemente || []), x]; zahl.karte++; }
    // Ebenen und Wetter nur übernehmen, wenn hier noch nichts eingestellt ist
    const ebAn = (x) => x && ((x.absperr && x.absperr.an) || (x.keule && x.keule.an));
    if (q.karte && ebAn(q.karte.ebenen) && !ebAn(z.karte.ebenen)) { z.karte.ebenen = q.karte.ebenen; zahl.karte++; }
    if (q.wetter && (!z.wetter || (q.wetter.abgerufen || 0) > (z.wetter.abgerufen || 0))) z.wetter = q.wetter;
    // Zeichenblatt
    z.zeichnung = z.zeichnung || {};
    for (const [seite, liste] of Object.entries(q.zeichnung || {})) {
        const vorh = new Set((z.zeichnung[seite] || []).map((s) => s.id));
        for (const s of liste) if (!vorh.has(s.id)) { z.zeichnung[seite] = [...(z.zeichnung[seite] || []), s]; zahl.zeichnung++; }
    }
    // Arbeitsblatt
    z.blatt = z.blatt || {};
    const leer = (w) => w === undefined || w === null || (Array.isArray(w) ? w.length === 0 : String(w).trim() === '');
    for (const [k, w] of Object.entries(q.blatt || {})) {
        if (leer(w)) continue;
        const alt = z.blatt[k];
        if (leer(alt)) { z.blatt[k] = w; zahl.felder++; continue; }
        if (JSON.stringify(alt) === JSON.stringify(w)) continue;
        if (Array.isArray(alt) && Array.isArray(w)) {
            const s = new Set(alt.map((x) => JSON.stringify(x)));
            const neu = w.filter((x) => !s.has(JSON.stringify(x)));
            if (neu.length) { z.blatt[k] = [...alt, ...neu]; zahl.felder++; }
            continue;
        }
        let label = k;
        for (const sct of [...BLATT, ...REA, ...EP, ...VU, ...FUNK]) for (const f of sct.felder) if (f.k === k) label = f.l;
        const notiz = `[${von}] abweichend im Arbeitsblatt – ${label}: ${w}`;
        if ((z.vorgang || []).some((v) => v.text === notiz)) continue; // schon einmal übernommen
        z.vorgang = [...(z.vorgang || []), { id: neueId(), typ: 'notiz', zeit: uhr(jetzt), text: notiz }];
        zahl.vorgang++;
    }
    // Alarmdaten: neuerer Stand gewinnt
    if (q.alarm && (!z.alarm || (q.alarm.ts || 0) > (z.alarm.ts || 0))) z.alarm = q.alarm;
    const summe = Object.values(zahl).reduce((s, n) => s + n, 0);
    z.verlauf = [...(z.verlauf || []), { zeit: jetzt, text: `Stand von ${von} übernommen: ${zahl.vorgang} Einträge, ${zahl.kraefte} Kräfte, ${zahl.karte} Kartenelemente, ${zahl.zeichnung} Striche, ${zahl.felder} Felder` }];
    z.geaendert = jetzt;
    return { e: z, summe };
}

/** Datei eines anderen iPads (oder eine Sicherung) einlesen: vorhandener Einsatz wird zusammengeführt, sonst neu angelegt */
/**
 * Einsatz aus einer fremden Datei (AirDrop) auf eine saubere Form bringen: nur bekannte Typen,
 * Listen sind Listen, Texte sind Texte. Kaputte oder manipulierte Einträge fallen weg statt die App zu stören.
 */
function bereinigeEinsatz(x) {
    const str = (v, max = 2000) => (v === undefined || v === null ? '' : String(v)).slice(0, max);
    const liste = (v) => (Array.isArray(v) ? v.filter((y) => y && typeof y === 'object') : []);
    const zahl = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
    const punkt = (p) => Array.isArray(p) && p.length === 2 && p.every((n) => Number.isFinite(Number(n))) ? [Number(p[0]), Number(p[1])] : null;
    const e = { ...x };
    e.id = str(x.id, 100);
    e.angelegt = zahl(x.angelegt) || Date.now();
    e.alarm = x.alarm && typeof x.alarm === 'object' ? Object.fromEntries(Object.entries(x.alarm).map(([k, v]) => [k, typeof v === 'number' ? v : str(v, 4000)])) : {};
    e.verlauf = liste(x.verlauf).map((v) => ({ zeit: zahl(v.zeit), text: str(v.text, 500) }));
    e.vorgang = liste(x.vorgang).map((v) => ({ ...v, id: str(v.id, 100) || neueId(), zeit: str(v.zeit, 40), text: v.text === undefined ? undefined : str(v.text) }));
    e.kraefte = liste(x.kraefte).filter((k) => k.name).map((k) => ({ id: str(k.id, 100) || neueId(), name: str(k.name, 80), ankunft: k.ankunft ? zahl(k.ankunft) : null }));
    if (x.zeichnung !== undefined) e.zeichnung = zbSauber(x.zeichnung);
    // für alle gelöschte Fotos (nur Kennung und Zeitpunkt)
    if (x.fotoWeg !== undefined) e.fotoWeg = liste(x.fotoWeg).map((f) => ({ id: str(f.id, 60).replace(/[^\w-]/g, ''), zeit: zahl(f.zeit) })).filter((f) => f.id).slice(-500);
    const elemente = liste(x.karte && x.karte.elemente).map((el) => {
        if (el.typ === 'text') { const p = punkt(el.p); return p ? { id: str(el.id, 100) || neueId(), typ: 'text', t: str(el.t, 40), f: /^#[0-9a-f]{3,8}$/i.test(el.f) ? el.f : '#d32f2f', p } : null; }
        if (el.typ === 'linie' || el.typ === 'mass') {
            const p = (Array.isArray(el.p) ? el.p : []).map(punkt).filter((y) => y);
            const y = p.length > 1 ? { id: str(el.id, 100) || neueId(), typ: el.typ, p, f: /^#[0-9a-f]{3,8}$/i.test(el.f) ? el.f : '#d32f2f', w: Math.min(20, Math.max(1, zahl(el.w) || 4)) } : null;
            if (y && el.typ === 'linie' && el.d === true) y.d = true;
            return y;
        }
        if (el.typ === 'zeichen') { const p = punkt(el.p); return p ? { id: str(el.id, 100) || neueId(), typ: 'zeichen', z: tzSauber(el.z), p } : null; }
        return null;
    }).filter((y) => y);
    e.karte = { ...(x.karte && typeof x.karte === 'object' ? x.karte : {}), elemente };
    e.blatt = x.blatt && typeof x.blatt === 'object' && !Array.isArray(x.blatt) ? x.blatt : {};
    if (x.atemschutz) {
        const a = normAs(x.atemschutz);
        a.minuten = Math.min(120, Math.max(5, zahl(a.minuten) || 30));
        a.ueberwacher = str(a.ueberwacher, 80);
        const txt = (v, max = 80) => (v === undefined || v === null ? v : str(v, max));
        a.trupps = a.trupps.filter((t) => t && typeof t === 'object').map((t) => {
            const y = { ...t, id: str(t.id, 100) || neueId(), name: str(t.name, 40) || 'Trupp', meldungen: liste(t.meldungen) };
            if (!AS_GERAETE[y.geraet]) y.geraet = 'PA';
            for (const k of ['start', 'ziel', 'rueckzug', 'dekon', 'ende']) if (y[k] !== undefined && y[k] !== null && !Number.isFinite(y[k])) y[k] = zahl(y[k]) || null;
            y.meldungen = y.meldungen.map((m) => ({ ...m, zeit: zahl(m.zeit), text: txt(m.text), tf: txt(m.tf, 20), tm: txt(m.tm, 20), tm2: txt(m.tm2, 20) }));
            if (y.minuten !== undefined && !(zahl(y.minuten) > 0)) delete y.minuten;
            for (const k of ['tf', 'tm', 'tm2', 'fz', 'ruf', 'auftrag', 'taetigkeit', 'tf0', 'tm0', 'tm20', 'zielTf', 'zielTm', 'zielTm2', 'ort', 'frei']) y[k] = txt(y[k], k === 'auftrag' ? 200 : 80);
            return y;
        });
        e.atemschutz = a;
    }
    return e;
}

async function leseStand(datei) {
    const d = JSON.parse(await datei.text());
    if (d.format !== 'ff-reken-einsatz' || !d.einsatz || !d.einsatz.id) throw new Error('Das ist keine Einsatz-Datei dieser App');
    const alteSeite2 = !(Number(d.einsatz.zbV) >= 2);
    d.einsatz = bereinigeEinsatz(d.einsatz);
    // Datei von einem iPad mit älterer App: Zeichnungen auf Seite 2 an die gedrehte Seite anpassen
    if (alteSeite2 && d.einsatz.zeichnung && (d.einsatz.zeichnung['2'] || []).length) d.einsatz.zeichnung = { ...d.einsatz.zeichnung, 2: zbDrehePunkte(d.einsatz.zeichnung['2']) };
    d.einsatz.zbV = 2;
    const von = String(d.geraet || 'anderes iPad').slice(0, 40);
    // Fotos: fehlende übernehmen (gleiche ID = schon vorhanden)
    let neueFotos = 0;
    if (Array.isArray(d.fotos) && d.fotos.length) {
        const da = new Set((await DB.fotos(d.einsatz.id)).map((f) => f.id));
        for (const f of d.fotos) {
            if (!f || !f.id || da.has(f.id) || typeof f.bild !== 'string' || !f.bild.startsWith('data:image/')) continue;
            await DB.speichereFoto({ ...f, einsatz: d.einsatz.id, notiz: f.notiz ? `[${von}] ${f.notiz}` : `[${von}]`, bild: await dataUrlZuBlob(f.bild) });
            neueFotos++;
        }
    }
    const vorh = await DB.hole(d.einsatz.id);
    if (!vorh) {
        const e = { ...d.einsatz, bearbeitet: Date.now(), verlauf: [...(d.einsatz.verlauf || []), { zeit: Date.now(), text: `Von ${von} übernommen` }] };
        await DB.speichere(e);
        return { id: e.id, text: 'Einsatz übernommen' };
    }
    const r = fuehreZusammen(vorh, d.einsatz, von);
    r.e.bearbeitet = Date.now();
    await DB.speichere(r.e);
    if (neueFotos) r.e.verlauf.push({ zeit: Date.now(), text: `${neueFotos} Foto(s) von ${von} übernommen` });
    if (neueFotos) await DB.speichere(r.e);
    const summe = r.summe + neueFotos;
    return { id: r.e.id, text: summe ? `Stand von ${von} zusammengeführt (${summe} Ergänzungen${neueFotos ? `, davon ${neueFotos} Fotos` : ''})` : `Nichts Neues von ${von}` };
}

// ---------- Fotos zum Einsatz ----------
const blobZuDataUrl = (b) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(b); });
const dataUrlZuBlob = (d) => fetch(d).then((r) => r.blob());

/** Foto verkleinern (max. 1600 px, JPEG), damit viele Fotos auf das iPad passen */
async function verkleinereFoto(datei) {
    const url = URL.createObjectURL(datei);
    try {
        const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('Bild nicht lesbar')); i.src = url; });
        const s = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
        const c = document.createElement('canvas');
        c.width = Math.round(img.naturalWidth * s); c.height = Math.round(img.naturalHeight * s);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        const blob = await new Promise((res) => c.toBlob(res, 'image/jpeg', 0.82));
        return { blob, w: c.width, h: c.height };
    } finally { URL.revokeObjectURL(url); }
}

let fotoUrls = [];
function gibFotoUrlsFrei() { fotoUrls.forEach((u) => URL.revokeObjectURL(u)); fotoUrls = []; }

/** Fotos speichern (Reiter Fotos und Kamera-Knopf der Übersicht) */
async function fotosAufnehmen(dateien) {
    let n = 0;
    for (const d of dateien) {
        try {
            const { blob, w, h } = await verkleinereFoto(d);
            const zeit = d.lastModified && Math.abs(Date.now() - d.lastModified) < 7 * 864e5 ? d.lastModified : Date.now();
            await DB.speichereFoto({ id: neueId(), einsatz: aktuell.id, zeit, bild: blob, w, h, notiz: '' });
            n++;
            await aendere((x) => x, true);
        } catch (err) { toast(err.message); }
    }
    if (n) {
        await aendere((d) => { d.verlauf.push({ zeit: Date.now(), text: `${n} Foto(s) hinzugefügt` }); return d; }, true);
        toast(`${n} Foto(s) gespeichert`);
    }
    return n;
}

// Neue Fotos von anderen iPads: Reiter „Fotos“ blinkt, bis er geöffnet wird (Merker nur auf diesem iPad)
const FOTO_NEU_KEY = 'ffrFotoNeu';
function fotoNeuLesen() { try { return JSON.parse(localStorage.getItem(FOTO_NEU_KEY) || '{}') || {}; } catch (err) { return {}; } }
function fotoNeuDa(id) { return !!fotoNeuLesen()[id]; }
function fotoNeuSetzen(id) {
    const m = fotoNeuLesen(); m[id] = Date.now();
    try { localStorage.setItem(FOTO_NEU_KEY, JSON.stringify(m)); } catch (err) { /* egal */ }
    if (aktuell && aktuell.id === id && (location.hash.split('/')[3] || 'uebersicht') !== 'fotos') {
        const a = document.querySelector('.reiter a[href$="/fotos"]'); if (a) a.classList.add('blinkt');
    }
}
function fotoNeuWeg(id) {
    const m = fotoNeuLesen(); if (!m[id]) return; delete m[id];
    try { localStorage.setItem(FOTO_NEU_KEY, JSON.stringify(m)); } catch (err) { /* egal */ }
}

async function fotosTab(e, el) {
    el.innerHTML = `
        <section class="karte-box">
            <h3>Fotos</h3>
            <p class="klein-text" style="margin-top:0">${live.an ? 'Fotos gehen über den Live-Abgleich verschlüsselt an die anderen iPads und kommen in den PDF-Bericht.' : 'Fotos bleiben nur auf diesem iPad, kommen in den PDF-Bericht und werden mit „Stand senden“ an das Führungs-iPad übertragen.'}</p>
            <div class="reihe">
                <label class="knopf">Foto aufnehmen<input type="file" id="f-kamera" accept="image/*" capture="environment" hidden></label>
                <label class="knopf zweit">Aus Fotos wählen<input type="file" id="f-auswahl" accept="image/*" multiple hidden></label>
            </div>
        </section>
        <div id="f-liste" class="foto-raster"></div>
        <div id="f-gross" class="foto-gross" hidden><img alt=""><button class="knopf zweit" id="f-zu">Schließen</button></div>`;

    const zeige = async () => {
        gibFotoUrlsFrei();
        const liste = (await DB.fotos(aktuell.id)).sort((a, b) => a.zeit - b.zeit);
        $('#f-liste').innerHTML = liste.length ? liste.map((f) => {
            const u = URL.createObjectURL(f.bild); fotoUrls.push(u);
            return `<figure class="foto karte-box">
                <img src="${u}" alt="Foto ${uhr(f.zeit)}" data-gross="${u}">
                <figcaption><span class="z">${uhr(f.zeit)} Uhr${f.von ? ` · ${esc(f.von)}` : ''}</span>
                    <input data-notiz="${esc(f.id)}" value="${esc(f.notiz || '')}" placeholder="Notiz zum Foto">
                    <button class="mini" data-weg="${esc(f.id)}" aria-label="Foto löschen">✕</button></figcaption>
            </figure>`;
        }).join('') : '<div class="leer">Noch keine Fotos.</div>';
    };
    await zeige();

    const nimmAuf = async (dateien) => { if (await fotosAufnehmen(dateien)) await zeige(); };
    $('#f-kamera').onchange = (ev) => { nimmAuf([...ev.target.files]); ev.target.value = ''; };
    $('#f-auswahl').onchange = (ev) => { nimmAuf([...ev.target.files]); ev.target.value = ''; };

    const notizTimer = {};
    el.addEventListener('input', (ev) => {
        const id = ev.target.dataset.notiz;
        if (!id) return;
        clearTimeout(notizTimer[id]);
        const wert = ev.target.value;
        notizTimer[id] = setTimeout(async () => {
            const f = (await DB.fotos(aktuell.id)).find((x) => x.id === id);
            if (f) { f.notiz = wert; await DB.speichereFoto(f); await aendere((x) => x, true); }
        }, 400);
    });
    el.addEventListener('click', async (ev) => {
        const t = ev.target;
        if (t.dataset.gross) { const g = $('#f-gross'); $('img', g).src = t.dataset.gross; g.hidden = false; }
        if (t.id === 'f-zu' || t.id === 'f-gross') $('#f-gross').hidden = true;
        if (t.dataset.weg) {
            const f = (await DB.fotos(aktuell.id)).find((x) => x.id === t.dataset.weg);
            if (!f) return;
            // Für alle löschen: das iPad, das es aufgenommen hat, oder das Führungs-iPad (ELW). Andere blenden es nur bei sich aus.
            const fuerAlle = live.an && (!f.von || await liveIstFuehrung());
            const frage = !live.an ? 'Foto löschen?' : fuerAlle ? 'Foto löschen? Es wird auf allen iPads gelöscht.'
                : `Foto von ${f.von} auf diesem iPad ausblenden? Für alle löschen kann es das iPad, das es aufgenommen hat, oder das Führungs-iPad.`;
            if (!confirm(frage)) return;
            // erst vermerken, dann löschen: ein gleichzeitig laufender Abgleich darf es nicht wieder herunterladen
            if (fuerAlle) await aendere((d) => { d.fotoWeg = [...(d.fotoWeg || []).filter((x) => x.id !== f.id), { id: f.id, zeit: Date.now() }].slice(-500); return d; }, true);
            else if (f.von) { const aus = (await DB.einst('fotoAusgeblendet')) || {}; aus[`${aktuell.id}|${f.id}`] = Date.now(); await DB.setzeEinst('fotoAusgeblendet', Object.fromEntries(Object.entries(aus).sort((x, y) => y[1] - x[1]).slice(0, 500))); }
            await DB.loescheFoto(f.id);
            liveLog('info', fuerAlle ? `Foto für alle gelöscht${f.von ? ` (von ${f.von})` : ''}` : live.an ? `Foto von ${f.von} nur auf diesem iPad ausgeblendet` : 'Foto gelöscht', aktuell.id);
            await zeige();
        }
    });
}

// ---------- Export ----------
async function mehr(e, el) {
    const fuehrung = (await DB.einst('rolle')) !== 'weiteres';
    // Für alle abschließen nur, wenn dieses iPad ausdrücklich als Führungs-iPad eingestellt ist
    const rolleFest = await DB.einst('rolle');
    const fuerAlle = live.an && await liveIstFuehrung();
    const gesperrt = live.an && rolleFest === 'fuehrung' && !fuerAlle;
    const senden = `<button class="knopf${fuehrung ? ' zweit' : ''}" id="senden">Stand senden (AirDrop)</button>`;
    const holen = `<label class="knopf${fuehrung ? '' : ' zweit'}">Stand eines anderen iPads übernehmen<input type="file" id="holen" accept="application/json,.json" hidden></label>`;
    el.innerHTML = `
        <section class="karte-box">
            <h3>Einsatzbericht als PDF</h3>
            <p>Enthält Einsatzdaten, Kartenskizze, Kräfte, Führungsvorgang, Arbeitsblatt, Fotos und Protokoll.</p>
            <button class="knopf" id="pdf">PDF erstellen</button>
            <div id="pdf-fertig" hidden class="mt">
                <p class="klein-text" id="pdf-name"></p>
                <div class="reihe">
                    <button class="knopf" id="pdf-berichte">An Einsatzberichte senden</button>
                    <button class="knopf zweit" id="pdf-mail">Per Mail senden</button>
                    <button class="knopf zweit" id="pdf-ansehen">Ansehen</button>
                    <button class="knopf zweit" id="pdf-teilen">Teilen / Speichern / Drucken</button>
                </div>
                <p class="klein-text">„An Einsatzberichte senden“ erstellt über einen Kurzbefehl die Mail an ${appStart.berichtAn ? `<b>${esc(appStart.berichtAn)}</b>` : 'die in der Einrichtung hinterlegte Adresse'} mit Betreff und PDF. „Per Mail senden“ öffnet das Teilen-Menü mit vorbereitetem Text; dort <b>Mail</b> antippen und den Empfänger eintragen.</p>
            </div>
        </section>
        <section class="karte-box">
            <h3>Mit anderen iPads</h3>
            ${fuehrung
        ? '<p>Dieses iPad ist das <b>Führungs-iPad</b>. Andere iPads schicken ihren Stand per AirDrop; die Datei hier einlesen. Neue Einträge, Kräfte, Zeichnungen und Felder werden ergänzt, nichts wird überschrieben. Abweichende Angaben erscheinen unter Rückmeldungen / Notizen.</p>'
        : '<p>Die Lage wird auf dem <b>Führungs-iPad</b> geführt. Mit „Stand senden“ schickst du deine Einträge per AirDrop dorthin (im Teilen-Menü AirDrop und das Führungs-iPad wählen). Auf dem Führungs-iPad wird nichts überschrieben, nur ergänzt.</p>'}
            <div class="reihe">${fuehrung ? holen + senden : senden + holen}</div>
            <p class="klein-text">Die Datei dient auch als Sicherung (z. B. in der Dateien-App speichern).</p>
        </section>
        <section class="karte-box">
            <h3>Einsatz</h3>
            ${fuerAlle ? `<p class="klein-text">Dieses iPad ist das Führungs-iPad: Abschließen und Wiederöffnen gilt über den Live-Abgleich für alle iPads.</p>` : ''}
            ${gesperrt ? '<p class="warnung">Dieses iPad ist als Führungs-iPad eingestellt, das Führungs-Passwort wurde hier aber noch nicht eingegeben. Bis dahin schließt es nur für sich ab und hat keinen Vorrang (Einrichtung → Rolle).</p>' : ''}
            ${live.an && !rolleFest ? `<p class="warnung">Die Rolle dieses iPads ist noch nicht festgelegt. Damit das ELW-iPad Einsätze für alle iPads abschließt, dort unter Einrichtung „Führungs-iPad (ELW)“ antippen.</p>` : ''}
            <div class="reihe">
                <button class="knopf zweit" id="abschluss">${e.abgeschlossen ? (fuerAlle ? 'Für alle iPads wieder öffnen' : 'Wieder öffnen') : (fuerAlle ? 'Für alle iPads abschließen' : 'Als abgeschlossen markieren')}</button>
                <button class="knopf gefahr" id="loeschen">Einsatz löschen</button>
            </div>
        </section>`;
    let pdf = null;
    $('#pdf').onclick = async () => {
        const knopf = $('#pdf');
        knopf.disabled = true; knopf.textContent = 'PDF wird erstellt …';
        try {
            pdf = await erstellePdf(aktuell);
            pdf.b64 = await blobBase64(pdf.blob);
            $('#pdf-name').textContent = `Fertig: ${pdf.name} (${Math.max(1, Math.round(pdf.blob.size / 1024))} KB)`;
            $('#pdf-fertig').hidden = false;
            knopf.textContent = 'PDF neu erstellen';
        } catch (err) {
            console.error(err); alert(`PDF konnte nicht erstellt werden: ${err.message}`);
            knopf.textContent = 'PDF erstellen';
        }
        knopf.disabled = false;
    };
    // Die drei Knöpfe teilen sofort (Apple erlaubt Teilen nur direkt nach dem Antippen)
    $('#pdf-mail').onclick = () => {
        const { betreff, text } = berichtMailText(aktuell);
        teileDatei(pdf.blob, pdf.name, { title: betreff, text });
    };
    $('#pdf-berichte').onclick = () => sendeEinsatzbericht(aktuell, pdf);
    $('#pdf-ansehen').onclick = () => {
        const url = URL.createObjectURL(pdf.blob);
        const l = document.createElement('a');
        l.href = url; l.target = '_blank'; l.rel = 'noopener';
        document.body.appendChild(l); l.click(); l.remove();
        setTimeout(() => URL.revokeObjectURL(url), 5 * 60 * 1000);
    };
    $('#pdf-teilen').onclick = () => teileDatei(pdf.blob, pdf.name);
    $('#senden').onclick = () => sendeStand(aktuell);
    $('#holen').onchange = async (ev) => {
        const f = ev.target.files[0];
        if (!f) return;
        try {
            const r = await leseStand(f);
            await ladeListe();
            toast(r.text);
            if (r.id === aktuell.id) location.hash = `#/e/${encodeURIComponent(r.id)}/ablauf`;
            else if (confirm(`${r.text}. Es ist ein anderer Einsatz – jetzt öffnen?`)) location.hash = `#/e/${encodeURIComponent(r.id)}/uebersicht`;
        } catch (err) { alert(`Datei konnte nicht eingelesen werden: ${err.message}`); }
        ev.target.value = '';
    };
    $('#abschluss').onclick = async () => {
        const an = !aktuell.abgeschlossen;
        if (fuerAlle && an && !confirm('Einsatz für alle iPads abschließen? Er kommt dann überall ins Archiv.')) return;
        const name = (await DB.einst('geraetename')) || 'Führungs-iPad';
        await aendere((d) => {
            const jetzt = Date.now();
            d.abgeschlossen = an;
            d.abgeschlossenZeit = an ? jetzt : 0;
            if (fuerAlle) d.abschlussAlle = { an, ts: jetzt, von: name };
            d.verlauf.push({ zeit: jetzt, text: an ? `Einsatz abgeschlossen${fuerAlle ? ' (für alle iPads)' : ''}` : `Einsatz wieder geöffnet${fuerAlle ? ' (für alle iPads)' : ''}` });
            return d;
        }, true, true);
        route();
    };
    $('#loeschen').onclick = async () => {
        if (!confirm('Diesen Einsatz mit allen Einträgen endgültig vom iPad löschen?')) return;
        await DB.loescheFotosVon(aktuell.id);
        await DB.loesche(aktuell.id);
        await ladeListe();
        location.hash = '#/';
    };
}

async function teileDatei(blob, name, extra) {
    const datei = new File([blob], name, { type: blob.type });
    const daten = { files: [datei], title: (extra && extra.title) || name };
    if (extra && extra.text) daten.text = extra.text;
    if (navigator.canShare && navigator.canShare({ files: [datei] })) {
        try { await navigator.share(daten); return; } catch (err) {
            if (err.name === 'AbortError') return;
            // iPadOS erlaubt Teilen nur unmittelbar nach dem Antippen. Dauerte das Erstellen zu lange: Knopf anbieten.
            if (err.name === 'NotAllowedError') { bieteTeilenAn(daten, name); return; }
        }
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
}

function bieteTeilenAn(daten, name) {
    const alt = $('#teilen-bereit');
    if (alt) alt.remove();
    const d = document.createElement('div');
    d.id = 'teilen-bereit';
    d.className = 'teilen-bereit';
    d.innerHTML = `<span>${esc(name)} ist fertig.</span><button class="knopf">Jetzt teilen</button><button class="knopf zweit">Schließen</button>`;
    document.body.appendChild(d);
    const [teilen, zu] = $$('button', d);
    teilen.onclick = async () => { d.remove(); try { await navigator.share(daten); } catch (err) { /* abgebrochen */ } };
    zu.onclick = () => d.remove();
}

function ladeSkript(src) {
    return new Promise((res, rej) => {
        const s = document.createElement('script');
        s.src = src; s.onload = res; s.onerror = () => rej(new Error('Bibliothek konnte nicht geladen werden (beim ersten Mal wird Internet gebraucht)'));
        document.head.appendChild(s);
    });
}

/** Kartenskizze als Bild: OSM-Kacheln (falls verfügbar) + Zeichnungen + Einsatzort. Unabhängig von der Kartenansicht. */
async function kartenBild(e, breite = 1400, hoehe = 900, ebeneId) {
    ebeneId = ebeneId || (e.karte && KARTEN[e.karte.layer] ? e.karte.layer : 'osm');
    const k = KARTEN[ebeneId];
    const a = e.alarm || {};
    const lat = parseFloat(a.lat), lon = parseFloat(a.lon);
    const punkteAlle = [];
    if (Number.isFinite(lat) && Number.isFinite(lon)) punkteAlle.push([lat, lon]);
    for (const x of ((e.karte && e.karte.elemente) || [])) {
        if (x.typ === 'linie' || x.typ === 'mass') punkteAlle.push(...x.p); else punkteAlle.push(x.p);
    }
    const eb = normEbenen(e.karte && e.karte.ebenen);
    const formen = ebenenFormen(eb, eb.mitte || (Number.isFinite(lat) && Number.isFinite(lon) ? [lat, lon] : null), e.wetter);
    for (const f of formen) punkteAlle.push(...f.p, f.textP);
    if (punkteAlle.length === 0) return null;
    const proj = (p, z) => {
        const s = 256 * 2 ** z, sin = Math.sin(p[0] * Math.PI / 180);
        return [(p[1] + 180) / 360 * s, (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * s];
    };
    let z = 18;
    for (; z > 10; z--) {
        const xy = punkteAlle.map((p) => proj(p, z));
        const bx = Math.max(...xy.map((q) => q[0])) - Math.min(...xy.map((q) => q[0]));
        const by = Math.max(...xy.map((q) => q[1])) - Math.min(...xy.map((q) => q[1]));
        if (bx < breite * 0.8 && by < hoehe * 0.8) break;
    }
    const xy = punkteAlle.map((p) => proj(p, z));
    const mx = (Math.max(...xy.map((q) => q[0])) + Math.min(...xy.map((q) => q[0]))) / 2;
    const my = (Math.max(...xy.map((q) => q[1])) + Math.min(...xy.map((q) => q[1]))) / 2;
    const x0 = mx - breite / 2, y0 = my - hoehe / 2;
    const c = document.createElement('canvas');
    c.width = breite; c.height = hoehe;
    const g = c.getContext('2d');
    g.fillStyle = '#eeeeee'; g.fillRect(0, 0, breite, hoehe);
    const kacheln = [];
    const zk = Math.min(z, k.nativ);         // Kartendienst liefert evtl. nur bis zu einer Zoomstufe; dann vergrößern
    const f = 2 ** (z - zk), gk = 256 * f;
    let geladen = 0;
    for (let tx = Math.floor(x0 / gk); tx <= Math.floor((x0 + breite) / gk); tx++) {
        for (let ty = Math.floor(y0 / gk); ty <= Math.floor((y0 + hoehe) / gk); ty++) {
            kacheln.push(new Promise((res) => {
                const img = new Image();
                img.crossOrigin = 'anonymous';
                const t = setTimeout(() => res(), 8000);
                img.onload = () => { clearTimeout(t); g.drawImage(img, tx * gk - x0, ty * gk - y0, gk, gk); geladen++; res(); };
                img.onerror = () => { clearTimeout(t); res(); };
                img.src = kachelUrl(k, zk, tx, ty);
            }));
        }
    }
    await Promise.all(kacheln);
    // Lässt der Kartendienst keine Übernahme ins Bild zu, die Straßenkarte nehmen
    if (geladen === 0 && ebeneId !== 'osm') return kartenBild(e, breite, hoehe, 'osm');
    const P = (p) => { const q = proj(p, z); return [q[0] - x0, q[1] - y0]; };
    const pfad = (liste) => { g.beginPath(); liste.forEach((p, i) => { const [px, py] = P(p); if (i) g.lineTo(px, py); else g.moveTo(px, py); }); };
    const schild = (t, p, farbe, fett = 22) => {
        const [px, py] = P(p);
        g.font = `bold ${fett}px -apple-system, Helvetica, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
        const w = g.measureText(t).width + 14;
        g.fillStyle = 'rgba(255,255,255,.92)'; g.fillRect(px - w / 2, py - 16, w, 32);
        g.strokeStyle = farbe; g.lineWidth = 3; g.setLineDash([]); g.strokeRect(px - w / 2, py - 16, w, 32);
        g.fillStyle = farbe; g.fillText(t, px, py + 1);
    };
    // Ebenen (Absperrbereich, Ausbreitungskeule) unter den Zeichnungen
    for (const f of formen) {
        pfad(f.p);
        if (f.typ === 'flaeche' || !f.gestrichelt) { g.globalAlpha = f.typ === 'flaeche' ? 0.25 : 0.08; g.fillStyle = f.farbe; g.fill(); g.globalAlpha = 1; }
        g.setLineDash(f.gestrichelt ? [16, 12] : []); g.strokeStyle = f.farbe; g.lineWidth = 4; g.stroke(); g.setLineDash([]);
    }
    if (eb.mitte && formen.length) { const [px, py] = P(eb.mitte); g.beginPath(); g.arc(px, py, 9, 0, 2 * Math.PI); g.fillStyle = FARBE_KEULE; g.fill(); g.lineWidth = 3; g.strokeStyle = '#fff'; g.stroke(); }
    g.lineCap = 'round'; g.lineJoin = 'round';
    for (const x of ((e.karte && e.karte.elemente) || [])) {
        if (x.typ === 'linie') {
            g.strokeStyle = x.f; g.lineWidth = x.w * 1.4;
            g.setLineDash(x.d ? [x.w * 3.5, x.w * 2.8] : []);
            g.beginPath();
            x.p.forEach((p, i) => { const [px, py] = P(p); if (i) g.lineTo(px, py); else g.moveTo(px, py); });
            g.stroke();
            g.setLineDash([]);
        }
        if (x.typ === 'mass' && x.p.length > 1) {
            g.strokeStyle = FARBE_MASS; g.lineWidth = 5; g.setLineDash([14, 10]);
            pfad(x.p); g.stroke(); g.setLineDash([]);
        }
    }
    if (Number.isFinite(lat) && Number.isFinite(lon)) {
        const [px, py] = P([lat, lon]);
        g.beginPath(); g.arc(px, py, 13, 0, 2 * Math.PI); g.fillStyle = '#d32f2f'; g.fill(); g.lineWidth = 4; g.strokeStyle = '#fff'; g.stroke();
    }
    for (const f of formen) schild(f.text, f.textP, f.farbe, 19);
    for (const x of ((e.karte && e.karte.elemente) || [])) {
        if (x.typ === 'mass' && x.p.length > 1) { const l = geoLaenge(x.p); schild(`${meterText(l)} · ${Math.ceil(l / 20)} B`, x.p[x.p.length - 1], FARBE_MASS, 19); }
        if (x.typ === 'text') schild(x.t, x.p, x.f);
    }
    // Taktische Zeichen (als Bild aus dem SVG)
    for (const x of ((e.karte && e.karte.elemente) || [])) {
        if (x.typ !== 'zeichen') continue;
        const z = tzSauber(x.z), [px, py] = P(x.p);
        const bild = await tzBild(z);
        if (bild) {
            g.save(); g.translate(px, py); if (z.anf) g.rotate((-25 * Math.PI) / 180);
            g.drawImage(bild, -40, -38, 80, 75); g.restore();
        }
        if (z.b) {
            g.font = 'bold 17px -apple-system, Helvetica, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
            const w = g.measureText(z.b).width + 12;
            g.fillStyle = 'rgba(255,255,255,.92)'; g.fillRect(px - w / 2, py + 40, w, 24);
            g.fillStyle = '#1a1a1a'; g.fillText(z.b, px, py + 52);
        }
    }
    g.font = '16px -apple-system, Helvetica, sans-serif'; g.textAlign = 'right'; g.fillStyle = 'rgba(0,0,0,.7)';
    g.fillText(`Karte: ${k.attr}`, breite - 10, hoehe - 14);
    try { return c.toDataURL('image/jpeg', 0.85); } catch (err) { return null; }
}

async function erstellePdf(e) {
    if (!window.jspdf) await ladeSkript('lib/jspdf.umd.min.js');
    toast('PDF wird erstellt …');
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ unit: 'mm', format: 'a4' });
    const a = e.alarm || {};
    const L0 = 15, B = 180, UNTEN = 282;
    let y = 18;
    const neueSeiteWennNoetig = (h) => { if (y + h > UNTEN) { doc.addPage(); y = 18; } };
    const ueberschrift = (t) => {
        neueSeiteWennNoetig(14);
        y += 4;
        doc.setFont('helvetica', 'bold'); doc.setFontSize(12); doc.setTextColor(150, 0, 0);
        doc.text(t, L0, y); y += 2;
        doc.setDrawColor(200, 200, 200); doc.line(L0, y, L0 + B, y); y += 5;
        doc.setTextColor(0, 0, 0);
    };
    // Die PDF-Standardschrift kennt nur westeuropäische Zeichen (Umlaute, ß, €, –, … gehen)
    const pdfText = (t) => String(t).replace(/→/g, '->').replace(/[^\n\x20-\x7E\xA0-\xFF€‚„…†‡‰‹›‘’“”•–—™]/g, '?');
    const zeile = (label, roh) => {
        label = pdfText(label);
        const wert = Array.isArray(roh) ? roh.map(pdfText) : pdfText(roh === undefined || roh === null ? '' : roh);
        const w = Array.isArray(wert) ? wert.join(', ') : wert;
        if (!w.trim()) return;
        doc.setFontSize(10);
        const zeilen = doc.splitTextToSize(w, B - 52);
        neueSeiteWennNoetig(zeilen.length * 4.6 + 1.5);
        doc.setFont('helvetica', 'bold'); doc.text(doc.splitTextToSize(label, 48), L0, y);
        doc.setFont('helvetica', 'normal'); doc.text(zeilen, L0 + 52, y);
        y += Math.max(zeilen.length, doc.splitTextToSize(label, 48).length) * 4.6 + 1.5;
    };

    doc.setFont('helvetica', 'bold'); doc.setFontSize(18);
    doc.text(pdfText(`Einsatzbericht: ${a.sw || 'ohne Stichwort'}${e.test ? ' (TEST)' : ''}`), L0, y); y += 7;
    doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.setTextColor(90, 90, 90);
    doc.text(`Freiwillige Feuerwehr Reken · ${datum(e.angelegt)} ${uhr(e.angelegt)} Uhr · DTG ${dtg(e.angelegt)}${e.abgeschlossen ? ' · abgeschlossen' : ''}`, L0, y); y += 4;
    doc.setTextColor(0, 0, 0);

    ueberschrift('Einsatzdaten');
    zeile('Stichwort', a.sw); zeile('Einsatznummer', a.enr); zeile('Adresse', a.adr); zeile('Ortsteil', a.ot);
    zeile('Objekt', [a.tobj, a.obj].filter((x) => x).join(' im ')); zeile('Sonderobjekt', a.so); zeile('AAO', a.aao);
    zeile('Alarmtext', a.txt); zeile('Alarmierte Einheiten', a.einh); zeile('Ansprechpartner Objekt', a.soap); zeile('BMA', a.bma);
    zeile('Löschwasser', teile(a.lw, /^Löschwasserversorgung:\s*/).join('\n')); zeile('Ansprechpartner Löschwasser', a.lwap);
    zeile('Anfahrt', teile(a.anf, /^Anfahrtsweg:\s*/).join('\n')); zeile('Bereitstellungsraum', teile(a.br, /^Bereitstellungsraum:\s*/).join('\n'));
    zeile('Hinweise', teile(a.hw, /^Hinweis:\s*/).join('\n')); zeile('Gefahrgut', teile(a.gg, /^Gefahrstoff:\s*/).join('\n'));
    zeile('Rückmeldungen', staerkeText(e));
    if (protAusgefuellt(e)) zeile('Einsatzprotokoll', 'Verbrauchsmaterial, Fahrten, Defekte und Vorkommnisse im separaten Einsatzprotokoll (Reiter Protokoll).');
    zeile('Koordinaten', a.lat && a.lon ? `${a.lat}, ${a.lon}  (UTM ${utmText(a.lat, a.lon)})` : '');

    const bild = await kartenBild(e);
    if (bild) {
        ueberschrift('Lageskizze');
        const h = B * 900 / 1400;
        neueSeiteWennNoetig(h + 2);
        doc.addImage(bild, 'JPEG', L0, y, B, h);
        y += h + 3;
    }
    const ebP = normEbenen(e.karte && e.karte.ebenen);
    if (ebP.absperr.an) zeile('Absperrbereich', `Radius ${[...ebP.absperr.radien].sort((p, q) => p - q).map(meterText).join(' / ')}${ebP.mitte ? ' um gesetzten Mittelpunkt' : ' um die Einsatzstelle'}`);
    if (ebP.keule.an) {
        const w = keuleWind(ebP, e.wetter);
        zeile('Ausbreitungskeule', `${meterText(ebP.keule.laenge)}, Öffnung ${ebP.keule.winkel}°, ${w ? w.text : 'Windrichtung nicht festgelegt'}${w && w.schwach ? ' – schwacher Wind, Gefahr rundum möglich' : ''}`);
    }
    for (const x of ((e.karte && e.karte.elemente) || []).filter((m) => m.typ === 'mass' && m.p.length > 1)) {
        const l = geoLaenge(x.p);
        zeile('Gemessene Strecke', `${meterText(l)} (ca. ${Math.ceil(l / 20)} B-Schläuche à 20 m)`);
    }
    if (e.wetter) {
        const w = e.wetter;
        zeile('Wetter', `Wind aus ${richtung16(w.windAus)} (${Math.round(w.windAus)}°), ${zahlDe(w.wind)} km/h (${beaufort(w.wind)} Bft)${Number.isFinite(w.boeen) ? `, Böen ${zahlDe(w.boeen)} km/h` : ''}, ${zahlDe(w.temp, 1)} °C, Niederschlag ${zahlDe(w.niederschlag, 1)} l/m² – Open-Meteo, Stand ${uhr(w.abgerufen)} Uhr`);
    }

    if ((e.kraefte || []).length) {
        ueberschrift('Kräfte');
        for (const f of e.kraefte) zeile(f.name, f.ankunft ? `an Einsatzstelle ${uhr(f.ankunft)} Uhr` : 'nicht als angekommen gemeldet');
    }
    const fv = fvListe(e).slice().sort((p, q) => p.zeit.localeCompare(q.zeit));
    if (fv.length) {
        ueberschrift('Führungsvorgang (Führungskreislauf)');
        for (const v of fv) {
            const t = fvTeile(v);
            const zeilen = [
                t.lage ? `Lage: ${t.lage}` : '', t.gefahr ? `Gefahr/Wirkung: ${t.gefahr}` : '',
                t.beurteilung ? `Beurteilung: ${t.beurteilung}` : '', t.entschluss ? `Entschluss: ${t.entschluss}` : '',
                t.befehl ? `Befehl: ${t.befehl}` : '',
                v.erledigt ? `Kontrolle: erledigt${v.erledigtZeit ? ` ${v.erledigtZeit} Uhr` : ''}` : 'Kontrolle: offen',
            ].filter((x) => x);
            zeile(`${v.zeit}${v.prio ? `  Prio ${v.prio}` : ''}${v.von ? `\n[${v.von}]` : ''}`, zeilen.join('\n'));
        }
    }
    const notizen = notizListe(e).slice().sort((p, q) => p.zeit.localeCompare(q.zeit));
    if (notizen.length) {
        ueberschrift('Rückmeldungen / Benachrichtigungen / Notizen');
        for (const v of notizen) zeile(v.zeit, v.text);
    }
    for (const s of BLATT) {
        const gefuellt = s.felder.filter((f) => { const w = feldWert(e, f); return Array.isArray(w) ? w.length : String(w).trim(); });
        if (!gefuellt.length) continue;
        ueberschrift(`Arbeitsblatt: ${s.titel}`);
        for (const f of gefuellt) {
            const w = feldWert(e, f);
            if (f.t === 'tabelle') w.forEach((z, i) => zeile(`${f.l} ${i + 1}`, f.spalten.map((sp) => z[sp.k] ? `${sp.l}: ${z[sp.k]}` : '').filter((x) => x).join(' · ')));
            else zeile(f.l, w);
        }
    }
    for (const [def, name] of [[VU, 'Verkehrsunfall'], [REA, 'Reanimation'], [FUNK, 'Funk']]) {
        if (def === REA && !reaAusgefuellt(e)) continue;
        for (const s of def) {
            const gefuellt = s.felder.filter((f) => { const w = feldWert(e, f); return Array.isArray(w) ? w.length : String(w).trim(); });
            if (!gefuellt.length) continue;
            ueberschrift(`${name}: ${s.titel}`);
            for (const f of gefuellt) {
                const w = feldWert(e, f);
                if (f.t === 'tabelle') w.forEach((z, i) => zeile(`${f.l} ${i + 1}`, f.spalten.map((sp) => z[sp.k] ? `${sp.l}: ${z[sp.k]}` : '').filter((x) => x).join(' · ')));
                else zeile(f.l, Array.isArray(w) ? w.join(', ') : w);
            }
        }
    }
    const asP = normAs(e.atemschutz);
    if (asP.trupps.some((t) => t.start)) {
        ueberschrift(`Atemschutzüberwachung${asP.ueberwacher ? ` (Überwachung: ${asP.ueberwacher})` : ''}`);
        for (const t of asP.trupps.filter((x) => x.start)) {
            const rz = rueckzugsDruck(t);
            const zeilen = [
                asWer(t).filter((w) => t[w]).map((w) => `${asKurz(w)} ${t[w]}${t[`${w}0`] ? ` (${t[`${w}0`]} bar)` : ''}`).join(', '),
                t.auftrag ? `Auftrag: ${t.auftrag}` : '',
                `${uhr(t.start)} angeschlossen`,
                ...(t.meldungen || []).map((m) => `${uhr(m.zeit)} ${m.text || 'Druck'}${asHatDruck(t, m) ? `: ${asDruckText(t, m)}` : ''}`),
                rz !== null ? `Rückzugsdruck ${rz} bar` : '',
                t.ende ? `${uhr(t.ende)} Atemschutz abgelegt – Dauer ${mmss(t.ende - t.start)} min` : 'nicht beendet',
            ].filter((x) => x);
            zeile(`${t.name}${t.ruf ? `\n${t.ruf}` : ''}`, [`${AS_GERAETE[t.geraet || 'PA'].name}, erwartete Einsatzzeit ${truppMinuten(t, asP.minuten)} min`, ...zeilen].join('\n'));
        }
        const nw = asP.trupps.filter((t) => t.start && t.ende).flatMap((t) => asWer(t).map((w) => t[w]).filter((p) => p).map((p) => `${p}: ${datum(t.start)}, ${mmss(t.ende - t.start)} min (${t.name})`));
        if (nw.length) zeile('Atemschutznachweis', nw.join('\n'));
    }
    const fotos = (await DB.fotos(e.id)).sort((p, q) => p.zeit - q.zeit);
    if (fotos.length) {
        ueberschrift(`Fotos (${fotos.length})`);
        const fb = 87, abstandX = 6;
        for (let i = 0; i < fotos.length; i += 2) {
            const paar = fotos.slice(i, i + 2);
            const hoehen = paar.map((f) => Math.min(75, fb * f.h / f.w));
            const h = Math.max(...hoehen);
            neueSeiteWennNoetig(h + 12);
            for (let j = 0; j < paar.length; j++) {
                const f = paar[j], x = L0 + j * (fb + abstandX), bw = hoehen[j] * f.w / f.h;
                doc.addImage(await blobZuDataUrl(f.bild), 'JPEG', x, y, bw, hoehen[j]);
                doc.setFontSize(8); doc.setTextColor(90, 90, 90);
                doc.text(doc.splitTextToSize(pdfText(`${uhr(f.zeit)} Uhr${f.notiz ? ` – ${f.notiz}` : ''}`), fb), x, y + h + 4);
                doc.setTextColor(0, 0, 0);
            }
            y += h + 11;
        }
    }
    if ((e.verlauf || []).length) {
        ueberschrift('Automatisches Protokoll');
        for (const v of e.verlauf) zeile(`${datum(v.zeit)} ${uhr(v.zeit)}`, v.text);
    }

    // Arbeitsblatt zum Zeichnen: jede beschriebene Seite als eigene Querformat-Seite am Ende
    for (const sd of await zbSeiten()) {
        const liste = (e.zeichnung || {})[sd.nr];
        if (!liste || !liste.length) continue;
        const { bild: sb, ratio } = await zbSeitenBild(sd.bild, liste, 2200, sd.ratio);
        // hochkant (gedrehte Seite 2) auf eine Hochformat-Seite, sonst Querformat
        const hoch = ratio < 1;
        doc.addPage('a4', hoch ? 'portrait' : 'landscape');
        const B = hoch ? 210 : 297, H = hoch ? 297 : 210;
        const bh = Math.min(H - 15, (B - 10) / ratio);
        doc.addImage(sb, 'JPEG', (B - bh * ratio) / 2, 5, bh * ratio, bh);
    }
    const n = doc.getNumberOfPages();
    const geraet = (await DB.einst('geraetename')) || '';
    for (let i = 1; i <= n; i++) {
        doc.setPage(i); doc.setFontSize(8); doc.setTextColor(120, 120, 120);
        const hoch = doc.internal.pageSize.getHeight();
        doc.text(pdfText(`Erstellt ${datum(Date.now())} ${uhr(Date.now())}${geraet ? ` auf ${geraet}` : ''} · Seite ${i} von ${n}`), L0, hoch - 5);
    }
    const name = `Einsatzbericht ${datum(e.angelegt)} ${a.sw || ''}.pdf`.replace(/[^\wäöüÄÖÜß .-]/g, '').replace(/\s+/g, ' ');
    return { blob: doc.output('blob'), name };
}

// ---------- Neuer Einsatz von Hand ----------
function zeigeNeu() {
    $('#haupt').innerHTML = `<div class="kopf"><div class="zeile"><a class="knopf zweit klein zurueck" href="#/">${LISTE_KNOPF}</a><div class="titel"><h1>Einsatz von Hand anlegen</h1></div></div><div style="height:10px"></div></div>
    <div class="inhalt"><section class="karte-box"><div class="formular">
        <label class="feld ganz"><span>Stichwort</span><input id="n-sw" placeholder="z. B. Feuer klein"></label>
        <label class="feld ganz"><span>Adresse / Einsatzort</span><input id="n-adr"></label>
        <label class="feld ganz"><span>Bemerkung</span><textarea id="n-txt"></textarea></label>
        <div class="feld ganz"><span>Koordinaten (für die Karte)</span><div class="mit-knopf"><input id="n-ort" placeholder="Breite, Länge" readonly><button class="knopf zweit" id="n-gps" type="button">Aktuellen Standort übernehmen</button></div></div>
    </div><div class="reihe mt"><button class="knopf" id="n-ok">Anlegen</button></div></section></div>`;
    let ort = null;
    $('#n-gps').onclick = () => {
        if (!navigator.geolocation) { toast('Standort nicht verfügbar'); return; }
        navigator.geolocation.getCurrentPosition((p) => {
            ort = [p.coords.latitude.toFixed(6), p.coords.longitude.toFixed(6)];
            $('#n-ort').value = ort.join(', ');
        }, () => toast('Standort konnte nicht bestimmt werden'), { enableHighAccuracy: true, timeout: 15000 });
    };
    $('#n-ok').onclick = async () => {
        const sw = $('#n-sw').value.trim();
        if (!sw) { toast('Bitte ein Stichwort eingeben'); return; }
        const jetzt = Date.now();
        const id = `m${jetzt.toString(36)}`;
        const alarm = { v: 1, id, sw, adr: $('#n-adr').value.trim(), txt: $('#n-txt').value.trim(), dt: `${datum(jetzt)} ${uhr(jetzt)} Uhr` };
        if (ort) { alarm.lat = ort[0]; alarm.lon = ort[1]; }
        await DB.speichere({ id, quelle: 'manuell', test: false, alarm, angelegt: jetzt, geaendert: jetzt, verlauf: [{ zeit: jetzt, text: 'Einsatz von Hand angelegt' }], vorgang: [], blatt: {}, karte: { elemente: [] }, kraefte: [], abgeschlossen: false, bearbeitet: jetzt, zbV: 2 });
        await ladeListe();
        location.hash = `#/e/${id}/uebersicht`;
    };
}

// ---------- Einrichtung ----------
/** Ergebnis einer empfangenen Nachricht in Worten (Stufe, an der sie angekommen ist) */
function empfangText(x) {
    const rot = (t) => `<span style="color:var(--rot)">${esc(t)}</span>`;
    const stufe = {
        empfangen: 'nur empfangen – Verarbeitung abgebrochen',
        entpackt: 'gelesen, aber keine Mitteilung',
        angezeigt: 'Mitteilung gezeigt, noch nicht gespeichert',
        unlesbar: 'nicht lesbar',
    }[x.stufe];
    if (x.stufe === 'update') return x.fehler ? rot(x.fehler) : `App-Update aus dem Adapter: ${esc(x.text || 'gestartet')}`;
    const ok = x.stufe === 'nachgeholt' ? 'beim Öffnen nachgeholt' : x.erhoeht ? 'Erhöhung übernommen' : x.neu ? 'neu angelegt' : 'vorhandener Einsatz aktualisiert';
    if (x.stufe === 'unlesbar') return rot(x.fehler || stufe);
    if (x.fehler) return rot(`${stufe ? `${stufe}: ` : ''}${x.fehler}`);
    return stufe ? rot(stufe) : esc(ok);
}

/** Alarme, die der Service Worker nicht speichern konnte, aus den Rohdaten nachholen */
let holtNach = false;
async function nachholen() {
    if (holtNach || !('caches' in window)) return;
    holtNach = true;
    let zahl = 0;
    try {
        const c = await caches.open(EINGANG);
        const keys = (await c.keys()).filter((k) => k.url.includes('/eingang/roh/'));
        for (const k of keys) {
            const nr = decodeURIComponent(k.url.split('/eingang/roh/')[1] || '');
            if (Date.now() - parseInt(nr, 10) < 20000) continue; // läuft evtl. noch im Service Worker
            try {
                const n = await entpackeNachricht(await (await c.match(k)).arrayBuffer());
                const vorh = await DB.hole(String(n.id || ''));
                let r = null;
                if (!(vorh && JSON.stringify(vorh.alarm) === JSON.stringify(n))) { r = await uebernimmEinsatz(n); zahl++; }
                await c.delete(k);
                await eingangMerke({ nr, zeit: parseInt(nr, 10), id: String(n.id || ''), sw: n.sw || '', test: n.t === 1, stufe: r ? 'nachgeholt' : 'gespeichert', fehler: '', neu: !!(r && r.neu), erhoeht: !!(r && r.erhoeht) });
            } catch (e) { /* bleibt liegen, nächster Versuch beim nächsten Öffnen */ }
        }
    } catch (e) { /* kein Cache-Speicher */ }
    holtNach = false;
    if (zahl) { toast(`${zahl} Alarm(e) nachträglich übernommen`); await ladeListe(); }
}

/** Kurze Kennung aus dem Geräte-Code (letzte 6 Zeichen der Push-Adresse) – gleiche Berechnung wie im Adapter */
function geraeteKennung(endpoint) {
    return String(endpoint || '').replace(/[^A-Za-z0-9]/g, '').slice(-6).toUpperCase();
}

async function aboHolen() {
    if (!('serviceWorker' in navigator)) return null;
    const reg = await navigator.serviceWorker.ready;
    return reg.pushManager ? reg.pushManager.getSubscription() : null;
}

async function zeigeEinrichtung() {
    const schluessel = (await DB.einst('vapid')) || '';
    const geraet = (await DB.einst('geraetename')) || '';
    const aufbewahrung = archivTage(await DB.einst('aufbewahrungTage'));
    const rolleGesetzt = await DB.einst('rolle');
    const rolle = rolleGesetzt || '';
    const wach = (await DB.einst('wachBleiben')) !== false;
    const design = (await DB.einst('design')) || 'auto';
    const wetterAuto = !!(await DB.einst('wetterAuto'));
    const fmLink = (await DB.einst('fieldMaps')) || '';
    const funkVorlage = (await DB.einst('funkVorlage')) || '';
    const funkLeitstelle = (await DB.einst('funkLeitstelle')) || '';
    const agtListe = (await DB.einst('agtListe')) || '';
    const empfang = [...(await eingangProtokoll()), ...((await DB.einst('pushProtokoll')) || [])].sort((a, b) => b.zeit - a.zeit).slice(0, 25);
    const safari = (navigator.userAgent.match(/Version\/([\d.]+)/) || [])[1] || '';
    const vorlage = (await DB.einst('vorlage')) || [];
    const tresor = vorlage.length ? false : await tresorVorhanden();
    const abo = await aboHolen().catch(() => null);
    const erlaubt = typeof Notification !== 'undefined' ? Notification.permission : 'nicht unterstützt';
    const pushGeht = 'PushManager' in window && 'serviceWorker' in navigator;
    const code = abo ? JSON.stringify({ endpoint: abo.endpoint, keys: abo.toJSON().keys }) : '';
    const aboGeaendert = await DB.einst('aboGeaendert');
    const lc = (await DB.einst('live')) || {};

    $('#haupt').innerHTML = `<div class="kopf"><div class="zeile"><a class="knopf zweit klein zurueck" href="#/">${LISTE_KNOPF}</a><div class="titel"><h1>Einrichtung</h1><div class="unter">Version ${APP_VERSION}</div></div></div><div style="height:10px"></div></div>
    <div class="inhalt schritte">
        ${aboGeaendert ? '<div class="warnung" style="margin-bottom:12px">Das iPad hat einen neuen Geräte-Code bekommen. Bitte unten neu registrieren und den neuen Code im Adapter eintragen.</div>' : ''}
        <section class="karte-box schritt ${istApp() ? 'ok' : ''}">
            <h2>Als App auf den Home-Bildschirm</h2>
            ${istApp() ? '<p>Erledigt – die App läuft im Vollbild.</p>'
        : '<p>In Safari auf <b>Teilen</b> tippen, dann <b>Zum Home-Bildschirm</b>. Danach die App über das neue Symbol öffnen und hier weitermachen. Mitteilungen funktionieren auf iPad und iPhone nur so (ab iOS/iPadOS 16.4).</p>'}
        </section>
        <section class="karte-box schritt ${schluessel ? 'ok' : ''}">
            <h2>Schlüssel aus dem Adapter eintragen</h2>
            <p>In der Adapter-Einstellung im Reiter <b>iPad-Push</b> den „Schlüssel für die App“ kopieren und hier einfügen.</p>
            <div class="mit-knopf"><input id="e-schluessel" class="code geheim" type="password" value="" placeholder="${schluessel ? 'Hinterlegt – zum Ändern neuen Schlüssel einfügen' : 'Schlüssel einfügen'}" autocapitalize="off" autocomplete="off" spellcheck="false"><button class="knopf zweit" id="e-schluessel-ok">Speichern</button></div>
            <p class="klein-text">${schluessel ? 'Ein Schlüssel ist hinterlegt. Er wird nicht angezeigt und lässt sich nicht herauskopieren.' : 'Noch kein Schlüssel hinterlegt.'}</p>
        </section>
        <section class="karte-box schritt ${abo && erlaubt === 'granted' ? 'ok' : ''}">
            <h2>Mitteilungen erlauben und registrieren</h2>
            <p class="klein-text">Status: Mitteilungen ${esc(erlaubt === 'granted' ? 'erlaubt' : erlaubt === 'denied' ? 'abgelehnt (in den iPad-Einstellungen unter Mitteilungen ändern)' : erlaubt === 'default' ? 'noch nicht gefragt' : erlaubt)} · ${abo ? 'registriert' : 'nicht registriert'}</p>
            ${pushGeht ? '' : '<div class="warnung">Dieses Gerät oder dieser Browser unterstützt keine Mitteilungen. Auf dem iPad die App vom Home-Bildschirm öffnen (iPadOS 16.4 oder neuer).</div>'}
            <div class="reihe"><button class="knopf" id="e-reg" ${pushGeht && schluessel ? '' : 'disabled'}>${abo ? 'Neu registrieren' : 'Registrieren'}</button></div>
        </section>
        <section class="karte-box schritt ${code ? 'ok' : ''}">
            <h2>Geräte-Code in den Adapter eintragen</h2>
            ${code ? `<p>Diesen Code im Adapter in die Tabelle „Geräte“ einfügen, speichern und den Test-Einsatz senden.</p>
                <p>Kennung dieses Geräts: <b class="code">${esc(geraeteKennung(abo.endpoint))}</b><br><span class="klein-text">Im Adapter (Reiter iPad-Push, Status der Geräte) muss genau ein Gerät diese Kennung haben. Steht sie dort nicht, ist ein alter Code eingetragen.</span></p>
                <textarea class="code" readonly id="e-code" rows="5">${esc(code)}</textarea>
                <div class="reihe mt"><button class="knopf zweit" id="e-kopieren">Kopieren</button><button class="knopf zweit" id="e-teilen">Teilen (AirDrop, Notiz …)</button></div>`
        : '<p class="klein-text">Erscheint nach der Registrierung.</p>'}
        </section>
        <section class="karte-box">
            <h2>Empfangene Nachrichten</h2>
            <p class="klein-text">Die letzten Push-Nachrichten, die auf diesem Gerät angekommen sind (zur Fehlersuche). Fehlt hier ein Alarm, den der Adapter gesendet hat, ist er nicht bis zum Gerät gekommen. Version ${APP_VERSION}${safari ? `, Safari ${esc(safari)}` : ''}.</p>
            ${empfang.length ? `<table class="tab"><thead><tr><th>Zeit</th><th>Einsatz</th><th>Ergebnis</th></tr></thead><tbody>${empfang.map((x) => `<tr>
                <td>${datum(x.zeit)} ${uhr(x.zeit)}</td>
                <td>${esc(x.test ? 'TEST: ' : '')}${esc(x.sw || '–')}${x.id ? ` <small>(${esc(x.id)})</small>` : ''}</td>
                <td>${empfangText(x)} <small>${x.bytes ? `${x.bytes} Byte` : ''}</small></td></tr>`).join('')}</tbody></table>` : '<p class="klein-text">Noch keine Nachricht empfangen.</p>'}
        </section>
        <section class="karte-box">
            <h2>Einstellungen</h2>
            <div id="e-adapter"></div>
            <div class="formular mt">
                <label class="feld"><span>Gerätename (erscheint beim Senden und im PDF)</span><input id="e-name" value="${esc(geraet)}" placeholder="z. B. iPad ELW"></label>
                <div class="feld"><span>Rolle dieses iPads</span><div class="chips">
                    <button type="button" class="chip${rolle === 'fuehrung' ? ' an' : ''}" data-rolle="fuehrung">Führungs-iPad (ELW)</button>
                    <button type="button" class="chip${rolle === 'weiteres' ? ' an' : ''}" data-rolle="weiteres">Weiteres iPad</button></div>
                    <small id="e-rolle-hinweis">${rolleGesetzt ? '' : '<b class="rot-text">Noch nicht festgelegt – bitte antippen. </b>'}Das Führungs-iPad führt die Lage und schließt Einsätze über den Live-Abgleich für alle iPads ab. Weitere iPads schicken ihren Stand per AirDrop dorthin (Einsatz → Export) und schließen nur für sich ab.</small>
                    <div id="e-rolle-schutz">${rolleSchutzHtml(rolle, await DB.einst('fuehrungNachweis'))}</div></div>
                <div class="feld"><span>Einrichtung mit Passwort schützen</span><div id="e-epw-box">${einrichtungSchutzHtml(await einrichtungSchutz())}</div></div>
                <div class="feld"><span>Darstellung</span><div class="chips">
                    ${[['auto', 'Automatisch (wie iPad)'], ['hell', 'Hell'], ['dunkel', 'Dunkel']].map(([k, l]) => `<button type="button" class="chip${design === k ? ' an' : ''}" data-design="${k}">${l}</button>`).join('')}</div>
                    <small>Dunkel blendet nachts im Fahrzeug weniger. Karte und Arbeitsblatt bleiben hell, damit sie lesbar sind.</small></div>
                <div class="feld"><span>Bildschirm</span><div class="chips">
                    <button type="button" class="chip${wach ? ' an' : ''}" id="e-wach">Bleibt an, solange ein offener Einsatz angezeigt wird</button></div>
                    <small>${'wakeLock' in navigator ? 'Gilt, solange die App im Vordergrund ist. Ist der Einsatz abgeschlossen, sperrt sich das iPad wieder normal.' : 'Wird auf diesem Gerät bzw. dieser iPadOS-Version nicht unterstützt.'}</small></div>
                <div class="feld"><span>Wetter</span><div class="chips">
                    <button type="button" class="chip${wetterAuto ? ' an' : ''}" id="e-wetter">Wetter beim Alarm automatisch abrufen</button></div>
                    <small>Holt Wind, Temperatur und Niederschlag an der Einsatzstelle von Open-Meteo (frei, ohne Anmeldung). Dabei werden nur die Koordinaten der Einsatzstelle übertragen. Ausgeschaltet: Abruf nur über den Knopf in der Übersicht.</small></div>
                <label class="feld"><span>Name des Kurzbefehls für Field Maps</span><input id="e-fm-kurz" value="${esc(appStart.fmKurz || '')}" placeholder="z. B. Field Maps" autocomplete="off">
                    <small>Kurzbefehl mit nur der Aktion „App öffnen“ → Field Maps. Beim Öffnen werden die Koordinaten der Einsatzstelle in die Zwischenablage kopiert (in Field Maps in die Suche einfügen). Leer = beim Antippen erscheint eine Anleitung.</small></label>
                <label class="feld"><span>Name des Kurzbefehls für BMA</span><input id="e-bma-kurz" value="${esc(appStart.bmaKurz || '')}" placeholder="z. B. BMA" autocomplete="off">
                    <small>Kurzbefehl mit der Aktion „App öffnen“ → eure App für Brandmeldeanlagen (Laufkarten, Feuerwehrpläne). Der Knopf erscheint auf der Übersicht in der Kachel Sonderobjekt, wenn eine BMA-Nummer erkannt wurde; die Nummer kommt in die Zwischenablage. Leer = beim Antippen erscheint eine Anleitung.</small></label>
                <label class="feld"><span>Name des Kurzbefehls für Euro Rescue</span><input id="e-er-kurz" value="${esc(appStart.erKurz || '')}" placeholder="z. B. Euro Rescue" autocomplete="off">
                    <small>Kurzbefehl mit der Aktion „App öffnen“ → Euro Rescue. Leer = beim Antippen erscheint eine Anleitung.</small></label>
                <label class="feld"><span>Name des Kurzbefehls für Gefahrgut</span><input id="e-gg-kurz" value="${esc(appStart.ggKurz || '')}" placeholder="z. B. Gefahrgut" autocomplete="off">
                    <small>Kurzbefehl mit der Aktion „App öffnen“ → eure Gefahrgut-App. Wird im Arbeitsblatt unter Gefahrgut und auf der Übersicht in der Kachel Gefahrgut geöffnet; UN-Nummer und Stoffname kommen in die Zwischenablage. Leer = beim Antippen erscheint eine Anleitung.</small></label>
                <label class="feld"><span>E-Mail-Adresse für Einsatzberichte</span><input id="e-bericht-an" type="email" value="${esc(appStart.berichtAn || '')}" placeholder="z. B. berichte@feuerwehr-reken.de" autocomplete="off" autocapitalize="off" spellcheck="false">
                    <small>Empfänger für den Knopf „An Einsatzberichte senden“ im Reiter Export. Mehrere Empfänger mit Komma trennen geht nicht – dafür eine Verteiler-Adresse nehmen.</small></label>
                <label class="feld"><span>Name des Kurzbefehls für Einsatzberichte</span><input id="e-bericht-kurz" value="${esc(appStart.berichtKurz || '')}" placeholder="z. B. Einsatzbericht senden" autocomplete="off">
                    <small>Kurzbefehl, der aus Adresse, Betreff und PDF die Mail erstellt. Leer = beim Antippen erscheint die Anleitung.</small></label>
                <div class="feld"><span>Unwetterwarnungen (DWD)</span><div class="chips"><button type="button" class="chip${(await DB.einst('dwdAn')) ? ' an' : ''}" id="e-dwd">Auf der Übersicht anzeigen</button></div>
                    <small>Zeigt geltende Warnungen des Deutschen Wetterdienstes für den Einsatzort (sonst Reken) oben auf der Übersicht. Daten über Bright Sky, ohne Gewähr; nur mit Internet.</small></div>
                <div class="feld"><span>Schnellmeldungen im Ablauf</span><div class="chips"><button type="button" class="chip${(await DB.einst('schnellAn')) ? ' an' : ''}" id="e-schnell">Knöpfe anzeigen</button></div>
                    <small>Oben im Reiter Ablauf: ein Tipp, und die Meldung steht mit Uhrzeit im Ablauf, im Einsatzbericht und auf allen iPads.</small></div>
                <div class="feld"><span>Taktische Zeichen und Formen (Karte und Arbeitsblatt)</span><div class="chips"><button type="button" class="chip${(await DB.einst('kartenZeichen')) ? ' an' : ''}" id="e-tz">Einschalten</button></div>
                    <small>Werkzeug „Zeichen“ nach FwDV 100 (Fahrzeuge, Einheiten, Führung, Stellen, Gefahren, Personen, eigenes Zeichen) und beim Zeichnen Gerade, Pfeil, Kreis, Rechteck sowie gestrichelt für „geplant“. Gilt für die Karte und das Arbeitsblatt.</small></div>
                <div class="feld"><span>Karten offline (Reken und Umgebung)</span><div id="e-offline">${offlineHtml(await offlineStand())}</div></div>
                <div class="feld"><span>Gefahrgut-Kachel</span><div class="chips"><button type="button" class="chip${appStart.ggStichwort ? ' an' : ''}" id="e-gg-sw">Bei Stichwort GSG immer anzeigen</button></div>
                    <small>Eingeschaltet: Enthält das Stichwort „GSG“, erscheint auf der Übersicht die Kachel Gefahrgut mit dem Knopf zur Gefahrgut-App – auch wenn im Alarm keine UN-Nummer steht. Ausgeschaltet: Kachel nur, wenn der Adapter eine UN-Nummer aus der Gefahrgut-Liste erkannt hat.</small></div>
                <label class="feld"><span>Leitstelle (Rufname, Vorgabe im Reiter Funk)</span><input id="e-leitstelle" value="${esc(funkLeitstelle)}" placeholder="z. B. Leitstelle Borken"></label>
                <label class="feld ganz"><span>Standard-Rufgruppen (je Zeile: Zweck; Rufgruppe; TMO oder DMO)</span><textarea id="e-funk" placeholder="Einsatz; …; TMO&#10;Atemschutz; …; DMO">${esc(funkVorlage)}</textarea>
                    <small>Im Reiter Funk mit einem Knopf übernehmen.</small></label>
                <label class="feld ganz"><span>Atemschutzgeräteträger (je Zeile ein Name)</span><textarea id="e-agt" placeholder="Müller&#10;Schmidt">${esc(agtListe)}</textarea>
                    <small>Im Reiter Atemschutz nur noch antippen. Bleibt nur auf diesem iPad. Pflegt der Adapter die Namen (Gruppen Groß Reken, Klein Reken, Maria Veen), gilt dessen Liste.</small></label>
                <label class="feld"><span>Archiv: abgeschlossene Einsätze löschen nach</span><select id="e-aufb">
                    ${[[0, 'nie'], [30, '30 Tagen'], [90, '90 Tagen'], [180, '180 Tagen'], [365, '1 Jahr']].map(([v, l]) => `<option value="${v}" ${Number(aufbewahrung) === v ? 'selected' : ''}>${l}</option>`).join('')}
                </select>
                    <small>Einsätze, die auf diesem iPad nicht bearbeitet wurden, löschen sich 24 Stunden nach dem letzten Alarm von selbst. Bearbeitete Einsätze kommen nach 24 Stunden ohne Änderung automatisch abgeschlossen ins Archiv.</small></label>
            </div>
            <p class="klein-text">Einsatzdaten enthalten personenbezogene Angaben (Adressen, Ansprechpartner). Sie bleiben nur auf diesem iPad. Bitte das iPad mit Code oder Face ID sichern.</p>
        </section>
        <section class="karte-box" id="l-box">
            <h2>Live-Abgleich zwischen den iPads (Test)</h2>
            <p>Gleicht offene Einsätze alle paar Sekunden mit den anderen iPads ab: Karte, Ablauf, Kräfte, Arbeitsblatt, Atemschutz, Funk, VU und Protokoll. Dazu kommt laufend die Stärkemeldung vom Adapter. Das funktioniert, solange die App geöffnet ist. Fotos gehen ebenfalls mit. Alles wird auf dem iPad verschlüsselt, bevor es in den Speicher geht.</p>
            <div class="formular mt">
                <div class="feld"><span>Live-Abgleich</span><div class="chips"><button type="button" class="chip${lc.an ? ' an' : ''}" id="l-an">Eingeschaltet</button></div>
                    <small>Standardmäßig aus. Ausgeschaltet arbeitet das iPad wie bisher für sich.</small></div>
                <label class="feld"><span>Standort</span><select id="l-ort">${LIVE_ORTE.map(([k, l]) => `<option value="${k}" ${(lc.ort || 'fsn1') === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
                <label class="feld"><span>Bucket-Name</span><input id="l-bucket" value="${esc(lc.bucket || '')}" autocapitalize="off" autocomplete="off" spellcheck="false"></label>
                <label class="feld"><span>Access Key</span><input id="l-ak" class="geheim" type="password" value="" placeholder="${lc.ak ? 'Hinterlegt – zum Ändern neu eintragen' : ''}" autocapitalize="off" autocomplete="off" spellcheck="false"></label>
                <label class="feld"><span>Secret Key</span><input id="l-sk" class="geheim" type="password" value="" placeholder="${lc.sk ? 'Hinterlegt – zum Ändern neu eintragen' : ''}" autocapitalize="off" autocomplete="off" spellcheck="false"></label>
                <label class="feld ganz"><span>Einsatz-Passwort (auf allen iPads und im Adapter gleich)</span><input id="l-pw" class="geheim" type="password" value="" placeholder="${lc.pw ? 'Hinterlegt – zum Ändern neu eintragen' : ''}" autocapitalize="off" autocomplete="new-password" spellcheck="false">
                    <small>Mindestens 12 Zeichen. Damit wird verschlüsselt. Es bleibt auf diesem iPad und wird nie übertragen.</small></label>
            </div>
            <div class="feld mt"><span>Empfang an den Adapter melden</span><div class="chips"><button type="button" class="chip${(await DB.einst('quittung')) ? ' an' : ''}" id="e-quittung">Einschalten</button></div>
                <small>Standardmäßig aus. Beim Eingang eines Alarms legt das iPad eine verschlüsselte Empfangsbestätigung im Speicher ab (angekommen, angezeigt, gespeichert, erstmals geöffnet). Adapter (Master und Slave) zeigen sie im Reiter iPad-Push an. Braucht den eingerichteten Live-Abgleich.</small></div>
            <div class="reihe mt"><button class="knopf" id="l-speichern">Speichern</button><button class="knopf zweit" id="l-test">Verbindung testen</button></div>
            <p class="klein-text" id="l-status">${live.an ? (live.status.ok === false ? esc(live.status.text) : 'Eingeschaltet.') : 'Ausgeschaltet.'}</p>
            <h3 class="mt">Letzte Übertragungen auf diesem iPad</h3>
            <p class="klein-text">↑ hochgeladen, ↓ empfangen, ! Fehler. Aktualisiert sich von selbst.</p>
            <div id="l-log">${liveLogHtml(liveLogLesen().slice(0, 30))}</div>
            <div class="reihe"><button class="knopf zweit klein" id="l-log-leeren">Liste leeren</button></div>
        </section>
        <section class="karte-box">
            <h2>Vorlage Arbeitsblatt (zum Zeichnen)</h2>
            ${tresor ? `<div class="info" style="margin:8px 0">Für eure iPads liegt eine geschützte Vorlage bereit. Zugangswort eingeben, dann ist das Arbeitsblatt auf diesem iPad.</div>
                <div class="mit-knopf"><input type="password" id="e-wort" placeholder="Zugangswort" autocomplete="off" autocapitalize="off"><button class="knopf" id="e-freischalten">Freischalten</button></div>` : ''}
            <p class="klein-text">${vorlage.length ? `Geladen: ${vorlage.length} Seite(n) – ${vorlage.map((v) => esc(v.name || '')).join(', ')}` : 'Noch keine Vorlage auf diesem iPad.'}</p>
            <details${tresor ? '' : ' open'}><summary class="klein-text">Von Hand einlesen</summary>
                <p>Die Seiten des Taktischen Arbeitsblatts als Bilder einlesen (beide Seiten auf einmal auswählen).</p>
                <div class="reihe"><label class="knopf zweit">Bilder auswählen<input type="file" id="e-vorlage" accept="image/*" multiple hidden></label>
                ${vorlage.length ? '<button class="knopf gefahr" id="e-vorlage-weg">Vorlage entfernen</button>' : ''}</div></details>
            ${vorlage.length ? `<details class="mt"><summary class="klein-text">Für alle iPads bereitstellen / Zugangswort ändern</summary>
                <p>Zugangswort festlegen. Die App erzeugt daraus die Datei <b>vorlage.enc</b>. Diese ins Repository <b>ff-app</b> hochladen. Danach reicht auf jedem iPad das Zugangswort. Ohne das Wort ist die Datei nicht lesbar. Das Wort nicht im Repository und nicht im Chat ablegen.</p>
                <div class="formular"><input type="password" id="e-wort1" placeholder="Zugangswort (mind. 8 Zeichen)" autocomplete="new-password"><input type="password" id="e-wort2" placeholder="Zugangswort wiederholen" autocomplete="new-password"></div>
                <div class="reihe mt"><button class="knopf zweit" id="e-verschluesseln">vorlage.enc erzeugen</button></div></details>` : ''}
        </section>
        <section class="karte-box">
            <h2>Ausprobieren</h2>
            <p>Legt einen Beispiel-Einsatz mit erfundenen Daten an, um Karte, Ablauf und Arbeitsblatt zu testen.</p>
            <div class="reihe"><button class="knopf zweit" id="e-beispiel">Beispiel-Einsatz anlegen</button><label class="knopf zweit">Einsatz-Datei einlesen<input type="file" id="e-import" accept="application/json,.json" hidden></label></div>
        </section>
    </div>`;

    $('#e-schluessel-ok').onclick = async () => {
        const k = $('#e-schluessel').value.trim();
        if (!k) { toast(schluessel ? 'Kein neuer Schlüssel eingefügt – der hinterlegte bleibt' : 'Bitte den Schlüssel einfügen'); return; }
        try { if (schluesselBytes(k).length !== 65) throw new Error(); } catch (err) { toast('Das ist kein gültiger Schlüssel'); return; }
        await DB.setzeEinst('vapid', k);
        toast('Schlüssel gespeichert');
        zeigeEinrichtung();
    };
    $('#e-reg').onclick = async () => {
        try {
            const erlaubnis = await Notification.requestPermission();
            if (erlaubnis !== 'granted') { toast('Mitteilungen wurden nicht erlaubt'); zeigeEinrichtung(); return; }
            const reg = await navigator.serviceWorker.ready;
            const alt = await reg.pushManager.getSubscription();
            if (alt) await alt.unsubscribe();
            await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: schluesselBytes(await DB.einst('vapid')) });
            await DB.setzeEinst('aboGeaendert', null);
            toast('Registriert');
        } catch (err) {
            alert(`Registrierung fehlgeschlagen: ${err.message}`);
        }
        zeigeEinrichtung();
    };
    if ($('#e-kopieren')) {
        $('#e-kopieren').onclick = async () => {
            try { await navigator.clipboard.writeText(code); toast('Kopiert'); } catch (err) { $('#e-code').select(); toast('Bitte markieren und kopieren'); }
        };
        $('#e-teilen').onclick = () => {
            if (navigator.share) navigator.share({ title: 'Geräte-Code FF Reken', text: code }).catch(() => {});
            else toast('Teilen wird nicht unterstützt – bitte kopieren');
        };
    }
    // Live-Abgleich
    let liveAn = !!lc.an;
    const liveFelderLesen = () => ({ an: liveAn, ort: $('#l-ort').value, bucket: $('#l-bucket').value.trim().toLowerCase(), ak: $('#l-ak').value.trim() || lc.ak || '', sk: $('#l-sk').value.trim() || lc.sk || '', pw: $('#l-pw').value || lc.pw || '' });
    const liveFehltWas = (c) => {
        if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(c.bucket)) return 'Bucket-Name fehlt oder ist ungültig (nur Kleinbuchstaben, Ziffern und Bindestriche).';
        if (!c.ak || !c.sk) return 'Access Key und Secret Key eintragen.';
        if (String(c.pw).length < 12) return 'Das Einsatz-Passwort muss mindestens 12 Zeichen haben.';
        return '';
    };
    const liveSpeichern = async () => {
        const c = liveFelderLesen();
        const fehlt = c.an ? liveFehltWas(c) : '';
        if (fehlt) { liveAn = false; c.an = false; $('#l-an').classList.remove('an'); alert(fehlt); }
        await DB.setzeEinst('live', c);
        Object.assign(lc, c);
        for (const f of ['ak', 'sk', 'pw']) { const i = $(`#l-${f}`); i.value = ''; i.placeholder = c[f] ? 'Hinterlegt – zum Ändern neu eintragen' : ''; }
        await liveStarte();
        $('#l-box').classList.toggle('ok', live.an);
        $('#l-status').textContent = live.an ? 'Eingeschaltet. Offene Einsätze werden abgeglichen.' : 'Ausgeschaltet.';
        toast(live.an ? 'Live-Abgleich eingeschaltet' : 'Live-Abgleich gespeichert (aus)');
    };
    $('#l-an').onclick = async () => { liveAn = !liveAn; $('#l-an').classList.toggle('an', liveAn); await liveSpeichern(); };
    $('#l-speichern').onclick = liveSpeichern;
    $('#l-log-leeren').onclick = () => { try { localStorage.removeItem(LIVE_LOG_KEY); } catch (err) { /* egal */ } liveZeigeStatus(); $('#l-log').innerHTML = liveLogHtml([]); };
    $('#l-test').onclick = async () => {
        const c = liveFelderLesen();
        const fehlt = liveFehltWas(c);
        if (fehlt) { $('#l-status').textContent = fehlt; return; }
        const k = $('#l-test');
        k.disabled = true; $('#l-status').textContent = 'Test läuft …';
        try {
            const schritte = await liveTest(c);
            $('#l-status').textContent = `Verbindung in Ordnung: ${schritte.join(', ')}.`;
        } catch (err) {
            $('#l-status').textContent = `Test fehlgeschlagen. ${liveFehlerText(err)}`;
            if (err.code === 'Passwort' && confirm('Das Einsatz-Passwort passt nicht zur Prüfdatei im Speicher (angelegt vom ersten eingerichteten iPad).\n\nNur wenn DIESES Passwort das richtige ist (z. B. nach einem Passwortwechsel): Prüfdatei neu anlegen? Alle anderen iPads und der Adapter brauchen dann dasselbe Passwort.')) {
                try { await liveKennungPruefen(c, true); $('#l-status').textContent = 'Prüfdatei mit diesem Einsatz-Passwort neu angelegt.'; } catch (e2) { $('#l-status').textContent = liveFehlerText(e2); }
            }
        } finally { k.disabled = false; live.schluessel = null; live.kennungOk = false; }
    };
    $('#e-name').oninput = (ev) => DB.setzeEinst('geraetename', ev.target.value);
    $('#e-aufb').onchange = (ev) => DB.setzeEinst('aufbewahrungTage', Number(ev.target.value));
    $('#e-beispiel').onclick = async () => {
        const r = await uebernimmEinsatz(beispiel());
        await ladeListe();
        location.hash = `#/e/${encodeURIComponent(r.id)}/uebersicht`;
    };
    $('#e-import').onchange = async (ev) => {
        const f = ev.target.files[0];
        if (!f) return;
        try {
            const r = await leseStand(f);
            await ladeListe();
            toast(r.text);
            location.hash = `#/e/${encodeURIComponent(r.id)}/uebersicht`;
        } catch (err) { alert(`Datei konnte nicht eingelesen werden: ${err.message}`); }
    };
    $$('[data-design]').forEach((b) => {
        b.onclick = async () => {
            await DB.setzeEinst('design', b.dataset.design);
            setzeDesign(b.dataset.design);
            $$('[data-design]').forEach((x) => x.classList.toggle('an', x === b));
        };
    });
    const appStartSichern = async () => {
        appStart = { ...appStart, fmKurz: $('#e-fm-kurz').value.trim(), bmaKurz: $('#e-bma-kurz').value.trim(), erKurz: $('#e-er-kurz').value.trim(), ggKurz: $('#e-gg-kurz').value.trim(), berichtAn: $('#e-bericht-an').value.trim(), berichtKurz: $('#e-bericht-kurz').value.trim() };
        const an = $('#e-bericht-an').value.trim();
        if (an && !MAIL_OK(an)) toast('E-Mail-Adresse für Einsatzberichte sieht ungültig aus');
        await DB.setzeEinst('appStart', appStart);
    };
    $('#e-fm-kurz').onchange = appStartSichern;
    $('#e-bma-kurz').onchange = appStartSichern;
    $('#e-er-kurz').onchange = appStartSichern;
    $('#e-gg-kurz').onchange = appStartSichern;
    $('#e-bericht-an').onchange = appStartSichern;
    $('#e-bericht-kurz').onchange = appStartSichern;
    for (const [id, key] of [['#e-dwd', 'dwdAn'], ['#e-schnell', 'schnellAn'], ['#e-tz', 'kartenZeichen']]) {
        $(id).onclick = async () => { const an = !$(id).classList.contains('an'); await DB.setzeEinst(key, an); $(id).classList.toggle('an', an); };
    }
    const offNeu = async () => { const x = $('#e-offline'); if (x) { x.innerHTML = offlineHtml(await offlineStand()); offlineFortschritt(); } };
    $('#e-offline').addEventListener('click', async (ev) => {
        const st = (await DB.einst('offlineKarten')) || {};
        const chip = ev.target.closest('[data-off-ebene]');
        if (chip && !offline.laeuft) {
            const wahl = new Set(st.ebenen || ['basemap', 'luftbild']);
            wahl.has(chip.dataset.offEbene) ? wahl.delete(chip.dataset.offEbene) : wahl.add(chip.dataset.offEbene);
            await DB.setzeEinst('offlineKarten', { ...st, ebenen: [...wahl] });
            return offNeu();
        }
        if (ev.target.closest('#off-laden')) {
            const ebenen = st.ebenen || ['basemap', 'luftbild'];
            if (!ebenen.length) return toast('Bitte mindestens eine Karte auswählen');
            offlineLaden(ebenen, offNeu);
            return offNeu();
        }
        if (ev.target.closest('#off-stopp')) { offline.abbruch = true; return; }
        if (ev.target.closest('#off-weg')) {
            if (!confirm('Alle offline gespeicherten Karten löschen?')) return;
            await caches.delete(OFFLINE_CACHE);
            await DB.setzeEinst('offlineKarten', { ebenen: st.ebenen });
            toast('Offline-Karten gelöscht');
            return offNeu();
        }
    });
    $('#e-gg-sw').onclick = async () => {
        const an = !$('#e-gg-sw').classList.contains('an');
        appStart = { ...appStart, ggStichwort: an };
        await DB.setzeEinst('appStart', appStart);
        $('#e-gg-sw').classList.toggle('an', an);
    };
    $('#e-agt').oninput = (ev) => DB.setzeEinst('agtListe', ev.target.value);
    $('#e-leitstelle').oninput = (ev) => DB.setzeEinst('funkLeitstelle', ev.target.value.trim());
    $('#e-funk').oninput = (ev) => DB.setzeEinst('funkVorlage', ev.target.value);
    $('#e-wetter').onclick = async () => {
        const an = !$('#e-wetter').classList.contains('an');
        await DB.setzeEinst('wetterAuto', an);
        $('#e-wetter').classList.toggle('an', an);
    };
    $('#e-wach').onclick = async () => {
        const an = !$('#e-wach').classList.contains('an');
        await DB.setzeEinst('wachBleiben', an);
        $('#e-wach').classList.toggle('an', an);
        bildschirmAn();
    };
    const epwNeu = async () => { $('#e-epw-box').innerHTML = einrichtungSchutzHtml(await einrichtungSchutz()); };
    $('#e-epw-box').addEventListener('click', async (ev) => {
        if (ev.target.closest('#e-epw-setzen')) {
            const pw = $('#e-epw').value;
            if (pw.length < 6) { toast('Bitte mindestens 6 Zeichen'); return; }
            const zweit = await new Promise((fertig) => {
                // zweite Eingabe zur Kontrolle, ohne sie zu speichern
                passwortDialog({ titel: 'Passwort wiederholen', text: 'Bitte das neue Passwort für die Einrichtung noch einmal eingeben.', sperre: 'ffrEpwWdh', pruefen: async (x) => x === pw }).then(fertig);
            });
            $('#e-epw').value = '';
            if (!zweit) { toast('Nicht gespeichert'); return; }
            await DB.setzeEinst('einrichtungLokal', await livePruefwertNeu(pw));
            einrichtungOffenBis = Date.now() + 15 * 60 * 1000;
            toast('Einrichtung ist jetzt geschützt');
            await epwNeu();
        }
        if (ev.target.closest('#e-epw-weg')) {
            if (!confirm('Passwortschutz der Einrichtung auf diesem iPad entfernen?')) return;
            await DB.setzeEinst('einrichtungLokal', null);
            toast('Schutz entfernt');
            await epwNeu();
        }
    });
    const rolleSchutzNeu = async () => { const x = $('#e-rolle-schutz'); if (x) x.innerHTML = rolleSchutzHtml(await DB.einst('rolle'), await DB.einst('fuehrungNachweis')); };
    $$('[data-rolle]').forEach((b) => {
        b.onclick = async () => {
            if (b.dataset.rolle === 'fuehrung') {
                // Ist im Adapter ein Führungs-Passwort hinterlegt, nur mit Passwort
                if (live.an && live.cfg) { try { await liveSchluessel(live.cfg); await liveFuehrungLaden(live.cfg); } catch (err) { /* letzter bekannter Stand gilt */ } }
                if (!liveFuehrungFrei(await DB.einst('fuehrungNachweis')) && !(await fuehrungsPasswortDialog())) return;
            } else await DB.setzeEinst('fuehrungNachweis', null);
            await DB.setzeEinst('rolle', b.dataset.rolle);
            $$('[data-rolle]').forEach((x) => x.classList.toggle('an', x === b));
            const h = $('#e-rolle-hinweis b'); if (h) h.remove();
            await rolleSchutzNeu();
            zeigeRolle();
            liveAnstossen();
        };
    });
    $('#e-rolle-schutz').addEventListener('click', async (ev) => {
        if (!ev.target.closest('[data-fpw]')) return;
        if (await fuehrungsPasswortDialog()) { await rolleSchutzNeu(); zeigeRolle(); liveAnstossen(); }
    });
    $('#e-vorlage').onchange = async (ev) => {
        try {
            const v = await leseVorlage(ev.target.files);
            if (!v.length) { toast('Keine Bilder ausgewählt'); return; }
            await DB.setzeEinst('vorlage', v);
            toast(`Vorlage mit ${v.length} Seite(n) gespeichert`);
            zeigeEinrichtung();
        } catch (err) { alert(`Bilder konnten nicht gelesen werden: ${err.message}`); }
    };
    if ($('#e-freischalten')) $('#e-freischalten').onclick = async () => {
        const wort = $('#e-wort').value;
        if (!wort) { toast('Bitte das Zugangswort eingeben'); return; }
        try {
            toast('Wird entschlüsselt …');
            const r = await fetch(TRESOR_DATEI, { cache: 'no-store' });
            if (!r.ok) throw new Error('Vorlage nicht erreichbar (Internet?)');
            const v = await entschluesseleVorlage(await r.text(), wort);
            await DB.setzeEinst('vorlage', v);
            toast('Arbeitsblatt freigeschaltet');
            zeigeEinrichtung();
        } catch (err) { alert(err.message); }
    };
    if ($('#e-verschluesseln')) $('#e-verschluesseln').onclick = async () => {
        const w1 = $('#e-wort1').value, w2 = $('#e-wort2').value;
        if (w1.length < 8) { toast('Mindestens 8 Zeichen'); return; }
        if (w1 !== w2) { toast('Die beiden Eingaben stimmen nicht überein'); return; }
        try {
            const datei = await verschluesseleVorlage(await DB.einst('vorlage'), w1);
            await entschluesseleVorlage(await datei.text(), w1); // Gegenprobe
            $('#e-wort1').value = ''; $('#e-wort2').value = '';
            await teileDatei(datei, TRESOR_DATEI);
            toast('vorlage.enc erzeugt');
        } catch (err) { alert(`Verschlüsseln fehlgeschlagen: ${err.message}`); }
    };
    if ($('#e-vorlage-weg')) $('#e-vorlage-weg').onclick = async () => {
        if (!confirm('Vorlage vom iPad entfernen? Zeichnungen in den Einsätzen bleiben erhalten.')) return;
        await DB.setzeEinst('vorlage', null);
        zeigeEinrichtung();
    };
    $('#e-quittung').onclick = async () => {
        const an = !$('#e-quittung').classList.contains('an');
        await DB.setzeEinst('quittung', an);
        if (an) await DB.setzeEinst('quittungOffen', true);
        $('#e-quittung').classList.toggle('an', an);
        liveAnstossen();
    };
    // Vom Adapter verwaltete Einstellungen: hier nur anzeigen, nicht ändern
    konfigSperren((await DB.einst('adapterKonfig')) || null);
}

// ---------- Fahrzeugstatus (über den Adapter eingeschaltet, standardmäßig aus) ----------
/**
 * Status 1–4 je Fahrzeug, nur intern (nicht an die Leitstelle, ersetzt nicht die Statusmeldung über Funk).
 * Automatik über den Standort des iPads, nur solange die App geöffnet ist:
 *   3 = nach einem Alarm (höchstens 30 min alt) die Wache verlassen – oder die App erst unterwegs geöffnet, seit dem Alarm
 *       noch kein Status gesetzt und das iPad näher an der Einsatzstelle als an der Wache, 4 = näher als 100 m an der Einsatzstelle,
 *   1 = weiter als 300 m von der Einsatzstelle weg, 2 = zurück im Umkreis der Wache.
 * Jeder Wechsel braucht 20 Sekunden lang dieselbe Lage. Von Hand lässt sich jeder Status jederzeit setzen.
 */
const ST = { an: false, fz: '', wache: null, watch: null, takt: null, pos: null, kand: null, alarmDrin: '', gpsFehler: '' };
const ST_EINSATZ_NAH = 100;    // Status 4 ab diesem Abstand zur Einsatzstelle (m)
const ST_EINSATZ_WEG = 300;    // Status 1 ab diesem Abstand zur Einsatzstelle (m)
const ST_STABIL = 20000;       // so lange muss die Lage gleich bleiben (ms)
const ST_ALARM_FENSTER = 30 * 60000; // Status 3 nur so lange nach dem Alarm
const ST_GENAU = 100;          // Standorte mit schlechterer Genauigkeit (m) werden nicht verwendet
const ST_POS_ALTER = 180000;   // ältere Standorte nicht mehr verwenden (ms)

function abstandM(a, b) {
    const r = (x) => (x * Math.PI) / 180;
    const dLat = r(b.lat - a.lat), dLon = r(b.lon - a.lon);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLon / 2) ** 2;
    return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Neuer Status aus der Lage (0 = keiner). Reine Funktion, damit sie sich prüfen lässt. */
function statusKandidat(x) {
    const { s, sTs, dW, r, dE, alarmT, drin, unterwegs, jetzt } = x;
    if (s === 3 && dE <= ST_EINSATZ_NAH) return 4;
    if (s === 4 && dE > ST_EINSATZ_WEG) return dW <= r ? 2 : 1;
    if (dW <= r && (s === 0 || s === 1 || (s === 4 && dE > ST_EINSATZ_NAH) || (s === 3 && jetzt - sTs > 2 * 60000))) return 2;
    if (s !== 3 && s !== 4 && (drin || unterwegs) && dW > r && alarmT && jetzt - alarmT <= ST_ALARM_FENSTER) return 3;
    return 0;
}

/** Jüngster offener Einsatz mit Alarm in den letzten 3 Stunden */
function statusAlarm(jetzt) {
    let best = null;
    for (const e of einsaetze) {
        if (!e || e.abgeschlossen) continue;
        const t = e.letzterAlarm || e.angelegt || 0;
        if (jetzt - t > 3 * 3600000 || t > jetzt + 60000) continue;
        if (!best || t > best.t) best = { e, t };
    }
    if (!best) return null;
    const a = best.e.alarm || {};
    const lat = parseFloat(a.lat), lon = parseFloat(a.lon);
    return { id: best.e.id, t: best.t, ort: Number.isFinite(lat) && Number.isFinite(lon) && !(lat === 0 && lon === 0) ? { lat, lon } : null };
}

async function statusStarten() {
    const wache = (await DB.einst('statusWache')) || null;
    const fz = (await DB.einst('fahrzeug')) || '';
    const vorher = `${ST.an}|${ST.fz}`;
    ST.an = !!wache;
    ST.wache = wache;
    ST.fz = wache && STATUS_FAHRZEUGE.includes(fz) ? fz : '';
    const gps = ST.an && !!ST.fz && typeof navigator !== 'undefined' && 'geolocation' in navigator;
    if (gps && ST.watch === null) {
        ST.watch = navigator.geolocation.watchPosition(statusPosition, statusGpsFehler, { enableHighAccuracy: true, maximumAge: 5000, timeout: 60000 });
        ST.takt = setInterval(() => { statusPruefen().catch(() => {}); }, 5000);
    } else if (!gps && ST.watch !== null) {
        navigator.geolocation.clearWatch(ST.watch);
        clearInterval(ST.takt);
        ST.watch = null; ST.takt = null; ST.pos = null; ST.kand = null;
    }
    // ein- oder ausgeschaltet: Seite neu aufbauen (Reiter, Startseite) – nicht mitten in der Einrichtung
    if (vorher !== `${ST.an}|${ST.fz}` && typeof document !== 'undefined' && !/^#\/?(einrichtung|neu)\b/.test(location.hash) && typeof route === 'function') { route(); return; }
    statusNeu();
}
function statusPosition(p) {
    const c = p && p.coords;
    if (!c || !Number.isFinite(c.latitude) || !Number.isFinite(c.longitude)) return;
    ST.gpsFehler = '';
    ST.letzteGenau = Math.round(c.accuracy || 0);
    if ((c.accuracy || 9999) > ST_GENAU) return;
    ST.pos = { lat: c.latitude, lon: c.longitude, acc: Math.round(c.accuracy || 0), zeit: Date.now() };
    statusPruefen().catch(() => {});
}
function statusGpsFehler(err) {
    ST.gpsFehler = err && err.code === 1 ? 'Standort für die App nicht erlaubt (Einstellungen → Datenschutz → Ortungsdienste).' : 'Zurzeit kein Standort.';
    if ($('#st-pos')) $('#st-pos').innerHTML = statusPosHtml();
}

async function statusAktuell() {
    if (!ST.fz) return null;
    const alle = (await DB.einst('statusAlle')) || {};
    return alle[ST.fz] || null;
}

/** Lage prüfen und – wenn 20 s lang gleich – den Status setzen */
async function statusPruefen() {
    const jetzt = Date.now();
    if (!ST.an || !ST.fz || !ST.wache || !ST.pos || jetzt - ST.pos.zeit > ST_POS_ALTER) { ST.kand = null; return; }
    const x = await statusAktuell();
    const alarm = statusAlarm(jetzt);
    const dW = abstandM(ST.pos, ST.wache);
    const dE = alarm && alarm.ort ? abstandM(ST.pos, alarm.ort) : Infinity;
    if (alarm && dW <= ST.wache.r && !(x && (x.s === 3 || x.s === 4) && x.ts >= alarm.t)) ST.alarmDrin = `${alarm.id}|${alarm.t}`;
    // App erst unterwegs geöffnet: seit dem Alarm noch kein Status gesetzt und auf dem Weg Richtung Einsatzstelle
    const unterwegs = !!alarm && !!alarm.ort && !(x && x.ts >= alarm.t) && dE < dW;
    const k = statusKandidat({ s: x ? x.s : 0, sTs: x ? x.ts : 0, dW, r: ST.wache.r, dE, alarmT: alarm ? alarm.t : 0, drin: !!alarm && ST.alarmDrin === `${alarm.id}|${alarm.t}`, unterwegs, jetzt });
    if ($('#st-pos')) $('#st-pos').innerHTML = statusPosHtml(dW, dE);
    if (!k) { ST.kand = null; return; }
    if (!ST.kand || ST.kand.s !== k) { ST.kand = { s: k, seit: jetzt }; return; }
    if (jetzt - ST.kand.seit >= ST_STABIL) await statusSetzen(k, 'auto');
}

async function statusSetzen(s, quelle) {
    if (!ST.fz || ![1, 2, 3, 4].includes(s)) return;
    const ts = Date.now();
    ST.kand = null;
    if (s === 3) ST.alarmDrin = '';
    await DB.setzeEinst('statusEigen', { fz: ST.fz, s, ts, quelle, offen: true });
    const alle = (await DB.einst('statusAlle')) || {};
    alle[ST.fz] = { fz: ST.fz, s, ts, quelle, name: String((await DB.einst('geraetename')) || '').slice(0, 60) };
    await DB.setzeEinst('statusAlle', alle);
    if (typeof liveAnstossen === 'function') liveAnstossen();
    if (quelle === 'auto') toast(`Status ${s} – ${STATUS_TEXT[s]}`);
    statusNeu();
}

// ---------- Anzeige ----------
const statusChip = (s) => `<span class="st-chip${s ? ` st${s}` : ''}">${s || '–'}</span>`;
function statusSeit(x) {
    const heute = new Date().toDateString() === new Date(x.ts).toDateString();
    return `${heute ? '' : `${datum(x.ts)} `}${uhr(x.ts)} Uhr`;
}
function statusPosHtml(dW, dE) {
    if (ST.gpsFehler) return `<div class="warnung">${esc(ST.gpsFehler)}</div>`;
    if (!ST.pos) return `<div class="klein-text">Warte auf den Standort …${ST.letzteGenau ? ` (zurzeit zu ungenau: ±${ST.letzteGenau} m)` : ''}</div>`;
    const m = (d) => (d >= 1000 ? `${zahlDe(d / 1000, 1)} km` : `${Math.round(d)} m`);
    const w = dW === undefined && ST.wache ? abstandM(ST.pos, ST.wache) : dW;
    return `<div class="klein-text">Standort ±${ST.pos.acc} m · zur Wache ${m(w)}${Number.isFinite(dE) ? ` · zur Einsatzstelle ${m(dE)}` : ''}</div>`;
}
async function statusBoxHtml() {
    if (!ST.an || !ST.fz) return '';
    const x = await statusAktuell();
    return `<section class="karte-box status-box">
        <h3>Status ${esc(ST.fz)}</h3>
        <div class="st-eigen">${statusChip(x && x.s)}<div><div class="wert gross">${x ? esc(STATUS_TEXT[x.s]) : 'Noch kein Status'}</div>
            ${x ? `<div class="klein-text">seit ${statusSeit(x)} · ${x.quelle === 'auto' ? 'automatisch' : 'von Hand'}${x.name ? ` · ${esc(x.name)}` : ''}</div>` : ''}</div></div>
        <div class="st-knoepfe">${[1, 2, 3, 4].map((n) => `<button type="button" class="st-k st${n}${x && x.s === n ? ' aktiv' : ''}" data-status="${n}"><b>${n}</b><small>${esc(STATUS_TEXT[n])}</small></button>`).join('')}</div>
        <div id="st-pos">${statusPosHtml()}</div>
    </section>`;
}
async function statusTabelleHtml() {
    const alle = (await DB.einst('statusAlle')) || {};
    return `<section class="karte-box"><h3>Alle Fahrzeuge</h3><table class="tab st-tab"><tbody>${STATUS_FAHRZEUGE.map((fz) => {
        const x = alle[fz];
        const alt = x && Date.now() - x.ts > 12 * 3600000;
        return `<tr class="${fz === ST.fz ? 'eigen' : ''}${alt ? ' alt' : ''}"><td><b>${esc(fz)}</b></td><td>${statusChip(x && x.s)}</td><td>${x ? esc(STATUS_TEXT[x.s]) : '<span class="klein-text">kein Status</span>'}</td>
            <td class="klein-text">${x ? `${statusSeit(x)}<br>${x.quelle === 'auto' ? 'automatisch' : 'von Hand'}${x.name ? ` · ${esc(x.name)}` : ''}` : ''}</td></tr>`;
    }).join('')}</tbody></table>
    <div class="klein-text mt">Nur zur Übersicht für uns – geht nicht an die Leitstelle und ersetzt nicht die Statusmeldung über Funk. Die Automatik läuft nur, solange die App auf dem iPad geöffnet ist.${live.an ? '' : ' Ohne Live-Abgleich wird kein Status übertragen.'}</div></section>`;
}
async function statusSeite(el) {
    if (!ST.an) { el.innerHTML = '<div class="info">Der Fahrzeugstatus ist im Adapter nicht eingeschaltet.</div>'; return; }
    el.innerHTML = `<div class="raster st-seite">${ST.fz ? `<div class="voll" id="status-box">${await statusBoxHtml()}</div>` : '<div class="voll info">Diesem iPad ist im Adapter kein Fahrzeug zugeordnet – nur Anzeige.</div>'}
        <div class="voll" id="status-tabelle">${await statusTabelleHtml()}</div></div>`;
}
const statusTab = (e, el) => { statusSeite(el); };
/** Nach einer Änderung (eigene oder von anderen iPads): sichtbare Anzeigen auffrischen */
async function statusNeu() {
    if (typeof document === 'undefined') return;
    const box = $('#status-box');
    if (box) box.innerHTML = await statusBoxHtml();
    const tab = $('#status-tabelle');
    if (tab) tab.innerHTML = await statusTabelleHtml();
}
if (typeof document !== 'undefined') {
    document.addEventListener('click', (ev) => {
        const b = ev.target && ev.target.closest && ev.target.closest('[data-status]');
        if (b) statusSetzen(Number(b.dataset.status), 'hand').catch(() => {});
    });
}

// ---------- Einstellungen aus dem Adapter ----------
/** Was der Adapter einstellen darf: Art, Ort der Einstellung, Element in der Einrichtung. Schlüssel, Passwörter und
 *  personenbezogene Listen (Atemschutzgeräteträger) gehören nicht dazu und bleiben nur auf dem iPad. */
const KONFIG_FELDER = {
    geraetename: { art: 'text', max: 60, el: '#e-name' },
    rolle: { art: 'wahl', werte: ['fuehrung', 'weiteres'], el: '[data-rolle]' },
    design: { art: 'wahl', werte: ['auto', 'hell', 'dunkel'], el: '[data-design]' },
    wachBleiben: { art: 'janein', el: '#e-wach' },
    wetterAuto: { art: 'janein', el: '#e-wetter' },
    dwdAn: { art: 'janein', el: '#e-dwd' },
    schnellAn: { art: 'janein', el: '#e-schnell' },
    kartenZeichen: { art: 'janein', el: '#e-tz' },
    quittung: { art: 'janein', el: '#e-quittung' },
    agt: { art: 'agt', el: '#e-agt' }, // kommt für alle verwalteten iPads gemeinsam (Gruppen der Atemschutzgeräteträger)
    fahrzeug: { art: 'wahl', werte: STATUS_FAHRZEUGE, el: '#e-fahrzeug' }, // Fahrzeugstatus: auf welchem Fahrzeug dieses iPad fährt
    statusWache: { art: 'wache', el: '#e-statuswache' }, // Fahrzeugstatus: Wache (kommt für alle verwalteten iPads gemeinsam)
    ggStichwort: { art: 'janein', start: true, el: '#e-gg-sw' },
    fmKurz: { art: 'text', max: 80, start: true, el: '#e-fm-kurz' },
    bmaKurz: { art: 'text', max: 80, start: true, el: '#e-bma-kurz' },
    erKurz: { art: 'text', max: 80, start: true, el: '#e-er-kurz' },
    ggKurz: { art: 'text', max: 80, start: true, el: '#e-gg-kurz' },
    berichtAn: { art: 'mail', max: 120, start: true, el: '#e-bericht-an' },
    berichtKurz: { art: 'text', max: 80, start: true, el: '#e-bericht-kurz' },
    funkLeitstelle: { art: 'text', max: 60, el: '#e-leitstelle' },
    funkVorlage: { art: 'text', max: 3000, el: '#e-funk' },
    aufbewahrungTage: { art: 'wahl', werte: [0, 30, 90, 180, 365], el: '#e-aufb' },
};
const KONFIG_NAMEN = {
    geraetename: 'Gerätename', rolle: 'Rolle', design: 'Darstellung', wachBleiben: 'Bildschirm', wetterAuto: 'Wetter', dwdAn: 'DWD-Warnungen',
    schnellAn: 'Schnellmeldungen', kartenZeichen: 'Taktische Zeichen', quittung: 'Empfangsbestätigung', ggStichwort: 'Gefahrgut-Kachel',
    fmKurz: 'Kurzbefehl Field Maps', bmaKurz: 'Kurzbefehl BMA', erKurz: 'Kurzbefehl Euro Rescue', ggKurz: 'Kurzbefehl Gefahrgut',
    agt: 'Atemschutzgeräteträger', berichtAn: 'E-Mail Einsatzberichte', berichtKurz: 'Kurzbefehl Einsatzberichte', funkLeitstelle: 'Leitstelle', funkVorlage: 'Rufgruppen', aufbewahrungTage: 'Archiv',
    fahrzeug: 'Fahrzeug', statusWache: 'Fahrzeugstatus',
};
/** Ein Wert aus dem Adapter, geprüft; undefined = ungültig (wird ignoriert) */
function konfigWert(feld, w) {
    const f = KONFIG_FELDER[feld];
    if (!f) return undefined;
    if (f.art === 'agt') {
        if (!Array.isArray(w)) return undefined;
        const name = (t, n) => String(t).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
        const gruppen = w.slice(0, 10).filter((g) => g && typeof g.name === 'string' && name(g.name, 40) && Array.isArray(g.namen))
            .map((g) => ({ name: name(g.name, 40), namen: [...new Set(g.namen.filter((n) => typeof n === 'string').map((n) => name(n, 60)).filter((n) => n))].sort((a, b) => a.localeCompare(b, 'de', { sensitivity: 'base' })).slice(0, 200) }));
        return gruppen.length ? gruppen : undefined;
    }
    if (f.art === 'wache') {
        if (!w || typeof w !== 'object') return undefined;
        const lat = Number(w.lat), lon = Number(w.lon), r = Math.round(Number(w.r) || 100);
        if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180 || (lat === 0 && lon === 0)) return undefined;
        return { lat: Math.round(lat * 1e6) / 1e6, lon: Math.round(lon * 1e6) / 1e6, r: Math.min(100, Math.max(20, r)) };
    }
    if (f.art === 'janein') return typeof w === 'boolean' ? w : undefined;
    if (f.art === 'wahl') return f.werte.includes(w) ? w : undefined;
    if (typeof w !== 'string') return undefined;
    const t = w.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').slice(0, f.max);
    if (f.art === 'mail' && t && !MAIL_OK(t)) return undefined;
    return t;
}
/** Einstellungen übernehmen (d = geprüfte Daten aus dem Adapter oder null = keine) */
async function konfigAnwenden(d, kennung) {
    const alt = (await DB.einst('adapterKonfig')) || null;
    if (d && alt && alt.ts > d.ts) return false; // älterer Stand (z. B. wieder eingespielt): nicht übernehmen
    const roh = (d && kennung && d.geraete[kennung]) || null;
    const felder = {};
    if (roh && typeof roh === 'object') for (const [k, w] of Object.entries(roh)) { if (k === 'agt' || k === 'statusWache') continue; const x = konfigWert(k, w); if (x !== undefined) felder[k] = x; }
    // Atemschutzgeräteträger gelten für alle vom Adapter verwalteten iPads
    if (roh && typeof roh === 'object' && d.agt !== undefined) { const x = konfigWert('agt', d.agt); if (x !== undefined) felder.agt = x; }
    // Fahrzeugstatus: Wache gilt für alle vom Adapter verwalteten iPads (vorhanden = eingeschaltet)
    if (roh && typeof roh === 'object' && d.status !== undefined) { const x = konfigWert('statusWache', d.status); if (x !== undefined) felder.statusWache = x; }
    if (!felder.statusWache) delete felder.fahrzeug;
    let start = { ...appStart }, startNeu = false;
    for (const [k, w] of Object.entries(felder)) {
        if (KONFIG_FELDER[k].start) { if (start[k] !== w) { start[k] = w; startNeu = true; } continue; }
        if (k === 'agt') { if (JSON.stringify(await DB.einst('agtGruppen')) !== JSON.stringify(w)) await DB.setzeEinst('agtGruppen', w); continue; }
        if (JSON.stringify(await DB.einst(k)) !== JSON.stringify(w)) await DB.setzeEinst(k, w);
        if (k === 'design') setzeDesign(w);
    }
    if (startNeu) { appStart = start; await DB.setzeEinst('appStart', start); }
    if (!felder.agt && (await DB.einst('agtGruppen'))) await DB.setzeEinst('agtGruppen', null); // wieder die Liste dieses iPads
    for (const k of ['statusWache', 'fahrzeug']) if (felder[k] === undefined && (await DB.einst(k))) await DB.setzeEinst(k, null);
    // Rolle aus dem Adapter: gilt ohne Führungs-Passwort (der Adapter ist die vertrauenswürdige Stelle)
    const nachweis = await DB.einst('fuehrungNachweis');
    if (felder.rolle === 'fuehrung' && nachweis !== 'adapter' && !liveFuehrungFrei(nachweis)) await DB.setzeEinst('fuehrungNachweis', 'adapter');
    if (felder.rolle !== 'fuehrung' && nachweis === 'adapter') await DB.setzeEinst('fuehrungNachweis', null);
    live.adapterRolle = felder.rolle || '';
    const neu = { ts: d ? d.ts : 0, felder, geholt: Date.now() };
    const anders = JSON.stringify((alt && alt.felder) || {}) !== JSON.stringify(felder);
    if (anders || !alt || alt.ts !== neu.ts) await DB.setzeEinst('adapterKonfig', neu);
    if (anders) {
        if (Object.keys(felder).length) liveLog('info', `Einstellungen aus dem Adapter übernommen: ${Object.keys(felder).map((k) => KONFIG_NAMEN[k] || k).join(', ')}`);
        else if (alt && alt.felder && Object.keys(alt.felder).length) liveLog('info', 'Einstellungen werden nicht mehr vom Adapter verwaltet');
        if (typeof zeigeRolle === 'function') zeigeRolle();
        statusStarten().catch(() => {});
        // offene Einrichtung: neu verwaltete Felder gleich sperren (Werte stehen beim nächsten Öffnen da)
        if ($('#e-adapter')) konfigSperren(neu);
    }
    return anders;
}
/** In der Einrichtung die vom Adapter gesetzten Felder sperren und kennzeichnen */
function konfigSperren(k) {
    const felder = (k && k.felder) || {};
    const namen = Object.keys(felder).filter((x) => KONFIG_FELDER[x]);
    const box = $('#e-adapter');
    const st = felder.statusWache
        ? `Fahrzeugstatus: eingeschaltet, ${felder.fahrzeug ? `Fahrzeug ${esc(felder.fahrzeug)}` : 'diesem iPad ist kein Fahrzeug zugeordnet (nur Anzeige)'}.`
        : 'Fahrzeugstatus: im Adapter nicht eingeschaltet.';
    if (box) box.innerHTML = namen.length
        ? `<div class="info">Vom Adapter verwaltet (nur dort änderbar): ${namen.map((x) => esc(KONFIG_NAMEN[x] || x)).join(', ')}. Stand ${datum(k.ts)} ${uhr(k.ts)}.<br>${st}</div>`
        : `<div class="info">${k && k.ts ? `Einstellungen vom Adapter: Stand ${datum(k.ts)} ${uhr(k.ts)}, keine Felder verwaltet.` : 'Noch keine Einstellungen vom Adapter erhalten.'}<br>${st}</div>`;
    for (const x of namen) {
        $$(KONFIG_FELDER[x].el).forEach((el) => {
            el.disabled = true;
            el.classList.add('verwaltet');
            const feld = el.closest('.feld');
            if (feld && !feld.querySelector('.verwaltet-hinweis')) feld.insertAdjacentHTML('beforeend', '<small class="verwaltet-hinweis">Vom Adapter verwaltet.</small>');
        });
    }
}

function beispiel() {
    const jetzt = Date.now();
    return {
        v: 1, t: 1, id: `beispiel-${jetzt}`, ts: jetzt, sw: 'Feuer BMA', dt: `${datum(jetzt)} ${uhr(jetzt)} Uhr`, enr: '1.2026.99999',
        adr: 'Musterweg, 1, 48734, Reken, Groß Reken', ot: 'Groß Reken', obj: 'Musterhof', so: 'Musterhof (Beispiel)',
        soap: 'Ansprechpartner: Hausmeister Beispiel 0000 000000', bma: 'BMA Nummer: 0000', lat: '51.8297', lon: '7.0497',
        aao: 'HLF, TM32, TLF4000, ELW, LF20, GW-L (1/5)', txt: 'BEISPIEL – Brandmeldeanlage ausgelöst, Melder 2. OG',
        einh: 'REK01 Zugalarm', lw: 'Löschwasserversorgung: Beispiel-Hydrant vor dem Gebäude', anf: 'Anfahrtsweg: Zufahrt über den Hof',
        br: 'Bereitstellungsraum: Parkplatz gegenüber', hw: 'Hinweis: Beispiel-Hinweis Baustelle', rm: 'Komme: 12 | Komme nicht: 3 | Offen: 20',
    };
}

// ---------- Bildschirm bleibt an (bei offenem Einsatz) ----------
let wachSperre = null;
async function bildschirmAn() {
    const gewuenscht = (await DB.einst('wachBleiben')) !== false && aktuell && !aktuell.abgeschlossen && !document.hidden;
    try {
        if (gewuenscht && !wachSperre && 'wakeLock' in navigator) {
            wachSperre = await navigator.wakeLock.request('screen');
            wachSperre.addEventListener('release', () => { wachSperre = null; });
        } else if (!gewuenscht && wachSperre) {
            await wachSperre.release();
            wachSperre = null;
        }
    } catch (err) { wachSperre = null; /* z. B. Energiesparmodus: dann eben nicht */ }
}

/** Hell / Dunkel / automatisch. Wird zusätzlich im Browser-Speicher gemerkt, damit die App ohne Aufblitzen startet. */
// ---------- Einsatzliste links ein- und ausklappen (nur auf breiten Bildschirmen) ----------
const breit = () => window.matchMedia('(min-width: 821px)').matches;
function setzeListeZu(zu) {
    document.documentElement.classList.toggle('liste-zu', zu);
    try { localStorage.setItem('ffrListeZu', zu ? '1' : '0'); } catch (err) { /* egal */ }
    // Karte und Zeichenblatt an die neue Breite anpassen
    setTimeout(() => window.dispatchEvent(new Event('resize')), 30);
}
document.addEventListener('click', (ev) => {
    if (ev.target.closest('#seite-zu')) { setzeListeZu(true); return; }
    const z = ev.target.closest('.kopf .zurueck');
    if (z && breit() && document.documentElement.classList.contains('liste-zu')) { ev.preventDefault(); setzeListeZu(false); }
});

function setzeDesign(d) {
    if (d === 'hell' || d === 'dunkel') document.documentElement.dataset.design = d; else delete document.documentElement.dataset.design;
    try { localStorage.setItem('ffrDesign', d || 'auto'); } catch (err) { /* egal */ }
    const dunkel = d === 'dunkel' || (d !== 'hell' && matchMedia('(prefers-color-scheme: dark)').matches);
    const m = document.querySelector('meta[name="theme-color"]');
    if (m) m.content = dunkel ? '#121110' : '#b71c1c';
}

async function zeigeRolle() {
    const r = (await DB.einst('rolle')) || 'fuehrung';
    const frei = liveFuehrungFrei(await DB.einst('fuehrungNachweis'));
    const h = $('#seite h1');
    if (h) h.innerHTML = `Einsätze ${r === 'fuehrung' && frei ? '<span class="marke neu" title="Führungs-iPad">ELW</span>' : ''}`;
}

/** Hinweis unter der Rolle: Führungs-Passwort aus dem Adapter */
function rolleSchutzHtml(rolle, nachweis) {
    if (!live.schutz) return live.an ? '<small>Im Adapter ist kein Führungs-Passwort hinterlegt – jedes iPad kann „Führungs-iPad“ wählen.</small>' : '';
    if (rolle !== 'fuehrung') return '<small>Für „Führungs-iPad (ELW)“ ist das Führungs-Passwort nötig (im Adapter hinterlegt).</small>';
    if (liveFuehrungFrei(nachweis)) return '<small>Führungs-Passwort bestätigt.</small>';
    return `<small><b class="rot-text">Führungs-Passwort nicht bestätigt (neu oder geändert).</b> Bis zur Eingabe hat dieses iPad keinen Vorrang und schließt nur für sich ab.</small>
        <div class="reihe mt"><button type="button" class="knopf klein" data-fpw>Führungs-Passwort eingeben</button></div>`;
}

/** Verdeckte Passwortabfrage (nach 5 Fehlversuchen 1 Minute gesperrt). pruefen(pw) → true/false */
function passwortDialog({ titel, text, pruefen, sperre, ok }) {
    return new Promise((fertig) => {
        const d = document.createElement('div');
        d.className = 'dlg-hg';
        d.innerHTML = `<div class="dlg" role="dialog" aria-label="${esc(titel)}">
            <div class="dlg-kopf"><h2>${esc(titel)}</h2></div>
            <p>${esc(text)}</p>
            <input type="password" class="geheim" id="fpw-ein" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="${esc(titel)}">
            <p class="rot-text" id="fpw-fehler" hidden></p>
            <div class="reihe mt"><button type="button" class="knopf" data-d="ok">Bestätigen</button><button type="button" class="knopf zweit" data-d="ab">Abbrechen</button></div></div>`;
        document.body.appendChild(d);
        const ein = $('#fpw-ein', d), fehler = $('#fpw-fehler', d);
        const zeige = (t) => { fehler.textContent = t; fehler.hidden = !t; };
        const ende = (erg) => { d.remove(); fertig(erg); };
        const leseSperre = () => { try { return JSON.parse(localStorage.getItem(sperre) || '{}'); } catch (err) { return {}; } };
        let laeuft = false;
        const los = async () => {
            if (laeuft) return;
            const sp = leseSperre();
            if (sp.bis && sp.bis > Date.now()) { zeige(`Zu viele Fehlversuche – bitte ${Math.ceil((sp.bis - Date.now()) / 1000)} Sekunden warten.`); return; }
            if (!ein.value) return;
            laeuft = true;
            const passt = await pruefen(ein.value);
            laeuft = false;
            ein.value = '';
            if (passt) {
                localStorage.removeItem(sperre);
                if (ok) await ok();
                ende(true);
                return;
            }
            const n = (sp.n || 0) + 1;
            localStorage.setItem(sperre, JSON.stringify(n >= 5 ? { n: 0, bis: Date.now() + 60000 } : { n }));
            zeige(n >= 5 ? 'Passwort falsch. Zu viele Fehlversuche – 1 Minute gesperrt.' : 'Passwort falsch.');
            ein.focus();
        };
        d.addEventListener('click', (ev) => {
            const b = ev.target.closest('button');
            if (b && b.dataset.d === 'ab') ende(false);
            if (b && b.dataset.d === 'ok') los();
        });
        ein.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') los(); });
        setTimeout(() => ein.focus(), 50);
    });
}
function fuehrungsPasswortDialog() {
    return passwortDialog({
        titel: 'Führungs-Passwort',
        text: 'Nur wer das Führungs-Passwort kennt, kann dieses iPad als Führungs-iPad (ELW) einstellen. Es ist im Adapter hinterlegt.',
        sperre: 'ffrFpwSperre',
        pruefen: liveFuehrungPruefen,
        ok: async () => { await DB.setzeEinst('fuehrungNachweis', live.schutz ? live.schutz.id : null); toast('Führungs-Passwort bestätigt'); },
    });
}

// ---------- Schutz des Reiters Einrichtung ----------
let einrichtungOffenBis = 0; // nach richtiger Eingabe offen, bis die Einrichtung verlassen wird (höchstens 15 Minuten)
/** Welcher Schutz gilt: das Passwort aus dem Adapter hat Vorrang vor dem eigenen des iPads */
async function einrichtungSchutz() {
    const zentral = live.einrichtung !== undefined ? live.einrichtung : ((await DB.einst('einrichtungSchutz')) || null);
    if (zentral) return { art: 'adapter', p: zentral };
    const lokal = await DB.einst('einrichtungLokal');
    return lokal && lokal.hash ? { art: 'lokal', p: lokal } : null;
}
async function einrichtungFreigeben() {
    if (einrichtungOffenBis > Date.now()) return true;
    const sch = await einrichtungSchutz();
    if (!sch) return true;
    const ok = await passwortDialog({
        titel: 'Einrichtung gesperrt',
        text: sch.art === 'adapter' ? 'Die Einrichtung ist mit dem Einrichtungs-Passwort aus dem Adapter geschützt.' : 'Die Einrichtung ist auf diesem iPad mit einem Passwort geschützt.',
        sperre: 'ffrEpwSperre',
        pruefen: (pw) => livePasswortPasst(pw, sch.p),
    });
    if (ok) einrichtungOffenBis = Date.now() + 15 * 60 * 1000;
    return ok;
}
function einrichtungSchutzHtml(sch) {
    if (sch && sch.art === 'adapter') return '<small>Geschützt mit dem Einrichtungs-Passwort aus dem Adapter. Ändern oder entfernen nur im Adapter.</small>';
    return `<div class="reihe"><input type="password" class="geheim" id="e-epw" placeholder="${sch ? 'Neues Passwort (mind. 6 Zeichen)' : 'Passwort (mind. 6 Zeichen)'}" autocomplete="new-password" aria-label="Passwort für die Einrichtung">
        <button type="button" class="knopf klein" id="e-epw-setzen">${sch ? 'Ändern' : 'Festlegen'}</button>${sch ? '<button type="button" class="knopf klein zweit" id="e-epw-weg">Schutz entfernen</button>' : ''}</div>
        <small>${sch ? 'Die Einrichtung ist auf diesem iPad geschützt.' : 'Ohne Passwort kann jeder die Einrichtung öffnen.'} Ein Passwort im Adapter hat Vorrang. Passwort vergessen: nur über das Passwort im Adapter oder durch Löschen der App-Daten wieder zu öffnen.</small>`;
}

// ---------- Start ----------
/** Archiv-Frist in Tagen (nicht eingestellt = 1 Jahr, 0 = nie) */
function archivTage(v) {
    return v === undefined || v === null || v === '' ? 365 : Number(v) || 0;
}

/** Für ältere Einsätze ohne Merker: hat jemand auf diesem iPad etwas eingetragen? */
async function hatAlterInhalt(e) {
    if ((e.vorgang || []).length || ((e.karte || {}).elemente || []).length || e.kraefteBearbeitet) return true;
    if (Object.entries(e.blatt || {}).some(([k, v]) => !k.startsWith('w_') && k !== 'ep_agt' && String(v === undefined || v === null ? '' : (typeof v === 'object' ? JSON.stringify(v) : v)).replace(/[\[\]{}"]/g, '').trim())) return true;
    if (Object.values(e.zeichnung || {}).some((l) => (l || []).length)) return true;
    if (((e.atemschutz || {}).trupps || []).length) return true;
    return (await DB.fotos(e.id)).length > 0;
}

const TAG_MS = 24 * 60 * 60 * 1000;

/**
 * Aufräumen (beim Start und alle 30 Minuten):
 *  - nicht auf diesem iPad bearbeitet: 24 h nach dem letzten Alarm löschen (offen oder abgeschlossen)
 *  - bearbeitet und offen: nach 24 h ohne Änderung automatisch abschließen (Archiv)
 *  - im Archiv: nach der eingestellten Frist löschen (Standard 1 Jahr)
 * Der gerade geöffnete Einsatz wird nie angefasst.
 */
async function aufraeumen() {
    const jetzt = Date.now();
    const tage = archivTage(await DB.einst('aufbewahrungTage'));
    let geaendert = false;
    for (const e of await DB.alle()) {
        if (aktuell && aktuell.id === e.id) continue;
        // Merker für ältere Einsätze einmalig setzen
        if (e.bearbeitet === undefined) {
            const b = (await hatAlterInhalt(e)) ? (e.geaendert || e.angelegt || jetzt) : 0;
            await DB.aendere(e.id, (d) => { d.bearbeitet = b; return d; });
            e.bearbeitet = b;
        }
        const alarm = Math.max(e.angelegt || 0, e.letzterAlarm || 0);
        if (!e.bearbeitet) {
            if (jetzt - alarm > TAG_MS) { await DB.loescheFotosVon(e.id); await DB.loesche(e.id); geaendert = true; }
            continue;
        }
        if (!e.abgeschlossen) {
            const ruhe = Math.max(alarm, e.bearbeitet || 0, e.geaendert || 0);
            if (jetzt - ruhe > TAG_MS) {
                await DB.aendere(e.id, (d) => {
                    d.abgeschlossen = true;
                    d.abgeschlossenZeit = jetzt;
                    d.verlauf = [...(d.verlauf || []), { zeit: jetzt, text: 'Automatisch abgeschlossen und archiviert (24 Stunden ohne Änderung)' }];
                    return d;
                });
                geaendert = true;
            }
            continue;
        }
        const seit = e.abgeschlossenZeit || Math.max(alarm, e.bearbeitet || 0, e.geaendert || 0);
        if (tage && jetzt - seit > tage * TAG_MS) { await DB.loescheFotosVon(e.id); await DB.loesche(e.id); geaendert = true; }
    }
    if (geaendert) await ladeListe();
    // Empfangsprotokoll und liegengebliebene Rohdaten nach 30 Tagen löschen
    const grenze = jetzt - 30 * TAG_MS;
    try {
        const c = await caches.open(EINGANG);
        const prot = (await eingangProtokoll()).filter((x) => (x.zeit || 0) >= grenze);
        await c.put(EINGANG_PROT, new Response(JSON.stringify(prot), { headers: { 'Content-Type': 'application/json' } }));
        for (const k of await c.keys()) {
            const nr = k.url.split('/eingang/roh/')[1];
            if (nr && parseInt(nr, 10) < grenze) await c.delete(k);
        }
        const alt = (await DB.einst('pushProtokoll')) || [];
        if (alt.length) await DB.setzeEinst('pushProtokoll', alt.filter((x) => (x.zeit || 0) >= grenze));
    } catch (err) { /* egal */ }
}

// Schlüssel und Passwörter: nie herauskopieren oder herausziehen (Einfügen bleibt möglich)
for (const art of ['copy', 'cut', 'dragstart']) {
    document.addEventListener(art, (ev) => { if (ev.target && ev.target.closest && ev.target.closest('.geheim')) ev.preventDefault(); }, true);
}

async function start() {
    // Ansicht sofort richtig (Liste oder Einsatz), bevor die Daten geladen sind – kein Aufblitzen der Liste
    document.body.classList.toggle('detail', /^#\/?(e|einrichtung|neu|status)\b/.test(location.hash));
    if ('serviceWorker' in navigator) {
        try {
            const reg = await navigator.serviceWorker.register('sw.js');
            reg.addEventListener('updatefound', () => {
                const neu = reg.installing;
                neu && neu.addEventListener('statechange', () => {
                    if (neu.state === 'installed' && navigator.serviceWorker.controller) {
                        $('#hinweis-oben').innerHTML = '<div class="info">Neue Version verfügbar. <button class="knopf klein" id="update">Jetzt laden</button></div>';
                        $('#update').onclick = () => neu.postMessage('update');
                    }
                });
            });
            let neuGeladen = false;
            navigator.serviceWorker.addEventListener('controllerchange', () => { if (!neuGeladen) { neuGeladen = true; location.reload(); } });
            navigator.serviceWorker.addEventListener('message', (ev) => {
                if (ev.data && ev.data.typ === 'oeffne' && ev.data.id) location.hash = `#/e/${encodeURIComponent(ev.data.id)}/uebersicht`;
            });
        } catch (err) { console.warn('Service Worker:', err); }
    }
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    try {
        new BroadcastChannel('ffr').onmessage = async (ev) => {
            if (ev.data && ev.data.typ === 'wetter') {
                if (aktuell && aktuell.id === ev.data.id) {
                    const neu = await DB.hole(ev.data.id);
                    aktuell.wetter = neu && neu.wetter;
                    if ($('#wetter-box')) $('#wetter-box').innerHTML = wetterHtml(aktuell);
                }
                return;
            }
            if (!ev.data || ev.data.typ !== 'einsatz') return;
            await ladeListe();
            if (aktuell && aktuell.id === ev.data.id) {
                aktuell = await DB.hole(ev.data.id);
                const tab = location.hash.split('/')[3] || 'uebersicht';
                if (tab === 'uebersicht') route(); else toast('Einsatzdaten wurden aktualisiert');
            } else {
                toast('Neuer Einsatz eingegangen');
            }
        };
    } catch (err) { /* ältere Geräte */ }
    // beim Zurückkehren in die App Liste auffrischen (Push kam, während die App im Hintergrund war)
    document.addEventListener('visibilitychange', () => { if (!document.hidden) { ladeListe(); nachholen(); } bildschirmAn(); });
    await migriereZeichnungen().catch((err) => console.warn('Zeichnungen:', err));
    await aufraeumen().catch(() => {});
    setInterval(() => { if (!document.hidden) aufraeumen().catch(() => {}); }, 30 * 60 * 1000);
    fieldMapsLink = (await DB.einst('fieldMaps')) || '';
    appStart = (await DB.einst('appStart')) || {};
    await nachholen();
    await liveStarte().catch((err) => console.warn('Live-Abgleich:', err));
    await statusStarten().catch((err) => console.warn('Fahrzeugstatus:', err));
    zeigeRolle();
    setzeDesign((await DB.einst('design')) || 'auto');
    await ladeListe();
    window.addEventListener('hashchange', route);
    route();
}

start();
