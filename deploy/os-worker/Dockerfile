# Foundry OS transcription worker: whisper.cpp + pyannote community-1, CPU only.
# Build on the VPS (docs/foundry-os.md). The Hugging Face token is a build secret, never an ARG
# or ENV, so it is not in any image layer:
#   HF_TOKEN=… docker build --secret id=hf_token,env=HF_TOKEN -t foundry-os-worker ./deploy/os-worker
# (plain docker build: the VPS's Compose has no `build --secret`). Two whisper models ship:
# large-v3-turbo (default, more accurate) and small (several times faster); WHISPER_MODEL picks.
FROM python:3.12-slim AS whisper
RUN apt-get update && apt-get install -y --no-install-recommends git build-essential cmake curl ca-certificates && rm -rf /var/lib/apt/lists/*
ARG WHISPER_REF=v1.8.2
ARG WHISPER_MODEL=large-v3-turbo-q5_0
ARG WHISPER_FAST_MODEL=small-q5_1
RUN git clone --depth 1 --branch ${WHISPER_REF} https://github.com/ggml-org/whisper.cpp /src \
 && cmake -S /src -B /src/build -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF \
 && cmake --build /src/build -j --config Release --target whisper-cli \
 && mkdir -p /opt/whisper/models && cp /src/build/bin/whisper-cli /opt/whisper/ \
 && for m in ${WHISPER_MODEL} ${WHISPER_FAST_MODEL}; do \
      curl -fL -o /opt/whisper/models/ggml-$m.bin https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-$m.bin; done

FROM python:3.12-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg libgomp1 && rm -rf /var/lib/apt/lists/*
# Bounded to the current majors so a rebuild can't silently jump to a new torch or pyannote major.
# pyannote.audio 4.x needs torch and torchaudio >= 2.8.
RUN pip install --no-cache-dir "torch>=2.8,<3" "torchaudio>=2.8,<3" --index-url https://download.pytorch.org/whl/cpu \
 && pip install --no-cache-dir "pyannote.audio>=4.0,<5" huggingface_hub
RUN --mount=type=secret,id=hf_token \
    python -c "import os; from huggingface_hub import snapshot_download; snapshot_download('pyannote/speaker-diarization-community-1', local_dir='/opt/pyannote/community-1', token=open('/run/secrets/hf_token').read().strip())"
COPY --from=whisper /opt/whisper /opt/whisper
WORKDIR /app
COPY worker.py bench.py ./
# HOME and MPLCONFIGDIR point somewhere writable for USER 1000 (matplotlib/fontconfig caches).
ENV HF_HUB_OFFLINE=1 PYTHONUNBUFFERED=1 HOME=/tmp MPLCONFIGDIR=/tmp
USER 1000
CMD ["python", "worker.py"]
