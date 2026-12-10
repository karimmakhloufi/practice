"""Sections du morceau qui suivent la grille des temps.

Même calcul que followGrid côté navigateur (frontend/src/sectionList.ts).
"""

from bisect import bisect_left

# Une section à moins de 2 ms d'un temps est posée dessus (les débuts sont arrondis à la ms).
ON_BEAT_S = 0.002


def _nearest(beats: list[float], time: float) -> int:
    i = bisect_left(beats, time)
    if i == 0:
        return 0
    if i == len(beats):
        return i - 1
    return i - 1 if time - beats[i - 1] <= beats[i] - time else i


def follow_beats(sections: list[dict], old: list[float], new: list[float]) -> list[dict]:
    """Sections après un changement de grille : une section posée sur un temps le suit.

    Même nombre de temps : le même temps ; sinon, le temps le plus proche de la nouvelle grille.
    Une section qui n'est pas sur un temps ne bouge pas.
    """
    if not sections or not old or not new:
        return sections
    moved = []
    for section in sections:
        start = section["start"]
        i = _nearest(old, start)
        if abs(old[i] - start) <= ON_BEAT_S:
            start = new[i] if len(old) == len(new) else new[_nearest(new, start)]
        moved.append({**section, "start": max(0.0, start)})
    return sorted(moved, key=lambda section: section["start"])
