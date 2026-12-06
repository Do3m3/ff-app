/* Rechenwerkzeuge: Geometrie (Messen, Absperrbereich, Ausbreitungskeule), Wasserförderung, Wetter.
 * Ohne Abhängigkeiten, wird von App und Service Worker genutzt. */
'use strict';

const ERDRADIUS = 6371008.8; // mittlerer Erdradius in m

/** Entfernung zweier Punkte [lat, lon] in Metern (Haversine) */
function geoAbstand(a, b) {
    const r = Math.PI / 180;
    const dLat = (b[0] - a[0]) * r, dLon = (b[1] - a[1]) * r;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(dLon / 2) ** 2;
    return 2 * ERDRADIUS * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Länge eines Linienzugs in Metern */
function geoLaenge(punkte) {
    let s = 0;
    for (let i = 1; i < punkte.length; i++) s += geoAbstand(punkte[i - 1], punkte[i]);
    return s;
}

/** Zielpunkt von start [lat, lon] aus in Richtung `kurs` (Grad, 0 = Nord, 90 = Ost) nach `meter` Metern */
function geoZiel(start, kurs, meter) {
    const r = Math.PI / 180, d = meter / ERDRADIUS, t = kurs * r;
    const f1 = start[0] * r, l1 = start[1] * r;
    const f2 = Math.asin(Math.sin(f1) * Math.cos(d) + Math.cos(f1) * Math.sin(d) * Math.cos(t));
    const l2 = l1 + Math.atan2(Math.sin(t) * Math.sin(d) * Math.cos(f1), Math.cos(d) - Math.sin(f1) * Math.sin(f2));
    return [f2 / r, ((l2 / r + 540) % 360) - 180];
}

/** Kreis als Punktliste (für PDF-Skizze) */
function geoKreis(mitte, meter, schritte = 72) {
    const p = [];
    for (let i = 0; i <= schritte; i++) p.push(geoZiel(mitte, (360 * i) / schritte, meter));
    return p;
}

/**
 * Ausbreitungskeule: Fläche, die vom Austritt aus mit dem Wind wegzieht.
 * @param quelle [lat, lon]
 * @param windAus Windrichtung in Grad, aus der der Wind KOMMT (meteorologisch, wie Wetterdienste sie angeben)
 * @param laenge Länge der Keule in m
 * @param winkel Öffnungswinkel in Grad (gesamt)
 * @returns Polygon [lat, lon][] (Quelle – Bogen – Quelle) und die Zugrichtung
 */
function geoKeule(quelle, windAus, laenge, winkel) {
    const zug = (windAus + 180) % 360; // der Wind trägt den Stoff in diese Richtung
    const p = [quelle];
    const schritte = Math.max(6, Math.round(winkel / 3));
    for (let i = 0; i <= schritte; i++) p.push(geoZiel(quelle, zug - winkel / 2 + (winkel * i) / schritte, laenge));
    p.push(quelle);
    return { polygon: p, zug };
}

const RICHTUNGEN8 = ['N', 'NO', 'O', 'SO', 'S', 'SW', 'W', 'NW'];
const RICHTUNGEN16 = ['N', 'NNO', 'NO', 'ONO', 'O', 'OSO', 'SO', 'SSO', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
const richtung8 = (grad) => RICHTUNGEN8[Math.round(((grad % 360) + 360) % 360 / 45) % 8];
const richtung16 = (grad) => RICHTUNGEN16[Math.round(((grad % 360) + 360) % 360 / 22.5) % 16];

/** Windstärke in Beaufort aus km/h (Grenzen nach WMO) */
function beaufort(kmh) {
    const grenzen = [1, 6, 12, 20, 29, 39, 50, 62, 75, 89, 103, 118];
    let b = 0;
    while (b < grenzen.length && kmh >= grenzen[b]) b++;
    return b;
}

/**
 * Wasserförderung über lange Wegstrecke (Faustwerte aus der Maschinistenausbildung).
 * Reibungsverlust B-Schlauch je 100 m: 1,1 bar bei 800 l/min, wächst mit dem Quadrat des Förderstroms
 * (ergibt 1,7 bar bei 1000 l/min). Höhenunterschied: 1 bar je 10 m.
 * @param e {laenge (m), hoehe (m, + bergauf / - bergab), strom (l/min gesamt), leitungen (Anzahl B-Leitungen),
 *           ausgang (bar Pumpenausgang), eingang (bar Mindest-Eingangsdruck nächste Pumpe)}
 */
function foerderung(e) {
    const laenge = Math.max(0, Number(e.laenge) || 0);
    const hoehe = Number(e.hoehe) || 0;
    const leitungen = Math.max(1, Math.round(Number(e.leitungen) || 1));
    const strom = Math.max(1, Number(e.strom) || 800);
    const proLeitung = strom / leitungen;
    const reibung = 1.1 * (proLeitung / 800) ** 2;            // bar je 100 m
    const hoehe100 = laenge > 0 ? (hoehe / laenge) * 100 : 0;    // m Höhe je 100 m Strecke
    const verlust100 = reibung + hoehe100 / 10;                  // bar je 100 m (Reibung + Steigung)
    const verfuegbar = (Number(e.ausgang) || 10) - (Number(e.eingang) || 1.5);
    const warnungen = [];
    if (proLeitung > 1200) warnungen.push('Mehr als 1200 l/min je B-Leitung – Reibungsverlust zu hoch, zweite Leitung legen');
    if (verfuegbar <= 0) return { ok: false, warnungen: ['Ausgangsdruck muss größer als der Eingangsdruck sein'] };
    if (verlust100 <= 0) {
        // Gefälle gleicht die Reibung aus: rechnerisch keine Verstärkerpumpe nötig
        warnungen.push('Gefälle gleicht die Reibung aus – Druck an der Einspeisung beobachten, ggf. drosseln');
    }
    const abstand = verlust100 > 0 ? Math.floor((verfuegbar / verlust100) * 100 / 10) * 10 : Infinity; // auf 10 m abgerundet
    const pumpen = laenge > 0 ? (Number.isFinite(abstand) ? Math.max(1, Math.ceil(laenge / abstand)) : 1) : 0;
    const schlaeucheJeLeitung = Math.ceil(laenge / 20);
    const reserveSchlaeuche = Math.ceil(laenge / 100) * leitungen;
    return {
        ok: true, laenge, hoehe, strom, leitungen, proLeitung,
        reibung: Math.round(reibung * 100) / 100,
        verlust100: Math.round(verlust100 * 100) / 100,
        verfuegbar,
        abstand,
        pumpen,                                  // inkl. Pumpe an der Wasserentnahme
        verstaerker: Math.max(0, pumpen - 1),
        reservePumpen: pumpen > 0 ? Math.ceil(pumpen / 4) : 0,
        schlaeuche: schlaeucheJeLeitung * leitungen,
        reserveSchlaeuche,
        warnungen,
    };
}

/** Aktuelles Wetter für einen Ort (Open-Meteo, frei, ohne Schlüssel). Wirft bei Fehler. */
async function holeWetter(lat, lon, timeoutMs = 6000) {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${Number(lat).toFixed(4)}&longitude=${Number(lon).toFixed(4)}`
        + '&current=temperature_2m,wind_speed_10m,wind_direction_10m,wind_gusts_10m,precipitation,cloud_cover,pressure_msl&wind_speed_unit=kmh&timezone=Europe%2FBerlin';
    const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const t = setTimeout(() => ctl && ctl.abort(), timeoutMs);
    try {
        const r = await fetch(url, { cache: 'no-store', signal: ctl ? ctl.signal : undefined });
        if (!r.ok) throw new Error(`Wetterdienst antwortet nicht (HTTP ${r.status})`);
        const c = (await r.json()).current || {};
        if (typeof c.wind_direction_10m !== 'number') throw new Error('Wetterdaten unvollständig');
        return {
            abgerufen: Date.now(),
            temp: c.temperature_2m, wind: c.wind_speed_10m, boeen: c.wind_gusts_10m, windAus: c.wind_direction_10m,
            niederschlag: c.precipitation, bewoelkung: c.cloud_cover, druck: c.pressure_msl,
        };
    } finally { clearTimeout(t); }
}

if (typeof module !== 'undefined') module.exports = { geoAbstand, geoLaenge, geoZiel, geoKreis, geoKeule, richtung8, richtung16, beaufort, foerderung };
