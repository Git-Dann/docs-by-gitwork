"""Capacity benchmark (plan step 3): how many minutes of processing per minute of audio on this
machine. Run inside the os-worker container on the VPS:

    docker compose --profile os-worker run --rm -v /path/sample.wav:/s.wav os-worker python bench.py /s.wav [minutes]

Times only the first `minutes` of the file (default 5): the rate per audio minute is the same as
for the whole file, and a 30-minute run on the big model takes over an hour. Pass 0 for the whole
file. Prints whisper and pyannote timings separately. Nothing leaves the machine.
"""
import os
import sys
import tempfile
import time
import wave

import worker

path = sys.argv[1]
minutes = float(sys.argv[2]) if len(sys.argv) > 2 else 5.0

with tempfile.TemporaryDirectory() as tmp:
    clip = os.path.join(tmp, "clip.wav")
    with wave.open(path, "rb") as src:
        frames = src.getnframes() if minutes <= 0 else min(src.getnframes(), int(minutes * 60 * src.getframerate()))
        with wave.open(clip, "wb") as out:
            out.setparams(src.getparams())
            out.writeframes(src.readframes(frames))
        audio_s = frames / src.getframerate()

    print(f"model            {os.path.basename(worker.WHISPER_MODEL)}, {worker.WHISPER_THREADS} threads", flush=True)
    t = time.time()
    segs, lang = worker.transcribe(clip)
    whisper_s = time.time() - t
    print(f"whisper.cpp      {whisper_s / 60:.1f} min  ({whisper_s / audio_s:.2f} min per audio min), {len(segs)} segments, language {lang}", flush=True)
    t = time.time()
    turns = worker.diarize(clip)
    pyannote_s = time.time() - t

print(f"audio            {audio_s / 60:.1f} min")
print(f"pyannote         {pyannote_s / 60:.1f} min  ({pyannote_s / audio_s:.2f} min per audio min), {len({t['speaker'] for t in turns})} speakers")
print(f"total            {(whisper_s + pyannote_s) / audio_s:.2f} min per audio min")
