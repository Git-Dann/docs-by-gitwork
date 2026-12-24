"use client";

/**
 * "Profile photo": choose a picture, drag and zoom it into place, save. One dialog, wherever a
 * person changes their photo.
 *
 * ⚠️ The file someone picks is never put on the page or sent as it is. `preparePhoto` makes a
 * small copy off the main thread first; a 12MB phone photo drawn twice and re-rendered on every
 * slider move is what used to freeze the page. What's saved is the framed square itself, so it
 * looks the same everywhere it's shown.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowUpTrayIcon, MagnifyingGlassMinusIcon, MagnifyingGlassPlusIcon, PhotoIcon } from "@heroicons/react/24/outline";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/format";
import { AVATAR_INITIALS, focusPoint, initialsFrom, largerGooglePhoto } from "@/lib/avatar";
import { CENTRED, MAX_ZOOM, cropFromFocus, cropStyle, dragCrop, settleCrop, type PhotoCrop } from "@/lib/photo-crop";
import { cropToDataUrl, preparePhoto, type PreparedPhoto } from "@/lib/photo-prepare";

type Source = "upload" | "google" | "initials";

export interface AvatarEditResult {
  /** Value for User.avatarUrl: a small framed photo, the Google photo's address, or the initials sentinel. */
  avatarUrl: string;
  /** Always "": the photo is saved already framed. */
  avatarPosition: string;
}

const isGoogle = (url: string) => /^https:\/\/[^/]+\.googleusercontent\.com\//i.test(url);
const message = (e: unknown) => (e instanceof Error && e.message ? e.message : "We couldn't open that photo. Try another.");

export function AvatarEditModal({
  open,
  onClose,
  name,
  googleAvatarUrl,
  initialAvatarUrl,
  initialPosition,
  saving = false,
  onSave,
}: {
  open: boolean;
  onClose: () => void;
  name: string;
  googleAvatarUrl: string;
  /** Current stored custom avatar value ("", a URL, or the initials sentinel). */
  initialAvatarUrl: string;
  initialPosition: string;
  saving?: boolean;
  onSave: (result: AvatarEditResult) => void;
}) {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [source, setSource] = useState<Source>("upload");
  /** The working copy being framed. */
  const [photo, setPhoto] = useState<PreparedPhoto | null>(null);
  /** Their saved photo, shown straight away while the full one loads to be re-framed. */
  const [current, setCurrent] = useState("");
  const [crop, setCrop] = useState<PhotoCrop>(CENTRED);
  /** A new file, or the framing moved: something to save. */
  const [changed, setChanged] = useState(false);
  const [preparing, setPreparing] = useState<"new" | "saved" | null>(null);
  const [framing, setFraming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  /** The latest load wins: a slow photo never replaces one chosen after it. */
  const turn = useRef(0);
  const photoUrl = useRef<string | null>(null);

  const show = useCallback((next: PreparedPhoto | null) => {
    if (photoUrl.current) URL.revokeObjectURL(photoUrl.current);
    photoUrl.current = next?.url ?? null;
    setPhoto(next);
  }, []);

  // Start from what they have now, each time the dialog opens.
  useEffect(() => {
    if (!open) return;
    const mine = ++turn.current;
    const custom = (initialAvatarUrl ?? "").trim();
    const google = !custom || isGoogle(custom);
    setError(null);
    setChanged(false);
    setOver(false);
    setFraming(false);
    setPreparing(null);
    setCrop(CENTRED);
    show(null);
    setCurrent(custom && custom !== AVATAR_INITIALS && !google ? custom : "");
    // With no photo yet, it opens on the place to choose one.
    setSource(google && googleAvatarUrl ? "google" : "upload");

    // Their own stored photo, whole, so it can be framed again.
    if (custom.startsWith("/api/avatars/")) {
      setPreparing("saved");
      void (async () => {
        try {
          const res = await fetch(`${custom}${custom.includes("?") ? "&" : "?"}whole=1`);
          if (!res.ok) return;
          const next = await preparePhoto(await res.blob());
          if (turn.current !== mine) return URL.revokeObjectURL(next.url);
          show(next);
          setCrop(cropFromFocus(next.width, next.height, focusPoint(initialPosition)));
        } catch {
          // It still shows as it is; it just can't be moved. They can choose another.
        } finally {
          if (turn.current === mine) setPreparing(null);
        }
      })();
    }
    // The account can refresh behind the open dialog; that mustn't undo what's being framed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Closing (or leaving the page) lets go of the picture and ignores one still loading.
  useEffect(() => {
    if (open) return;
    turn.current++;
    show(null);
  }, [open, show]);
  useEffect(() => () => {
    turn.current++;
    if (photoUrl.current) URL.revokeObjectURL(photoUrl.current);
  }, []);

  const take = useCallback(
    async (file: File | null | undefined) => {
      if (!file) return;
      const mine = ++turn.current;
      setError(null);
      setPreparing("new");
      try {
        const next = await preparePhoto(file);
        if (turn.current !== mine) return URL.revokeObjectURL(next.url);
        show(next);
        setCrop(CENTRED);
        setSource("upload");
        setChanged(true);
      } catch (e) {
        if (turn.current === mine) setError(message(e));
      } finally {
        if (turn.current === mine) setPreparing(null);
      }
    },
    [show],
  );

  // Paste a photo straight in.
  useEffect(() => {
    if (!open) return;
    const onPaste = (e: ClipboardEvent) => {
      const file = Array.from(e.clipboardData?.files ?? []).find((f) => f.type.startsWith("image/"));
      if (file) void take(file);
    };
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, [open, take]);

  const busy = saving || framing;
  const google = googleAvatarUrl ? largerGooglePhoto(googleAvatarUrl) : "";
  const hasUpload = Boolean(photo || current);
  const stillSrc = source === "google" ? google : source === "upload" && !photo ? current : "";
  const move = (next: PhotoCrop) => {
    setCrop(next);
    setChanged(true);
  };

  async function save() {
    setError(null);
    if (source === "initials") return onSave({ avatarUrl: AVATAR_INITIALS, avatarPosition: "" });
    if (source === "google") return onSave({ avatarUrl: google, avatarPosition: "" });
    // Nothing new to send: what's stored is already what they see.
    if (!photo || !changed) return onClose();
    setFraming(true);
    try {
      onSave({ avatarUrl: await cropToDataUrl(photo, crop), avatarPosition: "" });
    } catch (e) {
      setError(message(e));
    } finally {
      setFraming(false);
    }
  }

  /** The chosen picture as it will look, in whatever shape the caller clips it to. */
  const preview = (textSize: string): ReactNode =>
    source === "upload" && photo ? (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={photo.url} alt="" draggable={false} className="absolute max-w-none select-none" style={cropStyle(photo.width, photo.height, crop)} />
    ) : stillSrc ? (
      <StillPhoto key={stillSrc} src={stillSrc} initials={initialsFrom(name)} textSize={textSize} />
    ) : (
      <Initials name={name} textSize={textSize} />
    );

  return (
    <Modal open={open} onClose={busy ? () => {} : onClose} title="PROFILE PHOTO" panelClassName="w-full max-w-2xl">
      <input
        ref={fileRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif,image/avif,image/heic,image/heif"
        className="hidden"
        data-photo-input
        onChange={(e) => {
          const file = e.target.files?.[0];
          // Cleared so choosing the same file again still counts as choosing it.
          e.currentTarget.value = "";
          void take(file);
        }}
      />

      <div
        className="max-h-[calc(100dvh-10rem)] overflow-y-auto"
        onDragOver={(e) => {
          if (!Array.from(e.dataTransfer.types).includes("Files")) return;
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          void take(e.dataTransfer.files?.[0]);
        }}
      >
        <div className="grid grid-cols-1 gap-6 p-5 sm:grid-cols-[300px_minmax(0,1fr)] sm:p-6">
          <div className="mx-auto w-full max-w-[300px]">
            {source === "upload" && !hasUpload && preparing !== "new" ? (
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className={cn(
                  "flex aspect-square w-full flex-col items-center justify-center gap-2 rounded-[12px] border border-dashed p-6 text-center transition",
                  over ? "border-[var(--brand-600)] bg-[var(--surface-brand)]" : "border-[var(--border-3)] bg-[var(--surface-1)] hover:border-[var(--brand-500)]",
                )}
              >
                <PhotoIcon aria-hidden className="h-8 w-8 text-[var(--text-4)]" />
                <span className="text-[14px] font-medium text-[var(--text-1)]">Choose a photo</span>
                <span className="text-[12px] text-[var(--text-3)]">or drop one here</span>
              </button>
            ) : (
              <Frame photo={source === "upload" ? photo : null} crop={crop} onCrop={move} disabled={busy || preparing !== null} over={over}>
                {preview("text-[72px]")}
                {preparing === "new" || framing ? (
                  <span className={cn("absolute inset-0 flex flex-col items-center justify-center gap-3 px-8", framing ? "bg-[var(--surface-0)]/85" : "bg-[var(--surface-1)]")} role="status">
                    <span className="text-[13px] font-medium text-[var(--text-1)]">{framing ? "Saving…" : "Getting your photo ready…"}</span>
                    <span aria-hidden className="motion-progress-track block w-full">
                      <span className="motion-progress-bar block" />
                    </span>
                  </span>
                ) : null}
              </Frame>
            )}

            {source === "upload" && photo ? (
              <div className="mt-3 flex items-center gap-2 text-[var(--text-3)]">
                <ZoomButton label="Zoom out" disabled={busy || crop.zoom <= 1} onClick={() => move(settleCrop(photo.width, photo.height, { ...crop, zoom: crop.zoom - 0.25 }))}>
                  <MagnifyingGlassMinusIcon aria-hidden className="h-4 w-4" />
                </ZoomButton>
                <input
                  type="range"
                  min={1}
                  max={MAX_ZOOM}
                  step={0.01}
                  value={crop.zoom}
                  disabled={busy}
                  aria-label="Zoom"
                  aria-valuetext={`${Math.round(crop.zoom * 100)}%`}
                  onChange={(e) => move(settleCrop(photo.width, photo.height, { ...crop, zoom: Number(e.target.value) }))}
                  className="h-1.5 min-w-0 flex-1 cursor-pointer accent-[var(--brand-600)]"
                />
                <ZoomButton label="Zoom in" disabled={busy || crop.zoom >= MAX_ZOOM} onClick={() => move(settleCrop(photo.width, photo.height, { ...crop, zoom: crop.zoom + 0.25 }))}>
                  <MagnifyingGlassPlusIcon aria-hidden className="h-4 w-4" />
                </ZoomButton>
              </div>
            ) : null}
            <p className="mt-2 text-center text-[12px] text-[var(--text-3)]">
              {source === "upload" && photo ? "Drag the photo to move it." : preparing === "saved" ? "Loading your photo…" : " "}
            </p>
          </div>

          <div className="flex min-w-0 flex-col gap-5">
            <div className="grid gap-2" role="group" aria-label="What to use">
              <Choice
                label={hasUpload ? "Your photo" : "Upload a photo"}
                hint={hasUpload ? "The one you chose" : "From your computer or phone"}
                active={source === "upload"}
                disabled={busy}
                onClick={() => {
                  setSource("upload");
                  if (!hasUpload) fileRef.current?.click();
                }}
                thumb={
                  photo ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={photo.url} alt="" className="absolute max-w-none" style={cropStyle(photo.width, photo.height, crop)} />
                  ) : current ? (
                    <StillPhoto src={current} initials={initialsFrom(name)} textSize="text-[13px]" />
                  ) : (
                    <span className="flex h-full w-full items-center justify-center text-[var(--text-3)]">
                      <ArrowUpTrayIcon aria-hidden className="h-4 w-4" />
                    </span>
                  )
                }
              />
              {google ? (
                <Choice
                  label="Google photo"
                  hint="From your Google account"
                  active={source === "google"}
                  disabled={busy}
                  onClick={() => setSource("google")}
                  thumb={<StillPhoto src={google} initials={initialsFrom(name)} textSize="text-[13px]" />}
                />
              ) : null}
              <Choice
                label="Initials"
                hint="No photo"
                active={source === "initials"}
                disabled={busy}
                onClick={() => setSource("initials")}
                thumb={<Initials name={name} textSize="text-[13px]" />}
              />
            </div>

            {hasUpload ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => fileRef.current?.click()}
                className="app-button app-button-secondary app-button-sm inline-flex w-full items-center justify-center gap-1.5 sm:w-auto sm:self-start"
              >
                <ArrowUpTrayIcon aria-hidden className="h-4 w-4" />
                Choose another photo
              </button>
            ) : null}

            <div className="mt-auto flex items-center gap-4 border-t border-[var(--border-1)] pt-4">
              <span className="relative h-16 w-16 shrink-0 overflow-hidden rounded-[14px] bg-[var(--surface-1)]">{preview("text-[22px]")}</span>
              <span className="relative h-10 w-10 shrink-0 overflow-hidden rounded-full bg-[var(--surface-1)]">{preview("text-[14px]")}</span>
              <p className="min-w-0 text-[12px] leading-5 text-[var(--text-3)]">On your profile, and everywhere else in Foundry.</p>
            </div>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--border-1)] px-5 py-3 sm:px-6">
        {error ? (
          <p role="alert" className="min-w-0 flex-1 basis-[220px] text-[13px] text-[var(--danger-500)]">
            {error}
          </p>
        ) : null}
        <Button type="button" variant="secondary" onClick={onClose} disabled={busy}>
          Cancel
        </Button>
        <Button type="button" variant="primary" onClick={() => void save()} loading={busy} disabled={preparing === "new" || (source === "upload" && !hasUpload)}>
          {busy ? "Saving…" : "Save photo"}
        </Button>
      </div>
    </Modal>
  );
}

/** The square being framed: drag to move, pinch or scroll to zoom, arrow keys to nudge. */
function Frame({
  photo,
  crop,
  onCrop,
  disabled,
  over,
  children,
}: {
  photo: PreparedPhoto | null;
  crop: PhotoCrop;
  onCrop: (c: PhotoCrop) => void;
  disabled: boolean;
  over: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  // Read by the wheel listener, which is attached once.
  const live = useRef({ photo, crop, onCrop, disabled });
  live.current = { photo, crop, onCrop, disabled };
  const usable = Boolean(photo) && !disabled;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // Attached by hand: React's wheel listener is passive, so it can't stop the dialog scrolling.
    const onWheel = (e: WheelEvent) => {
      const { photo: p, crop: c, onCrop: set, disabled: off } = live.current;
      if (!p || off) return;
      e.preventDefault();
      set(settleCrop(p.width, p.height, { ...c, zoom: c.zoom * Math.exp(-e.deltaY * 0.002) }));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  function onMove(e: React.PointerEvent<HTMLDivElement>) {
    const from = pointers.current.get(e.pointerId);
    if (!photo || disabled || !from) return;
    const to = { x: e.clientX, y: e.clientY };
    const width = e.currentTarget.clientWidth;
    const other = [...pointers.current].find(([id]) => id !== e.pointerId)?.[1];
    pointers.current.set(e.pointerId, to);
    if (other) {
      const before = Math.hypot(from.x - other.x, from.y - other.y);
      const after = Math.hypot(to.x - other.x, to.y - other.y);
      if (before > 0) onCrop(settleCrop(photo.width, photo.height, { ...crop, zoom: crop.zoom * (after / before) }));
      return;
    }
    onCrop(dragCrop(photo.width, photo.height, crop, to.x - from.x, to.y - from.y, width));
  }
  const drop = (e: React.PointerEvent) => pointers.current.delete(e.pointerId);

  return (
    <div
      ref={ref}
      data-photo-frame
      tabIndex={usable ? 0 : -1}
      role="group"
      aria-label={photo ? "Your photo. Drag it, or use the arrow keys, to move it." : "Your photo"}
      className={cn(
        "relative aspect-square w-full overflow-hidden rounded-[12px] border bg-[var(--surface-1)]",
        over ? "border-[var(--brand-600)]" : "border-[var(--border-2)]",
        usable && "cursor-grab touch-none active:cursor-grabbing",
      )}
      onPointerDown={(e) => {
        if (!usable) return;
        e.currentTarget.setPointerCapture?.(e.pointerId);
        pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      }}
      onPointerMove={onMove}
      onPointerUp={drop}
      onPointerCancel={drop}
      onKeyDown={(e) => {
        const step = { ArrowLeft: [10, 0], ArrowRight: [-10, 0], ArrowUp: [0, 10], ArrowDown: [0, -10] }[e.key];
        if (!step || !photo || !usable) return;
        e.preventDefault();
        onCrop(dragCrop(photo.width, photo.height, crop, step[0]!, step[1]!, e.currentTarget.clientWidth));
      }}
    >
      {children}
      {/* What a round avatar keeps. */}
      {photo ? <span aria-hidden className="pointer-events-none absolute inset-0 rounded-full border border-white/80 shadow-[0_0_0_200px_rgba(0,0,0,0.35)]" /> : null}
    </div>
  );
}

function ZoomButton({ label, disabled, onClick, children }: { label: string; disabled: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" aria-label={label} title={label} disabled={disabled} onClick={onClick} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] transition hover:bg-[var(--surface-1)] hover:text-[var(--text-1)] disabled:opacity-40">
      {children}
    </button>
  );
}

/** A picture shown as it is, with initials behind it until it loads, or if it never does. */
function StillPhoto({ src, initials, textSize }: { src: string; initials: string; textSize: string }) {
  const [state, setState] = useState<"loading" | "shown" | "failed">("loading");
  return (
    <>
      <span aria-hidden className={cn("absolute inset-0 flex items-center justify-center bg-[var(--surface-brand)] font-semibold text-[var(--brand-700)]", textSize, state === "shown" && "invisible")}>
        {initials}
      </span>
      {state === "failed" ? null : (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt=""
          draggable={false}
          referrerPolicy="no-referrer"
          onLoad={() => setState("shown")}
          onError={() => setState("failed")}
          className={cn("absolute inset-0 h-full w-full object-cover transition-opacity duration-200", state === "shown" ? "opacity-100" : "opacity-0")}
        />
      )}
    </>
  );
}

function Initials({ name, textSize }: { name: string; textSize: string }) {
  return (
    <span aria-hidden className={cn("absolute inset-0 flex items-center justify-center bg-[var(--surface-brand)] font-semibold text-[var(--brand-700)]", textSize)}>
      {initialsFrom(name)}
    </span>
  );
}

function Choice({
  label,
  hint,
  thumb,
  active,
  disabled,
  onClick,
}: {
  label: string;
  hint: string;
  thumb: ReactNode;
  active: boolean;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={active}
      className={cn(
        "flex items-center gap-3 rounded-[8px] border p-2 text-left transition disabled:opacity-60",
        active ? "border-[var(--brand-600)] bg-[var(--surface-brand)]" : "border-[var(--border-2)] bg-[var(--surface-0)] hover:bg-[var(--surface-1)]",
      )}
    >
      <span className="relative h-9 w-9 shrink-0 overflow-hidden rounded-full bg-[var(--surface-1)]">{thumb}</span>
      <span className="min-w-0">
        <span className="block text-[13px] font-medium text-[var(--text-1)]">{label}</span>
        <span className="block text-[12px] text-[var(--text-3)]">{hint}</span>
      </span>
    </button>
  );
}
