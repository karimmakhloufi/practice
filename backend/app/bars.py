"""Regroupement des temps en mesures, selon la signature du morceau (temps par mesure).

L'analyse (worker) trouve les temps et des indices de temps forts. C'est ici, côté API, que les
temps sont regroupés en mesures : la signature peut changer après l'analyse sans la relancer.
Même calcul que fillBars et barStarts côté navigateur (frontend/src/beats.ts).
"""

DEFAULT_BEATS_PER_BAR = 4
MIN_BEATS_PER_BAR = 2
MAX_BEATS_PER_BAR = 12


def fill_bars(starts: list[int], count: int, beats_per_bar: int) -> list[int]:
    """Temps forts tous les `beats_per_bar` temps, en partant de chaque début de section.

    Une section va de son début au début de la suivante ; la première s'étend aussi vers
    l'arrière jusqu'au premier temps. Jamais deux temps forts consécutifs : une mesure d'un seul
    temps avant une nouvelle section est rattachée à la précédente (qui compte alors un temps de plus).
    """
    downbeats: list[int] = []
    for n, start in enumerate(starts):
        # Le dernier temps fort d'une section tombe au moins 2 temps avant la suivante.
        end = starts[n + 1] - 1 if n + 1 < len(starts) else count
        first = start % beats_per_bar if n == 0 else start
        downbeats.extend(range(first, end, beats_per_bar))
    return downbeats


def starts_from_hints(hints: list[int], beats_per_bar: int) -> list[int]:
    """Débuts des sections de mesures régulières, d'après les temps forts détectés (`hints`).

    La position des temps forts dans la suite des temps change parfois en cours de morceau
    (mesure plus courte, temps ajouté ou sauté par la détection). Un changement n'est retenu
    que si le temps fort suivant le confirme : un temps fort isolé à côté est ignoré.
    """
    if not hints:
        return [0]
    phases = [index % beats_per_bar for index in hints]
    starts: list[int] = []
    phase = None
    for n, index in enumerate(hints):
        if phases[n] == phase:
            continue
        if n + 1 == len(hints) or phases[n + 1] == phases[n]:
            starts.append(index)
            phase = phases[n]
    return starts or [hints[0]]


def group_bars(hints: list[int], count: int, beats_per_bar: int) -> list[int]:
    """Temps forts de la grille détectée, pour `count` temps et cette signature."""
    return fill_bars(starts_from_hints(hints, beats_per_bar), count, beats_per_bar)


def regroup(downbeats: list[int], count: int, old: int, new: int) -> list[int]:
    """Change la signature d'une grille : chaque section garde son premier temps fort."""
    starts = [d for n, d in enumerate(downbeats) if n == 0 or downbeats[n - 1] != d - old]
    return fill_bars(starts or [0], count, new)
