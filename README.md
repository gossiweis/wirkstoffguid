# Diashow Studio – Bilder + MP3 zu einem professionellen Video

Ein Videoschnittprogramm, das komplett im Browser läuft. Keine Installation, kein Server –
deine Bilder und deine Musik verlassen nie deinen Computer.

## Starten

- **PC:** `index.html` im Browser öffnen (empfohlen: aktuelles **Chrome** oder **Edge**, ebenfalls möglich: Firefox).
- **Handy:** Die App muss über eine Webadresse (https) erreichbar sein, z. B. über GitHub Pages.
  Dann die Seite im Handy-Browser öffnen und **„Zum Home-Bildschirm“** wählen –
  sie verhält sich danach wie eine App (eigenes Icon, Vollbild, funktioniert auch offline).
  Empfohlen: iPhone/iPad mit Safari (iOS 16.4+), Android mit Chrome.

## Handyversion

- Bedienleiste unten: **Bilder**, **Musik**, **Vorschau**, **Stil**, **Video** (Export)
- Bilder direkt aus der Galerie auswählen (Mehrfachauswahl, 100+ Bilder)
- Reihenfolge mit ◀ ▶ auf jedem Bild ändern
- Bildschirm bleibt während des Exports automatisch an
- **In Galerie speichern:**
  - *iPhone/iPad:* „In Galerie / Fotos speichern“ → im Menü **„Video sichern“** → Video ist in der Fotos-App
  - *Android:* „Herunterladen“ → Video erscheint in der Galerie / Google Fotos (Ordner „Download“),
    oder „In Galerie / Fotos speichern“ → Google Fotos / Galerie wählen

## So funktioniert's

1. **Bilder hinzufügen** – beliebig viele (100, 200, 500 …), per Klick oder Drag & Drop.
   Die Bilder werden automatisch nach Dateinamen sortiert.
2. **MP3 wählen** – das Video wird automatisch auf die Länge der Musik angepasst
   (jedes Bild bekommt gleich viel Zeit). Alternativ: feste Dauer pro Bild.
3. **Reihenfolge anpassen** – Bilder per Drag & Drop verschieben, sortieren nach Name/Datum,
   umkehren, mischen oder einzeln entfernen.
4. **Look einstellen** – Übergänge, Ken-Burns-Bewegung, Farblook, Titel und Abspann.
5. **Vorschau** abspielen (Leertaste) und dann **„Video exportieren“** klicken.
6. Fertiges Video herunterladen (MP4 bzw. WebM).

## Funktionen

- **Videoformat automatisch passend zu den Bildern** (16:9, 4:3, 1:1, 3:4 oder 9:16 – je nachdem,
  wobei am wenigsten Fläche verloren geht). Manuell auch: 720p, 1080p, 1440p, 4K, 9:16, 1:1, 4:5, 4:3, 3:4
- **Jedes Bild ist immer vollständig sichtbar** – nichts wird abgeschnitten; freie Fläche füllt ein
  unscharfer Hintergrund aus demselben Bild. (Optional: „Bildschirm füllen“, schneidet Ränder ab.)
- 25 / 30 / 60 fps, drei Qualitätsstufen (Bitrate)
- Übergänge: Überblendung, über Schwarz/Weiß, Schieben, Zoom, Wischen, Kreis, zufällig gemischt
- Ken-Burns-Effekt (sanfter Zoom & Schwenk, für jedes Bild anders – bleibt innerhalb des Bildes)
- Farblooks: Kino (Teal & Orange), Warm, Kühl, Vintage, Schwarz-Weiß
- Vignette, Kino-Balken, Ab-/Aufblende aus Schwarz
- Animierter Titel, Untertitel und Abspann mit Schriftwahl
- Musik mit einstellbarem Ein- und Ausblenden, Wellenform mit Schnittmarken
- Speicherschonend: Nur die gerade benötigten Bilder werden in voller Auflösung geladen –
  dadurch funktionieren auch Hunderte große Handyfotos.

## Hinweise

- Der Export erzeugt eine **Standard-MP4 (H.264 + AAC)** mit dem Dateiaufbau von Kamera-Videos – dieses Format
  nimmt die iPhone-Fotos-App („Video sichern“) an. Er läuft meist schneller als das Video lang ist.
  Browser ohne WebCodecs nutzen einen Ersatzweg in Echtzeit (dann Tab im Vordergrund lassen bzw.
  auf dem Handy Bildschirm nicht sperren).
- **iPhone – Video in die Fotos-App:** In der Claude-App „Video speichern“ → „Video sichern“.
  In Safari landet die Datei in der Dateien-App (Downloads): dort öffnen → Teilen ⬆ → „Video sichern“.
- HEIC-Fotos (iPhone) werden von den meisten Browsern nicht gelesen – vorher in JPG umwandeln
  oder am iPhone „Kamera → Formate → Maximale Kompatibilität“ einstellen.

## Drittanbieter

- [mp4-muxer](https://github.com/Vanilagy/mp4-muxer) 5.2.1 (MIT-Lizenz, siehe `vendor/mp4-muxer.LICENSE`)
