"""Détection des temps et des temps forts d'un morceau, avec beat_this.

Le tempo d'un morceau joué sans clic varie (Dammit de blink-182 passe de 207 à 231 BPM) :
on garde donc la position de chaque temps, et non un tempo unique plus une position de départ.
"""

from pathlib import Path

import numpy as np

SAMPLE_RATE = 22050
# Silence de début : ce qui reste à plus de 40 dB sous le niveau maximal du morceau.
SILENCE_DB = 40
# Un temps détecté avant le début du son n'en est pas un, à cette fraction de temps près.
TOLERANCE = 0.15
# Deux temps plus proches que cette fraction du temps local : l'un des deux est en trop.
SHORT_GAP = 0.6
# Intervalle de plus de cette fraction du temps local : il manque au moins un temps.
LONG_GAP = 1.5
# Intervalles de part et d'autre pris en compte pour la durée locale d'un temps.
LOCAL_WINDOW = 8

_model = None


def _beat_tracker():
    """Modèle beat_this, chargé une seule fois par processus (téléchargé au premier appel)."""
    global _model
    if _model is None:
        from beat_this.inference import Audio2Beats

        _model = Audio2Beats(checkpoint_path="final0", device="cpu")
    return _model


def _local_periods(beats: np.ndarray) -> np.ndarray:
    """Durée locale d'un temps autour de chaque intervalle : médiane des intervalles voisins."""
    gaps = np.diff(beats)
    return np.array(
        [np.median(gaps[max(0, i - LOCAL_WINDOW) : i + LOCAL_WINDOW + 1]) for i in range(gaps.size)]
    )


def drop_extra_beats(beats: np.ndarray) -> np.ndarray:
    """Retire les temps en trop : beat_this en place parfois un sur une croche (ex. Dammit,
    1.72 / 1.86 / 1.98 s pour un temps de 0,28 s), ce qui donne une mesure d'un temps de trop.

    Deux temps plus proches que SHORT_GAP temps local : on retire celui des deux dont l'absence
    laisse l'intervalle le plus proche d'un temps.
    """
    beats = beats.copy()
    while beats.size > 2:
        periods = _local_periods(beats)
        gaps = np.diff(beats)
        short = np.flatnonzero(gaps < SHORT_GAP * periods)
        if short.size == 0:
            return beats
        j = int(short[0])
        period = periods[j]
        # Retirer beats[j] (intervalle beats[j-1]..beats[j+1]) ou beats[j+1] (beats[j]..beats[j+2]).
        cost_first = abs(beats[j + 1] - beats[j - 1] - period) if j > 0 else 0.0
        cost_second = abs(beats[j + 2] - beats[j] - period) if j + 2 < beats.size else 0.0
        beats = np.delete(beats, j if cost_first <= cost_second else j + 1)
    return beats


def fill_missing_beats(beats: np.ndarray) -> np.ndarray:
    """Comble les temps manquants : beat_this en saute parfois dans un passage plus calme (ex.
    Dammit vers 1:36), ce qui donne une mesure d'un temps de moins.

    Un intervalle de plus de LONG_GAP temps local reçoit des temps répartis régulièrement, autant
    qu'il en contient au tempo local.
    """
    periods = _local_periods(beats)
    gaps = np.diff(beats)
    filled = [beats[:1]]
    for j, gap in enumerate(gaps):
        count = round(gap / periods[j]) if gap > LONG_GAP * periods[j] else 1
        filled.append(beats[j] + gap * np.arange(1, count + 1) / count)
    return np.concatenate(filled)


def _downbeat_hints(beats: np.ndarray, downbeats: np.ndarray) -> list[int]:
    """Index des temps les plus proches des temps forts détectés, croissants et sans doublon."""
    if downbeats.size == 0:
        return []
    nearest = np.abs(beats[None, :] - downbeats[:, None]).argmin(axis=1)
    return [int(i) for i in np.unique(nearest)]


def detect_beats(path: Path) -> tuple[list[float], list[int]]:
    """Renvoie (temps, indices de temps forts).

    temps : position (s) de chaque temps, croissante, à partir du début de la musique.
    indices de temps forts : index dans temps des temps forts trouvés par beat_this. L'API les
    regroupe en mesures selon la signature du morceau (app.bars), qui peut changer ensuite.
    """
    import librosa  # imports locaux : lents à charger, utiles seulement ici

    y, sr = librosa.load(path, sr=SAMPLE_RATE, mono=True)
    beats, downbeats = _beat_tracker()(y, sr)
    beats = np.asarray(beats, dtype=float)
    downbeats = np.asarray(downbeats, dtype=float)
    if beats.size < 2:
        raise ValueError("Aucun temps détecté")

    # beat_this place parfois des temps dans le silence de début : on les retire.
    _, (start, _) = librosa.effects.trim(y, top_db=SILENCE_DB)
    period = float(np.median(np.diff(beats)))
    beats = beats[beats >= start / sr - TOLERANCE * period]
    beats = fill_missing_beats(drop_extra_beats(beats))
    if beats.size < 2:
        raise ValueError("Aucun temps détecté")

    return [round(float(b), 3) for b in beats], _downbeat_hints(beats, downbeats)


def mean_bpm(beats: list[float]) -> float:
    """Tempo moyen sur tout le morceau."""
    return round(60 * (len(beats) - 1) / (beats[-1] - beats[0]), 1)
