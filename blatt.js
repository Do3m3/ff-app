/*
 * Taktisches Arbeitsblatt Führungsstufe A + B (nach IdF NRW, Münster 2020) als Eingabeformular.
 * Feldtypen: text, area, zahl, zeit, check, wahl (eine Option), mehr (mehrere Optionen), tabelle
 * "vor": Vorbelegung aus den Alarmdaten (nur solange das Feld noch leer ist)
 */
'use strict';

const BLATT = [
    {
        id: 'kopf', titel: 'Kopfdaten', felder: [
            { k: 'einsatzort', l: 'Einsatzort', t: 'text', vor: (a) => [a.so || a.obj, a.adr].filter((x) => x).join(', ') },
            { k: 'meldender', l: 'Meldender', t: 'text' },
            { k: 'objektnummer', l: 'Objektnummer', t: 'text', vor: (a) => (a.bma || '').replace(/^BMA Nummer:\s*/, '') },
            { k: 'dtg', l: 'Datum-Uhrzeit-Gruppe', t: 'text', vor: (a, e) => dtg(e.angelegt) },
            { k: 'stichwort', l: 'Einsatzstichwort', t: 'text', vor: (a) => a.sw || '' },
            { k: 'leitstelle', l: 'Leitstelle', t: 'text' },
            { k: 'ansprechpartner', l: 'Weitere Ansprechpartner', t: 'area', vor: (a) => [a.soap, a.lwap].filter((x) => x).join('\n') },
            { k: 'funktion', l: 'Eigene Funktion', t: 'wahl', opt: ['GF', 'ZF', 'VF', 'EL'] },
            { k: 'el', l: 'Einsatzleiter (EL)', t: 'text' },
            { k: 'eal', l: 'Einsatzabschnittsleiter (EAL)', t: 'text' },
            { k: 'ual', l: 'Unterabschnittsleiter (UAL)', t: 'text' },
            { k: 'br', l: 'Bereitstellungsraum (BR)', t: 'text', vor: (a) => (a.br || '').replace(/Bereitstellungsraum:\s*/g, '') },
        ],
    },
    {
        id: 'lage', titel: 'Lage und Organisation', felder: [
            { k: 'lagebild', l: 'Lagebild (Ordnung des Raumes, Einsatzkräfte)', t: 'area' },
            {
                k: 'abschnitte', l: 'Aufträge / Führer', t: 'tabelle', spalten: [
                    { k: 'abschnitt', l: 'Abschnitt / Einheit' }, { k: 'fuehrer', l: 'Führer' }, { k: 'auftrag', l: 'Auftrag' },
                    { k: 'art', l: 'Art', opt: ['', 'MR', 'BB', 'TH', 'LZ'] },
                ],
            },
            { k: 'eigenelage', l: 'Eigene Lage / Nachforderung', t: 'area' },
            { k: 'staerke', l: 'Kräfteübersicht (Stärke)', t: 'text', halb: true, ph: 'z. B. 0 / 1 / 2 / 15 = 18' },
            { k: 'rd_nef', l: 'NEF (Anzahl)', t: 'zahl', halb: true },
            { k: 'rd_rtw', l: 'RTW (Anzahl)', t: 'zahl', halb: true },
            { k: 'rd_ktw', l: 'KTW (Anzahl)', t: 'zahl', halb: true },
            { k: 'rd_sonder', l: 'Sonderfahrzeug Rettungsdienst', t: 'text', halb: true },
        ],
    },
    {
        id: 'bma', titel: 'Brandmeldeanlage / Sonstiges', felder: [
            { k: 'bma_haken', l: 'Abgearbeitet', t: 'mehr', opt: ['BMZ zurückgestellt', 'Eintrag Betriebsbuch', 'Gebäude verschlossen', 'FSD verschlossen', 'Brandfallsteuerung ab', 'Löschanlage ausgelöst'] },
            { k: 'bma_zugang', l: 'Zugang zum Gebäude', t: 'text' },
            { k: 'bma_fbf', l: 'Feuerwehrbedienfeld', t: 'text', halb: true },
            { k: 'bma_fsd', l: 'FSD / FSE', t: 'text', halb: true },
            { k: 'bma_fat', l: 'Feuerwehranzeigetableau', t: 'text', halb: true },
            { k: 'bma_melder', l: 'Linie / Melder', t: 'text', halb: true },
            { k: 'bma_loeschmittel', l: 'Löschmittel (Info aus Feuerwehrplan)', t: 'text' },
            { k: 'bma_bem', l: 'Bemerkungen', t: 'area' },
        ],
    },
    {
        id: 'wetter', titel: 'Wetterdaten', felder: [
            { k: 'w_witterung', l: 'Witterung', t: 'mehr', opt: ['wolkenlos', 'bewölkt', 'Schauer', 'Regen', 'Gewitter', 'Schnee', 'Nebel'] },
            { k: 'w_prognose', l: 'Prognose', t: 'text' },
            { k: 'w_niederschlag', l: 'Niederschlag (l/m²)', t: 'zahl', halb: true },
            { k: 'w_bewoelkung', l: 'Bewölkung (x/8)', t: 'zahl', halb: true },
            { k: 'w_sicht', l: 'Sicht (km)', t: 'zahl', halb: true },
            { k: 'w_druck', l: 'Luftdruck (mbar)', t: 'zahl', halb: true },
            { k: 'w_temp', l: 'Lufttemperatur (°C)', t: 'zahl', halb: true },
            { k: 'w_bft', l: 'Windstärke (bft)', t: 'zahl', halb: true },
            { k: 'w_kmh', l: 'Windgeschwindigkeit (km/h)', t: 'zahl', halb: true },
            { k: 'w_richtung', l: 'Windrichtung (aus)', t: 'wahl', opt: ['N', 'NO', 'O', 'SO', 'S', 'SW', 'W', 'NW'] },
            { k: 'w_standort', l: 'Standort (UTM)', t: 'text', vor: (a) => utmText(a.lat, a.lon) },
            { k: 'w_dtg', l: 'Datum-Uhrzeit', t: 'zeit' },
        ],
    },
    {
        id: 'manv', titel: 'Rettungsdienst / MANV', felder: [
            { k: 'm_erste', l: 'Erste Maßnahmen', t: 'mehr', opt: ['Rückmeldung auf Sicht', 'Auslösung MANV'] },
            { k: 'm_verletzte', l: 'Verletzte (Anzahl)', t: 'zahl', halb: true, hinweis: (w) => (w > 0 ? `Patientenablage: ca. ${String(Math.ceil(w * 7.5))} m² (7,5 m² je Patient)` : '') },
            { k: 'm_betroffene', l: 'Betroffene (Anzahl)', t: 'zahl', halb: true },
            { k: 'm_verl_haken', l: 'Verletzte', t: 'mehr', opt: ['Patientenablage festlegen', 'Patientenanhängetaschen', '(Vor-)Sichtung', 'Transportorganisation', 'Krankenhausalarm'] },
            { k: 'm_betr_haken', l: 'Betroffene', t: 'mehr', opt: ['Betreuungsplatz', 'Unterbringung', 'Nachforderung', 'Transport'] },
            { k: 'm_pa1', l: 'Patientenablage 1 (Ort)', t: 'text', halb: true },
            { k: 'm_pa2', l: 'Patientenablage 2 (Ort)', t: 'text', halb: true },
            { k: 'm_gasse', l: 'Transportgasse (Breite > 4,0 m)', t: 'text', halb: true },
            { k: 'm_bhp', l: 'Behandlungsplatz', t: 'text', halb: true },
            { k: 'm_lna', l: 'LNA', t: 'text', halb: true },
            { k: 'm_orgl', l: 'OrgL', t: 'text', halb: true },
            { k: 'm_bhpb', l: 'BHP-B 50 NRW', t: 'text', halb: true },
            { k: 'm_gesamt', l: 'Einsatzkräfte gesamt', t: 'zahl', halb: true },
            { k: 'm_logistik', l: 'Transport / Logistik (Fahrzeuge, Stellplätze, AB-MANV)', t: 'area' },
            { k: 'm_br', l: 'Bereitstellungsraum', t: 'text', halb: true },
            { k: 'm_rmhp', l: 'Rettungsmittelhalteplatz', t: 'text', halb: true },
        ],
    },
    {
        id: 'gefahrgut', titel: 'Gefahrgut', felder: [
            { k: 'g_gefahrnr', l: 'Gefahrnummer', t: 'text', halb: true },
            { k: 'g_un', l: 'UN-Nummer', t: 'text', halb: true, vor: (a) => ((a.gg || '').match(/UN (\d{4})/g) || []).map((x) => x.slice(3)).join(', ') },
            { k: 'g_stoff', l: 'Stoffname', t: 'text', vor: (a) => ((a.gg || '').match(/\(([^)]+)\)/g) || []).map((x) => x.slice(1, -1)).join(', ') },
            { k: 'g_gefahren', l: 'Gefahren', t: 'area' },
            { k: 'g_hazchem', l: 'HazChem-Code', t: 'text', halb: true },
            { k: 'g_diamant', l: 'Gefahrendiamant (Gesundheit / Brand / Reaktion / Sonderfeld)', t: 'text', halb: true },
            { k: 'g_wind', l: 'Windrichtung', t: 'wahl', opt: ['N', 'NO', 'O', 'SO', 'S', 'SW', 'W', 'NW'] },
            { k: 'g_topo', l: 'Topografie', t: 'text' },
            { k: 'g_haken', l: 'Maßnahmen', t: 'mehr', opt: ['Menschenrettung', 'Körperschutz', 'Spezialkräfte', 'Notdekon', 'Absperren', 'Ladevolumen anfordern'] },
            { k: 'g_leck_ort', l: 'Leckage: Ort', t: 'text', halb: true },
            { k: 'g_leck_zustand', l: 'Aggregatzustand', t: 'wahl', opt: ['fest', 'flüssig', 'gasförmig'] },
            { k: 'g_dichte', l: 'Dichte', t: 'text', halb: true },
            { k: 'g_ex', l: 'Ex-Bereich', t: 'text', halb: true },
            { k: 'g_flammpunkt', l: 'Flammpunkt', t: 'text', halb: true },
            { k: 'g_menge', l: 'Austrittsmenge pro Zeiteinheit', t: 'text', halb: true },
            { k: 'g_massnahmen', l: 'Weitere Maßnahmen', t: 'area' },
        ],
    },
    {
        id: 'dekon', titel: 'Dekon / Radioaktivität', felder: [
            { k: 'r_kategorie', l: 'Kategorie', t: 'wahl', opt: ['I', 'II', 'III'] },
            { k: 'r_tkz', l: 'Transportkennzahl (µSv/h × 10)', t: 'text', halb: true },
            { k: 'r_gefahrbereich', l: 'Gefahrenbereich (25 µSv/h)', t: 'text', halb: true },
            { k: 'r_aktivitaet', l: 'Aktivität (Becquerel)', t: 'text', halb: true },
            { k: 'r_nuklid', l: 'Radionuklid', t: 'text', halb: true },
            { k: 'r_strahlenart', l: 'Strahlenart', t: 'text', halb: true },
            { k: 'r_zustand', l: 'Aggregatzustand', t: 'text', halb: true },
            { k: 'r_inhalt', l: 'Inhalt', t: 'text', halb: true },
            { k: 'r_dauer', l: 'Max. Aufenthaltsdauer', t: 'text', halb: true },
            { k: 'r_massnahmen', l: 'Maßnahmen', t: 'mehr', opt: ['Absperren', 'Menschenrettung', 'Spezialkräfte anfordern', 'Körperschutz'] },
            { k: 'd_ausstattung', l: 'Dekon-Ausstattung', t: 'mehr', opt: ['Kennzeichnung / Trassierung', 'Geräteablage', 'Beleuchtung', 'Auffangbehälter', 'Reinigung', 'Kontaminationsnachweis', 'Wasserversorgung', 'Ersatzkleidung', 'Sanitätsmodul', 'Notfallkoffer', 'Dokumentation', 'Krankentrage', 'Decke'] },
            { k: 'd_stoff', l: 'Stoffinformation (Stoffname, Körperschutz)', t: 'text' },
            { k: 'd_staffel', l: 'Dekonstaffel', t: 'text', halb: true },
            { k: 'd_bereit', l: 'Einsatzbereitschaft', t: 'zeit' },
            { k: 'd_zonen', l: 'Schwarzbereich / Weißbereich', t: 'area' },
        ],
    },
    {
        id: 'abschluss', titel: 'Abschluss des Einsatzes', felder: [
            { k: 'ende', l: 'Einsatzende', t: 'zeit' },
            { k: 'uebergabe', l: 'Übergabe an', t: 'text' },
            { k: 'abschluss_bem', l: 'Bemerkungen', t: 'area' },
        ],
    },
];

const MONATE = ['jan', 'feb', 'mär', 'apr', 'mai', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dez'];

/** Datum-Uhrzeit-Gruppe, z. B. 041452dez26 */
function dtg(ms) {
    const d = new Date(ms || Date.now());
    const z = (n) => String(n).padStart(2, '0');
    return `${z(d.getDate())}${z(d.getHours())}${z(d.getMinutes())}${MONATE[d.getMonth()]}${String(d.getFullYear()).slice(2)}`;
}

/** UTM (WGS84) aus Breite/Länge, z. B. "32U 382345 5742210" */
function utmText(lat, lon) {
    lat = parseFloat(lat); lon = parseFloat(lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -80 || lat > 84) return '';
    const zone = Math.floor((lon + 180) / 6) + 1;
    const a = 6378137, f = 1 / 298.257223563, k0 = 0.9996;
    const e2 = f * (2 - f), ep2 = e2 / (1 - e2);
    const phi = lat * Math.PI / 180, lam = lon * Math.PI / 180, lam0 = ((zone - 1) * 6 - 180 + 3) * Math.PI / 180;
    const N = a / Math.sqrt(1 - e2 * Math.sin(phi) ** 2), T = Math.tan(phi) ** 2, C = ep2 * Math.cos(phi) ** 2, A = Math.cos(phi) * (lam - lam0);
    const M = a * ((1 - e2 / 4 - 3 * e2 ** 2 / 64 - 5 * e2 ** 3 / 256) * phi - (3 * e2 / 8 + 3 * e2 ** 2 / 32 + 45 * e2 ** 3 / 1024) * Math.sin(2 * phi)
        + (15 * e2 ** 2 / 256 + 45 * e2 ** 3 / 1024) * Math.sin(4 * phi) - (35 * e2 ** 3 / 3072) * Math.sin(6 * phi));
    const E = k0 * N * (A + (1 - T + C) * A ** 3 / 6 + (5 - 18 * T + T ** 2 + 72 * C - 58 * ep2) * A ** 5 / 120) + 500000;
    let Nn = k0 * (M + N * Math.tan(phi) * (A ** 2 / 2 + (5 - T + 9 * C + 4 * C ** 2) * A ** 4 / 24 + (61 - 58 * T + T ** 2 + 600 * C - 330 * ep2) * A ** 6 / 720));
    if (lat < 0) Nn += 10000000;
    const band = 'CDEFGHJKLMNPQRSTUVWX'[Math.min(19, Math.floor((lat + 80) / 8))];
    return `${zone}${band} ${Math.round(E)} ${Math.round(Nn)}`;
}

/*
 * Reanimation – Informationsaufnahme und Übergabe (Checkliste FF Reken, 2 Seiten).
 * Gespeichert im Einsatz unter blatt.rea_* ; erscheint NICHT im allgemeinen Einsatzbericht (Gesundheitsdaten),
 * sondern als eigenes PDF.
 */
const JNU = ['Ja', 'Nein', 'Unbekannt'];
const REA = [
    {
        id: 'rea1', titel: 'Seite 1 – Informationsaufnahme', unter: 'Patientenangaben für die Übergabe an Rettungsdienst / Notarzt', felder: [
            { k: 'rea_ort', l: 'Einsatzort / Einsatznummer', t: 'text', vor: (a) => [[a.so || a.obj, a.adr].filter((x) => x).join(', '), a.enr ? `ENR ${a.enr}` : ''].filter((x) => x).join(' / ') },
            { k: 'rea_name', l: 'Name, Vorname des Patienten', t: 'text' },
            { k: 'rea_geb', l: 'Geburtsdatum / ungefähres Alter', t: 'text' },
            { k: 'rea_vorher', l: 'Was ist vor dem Kreislaufstillstand passiert?', t: 'area' },
            { k: 'rea_vorerkr', l: 'Bekannte Vorerkrankungen', t: 'area' },
            { k: 'rea_med', l: 'Regelmäßige Medikamente (insbesondere Blutverdünner)', t: 'area' },
            { k: 'rea_medplan', l: 'Medikamentenplan vorhanden?', t: 'wahl', opt: JNU },
            { k: 'rea_quelle', l: 'Informationsquelle / Kontaktperson', t: 'text' },
        ],
    },
    {
        id: 'rea2', titel: 'Seite 2 – Zeitangaben & Übergabe', unter: 'Ergänzungen und Dokumentation für Rettungsdienst / Notarzt', felder: [
            { k: 'rea_stillstand', l: 'Kreislaufstillstand: Zeitpunkt', t: 'zeit', jetzt: 'uhr', halb: true },
            { k: 'rea_stillstand_art', l: 'Zeitpunkt ist', t: 'wahl', opt: ['beobachtet', 'geschätzt'] },
            { k: 'rea_zuletzt', l: 'Zuletzt sicher lebend gesehen (Datum / Uhrzeit)', t: 'zeit', jetzt: 'datumuhr', halb: true },
            { k: 'rea_beginn', l: 'Beginn der Reanimation / Ersthelfermaßnahmen', t: 'zeit', jetzt: 'uhr', halb: true },
            { k: 'rea_aed_jn', l: 'AED eingesetzt? (soweit bekannt)', t: 'wahl', opt: ['Ja', 'Nein'], halb: true },
            { k: 'rea_schocks', l: 'Anzahl abgegebener Schocks', t: 'zahl', halb: true, ph: 'z. B. 2' },
            { k: 'rea_pv', l: 'Patientenverfügung vorhanden?', t: 'wahl', opt: JNU },
            { k: 'rea_pv_wo', l: 'Falls ja: Wo liegt die Verfügung / wer kann sie vorlegen?', t: 'text' },
            { k: 'rea_unterlagen', l: 'Weitere Unterlagen', t: 'mehr', opt: ['Notfallpass / Arztbrief', 'Vorsorgevollmacht', 'Medikamentenplan'] },
            { k: 'rea_hinweise', l: 'Weitere Hinweise / Rückfragen / Ansprechpartner', t: 'area' },
            { k: 'rea_uebergabe', l: 'Informationen an Rettungsdienst / Notarzt übergeben – Uhrzeit', t: 'zeit', jetzt: 'uhr', halb: true },
        ],
    },
];

/*
 * Einsatzprotokoll (Nachbereitung): Zeiten, Personal, Fahrten mit Sonderrechten, Verbrauchsmaterial,
 * defekte Gegenstände, Reinigung/Prüfung, besondere Vorkommnisse. Gespeichert unter blatt.ep_* , eigenes PDF.
 * "schnell": Auswahlknöpfe, die eine neue Tabellenzeile mit diesem Eintrag anlegen.
 */
const JN = ['Ja', 'Nein'];
const ersteAnkunft = (e) => {
    const t = (e.kraefte || []).map((k) => k.ankunft).filter((x) => x).sort((p, q) => p - q)[0];
    return t ? `${uhr(t)} Uhr` : '';
};
const EP = [
    {
        id: 'ep1', titel: 'Zeiten', unter: 'Uhrzeiten für Abrechnung und Einsatzbericht', felder: [
            { k: 'ep_alarm', l: 'Alarmierung', t: 'zeit', jetzt: 'uhr', halb: true, vor: (a, e) => `${uhr(e.angelegt)} Uhr` },
            { k: 'ep_ausruecken', l: 'Ausrücken (erstes Fahrzeug)', t: 'zeit', jetzt: 'uhr', halb: true },
            { k: 'ep_eintreffen', l: 'Eintreffen an der Einsatzstelle', t: 'zeit', jetzt: 'uhr', halb: true, vor: (a, e) => ersteAnkunft(e) },
            { k: 'ep_kontrolle', l: 'Lage unter Kontrolle / Feuer aus', t: 'zeit', jetzt: 'uhr', halb: true },
            { k: 'ep_ende', l: 'Einsatzende (Abrücken)', t: 'zeit', jetzt: 'uhr', halb: true },
            { k: 'ep_bereit', l: 'Wieder einsatzbereit', t: 'zeit', jetzt: 'uhr', halb: true },
        ],
    },
    {
        id: 'ep2', titel: 'Personal', unter: 'Eingesetzte Kräfte', felder: [
            { k: 'ep_staerke', l: 'Stärke (VF / ZF / GF / Mannschaft = gesamt)', t: 'text', halb: true, vor: (a, e) => (e.blatt && e.blatt.staerke) || '', ph: 'z. B. 0 / 1 / 2 / 15 = 18' },
            { k: 'ep_agt', l: 'Atemschutzgeräteträger unter Atemschutz', t: 'zahl', halb: true, vor: (a, e) => { const n = agtAnzahl(e); return n ? String(n) : ''; } },
            { k: 'ep_el', l: 'Einsatzleiter', t: 'text', halb: true, vor: (a, e) => (e.blatt && e.blatt.el) || '' },
            { k: 'ep_ersteller', l: 'Protokoll erstellt von', t: 'text', halb: true },
            { k: 'ep_andere', l: 'Weitere Stellen vor Ort', t: 'mehr', opt: ['Polizei', 'Rettungsdienst', 'Notarzt', 'THW', 'Energieversorger', 'Ordnungsamt', 'Untere Wasserbehörde', 'Bauhof', 'Abschleppdienst', 'Schornsteinfeger'] },
        ],
    },
    {
        id: 'ep3', titel: 'Fahrzeuge und Fahrten', unter: 'Fahrten mit Sonderrechten (Blaulicht und Einsatzhorn) dokumentieren', felder: [
            {
                k: 'ep_fahrten', l: 'Fahrten', t: 'tabelle', einmalig: true,
                schnell: (e) => [...new Set([...(e.kraefte || []).map((k) => k.name), ...aaoListe((e.alarm || {}).aao)])],
                spalten: [
                    { k: 'fz', l: 'Fahrzeug' }, { k: 'fahrer', l: 'Fahrer / Maschinist' },
                    { k: 'sr', l: 'Sonderrechte', opt: ['', 'Ja', 'Nein'] }, { k: 'km', l: 'km' }, { k: 'bem', l: 'Bemerkung' },
                ],
            },
        ],
    },
    {
        id: 'ep4', titel: 'Verbrauchsmaterial', unter: 'Was muss nachbestellt bzw. abgerechnet werden?', felder: [
            {
                k: 'ep_verbrauch', l: 'Verbrauchsgüter', t: 'tabelle',
                schnell: ['Ölbindemittel', 'Schaummittel', 'Netzmittel', 'Löschpulver', 'Atemschutzfilter', 'Einweghandschuhe', 'Desinfektionsmittel', 'Absperrband', 'Kraftstoff', 'Verbandmaterial', 'Rettungsdecke', 'Kanalabdeckung'],
                spalten: [
                    { k: 'was', l: 'Material' }, { k: 'menge', l: 'Menge' },
                    { k: 'einheit', l: 'Einheit', opt: ['', 'Stück', 'Sack', 'Liter', 'kg', 'Kanister', 'Packung', 'm'] }, { k: 'bem', l: 'Bemerkung' },
                ],
            },
        ],
    },
    {
        id: 'ep5', titel: 'Defekte und verlorene Gegenstände', unter: 'Für Gerätewart und Ersatzbeschaffung', felder: [
            {
                k: 'ep_defekt', l: 'Gegenstände', t: 'tabelle',
                schnell: ['B-Schlauch', 'C-Schlauch', 'Strahlrohr', 'Atemschutzgerät', 'Atemschutzmaske', 'Handlampe', 'Funkgerät', 'Wärmebildkamera', 'Hydraulisches Rettungsgerät', 'Tragbare Leiter', 'Einsatzkleidung'],
                spalten: [
                    { k: 'was', l: 'Gegenstand' }, { k: 'fz', l: 'Fahrzeug' },
                    { k: 'art', l: 'Zustand', opt: ['', 'defekt', 'beschädigt', 'verloren', 'fehlt'] }, { k: 'bem', l: 'Beschreibung / Ursache' },
                ],
            },
        ],
    },
    {
        id: 'ep6', titel: 'Zu reinigen / zu prüfen', unter: 'Was muss in die Werkstatt, Wäsche oder Prüfung?', felder: [
            {
                k: 'ep_reinigung', l: 'Gegenstände', t: 'tabelle',
                schnell: ['B-Schlauch', 'C-Schlauch', 'D-Schlauch', 'Atemschutzgerät', 'Atemschutzmaske', 'Lungenautomat', 'Chemikalienschutzanzug', 'Einsatzkleidung', 'Fahrzeug', 'Hydraulisches Rettungsgerät', 'Motorkettensäge'],
                spalten: [
                    { k: 'was', l: 'Gegenstand' }, { k: 'anzahl', l: 'Anzahl' },
                    { k: 'art', l: 'Was ist zu tun', opt: ['', 'Reinigung', 'Prüfung', 'Dekontamination', 'Reparatur', 'Wäsche'] }, { k: 'bem', l: 'Bemerkung' },
                ],
            },
        ],
    },
    {
        id: 'ep7', titel: 'Besondere Vorkommnisse', unter: 'Unfälle, Schäden, Polizei, Kostenersatz', felder: [
            { k: 'ep_unfall', l: 'Unfall / Verletzung eigener Kräfte', t: 'wahl', opt: JN, halb: true },
            { k: 'ep_unfallmeldung', l: 'Unfallmeldung (Unfallkasse) erforderlich', t: 'wahl', opt: JN, halb: true },
            { k: 'ep_unfall_was', l: 'Falls ja: Wer, was ist passiert?', t: 'area' },
            { k: 'ep_schaden', l: 'Sachschaden durch den Einsatz (z. B. Tür geöffnet)', t: 'wahl', opt: JN, halb: true },
            { k: 'ep_polizei', l: 'Polizei vor Ort', t: 'wahl', opt: JN, halb: true },
            { k: 'ep_schaden_was', l: 'Falls ja: Welcher Schaden?', t: 'text' },
            { k: 'ep_az', l: 'Polizei: Aktenzeichen / Dienststelle / Beamter', t: 'text' },
            { k: 'ep_kosten', l: 'Kostenersatz prüfen', t: 'wahl', opt: JN, halb: true },
            { k: 'ep_kosten_grund', l: 'Grund', t: 'mehr', opt: ['Fehlalarm BMA', 'Verkehrsunfall', 'Ölspur / Betriebsstoffe', 'Gefahrgut', 'Türöffnung', 'Tierrettung', 'Vorsatz / grobe Fahrlässigkeit', 'Sonstiges'] },
            { k: 'ep_verursacher', l: 'Verursacher / Kostenträger (Name, Anschrift, Kennzeichen, Versicherung)', t: 'area' },
            { k: 'ep_uebergabe', l: 'Einsatzstelle übergeben an', t: 'text', halb: true },
            { k: 'ep_nachbereitung', l: 'Nachbereitung', t: 'mehr', opt: ['Einsatznachbesprechung', 'PSNV angeboten', 'Atemschutznachweis', 'Fahrtenbuch', 'Presseanfrage'] },
            { k: 'ep_bem', l: 'Bemerkungen', t: 'area' },
        ],
    },
];

/** Anzahl Atemschutzgeräteträger, die laut Atemschutzüberwachung angeschlossen waren */
function agtAnzahl(e) {
    const t = ((e.atemschutz && e.atemschutz.trupps) || []).filter((x) => x.start);
    return t.reduce((n, x) => n + ([x.tf, x.tm, x.tm2].filter((p) => p && String(p).trim()).length || (x.drei ? 3 : 2)), 0);
}

/*
 * Verkehrsunfall (Reiter "VU"): beteiligte Fahrzeuge, Gefahren, Maßnahmen, Zeiten. Gespeichert unter blatt.vu_*
 */
const VU_ANTRIEBE = ['', 'Benzin', 'Diesel', 'Elektro', 'Hybrid', 'Gas (LPG/CNG)', 'Wasserstoff', 'unbekannt'];
const VU = [
    {
        id: 'vu1', titel: 'Beteiligte Fahrzeuge', unter: 'Kennzeichen, Antrieb und Lage je Fahrzeug', felder: [
            {
                k: 'vu_fz', l: 'Fahrzeuge', t: 'tabelle',
                spalten: [
                    { k: 'kennz', l: 'Kennzeichen' }, { k: 'fz', l: 'Marke / Modell / Farbe' },
                    { k: 'antrieb', l: 'Antrieb', opt: VU_ANTRIEBE },
                    { k: 'lage', l: 'Lage', opt: ['', 'auf Rädern', 'Seitenlage', 'Dachlage', 'sonstige'] },
                    { k: 'pers', l: 'Personen / eingeklemmt' }, { k: 'bem', l: 'Bemerkung' },
                ],
            },
        ],
    },
    {
        id: 'vu2', titel: 'Gefahren', unter: 'An der Einsatzstelle erkannt', felder: [
            { k: 'vu_gefahr', l: 'Gefahren', t: 'mehr', opt: ['Fließender Verkehr', 'Auslaufende Betriebsstoffe', 'Brand / Rauch', 'Hochvolt-Batterie beschädigt', 'Gasaustritt', 'Airbags nicht ausgelöst', 'Instabile Fahrzeuglage', 'Gefahrgut (Warntafel)', 'Glasbruch / scharfe Kanten', 'Böschung / Gewässer'] },
        ],
    },
    {
        id: 'vu3', titel: 'Maßnahmen', unter: 'Zum Abhaken', felder: [
            { k: 'vu_mass', l: 'Erledigt', t: 'mehr', opt: ['Einsatzstelle abgesichert', 'Brandschutz sichergestellt', 'Fahrzeug stabilisiert', 'Zündung aus / Schlüssel entfernt', 'Batterie abgeklemmt', 'Hochvolt-System abgeschaltet (Rettungskarte)', 'Airbags berücksichtigt', 'Glasmanagement', 'Erstzugang / Betreuung', 'Rettungsöffnung geschaffen', 'Betriebsstoffe aufgenommen', 'Fahrbahn gereinigt / übergeben'] },
            { k: 'vu_rettung', l: 'Rettungsart', t: 'wahl', frei: true, opt: ['Sofortrettung', 'Patientengerechte Rettung', 'Crashrettung'] },
            { k: 'vu_oeffnung', l: 'Rettungsöffnung', t: 'mehr', opt: ['Tür', 'Große Seitenöffnung', 'Dach entfernt', 'Dach geklappt', 'Heckklappe', 'Armaturenbrett verdrängt', 'Pedale entfernt'] },
        ],
    },
    {
        id: 'vu4', titel: 'Zeiten', unter: 'Für Rettungsdienst und Bericht', felder: [
            { k: 'vu_zugang', l: 'Erstzugang zum Patienten', t: 'zeit', jetzt: 'uhr', halb: true },
            { k: 'vu_oeffnung_zeit', l: 'Rettungsöffnung geschaffen', t: 'zeit', jetzt: 'uhr', halb: true },
            { k: 'vu_befreit', l: 'Patient befreit', t: 'zeit', jetzt: 'uhr', halb: true },
            { k: 'vu_uebergabe', l: 'Übergabe an den Rettungsdienst', t: 'zeit', jetzt: 'uhr', halb: true },
        ],
    },
    { id: 'vu5', titel: 'Bemerkungen', unter: '', felder: [{ k: 'vu_bem', l: 'Bemerkungen', t: 'area' }] },
];

/*
 * Funk (Reiter "Funk"): Rufnamen, Rufgruppen, Einheiten und Funkprotokoll. Gespeichert unter blatt.fu_*
 */
const FUNK = [
    {
        id: 'fu1', titel: 'Rufnamen', unter: 'Leitstelle und Einsatzleitung', felder: [
            { k: 'fu_leitstelle', l: 'Leitstelle (Rufname)', t: 'text', halb: true },
            { k: 'fu_el', l: 'Einsatzleitung (Rufname)', t: 'text', halb: true },
            { k: 'fu_elw', l: 'Führungsstelle / ELW (Rufname)', t: 'text', halb: true },
            { k: 'fu_melde', l: 'Meldekopf / Bereitstellungsraum', t: 'text', halb: true },
        ],
    },
    {
        id: 'fu2', titel: 'Rufgruppen', unter: 'Digitalfunk: TMO und DMO', felder: [
            {
                k: 'fu_rg', l: 'Rufgruppen', t: 'tabelle',
                schnell: ['Einsatz', 'Führung', 'Atemschutz', 'Wasserförderung', 'Abschnitt 1', 'Abschnitt 2', 'Rettungsdienst', 'Polizei'],
                spalten: [{ k: 'zweck', l: 'Zweck' }, { k: 'rg', l: 'Rufgruppe' }, { k: 'art', l: 'Betrieb', opt: ['', 'TMO', 'DMO'] }, { k: 'bem', l: 'Bemerkung' }],
            },
        ],
    },
    {
        id: 'fu3', titel: 'Einheiten und Abschnitte', unter: 'Wer funkt wo?', felder: [
            {
                k: 'fu_teil', l: 'Einheiten', t: 'tabelle', einmalig: true,
                schnell: (e) => [...new Set([...(e.kraefte || []).map((k) => k.name), ...aaoListe((e.alarm || {}).aao)])],
                spalten: [{ k: 'einheit', l: 'Einheit / Fahrzeug' }, { k: 'ruf', l: 'Funkrufname' }, { k: 'rg', l: 'Rufgruppe' }, { k: 'abschnitt', l: 'Abschnitt / Aufgabe' }],
            },
        ],
    },
    {
        id: 'fu4', titel: 'Funkprotokoll', unter: 'Wichtige Funksprüche mit Uhrzeit', felder: [
            { k: 'fu_log', l: 'Funksprüche', t: 'tabelle', jetztSpalte: 'zeit', spalten: [{ k: 'zeit', l: 'Zeit' }, { k: 'von', l: 'Von' }, { k: 'an', l: 'An' }, { k: 'inhalt', l: 'Inhalt' }] },
        ],
    },
    { id: 'fu5', titel: 'Hinweise', unter: '', felder: [{ k: 'fu_bem', l: 'Hinweise zum Funk (Funklöcher, Relais, Ersatzrufgruppen)', t: 'area' }] },
];
