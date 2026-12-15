# Image du backend, construite en plusieurs étapes. Les images finales ne gardent que Python,
# l'environnement virtuel et le code : ni uv, ni compilateur, ni sources.
#
#   api    : FastAPI (léger)
#   worker : arq + Demucs + PyTorch CPU + ffmpeg audio (lourd)
#
# Les dépendances sont installées avant de copier le code : modifier le code ne
# réinstalle rien, seul un changement de pyproject.toml ou uv.lock le fait.

ARG PYTHON_IMAGE=python:3.12-slim


# --- Environnements virtuels, construits avec uv ---

FROM ${PYTHON_IMAGE} AS venv-base
COPY --from=ghcr.io/astral-sh/uv:0.13 /uv /bin/
ENV UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_PYTHON_DOWNLOADS=never \
    UV_PROJECT_ENVIRONMENT=/opt/venv
WORKDIR /app
COPY pyproject.toml uv.lock .python-version ./


FROM venv-base AS api-venv
RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --locked --no-dev


FROM venv-base AS worker-venv
RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --locked --no-dev --extra worker
# En-têtes C++ et tests de PyTorch : inutiles à l'exécution (environ 140 Mo).
RUN rm -rf /opt/venv/lib/python3.12/site-packages/torch/include \
           /opt/venv/lib/python3.12/site-packages/torch/test


# --- ffmpeg réduit à l'audio ---
# Il ne sert qu'en secours, pour lire les formats que sphn ne lit pas (Demucs l'appelle alors en
# ligne de commande, comme librosa via audioread). Le paquet Debian pèse environ 450 Mo avec ses
# dépendances vidéo (LLVM, Mesa…) ; cette version compilée sans vidéo ni réseau en fait quelques-uns.

FROM ${PYTHON_IMAGE} AS ffmpeg
ARG FFMPEG_VERSION=9.1
ARG FFMPEG_SHA256=1a4d394ae63d190a526cd052eb4415c156b5c5e2df37efab41a7de0b8fde2433
RUN apt-get update \
    && apt-get install -y --no-install-recommends build-essential ca-certificates curl xz-utils \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /src
RUN curl -fsSL -o ffmpeg.tar.xz "https://ffmpeg.org/releases/ffmpeg-${FFMPEG_VERSION}.tar.xz" \
    && echo "${FFMPEG_SHA256}  ffmpeg.tar.xz" | sha256sum -c - \
    && tar -xJf ffmpeg.tar.xz --strip-components=1
RUN ./configure \
        --prefix=/opt/ffmpeg \
        --disable-everything --disable-autodetect --disable-doc --disable-debug \
        --disable-network --disable-x86asm --disable-ffplay \
        --disable-avdevice --disable-swscale \
        --enable-swresample \
        --enable-protocol=file,pipe \
        --enable-demuxer=aac,aiff,flac,matroska,mov,mp3,ogg,wav \
        --enable-parser=aac,flac,mpegaudio,opus,vorbis \
        --enable-decoder=aac,aac_latm,alac,flac,mp3,mp3float,opus,vorbis,pcm_alaw,pcm_f32be,pcm_f32le,pcm_f64le,pcm_mulaw,pcm_s16be,pcm_s16le,pcm_s24be,pcm_s24le,pcm_s32be,pcm_s32le,pcm_u8 \
        --enable-encoder=pcm_f32le,pcm_s16le \
        --enable-muxer=pcm_f32le,pcm_s16le,wav \
        --enable-filter=abuffer,abuffersink,aformat,anull,aresample,atrim \
    && make -j"$(nproc)" \
    && make install \
    && strip /opt/ffmpeg/bin/ffmpeg /opt/ffmpeg/bin/ffprobe


# --- Images finales ---

FROM ${PYTHON_IMAGE} AS runtime
ENV PYTHONUNBUFFERED=1 \
    PATH="/opt/venv/bin:$PATH"
WORKDIR /app


FROM runtime AS api
COPY --from=api-venv /opt/venv /opt/venv
COPY . .
EXPOSE 8000
CMD ["sh", "-c", "alembic upgrade head && uvicorn app.main:app --host 0.0.0.0 --port 8000"]


FROM runtime AS worker
COPY --from=ffmpeg /opt/ffmpeg/bin/ffmpeg /opt/ffmpeg/bin/ffprobe /usr/local/bin/
COPY --from=worker-venv /opt/venv /opt/venv
COPY . .
CMD ["arq", "worker.main.WorkerSettings"]
