'use strict';
/**
 * Taktische Zeichen nach FwDV 100 (Aufbau: Grundzeichen + Fähigkeit + Größe + Farbe der Organisation)
 * und Gefahren-/Personendarstellung (Ergänzung, angelehnt an FwDV 102 / DV 102).
 * Eigene, vereinfachte Zeichnung als SVG – keine Kopie amtlicher Vorlagen.
 *
 * Zeichen-Beschreibung z = { g, o, f, gr, t, zu, n, s, b, anf }
 *   g  Grundzeichen: einheit | befehl | stelle | fahrzeug | person | gefahr | massnahme | symbol
 *   o  Organisation (Farbe), f Fähigkeit, gr Größe, t Text im Zeichen (kurz), zu Personenzustand,
 *   n  Anzahl (Personen, z. B. "?3"), s Gefahrensymbol (bei g = symbol), b Beschriftung unter dem Zeichen,
 *   anf true = alarmiert / auf Anfahrt (schräg gestellt)
 */
const TZ_ORG = {
    fw: { name: 'Feuerwehr', farbe: '#E53935', linie: '#1a1a1a' },
    hio: { name: 'Hilfsorganisation / Rettungsdienst', farbe: '#FFFFFF', linie: '#1a1a1a' },
    thw: { name: 'THW', farbe: '#1A3A9C', linie: '#FFFFFF' },
    fl: { name: 'Führung, Leitung', farbe: '#FFEE58', linie: '#1a1a1a' },
    pol: { name: 'Polizei', farbe: '#7CD85A', linie: '#1a1a1a' },
    bw: { name: 'Bundeswehr', farbe: '#B5895A', linie: '#1a1a1a' },
    sg: { name: 'Sonstige Gefahrenabwehr', farbe: '#F59A3C', linie: '#1a1a1a' },
    ziv: { name: 'Zivile Einheit', farbe: '#C8C8C8', linie: '#1a1a1a' },
};
const TZ_GRUND = {
    einheit: 'Taktische Einheit', befehl: 'Befehlsstelle', stelle: 'Stelle / Einrichtung', fahrzeug: 'Fahrzeug',
    person: 'Person', gefahr: 'Gefahr', massnahme: 'Maßnahme', symbol: 'Gefahrendarstellung',
};
const TZ_FAEHIG = {
    '': 'keine', fuehrung: 'Führung / Leitung / Stab', versorgung: 'Versorgung', brand: 'Brandbekämpfung', rettung: 'Rettungs- und Sanitätsdienst',
    betreuung: 'Betreuung', abc: 'Abwehr gefährlicher Stoffe', loeschwasser: 'Löschwasser', erkunder: 'Erkunder', th: 'Technische Hilfeleistung', transport: 'Transport',
};
const TZ_GROESSE = { '': 'keine', trupp: 'Trupp', staffel: 'Staffel', gruppe: 'Gruppe', zug: 'Zug', verband1: 'Bereitschaft (Verband I)', verband2: 'Abteilung (Verband II)' };
const TZ_ZUSTAND = { '': 'Person', verletzt: 'verletzt', tot: 'tot', vermisst: 'vermisst', verschuettet: 'verschüttet', kontaminiert: 'kontaminiert' };
const TZ_SYMBOL = {
    akut: 'Akut', vermutet: 'Vermutet', entstehung: 'Entstehungsbrand', fortentw: 'Fortentwickelter Brand', vollbrand: 'Vollbrand',
    beschaedigt: 'Beschädigt', teilzerst: 'Teilzerstört', zerstoert: 'Total zerstört', teilblockiert: 'Teilblockiert', blockiert: 'Blockiert',
};
const TZ_ROT = '#E53935', TZ_BLAU = '#1E5BD8';

/** Schnellauswahl: frage = beim Setzen nach Beschriftung (b) bzw. Anzahl (n) fragen */
const TZ_VORLAGEN = [
    { gruppe: 'Fahrzeuge und Einheiten', liste: [
        { name: 'Löschfahrzeug', z: { g: 'fahrzeug', o: 'fw', f: 'brand' }, frage: 'b', vor: 'HLF' },
        { name: 'ELW', z: { g: 'fahrzeug', o: 'fw', f: 'fuehrung' }, frage: 'b', vor: 'ELW 1' },
        { name: 'Fahrzeug Feuerwehr', z: { g: 'fahrzeug', o: 'fw' }, frage: 'b', vor: 'DLK' },
        { name: 'GW-L / Versorgung', z: { g: 'fahrzeug', o: 'fw', f: 'versorgung' }, frage: 'b', vor: 'GW-L' },
        { name: 'RTW / NEF', z: { g: 'fahrzeug', o: 'hio', f: 'rettung' }, frage: 'b', vor: 'RTW' },
        { name: 'Polizei', z: { g: 'fahrzeug', o: 'pol' }, frage: 'b', vor: '' },
        { name: 'THW', z: { g: 'fahrzeug', o: 'thw' }, frage: 'b', vor: '' },
        { name: 'Löschgruppe', z: { g: 'einheit', o: 'fw', f: 'brand', gr: 'gruppe' }, frage: 'b', vor: '' },
        { name: 'Löschzug', z: { g: 'einheit', o: 'fw', f: 'brand', gr: 'zug' }, frage: 'b', vor: 'LZ 1' },
    ] },
    { gruppe: 'Führung und Stellen', liste: [
        { name: 'Einsatzleitung', z: { g: 'befehl', o: 'fl', t: 'EL' } },
        { name: 'Abschnittsleitung', z: { g: 'befehl', o: 'fl', t: 'EAL' }, frage: 'b', vor: 'EA ' },
        { name: 'Bereitstellungsraum', z: { g: 'stelle', o: 'fw', t: 'BR' } },
        { name: 'Patientenablage', z: { g: 'stelle', o: 'hio', f: 'rettung' } },
        { name: 'Wasserentnahme', z: { g: 'stelle', o: 'fw', f: 'loeschwasser' } },
        { name: 'Maßnahme', z: { g: 'massnahme' }, frage: 'b', vor: '' },
    ] },
    { gruppe: 'Gefahren', liste: [
        { name: 'Gefahr', z: { g: 'gefahr' }, frage: 't', vor: '' },
        { name: 'Akut', z: { g: 'symbol', s: 'akut' } },
        { name: 'Vermutet', z: { g: 'symbol', s: 'vermutet' } },
        { name: 'Entstehungsbrand', z: { g: 'symbol', s: 'entstehung' } },
        { name: 'Fortentwickelter Brand', z: { g: 'symbol', s: 'fortentw' } },
        { name: 'Vollbrand', z: { g: 'symbol', s: 'vollbrand' } },
        { name: 'Beschädigt', z: { g: 'symbol', s: 'beschaedigt' } },
        { name: 'Teilzerstört', z: { g: 'symbol', s: 'teilzerst' } },
        { name: 'Total zerstört', z: { g: 'symbol', s: 'zerstoert' } },
        { name: 'Teilblockiert', z: { g: 'symbol', s: 'teilblockiert' } },
        { name: 'Blockiert', z: { g: 'symbol', s: 'blockiert' } },
    ] },
    { gruppe: 'Personen', liste: [
        { name: 'Person', z: { g: 'person' }, frage: 'n', vor: '' },
        { name: 'Verletzt', z: { g: 'person', zu: 'verletzt' }, frage: 'n', vor: '' },
        { name: 'Tot', z: { g: 'person', zu: 'tot' }, frage: 'n', vor: '' },
        { name: 'Vermisst', z: { g: 'person', zu: 'vermisst' }, frage: 'n', vor: '?' },
        { name: 'Verschüttet', z: { g: 'person', zu: 'verschuettet' }, frage: 'n', vor: '' },
        { name: 'Kontaminiert', z: { g: 'person', zu: 'kontaminiert' }, frage: 'n', vor: '' },
    ] },
];

const tzEsc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Zeichen-Beschreibung bereinigen (Daten können von anderen iPads kommen) */
function tzSauber(z) {
    z = z && typeof z === 'object' ? z : {};
    const k = (v, tab, std = '') => (typeof v === 'string' && Object.prototype.hasOwnProperty.call(tab, v) ? v : std);
    const t = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
    const g = k(z.g, TZ_GRUND, 'einheit');
    return {
        g, o: k(z.o, TZ_ORG, 'fw'), f: k(z.f, TZ_FAEHIG), gr: k(z.gr, TZ_GROESSE), t: t(z.t, 6), zu: k(z.zu, TZ_ZUSTAND),
        n: t(z.n, 6), s: k(z.s, TZ_SYMBOL, 'akut'), b: t(z.b, 30), anf: z.anf === true,
    };
}

/** Fähigkeit in einen Rahmen (x, y, w, h) zeichnen */
function tzFaehig(f, x, y, w, h, c) {
    const L = (d, sw = 1.6) => `<path d="${d}" fill="none" stroke="${c}" stroke-width="${sw}" stroke-linecap="round"/>`;
    const mx = x + w / 2, my = y + h / 2;
    switch (f) {
        case 'fuehrung': return L(`M${x + 1} ${y + 3}H${x + w - 1}`, 4);
        case 'versorgung': return L(`M${x + 1} ${y + h - 3}H${x + w - 1}`, 4);
        case 'brand': return L(`M${x} ${my}H${x + w * 0.6}L${x + w} ${y}M${x + w * 0.6} ${my}L${x + w} ${y + h}`);
        case 'rettung': return L(`M${mx} ${y}V${y + h}M${x} ${my}H${x + w}`);
        case 'betreuung': return L(`M${x} ${y + h}L${mx} ${y}L${x + w} ${y + h}`);
        case 'abc': return L(`M${mx - 7} ${y + 9}L${mx + 6} ${y + h - 3}M${mx + 7} ${y + 9}L${mx - 6} ${y + h - 3}`)
            + `<circle cx="${mx - 7}" cy="${y + 8}" r="2.8" fill="${c}"/><circle cx="${mx + 7}" cy="${y + 8}" r="2.8" fill="${c}"/>`;
        case 'loeschwasser': return L(`M${x + w * 0.18} ${my + 2}q${w * 0.08} -8 ${w * 0.16} 0t${w * 0.16} 0t${w * 0.16} 0t${w * 0.16} 0`);
        case 'erkunder': return L(`M${x} ${y + h}L${x + w} ${y}`);
        case 'th': return L(`M${mx - 9} ${my - 4}h14v8h-14zM${mx + 5} ${my}l7 -5M${mx + 5} ${my}l7 5M${mx - 9} ${my}l-5 -3l2 3l-3 2`);
        case 'transport': return `<circle cx="${mx}" cy="${my}" r="${Math.min(w, h) * 0.32}" fill="none" stroke="${c}" stroke-width="1.6"/>`
            + L(`M${mx} ${my - Math.min(w, h) * 0.32}V${my + Math.min(w, h) * 0.32}M${mx - Math.min(w, h) * 0.32} ${my}H${mx + Math.min(w, h) * 0.32}`);
        default: return '';
    }
}

/** Größenzeichen über dem Rahmen, zentriert bei cx */
function tzGroesse(gr, cx, y) {
    const pkt = (dx) => `<circle cx="${cx + dx}" cy="${y}" r="2.6" fill="#1a1a1a"/>`;
    switch (gr) {
        case 'trupp': return pkt(0);
        case 'staffel': return `<circle cx="${cx}" cy="${y - 3}" r="2.2" fill="#1a1a1a"/><circle cx="${cx}" cy="${y + 3}" r="2.2" fill="#1a1a1a"/>`;
        case 'gruppe': return pkt(-4) + pkt(4);
        case 'zug': return pkt(-8) + pkt(0) + pkt(8);
        case 'verband1': return `<rect x="${cx - 1.5}" y="${y - 5}" width="3" height="10" fill="#1a1a1a"/>`;
        case 'verband2': return `<rect x="${cx - 5}" y="${y - 5}" width="3" height="10" fill="#1a1a1a"/><rect x="${cx + 2}" y="${y - 5}" width="3" height="10" fill="#1a1a1a"/>`;
        default: return '';
    }
}

/** SVG eines Zeichens (64 × 60 Einheiten); groesse = Breite in Pixeln */
function tzSvg(z, groesse = 48) {
    z = tzSauber(z);
    const org = TZ_ORG[z.o];
    let k = '';
    const text = (t, x, y, c, fs = 13) => `<text x="${x}" y="${y}" text-anchor="middle" dominant-baseline="central" font-family="-apple-system, Helvetica, Arial, sans-serif" font-weight="700" font-size="${fs}" fill="${c}">${tzEsc(t)}</text>`;
    const X = 6, Y = 16, W = 52, H = 30;
    if (z.g === 'einheit' || z.g === 'befehl') {
        k += `<rect x="${X}" y="${Y}" width="${W}" height="${H}" fill="${org.farbe}" stroke="#1a1a1a" stroke-width="1.6"/>`;
        if (z.g === 'befehl') k += `<path d="M${X} ${Y + H}V${Y + H + 12}" stroke="#1a1a1a" stroke-width="1.8"/>`;
        k += tzFaehig(z.f, X, Y, W, H, org.linie);
        if (z.t) k += text(z.t, X + W / 2, Y + H / 2, org.linie, z.t.length > 3 ? 11 : 13);
        k += tzGroesse(z.gr, X + W / 2, Y - 6);
    } else if (z.g === 'fahrzeug') {
        k += `<path d="M${X} ${Y}Q${X + W / 2} ${Y + 9} ${X + W} ${Y}V${Y + H}H${X}Z" fill="${org.farbe}" stroke="#1a1a1a" stroke-width="1.6"/>`;
        k += tzFaehig(z.f, X, Y + 4, W, H - 4, org.linie);
        if (z.t) k += text(z.t, X + W / 2, Y + H / 2 + 2, org.linie, z.t.length > 3 ? 11 : 13);
        k += `<circle cx="${X + 5}" cy="${Y + H + 5}" r="3.2" fill="#1a1a1a"/><circle cx="${X + W - 5}" cy="${Y + H + 5}" r="3.2" fill="#1a1a1a"/>`;
        k += tzGroesse(z.gr, X + W / 2, Y - 6);
    } else if (z.g === 'stelle') {
        const r = 17, cx = 32, cy = 32;
        k += `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${org.farbe}" stroke="#1a1a1a" stroke-width="1.6"/>`;
        k += tzFaehig(z.f, cx - r * 0.72, cy - r * 0.72, r * 1.44, r * 1.44, org.linie);
        if (z.t) k += text(z.t, cx, cy, org.linie, z.t.length > 2 ? 11 : 13);
        k += tzGroesse(z.gr, cx, cy - r - 6);
    } else if (z.g === 'person') {
        const cx = z.n ? 38 : 32, cy = 31, r = 16;
        const c = '#1a1a1a';
        k += `<path d="M${cx} ${cy - r}L${cx + r} ${cy}L${cx} ${cy + r}L${cx - r} ${cy}Z" fill="#fff" stroke="${c}" stroke-width="1.6"/>`;
        if (z.zu === 'verletzt' || z.zu === 'kontaminiert') k += `<path d="M${cx} ${cy - r}V${cy + r}" stroke="${c}" stroke-width="1.6"/>`;
        if (z.zu === 'tot') k += `<path d="M${cx} ${cy - r - 5}V${cy + r}M${cx - 7} ${cy - r + 4}H${cx + 7}" stroke="${c}" stroke-width="1.6"/>`;
        if (z.zu === 'vermisst') k += `<path d="M${cx + r + 3} ${cy + 3}L${cx + 3} ${cy + r + 3}M${cx + r + 6} ${cy + 6}L${cx + 6} ${cy + r + 6}" stroke="${c}" stroke-width="1.6"/>`;
        if (z.zu === 'verschuettet') k += `<path d="M${cx - r} ${cy - r - 3}H${cx + r}" stroke="${c}" stroke-width="1.8"/>`;
        if (z.zu === 'kontaminiert') k += `<path d="M${cx + r - 2} ${cy - r + 1}l7 7M${cx + r + 5} ${cy - r + 1}l-7 7" stroke="${c}" stroke-width="1.4"/><circle cx="${cx + r - 2}" cy="${cy - r + 1}" r="1.8" fill="${c}"/><circle cx="${cx + r + 5}" cy="${cy - r + 1}" r="1.8" fill="${c}"/>`;
        if (z.n) k += text(z.n, 12, cy, c, z.n.length > 2 ? 11 : 14);
    } else if (z.g === 'gefahr') {
        k += `<path d="M10 14H54L32 50Z" fill="#fff" stroke="${TZ_ROT}" stroke-width="2.4" stroke-linejoin="round"/>`;
        if (z.t) k += text(z.t, 32, 26, TZ_ROT, z.t.length > 2 ? 10 : 12);
    } else if (z.g === 'massnahme') {
        k += `<path d="M10 50H54L32 14Z" fill="#fff" stroke="${TZ_BLAU}" stroke-width="2.4" stroke-linejoin="round"/>`;
        if (z.t) k += text(z.t, 32, 38, TZ_BLAU, z.t.length > 2 ? 10 : 12);
    } else {
        const S = (d, c = TZ_ROT, sw = 2.4) => `<path d="${d}" fill="none" stroke="${c}" stroke-width="${sw}" stroke-linejoin="round" stroke-linecap="round"/>`;
        const schw = '#1a1a1a';
        switch (z.s) {
            case 'akut': k += S('M32 12V40', TZ_ROT, 6) + `<circle cx="32" cy="50" r="3.5" fill="${TZ_ROT}"/>`; break;
            case 'vermutet': k += text('?', 32, 32, schw, 40); break;
            case 'entstehung': k += S('M26 50L36 14V50Z'); break;
            case 'fortentw': k += S('M18 50L28 14V50L38 14V50Z'); break;
            case 'vollbrand': k += S('M17 50L27 14V50L37 14V50L47 14V50Z'); break; // drei Flammen, unten durch einen Strich verbunden
            case 'beschaedigt': k += S('M16 16L48 48M48 16L16 48', schw, 2); break;
            case 'teilzerst': k += S('M14 18L46 50M46 18L14 50M18 14L50 46M50 14L18 46', schw, 1.8); break;
            case 'zerstoert': k += S('M10 20L44 54M44 20L10 54M20 10L54 44M54 10L20 44M15 15L49 49M49 15L15 49', schw, 1.5); break;
            case 'teilblockiert': k += S('M27 10V54M37 10V54', schw, 2); break;
            case 'blockiert': k += S('M20 10V54M28 10V54M36 10V54M44 10V54', schw, 2); break;
            default: break;
        }
    }
    const h = Math.round((groesse * 60) / 64);
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${groesse}" height="${h}" viewBox="0 0 64 60"${z.anf ? ' style="transform:rotate(-25deg)"' : ''}>${k}</svg>`;
}

/** Name eines Zeichens für Liste und Bericht */
function tzName(z) {
    z = tzSauber(z);
    if (z.g === 'symbol') return TZ_SYMBOL[z.s];
    if (z.g === 'person') return `${z.n ? `${z.n} ` : ''}${z.zu ? `Person ${TZ_ZUSTAND[z.zu]}` : 'Person'}`;
    const teile = [TZ_GRUND[z.g]];
    if (z.f) teile.push(TZ_FAEHIG[z.f]);
    if (z.gr) teile.push(TZ_GROESSE[z.gr]);
    if (z.g !== 'gefahr' && z.g !== 'massnahme') teile.push(TZ_ORG[z.o].name);
    return teile.join(', ');
}
