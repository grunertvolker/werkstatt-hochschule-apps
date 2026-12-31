Peschitta-Onlinefassung – Änderungen und Prüfstand
================================================

Stand: 31.12.2026. Freigegebene Optimierung; dieser Bericht dokumentiert den Prüfstand vor der Bereitstellung.
Basis: `grunertvolker/werkstatt-hochschule-apps`, Commit `cc81364e21dd749b0e69a27c4edc8a9a75603003`.
Der Nutzer hat die Veröffentlichung der vorbereiteten Fassung am 31.12.2026 ausdrücklich freigegeben. Die unten benannten offenen Browser- und Smartphone-Tests sind von dieser Freigabe unabhängig weiterhin offen.

Änderungen
----------

| Bereich | Bisher | Arbeitsfassung |
| --- | --- | --- |
| Download | 8 Pakete nacheinander | Warteschlange mit standardmäßig 2 gleichzeitigen Paketdownloads; 1 oder 3 wählbar |
| Geräte mit wenig RAM / Datensparmodus | Keine Anpassung | Wenn der Browser höchstens 2 GB Gerätespeicher meldet oder Datensparen aktiviert ist, Standard 1 Download |
| Fortschritt | Ein Schritt je abgeschlossenem Paket | Tatsächlich empfangene Bytes, Anteil an 140.950.653 Bytes, MB, Paketzustand, Zahl geprüfter Pakete, mittlere Netzwerkgeschwindigkeit |
| Vollständigkeit | Prüfung nur der Gesamtlänge | Exakte Länge und SHA-256 je frisch geladenem Paket; keine Öffnung bei Fehlern |
| Wiederholter Start | Anwendungscode lädt alle Pakete erneut an; Wiederverwendung hängt vom HTTP-Cache ab | Versionsgebundener Cache; bereits gespeicherte Pakete werden ohne Paket-Netzanfragen verwendet |
| Unterbrechung | Fehlermeldung, gesamter Loader erneut | Anhalten und Fortsetzen; fertige Pakete bleiben, angebrochene Pakete werden vollständig neu geladen |
| Offline | Kein eigener Offline-Mechanismus | Kleines Startprogramm und vollständige Datenpakete werden lokal gespeichert; Service Worker liefert die Studienbibel als fortlaufenden HTML-Bytestrom |
| Arbeitsspeicher im normalen Ladepfad | Gesamter Uint8Array-Puffer plus vollständige decodierte HTML-Zeichenkette vor document.write | Paketweise Verarbeitung, danach Streaming aus CacheStorage; beide zusätzlichen Gesamtkopien entfallen |
| Speichermangel | Unbehandelt | Ungefähre Browser-Speicherschätzung vor dem Laden, Behandlung von Quotenfehlern, ausdrücklich wählbare Öffnung ohne neue Offline-Speicherung |
| Speicherverwaltung | Nicht vorhanden | Dauerhaften Speicherschutz anfragen; Peschitta-Datenpakete löschen; Notizen, Rückmeldungen, Einstellungen und fremde App-Caches bleiben erhalten |
| Geltungsbereich | Einzelner HTML-Loader | Service-Worker-Scope auf den Präfix `peschitta.html` begrenzt; Fetch-Handler bearbeitet nur die konkrete Start-/Studienseite und ihre beiden Startskripte |

Die Paketanzahl und das Datenvolumen der ersten vollständigen Nutzung bleiben gleich. Die wissenschaftliche Anwendung liegt als ein einziges eingebettetes HTML-Dokument vor; ihre Initialisierung steht nach den eingebetteten Datenblöcken. Ein echter Schnellstart mit nur einem Kapitel erfordert einen gesonderten Umbau dieses Datenformats. Paralleles Laden kann Latenz und ungenutzte Verbindungen besser nutzen, erhöht aber keine bereits ausgeschöpfte Leitungsbandbreite. Ein Geschwindigkeitsfaktor wurde hier nicht gemessen.

Dateien
-------

- `peschitta.html`: verständlicher Ladebildschirm, Byte-Fortschritt und Speichersteuerung.
- `peschitta-loader.js`: begrenzte Warteschlange, Stream-Lesen, Paketprüfung, Cache-Wiederaufnahme, Abbruch, Speicherfehler und Kompatibilitätsweg.
- `peschitta-manifest.js`: unveränderte Paketnamen, Größen, Prüfsummen und getrennte Versionen für Programm und wissenschaftliche Daten.
- `peschitta-sw.js`: Offline-Startdateien, eng begrenzter Wirkungsbereich und geordneter HTML-Ausgabestrom.
- `tests/peschitta-runtime.cjs`: 22 automatisierte Laufzeittests ohne Zusatzabhängigkeiten.
- `tests/runtime-results.json`: Ergebnisse des letzten vollständigen erfolgreichen Laufs.
- `tests/peschitta-browser.cjs`: vorbereitete Tests für Chromium einschließlich tatsächlicher Navigation, UI, Offline-Neuladen und mobilem Layout.
- `tests/browser-results.json`: dokumentiert, dass die Browserprüfung nicht ausgeführt werden konnte.
- `peschitta-optimierung.patch`: vollständige Code- und Teständerungen gegenüber der genannten Basis, ohne Datenpakete.

Erhalt der wissenschaftlichen Inhalte
------------------------------------

Alle acht Dateien `peschitta-data-00.bin` bis `peschitta-data-07.bin` sind unverändert. Geprüft wurden jede Paketgröße, jede SHA-256-Prüfsumme und das Fehlen von Git-Änderungen an den Paketen. Ihre Summe beträgt 140.950.653 Bytes: sieben Pakete mit jeweils 18.874.368 Bytes und ein Paket mit 8.830.077 Bytes.

Zusätzlich wurde der vollständige neue HTML-Ausgabestrom aus dem lokalen Test-Cache gelesen und gehasht. Sein SHA-256 stimmt mit der Verkettung der acht Originalpakete überein:

```
0419352b60ba76121d929d72b8d3bf288f9b97307f9a4a4e9764e3eb1b3573bd
```

Texte, Glossierungen, Morphologie, Leseschichten, Unsicherheitsmarkierungen, Entscheidungsbelege, Quellen und Schriften werden dadurch unverändert ausgeliefert. UTF-8-Zeichen an Paketgrenzen bleiben erhalten. Die Anwendung selbst wird weder umgeschrieben noch in einem anderen Ursprung geöffnet; ihr bestehender lokaler Notizspeicher und ihre relativen Links behalten ihren Bezug.

Arbeitsspeicher und Offline-Grenzen
----------------------------------

Der neue Loader legt im Standardpfad pro Downloadarbeiter höchstens einen expliziten Paketpuffer von 18 MiB an, bei zwei Arbeitern also gleichzeitig bis zu 36 MiB solcher Puffer. Der Laufzeittest hat als größte explizite Uint8Array-Allokation 18.874.368 Bytes beobachtet. Das ist keine Messung und keine Obergrenze des gesamten RAM-Verbrauchs: Netzwerk, Prüfsummenberechnung, Cache-Schreiben, Garbage Collection, HTML-Parser, DOM und die wissenschaftliche Anwendung benötigen zusätzlich Speicher.

Die ursprüngliche Anwendung enthält 4.519 Script-Elemente, davon 4.511 eingebettete komprimierte Datenblöcke. Der Browser muss diese Struktur weiterhin einlesen. Gerade auf älteren Smartphones bleibt deshalb ein echter Gerätetest erforderlich. Eine Garantie gegen das Schließen des Tabs wegen Speicherdrucks wäre unbelegt.

Die Gerätespeicherangabe ist ein optionaler grober Browserhinweis. Die angezeigte Speicherquote betrifft den Plattenspeicher des Website-Ursprungs, nicht freien RAM. CacheStorage benötigt rund 141 MB zuzüglich Verwaltungsdaten. Pakete werden mit `cache: no-store` angefordert, um für neu geladene Daten eine zusätzliche HTTP-Cache-Kopie zu vermeiden.

Der normale Offline-Pfad setzt HTTPS beziehungsweise den üblichen lokalen Entwicklungsursprung, Service Worker, CacheStorage und WebCrypto voraus. Bei gesperrtem Offline-Speicher gibt es den ausdrücklich wählbaren Kompatibilitätsweg: Er prüft dieselben Daten, erzeugt aber weiterhin eine vollständige HTML-Zeichenkette und benötigt mehr RAM. Ohne WebCrypto wird bereits vor dem Paketdownload abgebrochen.

Der Browser darf ungeschützte Website-Daten entfernen. Speicherschutz wird nur nach Betätigung des entsprechenden Knopfs angefragt und kann abgelehnt werden. Bei fehlenden Offline-Paketen führt der Service Worker zur Nachladeansicht. Eine erfolgreiche Neuprüfung wird bei jedem frischen Download durchgeführt; vorhandene Cacheeinträge werden anhand ihres geprüften Versionsmarkers und ihrer Länge erkannt. Alte Datenrevisionen werden erst auf ausdrückliche Löschaktion entfernt, damit offene Tabs weiterarbeiten können. Die kleinen Startdateien bleiben beim Löschen der Datenpakete erhalten.

Prüfungen
---------

22 von 22 Laufzeittests bestanden. Verwendet wurden Node.js mit echten Fetch-, Streams-, Blob- und WebCrypto-Implementierungen sowie ein dateibasierter Testcache. DOM, CacheStorage-Schnittstelle und Service-Worker-Lebenszyklus wurden simuliert. Der vollständige Datenpfad wurde mit den echten acht Paketen geprüft; weitere Fehlerfälle verwenden kleine, gezielt veränderte Testpakete.

| Testgruppe | Ergebnis |
| --- | --- |
| Alle Paketgrößen und Prüfsummen, 140.950.653 Bytes, keine Änderungen der Git-Datenblöcke | Bestanden |
| Zwei gleichzeitige Downloads, Bytefortschritt, vollständiger geprüfter Cache | Bestanden |
| Vollständiger geordneter HTML-Ausgabestrom stimmt bytegenau mit Original überein | Bestanden, als Teil des vollständigen Datenpfads |
| Wiederverwendung ohne Paket-Netzverkehr, Offline-Startdateien und Trennung anderer Seiten | Bestanden, als Teil des vollständigen Datenpfads |
| Installation lädt nur drei kleine Startdateien | Bestanden |
| HTTP 503, verkürztes Paket, überlanges Paket, verfälschter Inhalt; Wiederaufnahme fertiger Pakete | Vier Tests bestanden |
| Abbruch beendet Arbeiter vor neuem Versuch | Bestanden |
| Unzureichende geschätzte Quote und tatsächlicher Quotenfehler beim Schreiben | Zwei Tests bestanden |
| Nicht verfügbare Service-Worker-Einrichtung | Bestanden |
| Kompatibilitätsweg erhält UTF-8 und Datenreihenfolge ohne neue Offline-Pakete | Bestanden |
| Reduzierter Speicherhinweis wählt einen Download; Option drei hält ihr Limit ein | Zwei Tests bestanden |
| Fehlendes Offline-Paket führt zur Nachladeansicht; nur dieses Paket wird nachgeladen | Bestanden |
| Löschen erhält Notizen, Startdateien und fremde Caches | Bestanden |
| Normaler Einstieg öffnet automatisch und erhält den Linkfragment-Verweis | Bestanden |
| Ersatz-Worker muss aktiv sein; fehlgeschlagener Ersatz stoppt vor Paketdownload | Zwei Tests bestanden |
| Alte Datenrevisionen und ungeprüfte Einträge werden nicht übernommen | Bestanden |
| Fehlendes WebCrypto stoppt vor Paketdownload | Bestanden |
| Abgelehnter Speicherschutz erzeugt kein falsches Erfolgsversprechen | Bestanden |

Zusätzlich bestanden: JavaScript-Syntaxprüfungen der drei Produktionsskripte und der Browser-Tests sowie `git diff --check`.

Noch offen
----------

Der lokale Chromium-Starter verweist auf eine fehlende Browserdatei. Das offizielle Nachladen über Playwright wurde mit HTTP 403 durch die Ausführungsumgebung blockiert. Der Cloud-Browser erreicht den lokalen Workspace-Testserver nicht. Es wurde deshalb kein erfolgreicher echter Browserlauf erzielt.

Nicht empirisch bestätigt sind insbesondere der Service-Worker-Lebenszyklus in einem realen Browser, vollständiges Offline-Neuladen nach Browserneustart, mobile Darstellung und Bedienung, Speicherverbrauch und Stabilität auf einem echten Smartphone, reale Ladezeit sowie Safari-/Firefox-Verhalten. Die vorbereitete Browser-Suite richtet sich zunächst an Chromium; zusätzliche Firefox-/WebKit-Läufe und ein echter iPhone-/Android-Test stehen aus. Die wissenschaftliche UI wurde hier nicht als interaktiver Browsertest ausgeführt.

Die Laufzeiten in der JSON-Datei sind Testausführungszeiten in dieser Node-Umgebung, keine Messwerte für die Ladezeit der Website.

Nachvollziehen
--------------

Im Repository:

```
node tests/peschitta-runtime.cjs
node --check peschitta-loader.js
node --check peschitta-manifest.js
node --check peschitta-sw.js
git diff --check
```

Für die vorbereitete Browser-Suite werden Playwright und eine funktionsfähige Chromium-Installation benötigt. Sie startet ihren eigenen lokalen HTTP-Testserver:

```
node tests/peschitta-browser.cjs
```

Bei vorhandener abweichender Installation lässt sich deren Pfad mit `CHROMIUM_PATH` angeben. Für diese Bereitstellung wurden der aktuelle Zielbranch und die ausdrückliche Freigabe geprüft. Die offenen Browser-/Gerätetests bleiben zu beachten. Die vier Produktionsdateien gehören gemeinsam in eine Veröffentlichung; die acht wissenschaftlichen Pakete werden dabei beibehalten.

Technische Referenzen: [Service Workers, W3C](https://w3c.github.io/ServiceWorker/) und [Storage Standard, WHATWG](https://storage.spec.whatwg.org/).
