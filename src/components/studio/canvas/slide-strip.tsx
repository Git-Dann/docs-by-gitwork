"use client";

// Studio Canvas — the carousel strip under the canvas (§295). One thumbnail per slide, numbered;
// click to open a slide, ⋯ to duplicate, move or delete it, + to add one after the open slide.
// Thumbnails are the real design drawn small (ArtboardView), so they always match the export.

import { EllipsisHorizontalIcon, PlusIcon } from "@heroicons/react/24/outline";
import { Menu, MenuButton, MenuItem, MenuItems } from "@headlessui/react";
import { menuItem, menuPanel } from "../../ui/menu-styles";
import { ArtboardView } from "./layer-view";
import { sizeById } from "./model";
import type { CanvasApi } from "./use-canvas";

const THUMB_H = 64;

export function SlideStrip({ api }: { api: CanvasApi }) {
  const size = sizeById(api.doc.sizeId);
  const k = THUMB_H / size.h;
  const w = Math.round(size.w * k);
  const n = api.slides.length;
  return (
    <div className="flex shrink-0 items-center gap-2 overflow-x-auto rounded-[12px] border border-[var(--border-2)] bg-[var(--surface-1)] p-2" aria-label="Slides">
      {api.slides.map((slide, i) => {
        const active = i === api.slideIndex;
        return (
          <div key={i} className="group relative shrink-0">
            <button
              type="button"
              onClick={() => api.goToSlide(i)}
              aria-label={`Slide ${i + 1}`}
              aria-current={active}
              className={
                "block overflow-hidden rounded-[6px] border-2 transition " +
                (active ? "border-[var(--brand-500)]" : "border-transparent hover:border-[var(--border-1)]")
              }
              style={{ width: w + 4, height: THUMB_H + 4 }}
            >
              <div style={{ width: size.w, height: size.h, transform: `scale(${k})`, transformOrigin: "top left", pointerEvents: "none" }}>
                <ArtboardView doc={slide} />
              </div>
            </button>
            <span className="pointer-events-none absolute bottom-1 left-1 rounded-[4px] bg-black/55 px-1 font-mono text-[9.5px] tabular-nums text-white">{i + 1}</span>
            <Menu>
              <MenuButton
                aria-label={`Slide ${i + 1} options`}
                className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-[5px] bg-black/55 text-white opacity-0 transition focus:opacity-100 group-hover:opacity-100 data-[open]:opacity-100"
              >
                <EllipsisHorizontalIcon className="h-3.5 w-3.5" />
              </MenuButton>
              <MenuItems anchor="top start" className={menuPanel + " mb-1.5 w-[180px]"}>
                <MenuItem>
                  <button type="button" className={menuItem} onClick={() => api.duplicateSlide(i)}>
                    Duplicate
                  </button>
                </MenuItem>
                <MenuItem disabled={i === 0}>
                  <button type="button" className={menuItem + " data-[disabled]:opacity-40"} onClick={() => api.moveSlide(i, -1)}>
                    Move left
                  </button>
                </MenuItem>
                <MenuItem disabled={i === n - 1}>
                  <button type="button" className={menuItem + " data-[disabled]:opacity-40"} onClick={() => api.moveSlide(i, 1)}>
                    Move right
                  </button>
                </MenuItem>
                <MenuItem disabled={n < 2}>
                  <button type="button" className={menuItem + " text-[var(--danger-500)] data-[disabled]:opacity-40"} onClick={() => api.removeSlide(i)}>
                    Delete slide
                  </button>
                </MenuItem>
              </MenuItems>
            </Menu>
          </div>
        );
      })}
      <button
        type="button"
        onClick={api.addSlide}
        title="Add a slide after this one"
        className="flex shrink-0 flex-col items-center justify-center gap-0.5 rounded-[6px] border border-dashed border-[var(--border-1)] text-[10.5px] font-medium text-[var(--text-3)] transition hover:border-[var(--brand-500)] hover:text-[var(--text-1)]"
        style={{ width: Math.max(w + 4, 56), height: THUMB_H + 4 }}
      >
        <PlusIcon className="h-4 w-4" />
        Slide
      </button>
      {n > 1 ? <span className="ml-auto shrink-0 pl-2 font-mono text-[10.5px] tabular-nums text-[var(--text-4)]">{api.slideIndex + 1} / {n}</span> : null}
    </div>
  );
}
