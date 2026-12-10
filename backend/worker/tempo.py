"""Détection du tempo (BPM) et de la position des temps."""

import math
from pathlib import Path

import numpy as np

# Une attaque est rattachée à un temps de la grille si elle en est à moins de 15 % d'un temps :
# les contretemps (à mi-chemin entre deux temps) sont ainsi écartés.
TOLERANCE = 0.15
REFINE_PASSES = 4
MIN_ONSETS = 8


def _circular_phase(times: np.ndarray, period: float) -> float:
    """Position moyenne des temps dans la période (moyenne circulaire), entre 0 et la période."""
    angles = 2 * np.pi * (times % period) / period
    mean_angle = math.atan2(float(np.sin(angles).mean()), float(np.cos(angles).mean()))
    return (mean_angle / (2 * np.pi) * period) % period


def _fit_grid(times: np.ndarray, period: float, phase: float) -> tuple[float, float]:
    """Ajuste la grille phase + k × période sur les attaques proches de la grille."""
    for _ in range(REFINE_PASSES):
        k = np.round((times - phase) / period)
        residual = times - (phase + k * period)
        near = np.abs(residual) < TOLERANCE * period
        if near.sum() < MIN_ONSETS or np.unique(k[near]).size < 2:
            break
        slope, intercept = np.polyfit(k[near], times[near], 1)
        if not 0.9 * period < slope < 1.1 * period:
            break
        period, phase = float(slope), float(intercept)
    return period, phase % period


def detect_tempo(path: Path) -> tuple[float, float]:
    """Renvoie (bpm, beat_offset).

    Les temps tombent à beat_offset + k × 60 / bpm (beat_offset est entre 0 et la durée d'un temps).
    """
    import librosa  # import local : librosa est lent à charger et n'est utile qu'ici

    y, sr = librosa.load(path, sr=22050, mono=True)
    onset_env = librosa.onset.onset_strength(y=y, sr=sr)

    # 1. Estimation grossière du tempo et des temps par librosa.
    tempo, beats = librosa.beat.beat_track(onset_envelope=onset_env, sr=sr, units="time")
    bpm = float(np.atleast_1d(tempo)[0])
    if not math.isfinite(bpm) or bpm <= 0:
        raise ValueError("Aucun tempo détecté")
    period = 60.0 / bpm
    beats = np.asarray(beats, dtype=float)
    phase = _circular_phase(beats, period) if beats.size else 0.0

    # 2. Affinage sur les attaques réelles du signal.
    onsets = librosa.onset.onset_detect(onset_envelope=onset_env, sr=sr, units="time")
    period, phase = _fit_grid(np.asarray(onsets, dtype=float), period, phase)

    return round(60.0 / period, 1), round(phase, 3)
