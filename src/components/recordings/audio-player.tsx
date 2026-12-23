"use client";

/** Plays a recording on the page (§452). The transcript can start it anywhere, and follows along. */

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { PauseIcon, PlayIcon } from "@heroicons/react/24/solid";
import { clock } from "@/lib/recordings";

const SPEEDS = [1, 1.25, 1.5, 2];

export type PlayerHandle = { playFrom: (seconds: number) => void };

export const AudioPlayer = forwardRef<PlayerHandle, { id: string; durationMs: number | null; onTime: (seconds: number | null) => void }>(function AudioPlayer({ id, durationMs, onTime }, ref) {
  const audio = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [at, setAt] = useState(0);
  const [total, setTotal] = useState((durationMs ?? 0) / 1000);
  const [speed, setSpeed] = useState(1);
  const [problem, setProblem] = useState(false);

  const start = () => {
    setProblem(false);
    audio.current?.play().catch((e: unknown) => {
      // Pressing pause while it loads also lands here, and isn't a problem.
      if (!(e instanceof DOMException && e.name === "AbortError")) setProblem(true);
    });
  };
  const move = (seconds: number) => {
    const a = audio.current;
    if (!a) return;
    a.currentTime = Math.min(Math.max(0, seconds), total || seconds);
    setAt(a.currentTime);
  };
  useImperativeHandle(ref, () => ({
    playFrom: (seconds) => {
      move(seconds);
      start();
    },
  }));
  useEffect(() => {
    if (audio.current) audio.current.playbackRate = speed;
  }, [speed]);

  return (
    <div className="mt-3 rounded-[8px] border border-[var(--border-2)] px-3 py-2.5">
      <audio
        ref={audio}
        src={`/api/recordings/${id}/audio`}
        preload="none"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => onTime(null)}
        onError={() => setProblem(true)}
        onLoadedMetadata={(e) => {
          if (Number.isFinite(e.currentTarget.duration)) setTotal(e.currentTarget.duration);
          e.currentTarget.playbackRate = speed;
        }}
        onTimeUpdate={(e) => {
          setAt(e.currentTarget.currentTime);
          onTime(e.currentTarget.currentTime);
        }}
      />
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => (playing ? audio.current?.pause() : start())}
          aria-label={playing ? "Pause" : "Play"}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--brand-600)] text-white transition-transform hover:brightness-110 active:scale-95"
        >
          {playing ? <PauseIcon className="h-5 w-5" aria-hidden /> : <PlayIcon className="ml-0.5 h-5 w-5" aria-hidden />}
        </button>
        <span className="widget-timestamp shrink-0 tabular-nums">{clock(at)}</span>
        <input
          type="range"
          min={0}
          max={Math.max(1, Math.floor(total))}
          step={1}
          value={Math.min(Math.floor(at), Math.max(1, Math.floor(total)))}
          onChange={(e) => move(Number(e.target.value))}
          aria-label="Position"
          aria-valuetext={`${clock(at)} of ${clock(total)}`}
          className="h-1 min-w-0 flex-1 cursor-pointer accent-[var(--brand-600)]"
        />
        <span className="widget-timestamp hidden shrink-0 tabular-nums sm:inline">{clock(total)}</span>
        <button
          type="button"
          onClick={() => setSpeed(SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length])}
          aria-label={`Speed ${speed} times. Change it.`}
          className="h-8 w-12 shrink-0 rounded-[6px] border border-[var(--border-2)] text-[12px] font-medium tabular-nums text-[var(--text-2)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
        >
          {speed}×
        </button>
      </div>
      {problem ? (
        <p role="alert" className="mt-2 text-xs text-[var(--danger-500)]">
          The audio couldn&apos;t be played. Press play to try again.
        </p>
      ) : null}
    </div>
  );
});
