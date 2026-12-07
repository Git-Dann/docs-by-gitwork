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


def call(method, path, body=None, raw=False):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(f"{FOUNDRY_URL}/api/os/v1/worker{path}", data=data, method=method)
    req.add_header("Authorization", f"Bearer {SECRET}")
    if data is not None:
        req.add_header("Content-Type", "application/json")
    with urllib.request.urlopen(req, timeout=300) as res:
        payload = res.read()
    return payload if raw else json.loads(payload or b"{}")


def join_segments(upload_id, segments, out_path):
    """Concatenate the PCM of every segment into one WAV (all segments share one format)."""
    params, frames = None, []
    for seg in sorted(segments, key=lambda s: s["index"]):
        data = call("GET", f"/uploads/{upload_id}/segments/{seg['index']}", raw=True)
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
    """whisper.cpp → [{start, end, text}] in seconds."""
    prefix = wav_path[:-4]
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


def diarize(wav_path):
    """pyannote community-1 → [{start, end, speaker}]. Empty list if diarisation is off."""
    global _pipeline
    if not DIARIZE:
        return []
    if _pipeline is None:
        from pyannote.audio import Pipeline  # imported lazily: heavy

        _pipeline = Pipeline.from_pretrained(os.environ.get("PYANNOTE_MODEL", "/opt/pyannote/community-1"))
    result = _pipeline(wav_path)
    annotation = getattr(result, "speaker_diarization", result)
    return [{"start": t.start, "end": t.end, "speaker": str(s)} for t, _, s in annotation.itertracks(yield_label=True)]


def process(claim):
    upload_id = claim["uploadId"]
    with tempfile.TemporaryDirectory() as tmp:
        wav = os.path.join(tmp, "audio.wav")
        join_segments(upload_id, claim["segments"], wav)
        t0 = time.time()
        segments, language = transcribe(wav)
        turns = diarize(wav)
        with wave.open(wav, "rb") as w:
            audio_s = w.getnframes() / w.getframerate()
        res = call("POST", f"/uploads/{upload_id}/transcript", {"language": language, "segments": segments, "turns": turns})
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
                call("POST", f"/uploads/{claim['uploadId']}/fail", {"error": f"Transcription failed ({type(e).__name__})."})
            except Exception:
                pass


if __name__ == "__main__":
    sys.exit(main())
