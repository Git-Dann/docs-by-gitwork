"""Foundry OS transcription worker (docs/foundry-os.md, step 3).

Polls Foundry for a queued recording, downloads its WAV segments, transcribes with whisper.cpp,
separates speakers with pyannote community-1, and posts both back. Foundry merges them, stores
the transcript and runs the Claude analysis. This process holds no database credentials and no
AI key: only FOUNDRY_URL and OS_WORKER_SECRET.

Never logs audio or transcript text.
"""
import json
import os
import subprocess
import sys
import tempfile
import time
import urllib.request
import wave

FOUNDRY_URL = os.environ["FOUNDRY_URL"].rstrip("/")
SECRET = os.environ["OS_WORKER_SECRET"]
WHISPER_BIN = os.environ.get("WHISPER_BIN", "/opt/whisper/whisper-cli")
WHISPER_MODEL = os.environ.get("WHISPER_MODEL", "/opt/whisper/models/ggml-large-v3-turbo-q5_0.bin")
WHISPER_THREADS = os.environ.get("WHISPER_THREADS", str(max(1, (os.cpu_count() or 2) - 1)))
LANGUAGE = os.environ.get("WHISPER_LANGUAGE", "auto")
POLL_SECONDS = int(os.environ.get("POLL_SECONDS", "30"))
DIARIZE = os.environ.get("DIARIZE", "1") == "1"


def call(method, path, body=None, raw=False, claim_token=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(f"{FOUNDRY_URL}/api/os/v1/worker{path}", data=data, method=method)
    req.add_header("Authorization", f"Bearer {SECRET}")
    if claim_token:
        # §430: names the claim this call belongs to, so a call from a claim that was taken
        # over (older than 3 hours) is refused instead of overwriting the newer work.
        req.add_header("X-Foundry-OS-Claim", claim_token)
    if data is not None:
        req.add_header("Content-Type", "application/json")
    with urllib.request.urlopen(req, timeout=300) as res:
        payload = res.read()
    return payload if raw else json.loads(payload or b"{}")


def join_segments(upload_id, segments, out_path, claim_token=None):
    """Concatenate the PCM of every segment into one WAV (all segments share one format)."""
    params, frames = None, []
    for seg in sorted(segments, key=lambda s: s["index"]):
        data = call("GET", f"/uploads/{upload_id}/segments/{seg['index']}", raw=True, claim_token=claim_token)
        with tempfile.NamedTemporaryFile(suffix=".wav") as tmp:
            tmp.write(data)
            tmp.flush()
            with wave.open(tmp.name, "rb") as w:
                params = params or w.getparams()
                frames.append(w.readframes(w.getnframes()))
    with wave.open(out_path, "wb") as out:
        out.setparams(params)
        for f in frames:
            out.writeframes(f)


def transcribe(wav_path):
    """whisper.cpp → [{start, end, text}] in seconds. Its JSON goes to a temp dir, not next to the
    WAV, which may sit somewhere USER 1000 cannot write (bench.py on a mounted file)."""
    with tempfile.TemporaryDirectory() as out_dir:
        prefix = os.path.join(out_dir, "whisper")
        subprocess.run(
            [WHISPER_BIN, "-m", WHISPER_MODEL, "-f", wav_path, "-t", WHISPER_THREADS, "-l", LANGUAGE, "-oj", "-of", prefix, "-np"],
            check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )
        with open(prefix + ".json", encoding="utf-8") as f:
            result = json.load(f)
    out = []
    for item in result.get("transcription", []):
        off = item.get("offsets", {})
        out.append({"start": off.get("from", 0) / 1000, "end": off.get("to", 0) / 1000, "text": item.get("text", "")})
    return out, result.get("result", {}).get("language")


_pipeline = None


def load_waveform(wav_path):
    """PCM WAV → {"waveform": float32 tensor (1, samples), "sample_rate"}, downmixed to mono.
    pyannote 4 would otherwise decode the file with torchcodec, whose native library does not load
    against the CPU torch build in this image ("torchcodec is not available")."""
    import numpy as np
    import torch

    with wave.open(wav_path, "rb") as w:
        channels, width, rate = w.getnchannels(), w.getsampwidth(), w.getframerate()
        raw = w.readframes(w.getnframes())
    if width == 2:
        samples = np.frombuffer(raw, dtype="<i2").astype(np.float32) / 32768.0
    elif width == 4:
        samples = np.frombuffer(raw, dtype="<i4").astype(np.float32) / 2147483648.0
    elif width == 1:
        samples = (np.frombuffer(raw, dtype=np.uint8).astype(np.float32) - 128.0) / 128.0
    else:
        raise ValueError(f"unsupported WAV sample width {width}")
    samples = samples.reshape(-1, channels).mean(axis=1)
    return {"waveform": torch.from_numpy(np.ascontiguousarray(samples)).unsqueeze(0), "sample_rate": rate}


def diarize(wav_path):
    """pyannote community-1 → [{start, end, speaker}]. Empty list if diarisation is off."""
    global _pipeline
    if not DIARIZE:
        return []
    if _pipeline is None:
        from pyannote.audio import Pipeline  # imported lazily: heavy

        _pipeline = Pipeline.from_pretrained(os.environ.get("PYANNOTE_MODEL", "/opt/pyannote/community-1"))
    result = _pipeline(load_waveform(wav_path))
    annotation = getattr(result, "speaker_diarization", result)
    return [{"start": t.start, "end": t.end, "speaker": str(s)} for t, _, s in annotation.itertracks(yield_label=True)]


def process(claim):
    upload_id = claim["uploadId"]
    token = claim.get("claimToken")
    with tempfile.TemporaryDirectory() as tmp:
        wav = os.path.join(tmp, "audio.wav")
        join_segments(upload_id, claim["segments"], wav, token)
        t0 = time.time()
        segments, language = transcribe(wav)
        turns = diarize(wav)
        with wave.open(wav, "rb") as w:
            audio_s = w.getnframes() / w.getframerate()
        res = call("POST", f"/uploads/{upload_id}/transcript", {"language": language, "segments": segments, "turns": turns}, claim_token=token)
        took = time.time() - t0
        print(f"[os-worker] {upload_id}: {audio_s:.0f}s audio in {took:.0f}s (x{took / max(audio_s, 1):.2f}), {res.get('lines')} lines", flush=True)


def main():
    print("[os-worker] started", flush=True)
    while True:
        try:
            claim = call("POST", "/claim").get("claim")
        except Exception as e:  # Foundry down or restarting: wait and try again.
            print(f"[os-worker] claim failed: {type(e).__name__}", flush=True)
            time.sleep(POLL_SECONDS)
            continue
        if not claim:
            try:
                call("POST", "/tick")
            except Exception:
                pass
            time.sleep(POLL_SECONDS)
            continue
        try:
            process(claim)
        except Exception as e:
            # Type only: a message could carry transcript text.
            print(f"[os-worker] {claim['uploadId']} failed: {type(e).__name__}", flush=True)
            try:
                call("POST", f"/uploads/{claim['uploadId']}/fail", {"error": f"Transcription failed ({type(e).__name__})."}, claim_token=claim.get("claimToken"))
            except Exception:
                pass


if __name__ == "__main__":
    sys.exit(main())
