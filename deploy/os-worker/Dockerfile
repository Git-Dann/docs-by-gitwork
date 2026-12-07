# Foundry OS transcription worker: whisper.cpp + pyannote community-1, CPU only.
# Build on the VPS (docs/foundry-os.md). The Hugging Face token is a build secret, never an ARG
# or ENV, so it is not in any image layer:
#   docker compose build --secret id=hf_token,env=HF_TOKEN os-worker
FROM python:3.12-slim AS whisper
RUN apt-get update && apt-get install -y --no-install-recommends git build-essential cmake curl ca-certificates && rm -rf /var/lib/apt/lists/*
ARG WHISPER_REF=v1.8.2
ARG WHISPER_MODEL=large-v3-turbo-q5_0
RUN git clone --depth 1 --branch ${WHISPER_REF} https://github.com/ggml-org/whisper.cpp /src \
 && cmake -S /src -B /src/build -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF \
 && cmake --build /src/build -j --config Release --target whisper-cli \
 && mkdir -p /opt/whisper/models && cp /src/build/bin/whisper-cli /opt/whisper/ \
 && curl -fL -o /opt/whisper/models/ggml-${WHISPER_MODEL}.bin https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-${WHISPER_MODEL}.bin

FROM python:3.12-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg libgomp1 && rm -rf /var/lib/apt/lists/*
RUN pip install --no-cache-dir torch torchaudio --index-url https://download.pytorch.org/whl/cpu \
 && pip install --no-cache-dir "pyannote.audio>=4.0" huggingface_hub
RUN --mount=type=secret,id=hf_token \
    python -c "import os; from huggingface_hub import snapshot_download; snapshot_download('pyannote/speaker-diarization-community-1', local_dir='/opt/pyannote/community-1', token=open('/run/secrets/hf_token').read().strip())"
COPY --from=whisper /opt/whisper /opt/whisper
WORKDIR /app
COPY worker.py bench.py ./
ENV HF_HUB_OFFLINE=1 PYTHONUNBUFFERED=1
USER 1000
CMD ["python", "worker.py"]
