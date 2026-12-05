# FF Reken Einsatz – Web-App fürs iPad

Gegenstück zum ioBroker-Adapter `ff_reken` (ab Version 2.11.0). Der Adapter schickt nach jeder Auswertung die Einsatzdaten **einmal verschlüsselt** per Web-Push an die iPads. Danach arbeitet die App ohne Verbindung: Einsatzübersicht, Karte mit Zeichnen, Führungsvorgang, Taktisches Arbeitsblatt (IdF NRW) und PDF-Bericht.

Die App alarmiert nicht. Alarmiert wird weiter über GroupAlarm.

## Kosten

Keine. GitHub Pages ist für öffentliche Repositories kostenlos. Web-Push über Apple braucht kein Entwicklerkonto.

Im Repository liegt nur der Programmcode, keine Einsatzdaten. Die Daten kommen verschlüsselt vom Adapter und bleiben auf dem iPad.

## 1. App veröffentlichen (einmalig)

1. Auf GitHub ein neues **öffentliches** Repository anlegen, z. B. `ff-app`.
2. Alle Dateien aus diesem Ordner hochladen (index.html, app.js, app.css, db.js, blatt.js, sw.js, manifest.webmanifest, die drei PNG-Symbole, diese README).
3. Im Repository: **Settings → Pages → Build and deployment → Source: Deploy from a branch**, Branch `main`, Ordner `/ (root)`, speichern.
4. Nach ein bis zwei Minuten ist die App erreichbar unter `https://do3m3.github.io/ff-app/`.

## 2. Adapter vorbereiten

1. Adapter auf 2.11.0 aktualisieren.
2. Reiter **iPad-Push** → „iPad-Push einschalten“ → speichern. Der Adapter erzeugt einen Schlüssel und startet einmal neu.
3. Einstellungen schließen und neu öffnen. Unter „Schlüssel für die App“ steht jetzt ein langer Text, der mit `B` beginnt.
4. Den **privaten Schlüssel** (Passwortfeld darunter) im Passwort-Manager sichern. Er kommt nicht ins Backup.

## 3. iPad einrichten (je Gerät)

1. Die Adresse aus Schritt 1 in **Safari** öffnen.
2. **Teilen → Zum Home-Bildschirm**. Danach die App über das neue Symbol öffnen. Nur so funktionieren Mitteilungen (ab iPadOS 16.4).
3. In der App auf **Einrichtung** tippen.
4. Den Schlüssel aus dem Adapter einfügen und speichern (z. B. per AirDrop oder Notiz aufs iPad).
5. **Registrieren** antippen und Mitteilungen erlauben.
6. Den **Geräte-Code** kopieren oder teilen.
7. Im Adapter in die Tabelle „Geräte“ einfügen, einen Namen vergeben, speichern.
8. Im Adapter **„Test-Einsatz an alle iPads senden“** drücken. Auf dem iPad erscheint eine Mitteilung „TEST: Test“.

Beim ersten Öffnen braucht die App einmal Internet, um Karten- und PDF-Bibliothek zu laden. Danach geht alles außer neuen Kartenausschnitten auch offline. Bereits angesehene Kartenausschnitte bleiben gespeichert.

## Bedienung

- **Übersicht:** AAO, Einsatzort mit Navigation (Apple Karten), Alarmtext, Sonderobjekt, Löschwasser, Anfahrt, Hinweise, Gefahrgut. Telefonnummern sind antippbar.
- **Karte:** Im Modus „Verschieben“ bewegt der Finger die Karte, der Apple Pencil zeichnet trotzdem. Mit „Zeichnen“ zeichnet auch der Finger. „Beschriften“ setzt Fahrzeuge aus der AAO oder eigene Texte.
- **Ablauf:**
  - Führungsvorgang mit Uhrzeit, Art, Priorität und „erledigt“.
  - Kräfte aus der AAO mit Knopf „Ankunft“ (erzeugt automatisch einen Eintrag).
  - Automatisches Protokoll, z. B. Alarm und Stichworterhöhung.
- **Arbeitsblatt:** Taktisches Arbeitsblatt Führungsstufe A + B in Abschnitten. Felder aus dem Alarm sind vorausgefüllt, darunter Einsatzort, Stichwort, DTG, Bereitstellungsraum, UN-Nummer und UTM-Koordinaten.
- **Export:** PDF-Bericht mit Lageskizze. Er lässt sich teilen, drucken oder in „Dateien“ speichern. Daneben gibt es die Sicherung als Datei, „abgeschlossen“ markieren und Löschen.

Eine Stichworterhöhung aktualisiert die Alarmdaten. Karte, Ablauf und Arbeitsblatt bleiben erhalten.

### Karte

- Kartenauswahl oben rechts: Straße (OpenStreetMap), Amtlich (basemap.de), Luftbild NRW (Geobasis NRW), Topografisch.
- **Verschieben:** Der Finger bewegt die Karte, der Apple Pencil zeichnet. Beschriftungen mit dem Finger ziehen, antippen zum Ändern oder Löschen.
- **Zeichnen:** Finger und Stift zeichnen.
- **Beschriften:** Text wählen und auf die Karte tippen.
- **Radierer:** Strich oder Beschriftung antippen, dann wird sie gelöscht.
- Offline zeigt die Karte nur Ausschnitte, die vorher schon einmal geladen waren.

### Arbeitsblatt zum Zeichnen

Das Blatt ist urheberrechtlich geschützt (© IdF NRW). Es liegt deshalb nur **verschlüsselt** als `vorlage.enc` im Repository. Ohne Zugangswort ist die Datei nicht lesbar.

**Einmalig auf einem iPad bereitstellen:**
1. Unter **Einrichtung → Vorlage Arbeitsblatt → Von Hand einlesen** die zwei Bilder der Seiten einlesen.
2. **Für alle iPads bereitstellen** öffnen, ein Zugangswort festlegen und `vorlage.enc` erzeugen.
3. Die Datei ins Repository hochladen, ins Hauptverzeichnis.

Das Zugangswort nie im Repository ablegen.

**Auf jedem iPad:**
- Unter **Einrichtung** das Zugangswort eingeben und auf **Freischalten** tippen.

Danach unter **Arbeitsblatt** ganz unten mit dem Apple Pencil schreiben und zeichnen. Beschriebene Seiten erscheinen im PDF-Bericht.

### Mehrere iPads

- Unter **Einrichtung → Rolle** ein iPad als **Führungs-iPad (ELW)** festlegen, alle anderen als **Weiteres iPad**.
- Weitere iPads schicken ihren Stand über **Export → Stand senden (AirDrop)**.
- Auf dem Führungs-iPad unter **Export → Stand eines anderen iPads übernehmen** die Datei wählen.
- Neue Einträge, Kräfte, Kartenelemente, Zeichnungen und leere Felder werden ergänzt. Nichts wird überschrieben.
- Abweichende Angaben erscheinen als Notiz im Führungsvorgang.

## Datenschutz

- Einsatzdaten enthalten personenbezogene Angaben. Sie liegen nur im Speicher der App auf dem iPad.
- Das iPad mit Code oder Face ID sichern.
- Unter Einrichtung lässt sich das automatische Löschen alter Einsätze einstellen.

## Updates der App

- Geänderte Dateien ins Repository hochladen.
- In `sw.js` die Zeile `const VERSION = '…'` hochzählen.
- Die App zeigt danach „Neue Version verfügbar“.
