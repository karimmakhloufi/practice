"""Paroles d'un morceau : recherche sur LRCLIB, puis calage sur le chant.

LRCLIB (https://lrclib.net) est une base de paroles libre, sans clé d'API. Elle donne souvent des
paroles synchronisées ligne par ligne (format LRC), calées sur la version album : le fichier
importé peut être décalé (silence de début différent). Avec la piste vocale séparée :

- paroles synchronisées : on cherche le décalage global qui fait tomber les débuts de ligne sur
  les entrées du chant, puis chaque ligne est ajustée sur l'attaque la plus proche ;
- paroles brutes : les lignes sont réparties sur les passages chantés, au prorata de leur
  longueur (approximatif).

Sans piste vocale, les paroles synchronisées sont gardées telles quelles, les brutes sans temps.
"""

import re
from pathlib import Path

import httpx
import numpy as np

LRCLIB_URL = "https://lrclib.net/api/search"
# LRCLIB demande d'identifier l'application cliente.
USER_AGENT = "practice-guitare (appli d'entrainement, usage personnel)"
# Version retenue : durée à moins de 10 s de celle du fichier.
MAX_DURATION_GAP_S = 10

SAMPLE_RATE = 22050
HOP = 512
FRAME_S = HOP / SAMPLE_RATE
# Chant : piste vocale au-dessus de cette fraction de ses passages forts.
ACTIVE_RATIO = 0.15
# Décalage global cherché entre les paroles et le fichier.
MAX_OFFSET_S = 8.0
OFFSET_STEP_S = 0.02
# Fenêtre d'une attaque : chant juste après le début de ligne, pas juste avant.
ONSET_WINDOW_S = 0.6
# Ajustement d'une ligne sur l'attaque la plus proche, à ce décalage près.
SNAP_S = 0.35
# Silence minimal avant une attaque.
ONSET_GAP_S = 0.12
# Fin d'une ligne : premier silence au moins aussi long.
LINE_END_GAP_S = 0.6
# Passage chanté : silences plus courts fusionnés.
PHRASE_GAP_S = 0.3

LRC_LINE = re.compile(r"^\[(\d+):(\d+(?:\.\d+)?)\](.*)$")


def search_lyrics(title: str, artist: str | None, duration: float | None) -> dict | None:
    """Meilleure version sur LRCLIB : synchronisée de préférence, de durée la plus proche."""
    params = {"track_name": title}
    if artist:
        params["artist_name"] = artist
    with httpx.Client(timeout=20, headers={"User-Agent": USER_AGENT}) as client:
        response = client.get(LRCLIB_URL, params=params)
        response.raise_for_status()
        results = [r for r in response.json() if not r.get("instrumental")]
        if not results and artist:
            # Artiste mal orthographié dans les tags : titre seul.
            response = client.get(LRCLIB_URL, params={"q": title})
            response.raise_for_status()
            results = [r for r in response.json() if not r.get("instrumental")]
    results = [r for r in results if r.get("syncedLyrics") or r.get("plainLyrics")]
    if duration:
        results = [
            r for r in results if abs((r.get("duration") or 0) - duration) <= MAX_DURATION_GAP_S
        ]
    if not results:
        return None

    def rank(r: dict) -> tuple[int, float]:
        gap = abs((r.get("duration") or 0) - duration) if duration else 0
        return (0 if r.get("syncedLyrics") else 1, gap)

    return min(results, key=rank)


def parse_lrc(text: str) -> list[dict]:
    """Lignes d'un LRC : [{"start", "end", "text"}]. Une ligne vide marque la fin du chant."""
    entries = []
    for raw in text.splitlines():
        match = LRC_LINE.match(raw.strip())
        if match:
            start = int(match[1]) * 60 + float(match[2])
            entries.append((start, match[3].strip()))
    entries.sort()
    lines = []
    for n, (start, words) in enumerate(entries):
        if not words:
            continue
        following = entries[n + 1] if n + 1 < len(entries) else None
        end = following[0] if following and not following[1] else None
        lines.append({"start": start, "end": end, "text": words})
    return lines


def parse_plain(text: str) -> list[dict]:
    """Lignes de paroles brutes, sans temps."""
    return [
        {"start": None, "end": None, "text": line.strip()}
        for line in text.splitlines()
        if line.strip()
    ]


def _activity(vocals: Path) -> np.ndarray:
    """Chant (True/False) par trame de FRAME_S secondes."""
    import librosa

    y, _ = librosa.load(vocals, sr=SAMPLE_RATE, mono=True)
    rms = librosa.feature.rms(y=y, hop_length=HOP)[0]
    reference = np.percentile(rms, 95) or 1.0
    return rms >= ACTIVE_RATIO * reference


def _frame(t: float) -> int:
    return round(t / FRAME_S)


def _onsets(active: np.ndarray) -> np.ndarray:
    """Attaques du chant : trames chantées précédées d'au moins ONSET_GAP_S de silence."""
    gap = max(1, _frame(ONSET_GAP_S))
    silent_before = np.convolve(~active, np.ones(gap), mode="full")[: active.size] >= gap
    shifted = np.concatenate(([True], silent_before[:-1]))
    return np.flatnonzero(active & shifted) * FRAME_S


def _best_offset(starts: list[float], active: np.ndarray) -> float:
    """Décalage global qui fait tomber le plus de débuts de ligne sur une entrée du chant."""
    cumulative = np.concatenate(([0], np.cumsum(active)))
    window = _frame(ONSET_WINDOW_S)
    times = np.array(starts)

    def mean_between(first: np.ndarray, last: np.ndarray) -> np.ndarray:
        first = np.clip(first, 0, active.size)
        last = np.clip(last, 0, active.size)
        return (cumulative[last] - cumulative[first]) / window

    best, best_score = 0.0, -np.inf
    for offset in np.arange(-MAX_OFFSET_S, MAX_OFFSET_S + 1e-9, OFFSET_STEP_S):
        frames = np.round((times + offset) / FRAME_S).astype(int)
        score = np.sum(
            mean_between(frames, frames + window) - mean_between(frames - window, frames)
        )
        # À score égal, le plus petit décalage.
        if score > best_score + 1e-9 or (
            abs(score - best_score) <= 1e-9 and abs(offset) < abs(best)
        ):
            best, best_score = float(offset), score
    return best


def _line_end(start: float, limit: float, active: np.ndarray) -> float:
    """Fin du chant de la ligne : premier silence d'au moins LINE_END_GAP_S après le début (les
    restes de chant d'une piste séparée ne prolongent pas la ligne), avant la ligne suivante."""
    first, last = _frame(start), min(_frame(limit), active.size)
    gap = _frame(LINE_END_GAP_S)
    end = None
    silence = 0
    for frame in range(first, last):
        if active[frame]:
            end, silence = frame + 1, 0
        elif end is not None:
            silence += 1
            if silence >= gap:
                break
    if end is None:
        return round(min(limit, start + 1.0), 3)
    return round(min(limit, end * FRAME_S), 3)


def align_synced(lines: list[dict], active: np.ndarray) -> list[dict]:
    """Paroles synchronisées calées sur le chant : décalage global, puis attaque la plus proche."""
    offset = _best_offset([line["start"] for line in lines], active)
    onsets = _onsets(active)
    aligned = []
    for line in lines:
        start = line["start"] + offset
        if onsets.size:
            nearest = onsets[np.abs(onsets - start).argmin()]
            if abs(nearest - start) <= SNAP_S:
                start = float(nearest)
        aligned.append({**line, "start": round(max(0.0, start), 3)})
    # Les débuts restent croissants (deux lignes calées sur la même attaque : la seconde garde
    # son temps décalé).
    for n in range(1, len(aligned)):
        if aligned[n]["start"] <= aligned[n - 1]["start"]:
            aligned[n]["start"] = round(
                max(lines[n]["start"] + offset, aligned[n - 1]["start"] + 0.1), 3
            )
    return _with_ends(aligned, active)


def align_plain(lines: list[dict], active: np.ndarray) -> list[dict]:
    """Paroles brutes réparties sur les passages chantés, au prorata de leur longueur."""
    # Passages chantés, les respirations courtes comprises.
    gap = _frame(PHRASE_GAP_S)
    filled = active.copy()
    silent = np.flatnonzero(~active)
    if silent.size:
        runs = np.split(silent, np.flatnonzero(np.diff(silent) > 1) + 1)
        for run in runs:
            if run[0] > 0 and run[-1] < active.size - 1 and run.size <= gap:
                filled[run] = True
    sung = np.flatnonzero(filled)
    if sung.size == 0:
        return lines
    phrase_starts = _onsets(filled)

    # Chaque ligne commence quand la part de chant écoulée atteint sa part des paroles.
    lengths = np.array([len(line["text"]) + 5 for line in lines], dtype=float)
    shares = np.concatenate(([0], np.cumsum(lengths)[:-1])) / lengths.sum()
    aligned = []
    for line, share in zip(lines, shares, strict=True):
        start = sung[min(sung.size - 1, int(share * sung.size))] * FRAME_S
        if phrase_starts.size:
            nearest = phrase_starts[np.abs(phrase_starts - start).argmin()]
            if abs(nearest - start) <= 1.0:
                start = float(nearest)
        aligned.append({**line, "start": round(start, 3)})
    for n in range(1, len(aligned)):
        if aligned[n]["start"] <= aligned[n - 1]["start"]:
            aligned[n]["start"] = round(aligned[n - 1]["start"] + 0.5, 3)
    return _with_ends(aligned, active)


def _with_ends(lines: list[dict], active: np.ndarray) -> list[dict]:
    """Fin de chaque ligne d'après le chant, avant le début de la suivante."""
    total = active.size * FRAME_S
    for n, line in enumerate(lines):
        limit = lines[n + 1]["start"] if n + 1 < len(lines) else min(total, line["start"] + 10)
        line["end"] = _line_end(line["start"], limit, active)
    return lines


def find_lyrics(
    title: str, artist: str | None, duration: float | None, vocals: Path | None
) -> dict | None:
    """Paroles du morceau, calées sur le chant si possible ; None si introuvables.

    {"source": "lrclib", "id": int, "timing": "synced" | "approximate" | "none",
     "aligned": bool, "lines": [{"start": s | None, "end": s | None, "text": str}]}

    timing : synced (temps LRC, calés sur le chant si la piste vocale existe), approximate
    (paroles brutes réparties sur le chant), none (paroles brutes, sans piste vocale).
    """
    found = search_lyrics(title, artist, duration)
    if found is None:
        return None
    synced = bool(found.get("syncedLyrics"))
    lines = parse_lrc(found["syncedLyrics"]) if synced else parse_plain(found["plainLyrics"])
    if not lines:
        return None
    timing = "synced" if synced else "none"
    aligned = False
    if vocals is not None and vocals.exists():
        active = _activity(vocals)
        if active.any():
            if synced:
                lines = align_synced(lines, active)
            else:
                lines = align_plain(lines, active)
                timing = "approximate"
            aligned = True
    return {
        "source": "lrclib",
        "id": found["id"],
        "timing": timing,
        "aligned": aligned,
        "lines": lines,
    }
