"""Séparation de pistes avec Demucs, économe en mémoire.

Sur GPU, la séparation tourne chez Modal (worker.modal_separation), avec la même fonction.
En secours sur CPU, elle tourne dans un sous-processus, pour rendre toute la mémoire au
système à la fin :
    python -m worker.separation <fichier audio> <dossier de sortie>

Le calcul est celui de la commande `demucs`, avec deux différences :
- les pistes séparées sont accumulées dans un fichier temporaire sur disque et non en RAM.
  La commande `demucs` garde en mémoire les 6 pistes du morceau entier, et même deux fois
  (décalage aléatoire, `--shifts 1` par défaut) : environ 1 Go pour 3 minutes, et plus le
  morceau est long, plus il en faut. Ici, la mémoire ne dépend presque plus de la durée ;
- pas de décalage aléatoire (`shifts=0`) : le résultat est le même à chaque lancement.

Ce qui reste incompressible : un passage du modèle sur un segment de 7,8 s, environ 1,6 Go,
plus le modèle lui-même. HTDemucs ramène tout segment à 7,8 s, donc l'option `--segment` de
Demucs ne fait pas baisser la mémoire, elle ne fait que ralentir.

Sortie : une ligne « progress N » (N de 0 à 100) à chaque étape, puis un fichier <piste>.mp3
par piste dans le dossier de sortie.
"""

import sys
import tempfile
from collections.abc import Iterator
from pathlib import Path

import numpy as np
import torch
from demucs.apply import BagOfModels, TensorChunk, apply_model
from demucs.audio import AudioFile, convert_audio, save_audio
from demucs.pretrained import get_model

from app.constants import DEMUCS_MODEL

# Recouvrement entre deux segments, comme la commande demucs.
OVERLAP = 0.25
MP3_BITRATE = 192
# Part de la barre de progression réservée à la séparation, le reste pour l'encodage des MP3.
SEPARATION_SHARE = 95


def report(percent: int) -> None:
    print(f"progress {percent}", flush=True)


def load_audio(path: Path, samplerate: int, channels: int) -> torch.Tensor:
    """Lit le fichier comme demucs.api : avec sphn, ou avec ffmpeg en secours."""
    try:
        import sphn

        data, sr = sphn.read(str(path))
        return convert_audio(torch.from_numpy(data), int(sr), samplerate, channels)
    # sphn absent (Demucs 4.0) ou format qu'il ne lit pas : ses erreurs n'ont pas de type précis.
    except Exception:  # noqa: BLE001
        return AudioFile(path).read(streams=0, samplerate=samplerate, channels=channels)


def triangle_weight(segment_length: int) -> torch.Tensor:
    """Poids des échantillons d'un segment pour le fondu entre segments (celui de Demucs)."""
    half = segment_length // 2
    weight = torch.cat(
        [torch.arange(1, half + 1), torch.arange(segment_length - half, 0, -1)]
    ).float()
    return weight / weight.max()


def separate(source: Path, dest: Path, device: str = "cpu") -> Iterator[int]:
    """Sépare source en un MP3 par piste dans dest, en donnant l'avancement (0 à 100) au fur et à mesure.

    device : "cpu", ou "cuda" sur GPU. Seul le passage du modèle sur chaque segment se fait
    sur le GPU ; les pistes en cours d'assemblage restent côté CPU, sur disque.
    """
    model = get_model(DEMUCS_MODEL)
    model.to(device)
    model.eval()
    # Un modèle seul ou un ensemble de modèles (BagOfModels), chacun avec un poids par piste.
    if isinstance(model, BagOfModels):
        members = [(m, torch.tensor(w)) for m, w in zip(model.models, model.weights)]
    else:
        members = [(model, torch.ones(len(model.sources)))]
    totals = sum(w for _, w in members)[:, None, None]

    wav = load_audio(source, model.samplerate, model.audio_channels)
    ref = wav.mean(0)
    mean, std = ref.mean(), ref.std() + 1e-8
    mix = ((wav - mean) / std)[None]
    del wav, ref
    length = mix.shape[-1]

    # Segment d'entraînement du modèle (7,8 s pour HTDemucs), le plus court de l'ensemble.
    segment_length = int(model.samplerate * min(m.segment for m, _ in members))
    stride = int((1 - OVERLAP) * segment_length)
    weight = triangle_weight(segment_length)
    offsets = range(0, length, stride)
    sum_weight = torch.zeros(length)

    with tempfile.TemporaryDirectory() as tmp:
        # Pistes en cours d'assemblage : (piste, canal, échantillon), sur disque.
        out = np.lib.format.open_memmap(
            Path(tmp) / "stems.npy",
            mode="w+",
            dtype=np.float32,
            shape=(len(model.sources), model.audio_channels, length),
        )
        with torch.inference_mode():
            for index, offset in enumerate(offsets):
                chunk = TensorChunk(mix, offset, segment_length)
                estimate = sum(
                    apply_model(member, chunk, shifts=0, split=False, device=device)[0].cpu()
                    * w[:, None, None]
                    for member, w in members
                )
                estimate /= totals
                n = estimate.shape[-1]
                out[:, :, offset : offset + n] += (weight[:n] * estimate).numpy()
                sum_weight[offset : offset + n] += weight[:n]
                del estimate
                yield SEPARATION_SHARE * (index + 1) // len(offsets)
        del mix

        scale = (std / sum_weight).numpy()
        for index, name in enumerate(model.sources):
            stem = torch.from_numpy(out[index] * scale + mean.item())
            save_audio(stem, dest / f"{name}.mp3", samplerate=model.samplerate, bitrate=MP3_BITRATE)
            del stem
            remaining = 100 - SEPARATION_SHARE
            yield SEPARATION_SHARE + remaining * (index + 1) // len(model.sources)
        del out


if __name__ == "__main__":
    for percent in separate(Path(sys.argv[1]), Path(sys.argv[2])):
        report(percent)
