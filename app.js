/* FF Reken Einsatz – Web-App fürs iPad. Alle Daten bleiben auf dem Gerät. */
'use strict';

const APP_VERSION = '1.7.4';
const REKEN = [51.8297, 7.0497];
const FARBEN = ['#d32f2f', '#1565c0', '#2e7d32', '#111111', '#f9a825'];
const SCHNELL = ['Lagemeldung', 'Nachforderung', 'Menschenrettung', 'Feuer unter Kontrolle', 'Feuer aus', 'Einsatzstelle übergeben'];
const LISTE_KNOPF = '<span class="schmal">‹ Liste</span><span class="breit">☰ Einsätze</span>';
const KARTEN_TEXTE = ['EL', 'BR', 'Hydrant', 'Wasserentnahme', 'Gefahr', 'Absperrung', 'Sammelplatz', 'Patientenablage', 'Atemschutz'];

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
        el.innerHTML = '<div class="leer">Noch keine Einsätze.<br>Neue Einsätze kommen automatisch vom ioBroker.</div>';
        return;
    }
    const aktivId = aktuell && aktuell.id;
    el.innerHTML = einsaetze.map((e) => {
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
    }).join('');
}

// ---------- Speichern (immer frischen Stand lesen, nur das geänderte Feld schreiben) ----------
function aendere(fn, sofort) {
    if (!aktuell) return Promise.resolve();
    const id = aktuell.id;
    const los = async () => {
        const neu = await DB.aendere(id, fn);
        if (neu && aktuell && aktuell.id === id) {
            aktuell = neu;
            const i = einsaetze.findIndex((x) => x.id === id);
            if (i >= 0) einsaetze[i] = neu;
        }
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
    if (teileH[0] === 'e' && teileH[1]) {
        const e = await DB.hole(teileH[1]);
        if (!e) { location.hash = '#/'; return; }
        aktuell = e;
        document.body.classList.add('detail');
        zeigeEinsatz(e, teileH[2] || 'uebersicht');
    } else if (teileH[0] === 'einrichtung') {
        aktuell = null;
        document.body.classList.add('detail');
        await zeigeEinrichtung();
    } else if (teileH[0] === 'neu') {
        aktuell = null;
        document.body.classList.add('detail');
        zeigeNeu();
    } else {
        aktuell = null;
        document.body.classList.remove('detail');
        $('#haupt').innerHTML = einsaetze.length
            ? '<div class="leerseite"><div><h2>Einsatz auswählen</h2><p>Links einen Einsatz antippen.</p></div></div>'
            : `<div class="leerseite"><div><h2>Willkommen</h2><p>Noch keine Einsätze vorhanden.</p>
               <p><a class="knopf" href="#/einrichtung">Einrichtung öffnen</a></p></div></div>`;
    }
    zeigeListe();
    bildschirmAn();
}

function kopf(e, tab) {
    const a = e.alarm || {};
    const reiter = [['uebersicht', 'Übersicht'], ['karte', 'Karte'], ['ablauf', 'Ablauf'], ['blatt', 'Arbeitsblatt'], ['rea', 'Reanimation'], ['prot', 'Protokoll'], ['fotos', 'Fotos'], ['mehr', 'Export']];
    return `<div class="kopf">
        <div class="zeile">
            <a class="knopf zweit klein zurueck" href="#/">${LISTE_KNOPF}</a>
            <div class="titel">
                <h1>${esc(a.sw || 'Ohne Stichwort')} ${e.test ? '<span class="marke test">Test</span>' : ''}</h1>
                <div class="unter">${datum(e.angelegt)} · ${uhr(e.angelegt)} Uhr${a.enr ? ` · ENR ${esc(a.enr)}` : ''}${e.abgeschlossen ? ' · abgeschlossen' : ''}</div>
            </div>
        </div>
        <nav class="reiter">${reiter.map(([k, l]) => `<a href="#/e/${encodeURIComponent(e.id)}/${k}" class="${k === tab ? 'aktiv' : ''}${k === 'rea' && /reanimation|rea\b/i.test(a.sw || '') ? ' hervor' : ''}">${l}</a>`).join('')}</nav>
    </div>`;
}

function zeigeEinsatz(e, tab) {
    const haupt = $('#haupt');
    const inhalte = { uebersicht, karte: karteTab, ablauf, blatt: blattTab, rea: reaTab, prot: protTab, fotos: fotosTab, mehr };
    const f = inhalte[tab] || uebersicht;
    haupt.innerHTML = kopf(e, tab) + '<div class="inhalt" id="inhalt"></div>';
    haupt.scrollTop = 0;
    f(e, $('#inhalt'));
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

function uebersicht(e, el) {
    const a = e.alarm || {};
    const aao = aaoListe(a.aao);
    const ohneAao = a.aao && /^Keine AAO vorhanden/i.test(a.aao);
    const objekt = [a.tobj, a.obj].filter((x) => x).join(' im ');
    const lat = parseFloat(a.lat), lon = parseFloat(a.lon);
    const nav = Number.isFinite(lat) && Number.isFinite(lon)
        ? `<div class="reihe mt"><a class="knopf klein" href="https://maps.apple.com/?daddr=${lat},${lon}&dirflg=d">Navigation starten</a>
           <a class="knopf klein zweit" href="#/e/${encodeURIComponent(e.id)}/karte">Karte</a></div>` : '';
    el.innerHTML = `
        ${a.gk ? '<div class="info mt" style="margin:0 0 12px">Einige lange Texte wurden für die Übertragung gekürzt (mit … markiert).</div>' : ''}
        ${e.test ? '<div class="info" style="margin:0 0 12px">Test-Einsatz – kein echter Alarm.</div>' : ''}
        <div class="raster">
            <section class="karte-box voll">
                <h3>Ausrückefolge (AAO)</h3>
                ${aao.length ? `<div class="aao">${aao.map((x) => `<span>${esc(x)}</span>`).join('')}</div>` : ''}
                ${ohneAao ? `<div class="warnung">${esc(a.aao)}</div>` : ''}
                ${!a.aao ? '<div class="klein-text">Keine Angabe</div>' : ''}
            </section>
            <section class="karte-box">
                <h3>Einsatzort</h3>
                ${a.so ? `<div class="wert gross">${esc(a.so)}</div>` : (objekt ? `<div class="wert gross">${esc(objekt)}</div>` : '')}
                ${a.so && objekt && objekt !== a.so ? `<div class="wert">${esc(objekt)}</div>` : ''}
                <div class="wert">${esc(a.adr || 'Keine Adresse')}</div>
                ${a.ot ? `<div class="klein-text">Ortsteil ${esc(a.ot)}</div>` : ''}
                ${nav}
            </section>
            ${box('Alarmtext', a.txt ? `<div class="wert">${esc(a.txt)}</div>` : '')}
            ${box('Sonderobjekt', [a.soap ? `<div class="wert">${mitTelefon(a.soap)}</div>` : '', a.bma ? `<div class="wert gross">${esc(a.bma)}</div>` : ''].join(''))}
            ${box('Löschwasser', punkte(teile(a.lw, /^Löschwasserversorgung:\s*/)) + (a.lwap ? `<div class="mt">${punkte(teile(a.lwap), true)}</div>` : ''))}
            ${box('Anfahrt', punkte(teile(a.anf, /^Anfahrtsweg:\s*/)))}
            ${box('Bereitstellungsraum', punkte(teile(a.br, /^Bereitstellungsraum:\s*/)))}
            ${box('Hinweise / Sperrungen', punkte(teile(a.hw, /^Hinweis:\s*/)))}
            ${a.gg ? `<section class="karte-box"><h3>Gefahrgut</h3><div class="warnung">${teile(a.gg, /^Gefahrstoff:\s*/).map(esc).join('<br>')}</div></section>` : ''}
            ${box('Alarmierte Einheiten', a.einh ? `<div class="wert">${esc(a.einh)}</div>` : '')}
            ${box('Rückmeldungen (Stand beim Versand)', a.rm ? `<div class="wert">${esc(a.rm)}</div>` : '')}
            <section class="karte-box" id="wetter-box">${wetterHtml(e)}</section>
        </div>`;
    wetterVerhalten(e);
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
    await aendere((d) => { d.wetter = w; d.verlauf.push({ zeit: Date.now(), text: `Wetter abgerufen: Wind aus ${richtung16(w.windAus)}, ${zahlDe(w.wind)} km/h, ${zahlDe(w.temp, 1)} °C` }); return d; }, true);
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
    if (k.wms) return L.tileLayer.wms(k.wms, { ...opt, layers: k.layer, format: 'image/jpeg', version: '1.3.0', transparent: false });
    return L.tileLayer(k.url, opt);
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

function karteTab(e, el) {
    const a = e.alarm || {};
    el.style.padding = '0';
    el.style.maxWidth = 'none';
    const texte = [...new Set([...aaoListe(a.aao), ...KARTEN_TEXTE])];
    const ebeneId = (e.karte && e.karte.layer && KARTEN[e.karte.layer]) ? e.karte.layer : 'osm';
    el.innerHTML = `<div class="karte-wrap">
        <div id="karte"></div>
        <div class="karte-hinweis" id="karte-hinweis" hidden></div>
        <select id="kartenwahl" class="kartenwahl" aria-label="Kartenart">${Object.entries(KARTEN).map(([id, k]) => `<option value="${id}" ${id === ebeneId ? 'selected' : ''}>${esc(k.name)}</option>`).join('')}</select>
        <div class="werkzeuge" id="werkzeuge">
            <div class="ebenen-panel" id="ebenen-panel" hidden></div>
            <button class="chip an" data-modus="ansehen">Verschieben</button>
            <button class="chip" data-modus="stift">Zeichnen</button>
            <button class="chip" data-modus="text">Beschriften</button>
            <button class="chip" data-modus="messen">Messen</button>
            <button class="chip" data-modus="radierer">Radierer</button>
            <span class="trenner"></span>
            ${FARBEN.map((f, i) => `<button class="farbe${i === 0 ? ' an' : ''}" data-farbe="${f}" style="background:${f}" aria-label="Farbe"></button>`).join('')}
            <button class="chip" data-breite="3">dünn</button><button class="chip an" data-breite="6">dick</button>
            <span class="trenner"></span>
            <button class="chip" data-aktion="zurueck">Rückgängig</button>
            <button class="chip" data-aktion="leeren">Alles löschen</button>
            <button class="chip" data-aktion="zentrieren">Einsatzort</button>
            <span class="trenner"></span>
            <button class="chip" data-aktion="ebenen" id="ebenen-knopf">Ebenen</button>
            <button class="chip" data-aktion="pumpen">Pumpenrechner</button>
            <div class="chips" id="textwahl" hidden style="flex-basis:100%">${texte.map((t) => `<button class="chip" data-text="${esc(t)}">${esc(t)}</button>`).join('')}<button class="chip" data-text="">Eigener Text …</button></div>
            <div class="mess-leiste" id="mess-leiste" hidden style="flex-basis:100%"></div>
            <div class="klein-text" id="modus-hilfe" style="flex-basis:100%">Finger verschiebt die Karte, der Apple Pencil zeichnet. Beschriftungen lassen sich mit dem Finger verschieben, antippen zum Ändern oder Löschen.</div>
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
        stift: 'Finger und Stift zeichnen. Zum Verschieben der Karte auf „Verschieben“ wechseln.',
        text: 'Text auswählen und auf die Karte tippen. Vorhandene Beschriftung antippen = ändern oder löschen.',
        messen: 'Punkte der Strecke nacheinander antippen (z. B. entlang der Straße). Länge und B-Schläuche erscheinen sofort.',
        radierer: 'Strich, Messung oder Beschriftung antippen, um sie zu löschen.',
        mitte: 'Auf die Karte tippen: dort liegt der Mittelpunkt für Absperrbereich und Ausbreitungskeule (z. B. Austrittsstelle).',
    };

    const sichere = () => aendere((d) => { d.karte = { ...(d.karte || {}), elemente, ebenen: eb, layer: $('#kartenwahl') ? $('#kartenwahl').value : ebeneId }; return d; }, true);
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
            if (x.typ === 'linie') L.polyline(x.p, { color: x.f, weight: x.w, lineCap: 'round', lineJoin: 'round', interactive: false }).addTo(schicht);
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
        z.hidden = modus !== 'messen';
        if (z.hidden) return;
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

    let panelWarOffen = false;
    const setzeModus = (m) => {
        if (modus === 'messen' && m !== 'messen') messSpeichern();
        // Zum Setzen des Mittelpunkts die Ebenen-Auswahl einklappen, damit die Karte frei ist
        if (m === 'mitte' && modus !== 'mitte') { panelWarOffen = !$('#ebenen-panel').hidden; $('#ebenen-panel').hidden = true; }
        if (modus === 'mitte' && m !== 'mitte' && panelWarOffen) $('#ebenen-panel').hidden = false;
        modus = m;
        if (m === 'messen' && !mess) mess = { p: [] };
        $$('[data-modus]').forEach((b) => b.classList.toggle('an', b.dataset.modus === m));
        $('#textwahl').hidden = m !== 'text';
        $('#modus-hilfe').textContent = hilfe[m];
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
        if (b.dataset.modus) setzeModus(b.dataset.modus);
        if (b.dataset.farbe) { farbe = b.dataset.farbe; $$('.farbe').forEach((x) => x.classList.toggle('an', x === b)); }
        if (b.dataset.breite) { breite = Number(b.dataset.breite); $$('[data-breite]').forEach((x) => x.classList.toggle('an', x === b)); }
        if (b.dataset.text !== undefined) {
            textWahl = b.dataset.text;
            $$('[data-text]').forEach((x) => x.classList.toggle('an', x === b));
            toast('Jetzt auf die Karte tippen');
        }
        if (b.dataset.mess === 'zurueck' && mess) { mess.p.pop(); zeichneAlles(); messLeiste(); }
        if (b.dataset.mess === 'verwerfen') { mess = { p: [] }; zeichneAlles(); messLeiste(); }
        if (b.dataset.mess === 'fertig') { messSpeichern(); mess = { p: [] }; zeichneAlles(); messLeiste(); }
        if (b.dataset.mess === 'pumpen') pumpenDialog(mess && mess.p.length > 1 ? geoLaenge(mess.p) : 0);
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
        linie = L.polyline(strich.p, { color: farbe, weight: breite, lineCap: 'round', lineJoin: 'round', interactive: false }).addTo(schicht);
    }, true);
    box.addEventListener('pointermove', (ev) => {
        if (ev.pointerId !== zeiger || !strich) return;
        ev.stopPropagation(); ev.preventDefault();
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
        if (fz.length) { e.kraefte = fz; aendere((d) => { d.kraefte = fz; return d; }, true); }
    }
    const jetztHM = () => { const n = new Date(); return `${z2(n.getHours())}:${z2(n.getMinutes())}`; };
    const chips = (gruppe, liste, mehrfach) => `<div class="chips">${liste.map((o) => `<button type="button" class="chip" data-fk-${mehrfach ? 'mehr' : 'wahl'}="${gruppe}" data-wert="${esc(o)}">${esc(o)}</button>`).join('')}</div>`;
    el.innerHTML = `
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
                <td class="k"><div class="reihe" style="gap:6px;flex-wrap:nowrap"><input type="checkbox" class="haken" data-erl="${x.id}" ${x.erledigt ? 'checked' : ''} aria-label="erledigt">
                    <span class="klein-text">${x.erledigt && x.erledigtZeit ? esc(x.erledigtZeit) : ''}</span>
                    <button class="mini" data-neu="${x.id}" title="Lage neu feststellen">Lage neu</button>
                    <button class="mini" data-del="${x.id}" aria-label="Löschen">✕</button></div></td></tr>`;
    }).join('')}</tbody></table>` : '<div class="klein-text">Noch kein Durchlauf eingetragen.</div>';
    };
    const zeigeNotizen = () => {
        const n = notizListe(aktuell).slice().sort((x, y) => x.zeit.localeCompare(y.zeit));
        $('#n-liste').innerHTML = n.length ? n.map((x) => `<div class="fz"><span class="name">${esc(x.zeit)}</span><span class="zeit wert" style="color:var(--text)">${esc(x.text)}</span><button class="mini" data-del="${x.id}" aria-label="Löschen">✕</button></div>`).join('') : '<div class="klein-text">Noch keine Einträge.</div>';
    };
    const zeigeKraefte = () => {
        const k = aktuell.kraefte || [];
        $('#k-liste').innerHTML = k.length ? k.map((f) => `<div class="fz"><span class="name">${esc(f.name)}</span>
            <span class="zeit">${f.ankunft ? `an Einsatzstelle ${uhr(f.ankunft)} Uhr` : 'unterwegs / nicht gemeldet'}</span>
            ${f.ankunft ? `<button class="mini" data-k-zurueck="${f.id}">Zurücksetzen</button>` : `<button class="knopf klein" data-k-an="${f.id}">Ankunft</button>`}
            <button class="mini" data-k-del="${f.id}" aria-label="Entfernen">✕</button></div>`).join('') : '<div class="klein-text">Keine Kräfte eingetragen.</div>';
        zeigeEinheiten();
    };
    const zeigeProtokoll = () => {
        $('#p-liste').innerHTML = (aktuell.verlauf || []).map((v) => `<div class="fz"><span class="name">${uhr(v.zeit)}</span><span class="zeit">${esc(v.text)}</span></div>`).join('') || '<div class="klein-text">Leer</div>';
    };
    zeigeChips(); zeigeVorgang(); zeigeNotizen(); zeigeKraefte(); zeigeProtokoll();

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
        case 'wahl':
            return `<div class="feld${ganz}"><span>${esc(f.l)}</span><div class="chips">${f.opt.map((o) => `<button type="button" class="chip${w === o ? ' an' : ''}" data-wahl="${f.k}" data-wert="${esc(o)}">${esc(o)}</button>`).join('')}</div></div>`;
        case 'mehr': {
            const liste = Array.isArray(w) ? w : [];
            return `<div class="feld ganz"><span>${esc(f.l)}</span><div class="chips">${f.opt.map((o) => `<button type="button" class="chip${liste.includes(o) ? ' an' : ''}" data-mehr="${f.k}" data-wert="${esc(o)}">${esc(o)}</button>`).join('')}</div></div>`;
        }
        case 'tabelle': {
            const zeilen = Array.isArray(w) ? w : [];
            return `<div class="feld ganz"><span>${esc(f.l)}</span>
                <table class="tab"><thead><tr>${f.spalten.map((s) => `<th>${esc(s.l)}</th>`).join('')}<th></th></tr></thead>
                <tbody>${zeilen.map((z, i) => `<tr>${f.spalten.map((s) => `<td>${s.opt
                    ? `<select data-tab="${f.k}" data-zeile="${i}" data-spalte="${s.k}">${s.opt.map((o) => `<option${z[s.k] === o ? ' selected' : ''}>${esc(o)}</option>`).join('')}</select>`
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
            <div class="formular">${s.felder.map((f) => feldHtml(e, f)).join('')}</div>
        </details>`).join('')}`;
    $$('.zahl', el).forEach((z) => { if (!z.textContent) z.hidden = true; });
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
            const k = t.dataset.tab;
            const { f } = feldDef(k);
            const zeilen = JSON.parse(JSON.stringify(feldWert(aktuell, f)));
            zeilen[Number(t.dataset.zeile)][t.dataset.spalte] = t.value;
            setze(k, zeilen);
        }
    });
    el.addEventListener('change', (ev) => { if (ev.target.tagName === 'SELECT') ev.target.dispatchEvent(new Event('input', { bubbles: true })); });
    el.addEventListener('click', async (ev) => {
        const b = ev.target.closest('button');
        if (!b) return;
        if (b.dataset.wahl) {
            const k = b.dataset.wahl, wert = b.classList.contains('an') ? '' : b.dataset.wert;
            $$(`[data-wahl="${k}"]`, el).forEach((x) => x.classList.toggle('an', x === b && wert !== ''));
            setze(k, wert, true);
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
            if (b.dataset.tabAdd) zeilen.push({});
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
        const fn = (d) => { d.blattOffen = offenNeu; return d; }; fn.key = 'offen';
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
    if (!window.jspdf) await ladeSkript('https://cdn.jsdelivr.net/npm/jspdf@2.5.2/dist/jspdf.umd.min.js');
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
    if (!window.jspdf) await ladeSkript('https://cdn.jsdelivr.net/npm/jspdf@2.5.2/dist/jspdf.umd.min.js');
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

/** Zeichnet die Striche einer Seite auf ein Canvas (Koordinaten 0..1, Strichstärke bezogen auf 1000 px Breite) */
function zbStriche(g, striche, b, h) {
    g.lineCap = 'round'; g.lineJoin = 'round';
    for (const s of striche || []) {
        if (!s.p || !s.p.length) continue;
        g.strokeStyle = s.f; g.lineWidth = Math.max(0.6, s.w * b / 1000);
        g.beginPath();
        s.p.forEach((q, i) => { if (i) g.lineTo(q[0] * b, q[1] * h); else g.moveTo(q[0] * b, q[1] * h); });
        if (s.p.length === 1) g.lineTo(s.p[0][0] * b + 0.1, s.p[0][1] * h);
        g.stroke();
    }
}

/** Seite als Bild (Vorlage + Zeichnung) für den PDF-Bericht */
async function zbSeitenBild(vorlage, striche, breite = 2200) {
    const ratio = vorlage ? vorlage.w / vorlage.h : ZB_STANDARD;
    const c = document.createElement('canvas');
    c.width = breite; c.height = Math.round(breite / ratio);
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    if (vorlage) {
        await new Promise((res) => { const img = new Image(); img.onload = () => { g.drawImage(img, 0, 0, c.width, c.height); res(); }; img.onerror = res; img.src = vorlage.src; });
    }
    zbStriche(g, striche, c.width, c.height);
    return { bild: c.toDataURL('image/jpeg', 0.85), ratio };
}

async function zeichenblatt(el) {
    const vorlage = (await DB.einst('vorlage')) || [];
    const seiten = vorlage.length ? vorlage : [null, null];
    const finger = (await DB.einst('zbFinger')) === true;
    const sec = document.createElement('section');
    sec.className = 'karte-box zb';
    sec.innerHTML = `<h3>Arbeitsblatt zum Zeichnen</h3>
        ${vorlage.length ? '' : '<div class="info" style="margin-bottom:10px">Noch keine Vorlage auf diesem iPad. Unter <a href="#/einrichtung">Einrichtung</a> → „Vorlage Arbeitsblatt“ mit dem Zugangswort freischalten (oder die Bilder von Hand einlesen). Bis dahin ist die Fläche leer.</div>'}
        <div class="reihe zb-werkzeuge">
            ${ZB_FARBEN.map((f, i) => `<button class="farbe${i === 0 ? ' an' : ''}" data-zb-farbe="${f}" style="background:${f}" aria-label="Farbe"></button>`).join('')}
            <button class="chip an" data-zb-breite="1.6">fein</button><button class="chip" data-zb-breite="4">dick</button>
            <button class="chip" data-zb-radierer>Radierer</button>
            <button class="chip" data-zb-zurueck>Rückgängig</button>
            <button class="chip${finger ? ' an' : ''}" data-zb-finger>Mit Finger zeichnen</button>
        </div>
        <p class="klein-text">Mit dem Apple Pencil direkt auf das Blatt schreiben. Der Finger scrollt die Seite (außer „Mit Finger zeichnen“ ist an). Zum genauen Schreiben mit zwei Fingern hineinzoomen.</p>
        ${seiten.map((v, i) => `<div class="zb-seite"><div class="zb-flaeche" data-seite="${i + 1}" style="aspect-ratio:${v ? v.w / v.h : ZB_STANDARD}">
            ${v ? `<img src="${v.src}" alt="Arbeitsblatt Seite ${i + 1}" draggable="false">` : ''}<canvas></canvas></div>
            <div class="reihe klein-text" style="justify-content:space-between"><span>Seite ${i + 1}</span><button class="mini" data-zb-leeren="${i + 1}">Seite leeren</button></div></div>`).join('')}`;
    el.appendChild(sec);

    let farbe = ZB_FARBEN[0], breite = 1.6, radierer = false, fingerAn = finger;
    const verlaufStack = [];
    const striche = () => (aktuell.zeichnung || {});
    const sichere = (seite, liste) => {
        aktuell.zeichnung = { ...(aktuell.zeichnung || {}), [seite]: liste };
        return aendere((d) => { d.zeichnung = { ...(d.zeichnung || {}), [seite]: liste }; return d; }, true);
    };

    const flaechen = $$('.zb-flaeche', sec);
    const zeichne = (fl) => {
        const c = $('canvas', fl), r = fl.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
        if (c.width !== Math.round(r.width * dpr) || c.height !== Math.round(r.height * dpr)) { c.width = Math.round(r.width * dpr); c.height = Math.round(r.height * dpr); }
        const g = c.getContext('2d');
        g.clearRect(0, 0, c.width, c.height);
        zbStriche(g, striche()[fl.dataset.seite], c.width, c.height);
    };
    const setzeTouch = () => flaechen.forEach((fl) => { fl.style.touchAction = fingerAn ? 'none' : 'pan-x pan-y pinch-zoom'; });
    setzeTouch();
    requestAnimationFrame(() => flaechen.forEach(zeichne));
    $$('img', sec).forEach((img) => img.addEventListener('load', () => flaechen.forEach(zeichne)));
    const beiGroesse = () => { if (sec.isConnected) flaechen.forEach(zeichne); else window.removeEventListener('resize', beiGroesse); };
    window.addEventListener('resize', beiGroesse);

    sec.addEventListener('click', async (ev) => {
        const b = ev.target.closest('button');
        if (!b) return;
        if (b.dataset.zbFarbe) { farbe = b.dataset.zbFarbe; radierer = false; $$('[data-zb-farbe]', sec).forEach((x) => x.classList.toggle('an', x === b)); $('[data-zb-radierer]', sec).classList.remove('an'); }
        if (b.dataset.zbBreite) { breite = Number(b.dataset.zbBreite); $$('[data-zb-breite]', sec).forEach((x) => x.classList.toggle('an', x === b)); }
        if (b.hasAttribute('data-zb-radierer')) { radierer = !radierer; b.classList.toggle('an', radierer); }
        if (b.hasAttribute('data-zb-finger')) { fingerAn = !fingerAn; b.classList.toggle('an', fingerAn); setzeTouch(); DB.setzeEinst('zbFinger', fingerAn); }
        if (b.hasAttribute('data-zb-zurueck')) {
            const letzter = verlaufStack.pop();
            if (!letzter) { toast('Nichts zum Rückgängigmachen'); return; }
            await sichere(letzter.seite, (striche()[letzter.seite] || []).filter((s) => s.id !== letzter.id));
            flaechen.forEach(zeichne);
        }
        if (b.dataset.zbLeeren && confirm(`Alle Zeichnungen auf Seite ${b.dataset.zbLeeren} löschen?`)) {
            await sichere(b.dataset.zbLeeren, []);
            flaechen.forEach(zeichne);
        }
    });

    for (const fl of flaechen) {
        const seite = fl.dataset.seite;
        let strich = null, zeiger = null;
        const pos = (ev) => { const r = fl.getBoundingClientRect(); return [Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (ev.clientY - r.top) / r.height))]; };
        const darf = (ev) => ev.pointerType === 'pen' || ev.pointerType === 'mouse' || fingerAn;
        fl.addEventListener('pointerdown', (ev) => {
            if (!darf(ev) || zeiger !== null) return;
            ev.preventDefault();
            if (radierer) {
                const [x, y] = pos(ev), r = fl.getBoundingClientRect();
                const liste = striche()[seite] || [];
                let best = 14, weg = null;
                for (const s of liste) for (const q of s.p) {
                    const d = Math.hypot((q[0] - x) * r.width, (q[1] - y) * r.height);
                    if (d < best) { best = d; weg = s.id; }
                }
                if (weg) { sichere(seite, liste.filter((s) => s.id !== weg)).then(() => zeichne(fl)); }
                return;
            }
            zeiger = ev.pointerId;
            fl.setPointerCapture && fl.setPointerCapture(ev.pointerId);
            strich = { id: neueId(), f: farbe, w: breite, p: [pos(ev)] };
        });
        fl.addEventListener('pointermove', (ev) => {
            if (ev.pointerId !== zeiger || !strich) return;
            ev.preventDefault();
            const evs = ev.getCoalescedEvents ? ev.getCoalescedEvents() : [ev];
            const c = $('canvas', fl), g = c.getContext('2d');
            g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = strich.f; g.lineWidth = Math.max(0.6, strich.w * c.width / 1000);
            for (const e2 of (evs.length ? evs : [ev])) {
                const p = pos(e2), l = strich.p[strich.p.length - 1];
                if (Math.abs(p[0] - l[0]) * c.width < 1 && Math.abs(p[1] - l[1]) * c.height < 1) continue;
                g.beginPath(); g.moveTo(l[0] * c.width, l[1] * c.height); g.lineTo(p[0] * c.width, p[1] * c.height); g.stroke();
                strich.p.push(p);
            }
        });
        const ende = (ev) => {
            if (ev.pointerId !== zeiger) return;
            zeiger = null;
            if (!strich) return;
            const s = { ...strich, p: strich.p.map((q) => [+q[0].toFixed(4), +q[1].toFixed(4)]) };
            strich = null;
            verlaufStack.push({ seite, id: s.id });
            sichere(seite, [...(striche()[seite] || []), s]).then(() => zeichne(fl));
        };
        fl.addEventListener('pointerup', ende);
        fl.addEventListener('pointercancel', ende);
        // Apple Pencil soll nicht scrollen; im Fingermodus auch der Finger nicht
        const stopp = (ev) => { if (fingerAn || [...ev.touches].some((t) => t.touchType === 'stylus')) ev.preventDefault(); };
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
        for (const sct of [...BLATT, ...REA, ...EP]) for (const f of sct.felder) if (f.k === k) label = f.l;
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
async function leseStand(datei) {
    const d = JSON.parse(await datei.text());
    if (d.format !== 'ff-reken-einsatz' || !d.einsatz || !d.einsatz.id) throw new Error('Das ist keine Einsatz-Datei dieser App');
    const von = d.geraet || 'anderes iPad';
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
        const e = { ...d.einsatz, verlauf: [...(d.einsatz.verlauf || []), { zeit: Date.now(), text: `Von ${von} übernommen` }] };
        await DB.speichere(e);
        return { id: e.id, text: 'Einsatz übernommen' };
    }
    const r = fuehreZusammen(vorh, d.einsatz, von);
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

async function fotosTab(e, el) {
    el.innerHTML = `
        <section class="karte-box">
            <h3>Fotos</h3>
            <p class="klein-text" style="margin-top:0">Fotos bleiben nur auf diesem iPad, kommen in den PDF-Bericht und werden mit „Stand senden“ an das Führungs-iPad übertragen.</p>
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
                <figcaption><span class="z">${uhr(f.zeit)} Uhr</span>
                    <input data-notiz="${esc(f.id)}" value="${esc(f.notiz || '')}" placeholder="Notiz zum Foto">
                    <button class="mini" data-weg="${esc(f.id)}" aria-label="Foto löschen">✕</button></figcaption>
            </figure>`;
        }).join('') : '<div class="leer">Noch keine Fotos.</div>';
    };
    await zeige();

    const nimmAuf = async (dateien) => {
        let n = 0;
        for (const d of dateien) {
            try {
                const { blob, w, h } = await verkleinereFoto(d);
                const zeit = d.lastModified && Math.abs(Date.now() - d.lastModified) < 7 * 864e5 ? d.lastModified : Date.now();
                await DB.speichereFoto({ id: neueId(), einsatz: aktuell.id, zeit, bild: blob, w, h, notiz: '' });
                n++;
            } catch (err) { toast(err.message); }
        }
        if (n) {
            await aendere((d) => { d.verlauf.push({ zeit: Date.now(), text: `${n} Foto(s) hinzugefügt` }); return d; }, true);
            toast(`${n} Foto(s) gespeichert`);
            await zeige();
        }
    };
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
            if (f) { f.notiz = wert; await DB.speichereFoto(f); }
        }, 400);
    });
    el.addEventListener('click', async (ev) => {
        const t = ev.target;
        if (t.dataset.gross) { const g = $('#f-gross'); $('img', g).src = t.dataset.gross; g.hidden = false; }
        if (t.id === 'f-zu' || t.id === 'f-gross') $('#f-gross').hidden = true;
        if (t.dataset.weg && confirm('Foto löschen?')) { await DB.loescheFoto(t.dataset.weg); await zeige(); }
    });
}

// ---------- Export ----------
async function mehr(e, el) {
    const fuehrung = (await DB.einst('rolle')) !== 'weiteres';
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
                    <button class="knopf" id="pdf-mail">Per Mail senden</button>
                    <button class="knopf zweit" id="pdf-ansehen">Ansehen</button>
                    <button class="knopf zweit" id="pdf-teilen">Teilen / Speichern / Drucken</button>
                </div>
                <p class="klein-text">„Per Mail senden“ öffnet das Teilen-Menü mit vorbereitetem Text; dort <b>Mail</b> antippen und den Empfänger eintragen.</p>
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
            <div class="reihe">
                <button class="knopf zweit" id="abschluss">${e.abgeschlossen ? 'Wieder öffnen' : 'Als abgeschlossen markieren'}</button>
                <button class="knopf gefahr" id="loeschen">Einsatz löschen</button>
            </div>
        </section>`;
    let pdf = null;
    $('#pdf').onclick = async () => {
        const knopf = $('#pdf');
        knopf.disabled = true; knopf.textContent = 'PDF wird erstellt …';
        try {
            pdf = await erstellePdf(aktuell);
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
        const a = aktuell.alarm || {};
        const betreff = `Einsatzbericht ${a.sw || ''} vom ${datum(aktuell.angelegt)}`.replace(/\s+/g, ' ').trim();
        const text = [`${betreff}, ${uhr(aktuell.angelegt)} Uhr`, a.enr ? `Einsatznummer ${a.enr}` : '', a.adr ? `Einsatzort: ${a.so ? `${a.so}, ` : ''}${a.adr}` : '', '', 'Der Bericht ist als PDF angehängt.'].filter((x, i) => x || i === 3).join('\n');
        teileDatei(pdf.blob, pdf.name, { title: betreff, text });
    };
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
        await aendere((d) => { d.abgeschlossen = an; d.verlauf.push({ zeit: Date.now(), text: an ? 'Einsatz abgeschlossen' : 'Einsatz wieder geöffnet' }); return d; }, true);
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
        s.src = src; s.crossOrigin = 'anonymous'; s.onload = res; s.onerror = () => rej(new Error('Bibliothek konnte nicht geladen werden (beim ersten Mal wird Internet gebraucht)'));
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
            g.beginPath();
            x.p.forEach((p, i) => { const [px, py] = P(p); if (i) g.lineTo(px, py); else g.moveTo(px, py); });
            g.stroke();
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
    g.font = '16px -apple-system, Helvetica, sans-serif'; g.textAlign = 'right'; g.fillStyle = 'rgba(0,0,0,.7)';
    g.fillText(`Karte: ${k.attr}`, breite - 10, hoehe - 14);
    try { return c.toDataURL('image/jpeg', 0.85); } catch (err) { return null; }
}

async function erstellePdf(e) {
    if (!window.jspdf) await ladeSkript('https://cdn.jsdelivr.net/npm/jspdf@2.5.2/dist/jspdf.umd.min.js');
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
    zeile('Rückmeldungen', a.rm);
    if (reaAusgefuellt(e)) zeile('Reanimation', 'Protokoll mit Patientendaten wurde separat erstellt (Reiter Reanimation).');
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
    const vorlage = (await DB.einst('vorlage')) || [];
    for (const [seite, liste] of Object.entries(e.zeichnung || {}).sort()) {
        if (!liste || !liste.length) continue;
        const { bild: sb, ratio } = await zbSeitenBild(vorlage[Number(seite) - 1] || null, liste);
        doc.addPage('a4', 'landscape');
        const bh = Math.min(195, 287 / ratio);
        doc.addImage(sb, 'JPEG', (297 - bh * ratio) / 2, 5, bh * ratio, bh);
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
        await DB.speichere({ id, quelle: 'manuell', test: false, alarm, angelegt: jetzt, geaendert: jetzt, verlauf: [{ zeit: jetzt, text: 'Einsatz von Hand angelegt' }], vorgang: [], blatt: {}, karte: { elemente: [] }, kraefte: [], abgeschlossen: false });
        await ladeListe();
        location.hash = `#/e/${id}/uebersicht`;
    };
}

// ---------- Einrichtung ----------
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
    const aufbewahrung = (await DB.einst('aufbewahrungTage')) || 0;
    const rolle = (await DB.einst('rolle')) || 'fuehrung';
    const wach = (await DB.einst('wachBleiben')) !== false;
    const design = (await DB.einst('design')) || 'auto';
    const wetterAuto = !!(await DB.einst('wetterAuto'));
    const empfang = (await DB.einst('pushProtokoll')) || [];
    const vorlage = (await DB.einst('vorlage')) || [];
    const tresor = vorlage.length ? false : await tresorVorhanden();
    const abo = await aboHolen().catch(() => null);
    const erlaubt = typeof Notification !== 'undefined' ? Notification.permission : 'nicht unterstützt';
    const pushGeht = 'PushManager' in window && 'serviceWorker' in navigator;
    const code = abo ? JSON.stringify({ endpoint: abo.endpoint, keys: abo.toJSON().keys }) : '';
    const aboGeaendert = await DB.einst('aboGeaendert');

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
            <p>Im ioBroker unter FF Reken → Reiter <b>iPad-Push</b> → „Schlüssel für die App“ kopieren und hier einfügen.</p>
            <div class="mit-knopf"><input id="e-schluessel" class="code" value="${esc(schluessel)}" placeholder="B…" autocapitalize="off" autocomplete="off" spellcheck="false"><button class="knopf zweit" id="e-schluessel-ok">Speichern</button></div>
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
            <p class="klein-text">Die letzten Push-Nachrichten, die auf diesem Gerät angekommen sind (zur Fehlersuche). Fehlt hier ein Alarm, den der Adapter gesendet hat, ist er nicht bis zum Gerät gekommen.</p>
            ${empfang.length ? `<table class="tab"><thead><tr><th>Zeit</th><th>Einsatz</th><th>Ergebnis</th></tr></thead><tbody>${empfang.map((x) => `<tr>
                <td>${datum(x.zeit)} ${uhr(x.zeit)}</td>
                <td>${esc(x.test ? 'TEST: ' : '')}${esc(x.sw || '–')}${x.id ? ` <small>(${esc(x.id)})</small>` : ''}</td>
                <td>${x.fehler ? `<span style="color:var(--rot)">${esc(x.fehler)}</span>` : (x.erhoeht ? 'Erhöhung übernommen' : x.neu ? 'neu angelegt' : 'vorhandener Einsatz aktualisiert')} <small>${x.bytes ? `${x.bytes} Byte` : ''}</small></td></tr>`).join('')}</tbody></table>` : '<p class="klein-text">Noch keine Nachricht empfangen (seit Version 1.7.2).</p>'}
        </section>
        <section class="karte-box">
            <h2>Einstellungen</h2>
            <div class="formular mt">
                <label class="feld"><span>Gerätename (erscheint beim Senden und im PDF)</span><input id="e-name" value="${esc(geraet)}" placeholder="z. B. iPad ELW"></label>
                <div class="feld"><span>Rolle dieses iPads</span><div class="chips">
                    <button type="button" class="chip${rolle === 'fuehrung' ? ' an' : ''}" data-rolle="fuehrung">Führungs-iPad (ELW)</button>
                    <button type="button" class="chip${rolle === 'weiteres' ? ' an' : ''}" data-rolle="weiteres">Weiteres iPad</button></div>
                    <small>Das Führungs-iPad führt die Lage. Weitere iPads schicken ihren Stand per AirDrop dorthin (Einsatz → Export).</small></div>
                <div class="feld"><span>Darstellung</span><div class="chips">
                    ${[['auto', 'Automatisch (wie iPad)'], ['hell', 'Hell'], ['dunkel', 'Dunkel']].map(([k, l]) => `<button type="button" class="chip${design === k ? ' an' : ''}" data-design="${k}">${l}</button>`).join('')}</div>
                    <small>Dunkel blendet nachts im Fahrzeug weniger. Karte und Arbeitsblatt bleiben hell, damit sie lesbar sind.</small></div>
                <div class="feld"><span>Bildschirm</span><div class="chips">
                    <button type="button" class="chip${wach ? ' an' : ''}" id="e-wach">Bleibt an, solange ein offener Einsatz angezeigt wird</button></div>
                    <small>${'wakeLock' in navigator ? 'Gilt, solange die App im Vordergrund ist. Ist der Einsatz abgeschlossen, sperrt sich das iPad wieder normal.' : 'Wird auf diesem Gerät bzw. dieser iPadOS-Version nicht unterstützt.'}</small></div>
                <div class="feld"><span>Wetter</span><div class="chips">
                    <button type="button" class="chip${wetterAuto ? ' an' : ''}" id="e-wetter">Wetter beim Alarm automatisch abrufen</button></div>
                    <small>Holt Wind, Temperatur und Niederschlag an der Einsatzstelle von Open-Meteo (frei, ohne Anmeldung). Dabei werden nur die Koordinaten der Einsatzstelle übertragen. Ausgeschaltet: Abruf nur über den Knopf in der Übersicht.</small></div>
                <label class="feld"><span>Einsätze automatisch löschen nach</span><select id="e-aufb">
                    ${[[0, 'nie'], [30, '30 Tagen'], [90, '90 Tagen'], [180, '180 Tagen'], [365, '1 Jahr']].map(([v, l]) => `<option value="${v}" ${Number(aufbewahrung) === v ? 'selected' : ''}>${l}</option>`).join('')}
                </select></label>
            </div>
            <p class="klein-text">Einsatzdaten enthalten personenbezogene Angaben (Adressen, Ansprechpartner). Sie bleiben nur auf diesem iPad. Bitte das iPad mit Code oder Face ID sichern.</p>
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
    $$('[data-rolle]').forEach((b) => {
        b.onclick = async () => {
            await DB.setzeEinst('rolle', b.dataset.rolle);
            $$('[data-rolle]').forEach((x) => x.classList.toggle('an', x === b));
            zeigeRolle();
        };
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
    const h = $('#seite h1');
    if (h) h.innerHTML = `Einsätze ${r === 'fuehrung' ? '<span class="marke neu" title="Führungs-iPad">ELW</span>' : ''}`;
}

// ---------- Start ----------
async function aufraeumen() {
    const tage = Number(await DB.einst('aufbewahrungTage')) || 0;
    if (!tage) return;
    const grenze = Date.now() - tage * 24 * 60 * 60 * 1000;
    for (const e of await DB.alle()) if (e.angelegt < grenze) { await DB.loescheFotosVon(e.id); await DB.loesche(e.id); }
}

async function start() {
    // Ansicht sofort richtig (Liste oder Einsatz), bevor die Daten geladen sind – kein Aufblitzen der Liste
    document.body.classList.toggle('detail', /^#\/?(e|einrichtung|neu)\b/.test(location.hash));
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
    document.addEventListener('visibilitychange', () => { if (!document.hidden) ladeListe(); bildschirmAn(); });
    await aufraeumen().catch(() => {});
    zeigeRolle();
    setzeDesign((await DB.einst('design')) || 'auto');
    await ladeListe();
    window.addEventListener('hashchange', route);
    route();
}

start();
