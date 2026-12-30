# Partien

Alle deine Partien in einer Liste. Ist sie noch leer, fang mit
[Bibliothek › Importieren](library.md#import) an.

## Die Liste filtern { #filter-the-list }

![Die Filter über der Liste, gesetzt sind Farbe und Ergebnis](../assets/shots/games-filters.webp)

1. Die Filter. Du kannst mehrere zugleich setzen.
2. Zurücksetzen, eine [Sammlung](collections.md#make-a-collection) daraus machen oder
   [speichern](#save-a-filter).
3. [Suchen](#search-the-table).

**Meine** zeigt deine eigenen Partien, **Fremde** alle anderen, zum Beispiel
[Musterpartien](explorer.md#open-a-model-game); die zählen in keiner Statistik. Bei zwei Filtern kommt es
auf die Schreibweise an:

- **Eröffnung** nimmt einen ECO-Code oder dessen Anfang: `B1` findet jede Caro-Kann-Partie, B10 bis B19.
- **Bedenkzeit** nimmt eine genaue Uhr in Sekunden, so geschrieben wie auf der jeweiligen Seite. Zehn
  Minuten ohne Inkrement heißen auf Lichess `600+0` und auf Chess.com `600`.

Wählst du eine [Sammlung](collections.md), springt die Liste auf **Alle**, damit du jede Partie darin
siehst.

## In der Tabelle suchen { #search-the-table }

Das Suchfeld (`/`) findet Spielernamen, Eröffnungen und ECO-Codes. Eine Stellung suchst du im
[Explorer](explorer.md).

## Einen Filter speichern { #save-a-filter }

**Filter speichern …** legt den aktuellen Filter in der Seitenleiste unter **Partien** ab. Er zeigt immer
die Partien, die gerade passen. Soll eine Auswahl so bleiben, wie du sie zusammengestellt hast, nimm eine
[Sammlung](collections.md). Zum Umbenennen entfernst du den Filter und speicherst ihn neu.

## Spalten auswählen und anordnen { #choose-and-arrange-the-columns }

Unter **Spalten** blendest du sie ein und aus und änderst die Reihenfolge. Das wird mit deiner
Bibliothek gespeichert und gilt deshalb an jedem Computer.

## Sortieren und blättern { #sort-and-page }

Ein Klick auf eine Spaltenüberschrift sortiert die ganze Liste, nicht nur die sichtbare Seite.
**Verlust** ist die größte Gewinnchance, die du mit einem einzigen Zug verschenkt hast; danach sortiert,
stehen deine teuersten Fehler oben. Über **Notizen** findest du die Partien, zu denen du etwas
geschrieben hast.

## Die Liste ohne Engine lesen { #read-the-list-without-the-engine }

**Engine ausblenden** (`⇧E`) nimmt **Verlust** und **Symbole** aus der Tabelle. Steht dort ein Auge, ist nur
diese eine Partie [mit ausgeblendeter Engine angekommen](settings.md#hide-the-engine-on-new-games). Öffne
sie oder hak mehrere an und klick auf **Engine zeigen**.

## Mehrere Partien auf einmal bearbeiten { #act-on-several-games-at-once }

![Zwei angehakte Partien und die Befehle unter der Tabelle](../assets/shots/games-selection.webp)

Hak die Partien an, dann erscheinen die Befehle unter der Tabelle:

1. **Hinzufügen zu** legt sie in eine [Sammlung](collections.md#add-games-by-hand) oder nimmt sie heraus.
2. **Analyse einreihen** gibt ihnen [dieselbe Analyse wie beim Import](analysis.md#which-pass-does-a-game-get).
   Genauer geht es in der einzelnen Partie mit [Analysieren …](game.md#ask-for-a-deeper-look)
3. **Löschen …** [entfernt sie](#delete-games).

In einem schmalen Fenster machen die Schaltflächen zum Blättern diesen Befehlen Platz. Hebst du die
Auswahl mit × auf, sind sie wieder da.

## Partien löschen { #delete-games }

Mit einer Partie verschwinden ihre Analyse, ihre angehefteten Varianten und alle Notizen, die du in ihr
geschrieben hast. Rückgängig machen lässt sich das nicht. Die nächste Synchronisierung holt sie nicht
zurück, es sei denn, du erlaubst es unter [Bibliothek › Verwalten](library.md#manage).

## Eine gefilterte Liste teilen { #share-a-filtered-list }

Filter, Sortierung und Seite stehen in der Adresse, du kannst dir also jede Liste als Lesezeichen
speichern. Der Link öffnet sich nur für jemanden, der sich bei deinem Blunderbase anmelden kann.
