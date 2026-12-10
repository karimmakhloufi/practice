"""Pré-identification des sections d'un morceau (intro, couplets, refrains…), avec librosa.

Tout se fait mesure par mesure, sur la grille des temps du morceau :

1. Chant (piste « vocals » séparée, si elle existe) : une entrée du chant ouvre une section, un
   silence d'au moins MIN_BARS mesures ouvre un passage instrumental. Ce sont les repères les
   plus sûrs.
2. Répétitions : segmentation spectrale de la matrice de répétition (McFee et Ellis, 2014),
   calculée temps par temps sur l'harmonie (chroma) et le timbre (MFCC). Les passages qui se
   répètent reçoivent la même étiquette ; un changement d'étiquette ouvre une section (passage du
   couplet au refrain sans pause du chant, par exemple).
3. Les sections trop courtes rejoignent leur voisine.
4. Noms d'après le chant, les répétitions et le volume. C'est une proposition, à corriger.
"""

from itertools import pairwise
from pathlib import Path

import numpy as np

SAMPLE_RATE = 22050
HOP = 512
# Nombre de familles de passages (couplet, refrain, intro…) cherchées.
CLUSTERS = 5
# Section la plus courte, en mesures.
MIN_BARS = 4
# Une mesure est chantée si la piste vocale y dépasse ce niveau, relatif à ses passages forts.
VOCAL_RATIO = 0.2
# Un silence du chant plus court que ça (en mesures) n'est qu'une respiration.
VOCAL_GAP_BARS = 1
# Sans piste vocale : intro ou outro pas plus longue que ça, en mesures.
EDGE_MAX_BARS = 8


def _beat_values(values: np.ndarray, beat_frames: np.ndarray, count: int) -> np.ndarray:
    """Moyenne de `values` (une valeur par trame) sur chaque temps."""
    import librosa

    # sync() donne une colonne avant le premier temps, puis une par temps.
    synced = librosa.util.sync(values[None, :], beat_frames)[0][1 : count + 1]
    return np.pad(synced, (0, count - synced.size), mode="edge")


def _beat_labels(y: np.ndarray, sr: int, beat_frames: np.ndarray, count: int) -> np.ndarray:
    """Famille de chaque temps (segmentation spectrale, d'après l'exemple de librosa)."""
    import librosa
    import scipy
    from sklearn.cluster import KMeans

    cqt = librosa.amplitude_to_db(
        np.abs(librosa.cqt(y=y, sr=sr, hop_length=HOP, bins_per_octave=36, n_bins=7 * 36)),
        ref=np.max,
    )
    cqt_sync = librosa.util.sync(cqt, beat_frames, aggregate=np.median)
    mfcc_sync = librosa.util.sync(librosa.feature.mfcc(y=y, sr=sr, hop_length=HOP), beat_frames)

    # Répétitions : temps semblables ailleurs dans le morceau, renforcées le long des diagonales.
    rec = librosa.segment.recurrence_matrix(cqt_sync, width=3, mode="affinity", sym=True)
    rec = librosa.segment.timelag_filter(scipy.ndimage.median_filter)(rec, size=(1, 7))
    # Continuité : temps voisins au timbre proche.
    path_distance = np.sum(np.diff(mfcc_sync, axis=1) ** 2, axis=0)
    path_sim = np.exp(-path_distance / np.median(path_distance))
    path = np.diag(path_sim, k=1) + np.diag(path_sim, k=-1)

    deg_path = np.sum(path, axis=1)
    deg_rec = np.sum(rec, axis=1)
    mu = deg_path.dot(deg_path + deg_rec) / np.sum((deg_path + deg_rec) ** 2)
    laplacian = scipy.sparse.csgraph.laplacian(mu * rec + (1 - mu) * path, normed=True)
    _, evecs = scipy.linalg.eigh(laplacian)
    evecs = scipy.ndimage.median_filter(evecs, size=(9, 1))
    cnorm = np.cumsum(evecs**2, axis=1) ** 0.5
    features = evecs[:, :CLUSTERS] / (cnorm[:, CLUSTERS - 1 : CLUSTERS] + 1e-9)
    labels = KMeans(n_clusters=CLUSTERS, n_init=10, random_state=0).fit_predict(features)
    labels = labels[1 : count + 1]
    return np.pad(labels, (0, count - labels.size), mode="edge")


def _vocal_bars(vocals: Path, beat_frames: np.ndarray, bounds: list[int]) -> list[bool]:
    """Mesures chantées, sans les respirations (silences de VOCAL_GAP_BARS mesures au plus)."""
    import librosa

    y, _ = librosa.load(vocals, sr=SAMPLE_RATE, mono=True)
    rms = librosa.feature.rms(y=y, hop_length=HOP)[0]
    level = _beat_values(rms, beat_frames, bounds[-1]) / (np.percentile(rms, 95) or 1.0)
    sung = [bool(np.mean(level[a:b]) >= VOCAL_RATIO) for a, b in pairwise(bounds)]
    # Respirations : un silence court entre deux mesures chantées compte comme chanté.
    n = 0
    while n < len(sung):
        if sung[n]:
            n += 1
            continue
        end = n
        while end < len(sung) and not sung[end]:
            end += 1
        if 0 < n and end < len(sung) and end - n <= VOCAL_GAP_BARS:
            sung[n:end] = [True] * (end - n)
        n = end
    return sung


def _vocal_zones(sung: list[bool]) -> list[int]:
    """Zone de chaque mesure : une nouvelle zone à chaque entrée du chant, et à chaque silence
    d'au moins MIN_BARS mesures (passage instrumental). Un silence plus court reste dans la zone
    qui précède (fin de phrase avant la reprise du chant)."""
    zones = []
    zone = 0
    n = 0
    while n < len(sung):
        end = n
        while end < len(sung) and sung[end] == sung[n]:
            end += 1
        if sung[n]:
            if n > 0:
                zone += 1
        elif end - n >= MIN_BARS and n > 0:
            zone += 1
        zones.extend([zone] * (end - n))
        n = end
    return zones


def _runs(bar_labels: list[int], zones: list[int]) -> list[list[int]]:
    """Sections en mesures : [première mesure, nombre de mesures, étiquette, zone]."""
    runs: list[list[int]] = []
    for i, (label, zone) in enumerate(zip(bar_labels, zones, strict=True)):
        if runs and runs[-1][2] == label and runs[-1][3] == zone:
            runs[-1][1] += 1
        else:
            runs.append([i, 1, label, zone])

    # Les sections trop courtes rejoignent une voisine de la même zone de chant (la plus courte),
    # à défaut la précédente : les limites du chant sont les plus sûres.
    while True:
        short = [n for n, run in enumerate(runs) if run[1] < MIN_BARS]
        if not short or len(runs) == 1:
            break
        n = short[0]
        same_zone = [m for m in (n - 1, n + 1) if 0 <= m < len(runs) and runs[m][3] == runs[n][3]]
        if same_zone:
            target = min(same_zone, key=lambda m: runs[m][1])
        else:
            # Zone de chant entière trop courte : elle rejoint la précédente.
            target = n - 1 if n > 0 else n + 1
        run, other = runs[n], runs[target]
        runs[target] = [min(run[0], other[0]), run[1] + other[1], other[2], other[3]]
        del runs[n]
        # Voisines de même étiquette dans la même zone : une seule section.
        merged: list[list[int]] = []
        for r in runs:
            if merged and merged[-1][2] == r[2] and merged[-1][3] == r[3]:
                merged[-1][1] += r[1]
            else:
                merged.append(r)
        runs = merged
    return runs


def _kinds(
    labels: list[int], loudness: list[float], sung: list[bool] | None, bars: list[int]
) -> list[str]:
    """Type de chaque section : Intro, Couplet, Refrain, Bridge, Solo, Outro."""
    count = len(labels)
    kinds: list[str | None] = [None] * count

    if sung is not None:
        # Avant le premier chant : intro ; après le dernier : outro ; entre deux : solo.
        first = next((i for i in range(count) if sung[i]), count)
        last = max((i for i in range(count) if sung[i]), default=-1)
        for i in range(count):
            if not sung[i]:
                kinds[i] = "Intro" if i < first else "Outro" if i > last else "Solo"
    else:
        if count > 1 and bars[0] <= EDGE_MAX_BARS:
            kinds[0] = "Intro"
        if count > 2 and bars[-1] <= EDGE_MAX_BARS:
            kinds[-1] = "Outro"

    # Familles qui se répètent : celle qui revient le plus (la plus forte à égalité) est le
    # refrain, les autres des couplets. Un morceau commence par un couplet : la famille du premier
    # passage chanté n'est pas le refrain, s'il y en a une autre.
    middle = [i for i in range(count) if kinds[i] is None]
    families: dict[int, list[int]] = {}
    for i in middle:
        families.setdefault(labels[i], []).append(i)
    families = {label: idx for label, idx in families.items() if len(idx) > 1}
    if families:
        candidates = [label for label in families if label != labels[middle[0]]] or list(families)
        chorus = max(
            candidates,
            key=lambda label: (
                len(families[label]),
                np.mean([loudness[i] for i in families[label]]),
            ),
        )
        for label, idx in families.items():
            for i in idx:
                kinds[i] = "Refrain" if label == chorus else "Couplet"
    # Passage unique : bridge dans la seconde moitié, couplet sinon.
    for i in middle:
        if kinds[i] is None:
            kinds[i] = "Bridge" if families and i >= count / 2 else "Couplet"
    return [kind or "Couplet" for kind in kinds]


def _names(kinds: list[str]) -> list[str]:
    """Couplet 1, Refrain 1, Couplet 2… ; Intro, Bridge, Solo, Outro numérotés s'ils se répètent."""
    totals = {kind: kinds.count(kind) for kind in set(kinds)}
    seen: dict[str, int] = {}
    names = []
    for kind in kinds:
        seen[kind] = seen.get(kind, 0) + 1
        numbered = kind in ("Couplet", "Refrain") or totals[kind] > 1
        names.append(f"{kind} {seen[kind]}" if numbered else kind)
    return names


def detect_sections(
    path: Path, beats: list[float], downbeats: list[int], vocals: Path | None = None
) -> list[dict]:
    """Sections proposées : [{"name": str, "start": s}], débuts sur les temps forts de la grille."""
    import librosa

    count = len(beats)
    bars = [d for d in downbeats if d < count]
    if not bars or bars[0] != 0:
        bars = [0, *bars]
    bounds = [*bars, count]
    if len(bars) < 2 * MIN_BARS:
        return []

    y, sr = librosa.load(path, sr=SAMPLE_RATE, mono=True)
    beat_frames = librosa.time_to_frames(np.maximum(beats, 0), sr=sr, hop_length=HOP)
    labels = _beat_labels(y, sr, beat_frames, count)
    bar_labels = [int(np.bincount(labels[a:b]).argmax()) for a, b in pairwise(bounds)]

    sung_bars = _vocal_bars(vocals, beat_frames, bounds) if vocals and vocals.exists() else None
    zones = _vocal_zones(sung_bars) if sung_bars else [0] * len(bar_labels)
    runs = _runs(bar_labels, zones)

    rms = _beat_values(librosa.feature.rms(y=y, hop_length=HOP)[0], beat_frames, count)
    starts = [bounds[first] for first, *_ in runs]
    ends = [bounds[first + length] for first, length, *_ in runs]
    loudness = [float(np.mean(rms[a:b])) for a, b in zip(starts, ends, strict=True)]
    sung = None
    if sung_bars:
        sung = [sum(sung_bars[f : f + n]) * 2 > n for f, n, *_ in runs]
    kinds = _kinds([run[2] for run in runs], loudness, sung, [run[1] for run in runs])

    # Sections voisines de même type (intro en deux parties, couplet coupé en deux…) : une seule,
    # sauf couplets et refrains séparés par une reprise du chant (couplet 1, puis couplet 2).
    merged: list[tuple[str, int]] = []
    previous_zone = None
    for kind, start, run in zip(kinds, starts, runs, strict=True):
        repeated = kind in ("Couplet", "Refrain") and run[3] != previous_zone
        previous_zone = run[3]
        if merged and merged[-1][0] == kind and not repeated:
            continue
        merged.append((kind, start))
    names = _names([kind for kind, _ in merged])
    return [
        {"name": name, "start": round(max(0.0, beats[start]), 3)}
        for name, (_, start) in zip(names, merged, strict=True)
    ]
