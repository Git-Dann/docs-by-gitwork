"""Capacity benchmark (plan step 3): how many minutes of processing per minute of audio on this
machine. Run inside the os-worker container on the VPS:

    docker compose run --rm os-worker python bench.py /path/to/30-minute-sample.wav

Prints whisper and pyannote timings separately. Nothing leaves the machine.
"""
import sys
import time
import wave

import worker

path = sys.argv[1]
with wave.open(path, "rb") as w:
    audio_s = w.getnframes() / w.getframerate()
t = time.time()
segs, lang = worker.transcribe(path)
whisper_s = time.time() - t
t = time.time()
turns = worker.diarize(path)
pyannote_s = time.time() - t
print(f"audio            {audio_s / 60:.1f} min")
print(f"whisper.cpp      {whisper_s / 60:.1f} min  ({whisper_s / audio_s:.2f} min per audio min), {len(segs)} segments, language {lang}")
print(f"pyannote         {pyannote_s / 60:.1f} min  ({pyannote_s / audio_s:.2f} min per audio min), {len({t['speaker'] for t in turns})} speakers")
print(f"total            {(whisper_s + pyannote_s) / audio_s:.2f} min per audio min")
