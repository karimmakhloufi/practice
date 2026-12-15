"""Séparation de pistes sur GPU à la demande, chez Modal (modal.com).

Le worker envoie le fichier audio, la fonction le sépare sur GPU (T4, ou L4 / A10G si aucun
T4 n'est libre) avec le même code que
sur CPU (worker.separation) et renvoie l'avancement puis les 6 pistes MP3. Modal ne garde pas
les fichiers : ils n'existent que le temps de la séparation, dans le conteneur.

Coût : le temps de GPU à la seconde, environ 0,5 à 1 centime par morceau de 4 minutes. Le
plan Starter (gratuit) donne 30 $ de crédit par mois, soit plusieurs milliers de morceaux.

Déploiement, depuis backend/, après `uv run modal token new` (une seule fois) :
    uv run modal deploy -m worker.modal_separation
À refaire après chaque modification de worker/separation.py ou de ce fichier.
"""

from collections.abc import Iterator

import modal

from app.constants import DEMUCS_MODEL

APP_NAME = "practice-separation"
FUNCTION_NAME = "separate"

image = (
    modal.Image.debian_slim(python_version="3.12")
    # ffmpeg : lecture des formats que sphn ne lit pas (m4a…).
    .apt_install("ffmpeg")
    # Mêmes versions que uv.lock, mais torch en version CUDA (celle de PyPI).
    .uv_pip_install(
        "torch==2.8.0",
        "torchaudio==2.8.0",
        "demucs==4.1.0",
        "sphn==0.2.1",
        "numpy==2.5.5",
    )
    # Modèle téléchargé une fois pour toutes dans l'image, pas à chaque démarrage.
    .run_commands(
        f"python -c \"from demucs.pretrained import get_model; get_model('{DEMUCS_MODEL}')\""
    )
    .add_local_python_source("app", "worker")
)

app = modal.App(APP_NAME, image=image)


@app.function(
    # Par ordre de préférence : Modal prend le premier disponible. Le T4 est le moins cher ;
    # s'il n'y en a plus de libre, l'appel attendrait sans fin au lieu de passer à un autre.
    gpu=["T4", "L4", "A10G"],
    timeout=15 * 60,
    # Conteneur gardé 30 s après une séparation : le morceau suivant d'un import groupé
    # démarre tout de suite, sans payer longtemps un GPU inactif.
    scaledown_window=30,
    # Les tâches arrivent une par une (max_jobs = 1 dans le worker) : un GPU suffit.
    max_containers=1,
    include_source=False,
)
def separate(audio: bytes, suffix: str) -> Iterator[tuple]:
    """Renvoie ("progress", N) au fur et à mesure, puis ("stem", nom, mp3) pour chaque piste."""
    import tempfile
    from pathlib import Path

    from worker.separation import separate as run_separation

    # Signal de démarrage : l'appli passe de « en attente de traitement » à « traitement en
    # cours » dès que le GPU est là, sans attendre le chargement du modèle.
    yield ("progress", 0)
    with tempfile.TemporaryDirectory() as tmp:
        source = Path(tmp) / f"source{suffix}"
        source.write_bytes(audio)
        dest = Path(tmp) / "stems"
        dest.mkdir()
        for percent in run_separation(source, dest, device="cuda"):
            yield ("progress", percent)
        for path in sorted(dest.glob("*.mp3")):
            yield ("stem", path.stem, path.read_bytes())
