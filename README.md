# SankeyChart

Biblioteka w czystym JavaScripcie do rysowania w SVG przepływów między węzłami skierowanego grafu. Ten sam plik obsługuje wiele topologii i wiele niezależnych wykresów na jednej stronie. Przykład działa lokalnie po rozpakowaniu archiwum i otwarciu `przyklady.html` w aktualnej przeglądarce. Można w nim przełączać gotowe sieci albo wkleić własną definicję JSON.

![Diagram Sankeya dla topologii „Analiza dokumentów”](./image.png)

## Pierwszy wykres

Skopiuj `sankey.js` obok swojej strony. Kod inicjalizujący umieść po elemencie, w którym ma powstać wykres.

```html
<div id="diagram"></div>
<script src="./sankey.js"></script>
<script>
  const chart = new SankeyChart(document.getElementById("diagram"));
  chart.setTopology({
    nodes: [
      { id: "EXT", label: "Ekstrakcja" },
      { id: "VAL", label: "Walidacja" },
      { id: "END", label: "Zakończenie" }
    ],
    links: [
      { source: "EXT", target: "VAL" },
      { source: "VAL", target: "END" },
      { source: "VAL", target: "EXT" }
    ]
  });

  // Wywołuj przy każdym rzeczywistym przekazaniu zadania.
  chart.addFlow("EXT", "VAL");
</script>
```

## Definicja topologii

| Pole | Znaczenie |
| --- | --- |
| `nodes[].id` | Unikatowy, niepusty identyfikator tekstowy. |
| `nodes[].label` | Opcjonalna etykieta. Domyślnie wykres wyświetla identyfikator. |
| `nodes[].role`, `nodes[].color` | Opcjonalna rola i kolor CSS węzła. Można też przekazać paletę ról do konstruktora, np. `{colors: {validation: "#7b5798"}}`. |
| `nodes[].rank` | Opcjonalny numer kolumny, liczony od zera. Pozwala zaznaczyć kolejność etapów procesu. |
| `nodes[].x`, `nodes[].y` | Opcjonalna para współrzędnych środka węzła w jednostkach SVG. Przy ręcznym rozmieszczeniu zostaw miejsce na etykiety i pętle. Układ może przesunąć wszystkie węzły o ten sam wektor, aby zmieścić skrajne pasma w obszarze SVG. |
| `links[].source`, `links[].target` | Identyfikatory węzła początkowego i końcowego. Para jest skierowana i może wystąpić tylko raz. Przeciwny kierunek definiuje się osobno. Dozwolona jest pętla do tego samego węzła. |
| `links[].count` | Początkowa liczba przekazań, domyślnie zero. Liczniki i ich suma muszą mieścić się w zakresie dokładnych, nieujemnych liczb całkowitych JavaScriptu. |

W konstruktorze można podać `width` i `height` jako minimalne wymiary układu oraz `title` jako nazwę wykresu dla czytników ekranu. Obszar SVG skaluje się do szerokości kontenera. Przy rozbudowanych sieciach można umieścić szerszy kontener w przewijanym poziomo rodzicu.

## Zdarzenia i migawki

| Wywołanie | Działanie |
| --- | --- |
| `chart.setTopology(topology)` | Ustawia nową sieć w tej samej instancji. Wyznacza rozmieszczenie i przyjmuje początkowe liczniki z definicji. |
| `chart.addFlow(source, target, amount = 1)` | Dodaje przekazania na istniejącym połączeniu i wyróżnia ostatnio użytą trasę. |
| `chart.setCounts(counts)` | Zastępuje liczniki pełną migawką. Pominięte połączenia otrzymują zero. Można bezpiecznie powtórzyć tę samą migawkę. |
| `chart.getCounts()` | Zwraca kopię aktualnych liczników jako tablicę `{source, target, count}`. |
| `chart.destroy()` | Anuluje oczekujące odświeżenie i usuwa SVG należące do tej instancji. |

`setCounts` przyjmuje tablicę rekordów albo obiekt klucz–licznik zgodny z `routing_counts` w symulatorze. Dwa poniższe wywołania dają ten sam wynik.

```js
chart.setCounts([
  {source: "EXT", target: "VAL", count: 12},
  {source: "VAL", target: "EXT", count: 2}
]);

chart.setCounts({"EXT->VAL": 12, "VAL->EXT": 2});
```

Przy nazwach węzłów zawierających separator `->` używaj tablicy, jeśli zapis tekstowy trasy byłby niejednoznaczny. Błędna migawka, np. z ujemnym licznikiem albo brakującym węzłem, zgłasza wyjątek i zachowuje poprzednie wartości.

## Podłączenie do symulatora

Jeśli symulator wysyła zdarzenie dla każdego przekazania, przekaż jego pola do `chart.addFlow(event.src, event.dst)`. Jeśli wysyła aktualne sumy, przekaż je do `chart.setCounts(frame.routing_counts)`. Liczniki aktualizują się natychmiast. Gdy w jednej klatce przeglądarki pojawi się wiele zdarzeń, biblioteka rysuje ich wspólny wynik. Kolejność dostarczania zdarzeń i obsługa powtórzeń należą do źródła danych.

Przy stałej topologii położenia węzłów pozostają stabilne. Szerokości pasm są proporcjonalne do liczników w danej klatce. Wspólna skala może zmaleć, żeby pasma nadal mieściły się w wykresie. Przerywane linie pokazują dozwolone połączenia o zerowym przepływie. Brązowy kolor oznacza trasę powrotną w układzie rysunku, a grot określa kierunek przekazania. Widok ostatnich N zdarzeń można uzyskać, agregując to okno po stronie symulatora lub aplikacji i przekazując wynik do `setCounts`.

Rozmieszczenie automatyczne jest schematyczne. Przy wielu przecinających się trasach ustaw `rank` dla kolejnych etapów lub podaj współrzędne najważniejszych węzłów. Zmiana identyfikatorów, węzłów lub listy dozwolonych połączeń wymaga ponownego `setTopology` z pełną definicją. Do zachowania dotychczasowych liczników przy takiej zmianie przenieś właściwe wartości z `getCounts()` do `links[].count`.
