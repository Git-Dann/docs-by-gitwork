// One text layer, positioned at true pixel size. (xPct, yPct) is the TOP-centre of the block, so
// yPct reads as "distance from the top edge" and the text never clips against the top. The block is
// rotated about its top-centre; font size scales by the canvas unit `u`. Drop shadow via CSS
// text-shadow. Newlines in the copy are honoured (white-space: pre-line).

import { useEffect, useRef } from "react";
import { fontStack, type TextLayer as TextLayerModel } from "./config";

/** `editing` makes the copy editable in place (§298): Enter or clicking away keeps it, Esc undoes. */
export function TextLayer({ layer, u, editing, onCommit }: { layer: TextLayerModel; u: number; editing?: boolean; onCommit?: (text: string | null) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const cancelled = useRef(false);
  useEffect(() => {
    const el = ref.current;
    if (!editing || !el) return;
    cancelled.current = false;
    el.focus();
    const range = document.createRange();
    range.selectNodeContents(el);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
  }, [editing]);
  const shadow = layer.shadow.on ? `${layer.shadow.x * u}px ${layer.shadow.y * u}px ${layer.shadow.blur * u}px ${layer.shadow.color}` : undefined;
  return (
    <div
      ref={ref}
      data-text-id={layer.id}
      contentEditable={editing || undefined}
      suppressContentEditableWarning
      onBlur={editing ? (e) => onCommit?.(cancelled.current ? null : e.currentTarget.innerText.replace(/\n$/, "")) : undefined}
      onKeyDown={
        editing
          ? (e) => {
              e.stopPropagation();
              if (e.key === "Escape") {
                cancelled.current = true;
                e.currentTarget.innerText = layer.text;
                e.currentTarget.blur();
              } else if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                e.currentTarget.blur();
              }
            }
          : undefined
      }
      style={{
        position: "absolute",
        left: `${layer.xPct}%`,
        top: `${layer.yPct}%`,
        width: `${layer.widthPct}%`,
        transform: `translate(-50%, 0) rotate(${layer.rotation}deg)`,
        transformOrigin: "center top",
        textAlign: layer.align,
        fontFamily: fontStack(layer.font),
        fontWeight: layer.weight,
        fontSize: layer.sizePx * u,
        lineHeight: 1.1,
        letterSpacing: -layer.sizePx * u * 0.01,
        color: layer.color,
        opacity: (layer.opacity ?? 100) / 100,
        textShadow: shadow,
        whiteSpace: "pre-line",
        wordBreak: "break-word",
        outline: editing ? `${2 / u}px solid #3B82F6` : undefined,
        outlineOffset: editing ? 8 : undefined,
        cursor: editing ? "text" : undefined,
      }}
    >
      {layer.text}
    </div>
  );
}
