/**
 * Move the editor menus' tick to the END of the label.
 *
 * The Press editor marks the active choice by PREFIXING its label with a tick — the menu item's
 * text is literally `"✓ Theme: match system"`, built in the vendor bundle as
 * `` `${active ? "✓ " : ""}Theme: match system` ``. There is no class on it, no i18n key for it and
 * no separate indicator element, so there is nothing for CSS to reorder: the only place the order
 * exists is inside that string (§216).
 *
 * So this moves it in the DOM. It is deliberately the smallest thing that can work — one text
 * swap on one span — and it is written to be harmless if the vendor changes: an item that does not
 * start with the tick is left alone, so the day the label stops carrying one this quietly becomes
 * a no-op rather than a defect.
 */

const TICK = "✓";
const PREFIX = `${TICK} `;

/** Rewrite one element's label, if it is a ticked menu item. Exported for the test. */
export function moveTickToEnd(item: Element): boolean {
  // The label is the item's own text, not a descendant's: the leading icon is an <svg>.
  const label = [...item.children].find(
    (child) => child.tagName === "SPAN" && child.textContent?.startsWith(PREFIX),
  );
  if (!label?.textContent) return false;

  label.textContent = `${label.textContent.slice(PREFIX.length)} ${TICK}`;
  return true;
}

function sweep(root: ParentNode): void {
  for (const item of root.querySelectorAll('[role="menuitem"],[role="menuitemradio"]')) {
    moveTickToEnd(item);
  }
}

/**
 * Watch for menus opening and fix them as they appear.
 *
 * The menus are portalled to <body> and rebuilt on every open, so a one-off pass at mount would
 * only ever catch a menu that was already open. Returns a stop function for the effect's cleanup.
 */
export function startMenuTickNormaliser(doc: Document = document): () => void {
  sweep(doc.body);

  const observer = new MutationObserver((records) => {
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (node.nodeType !== 1) continue;
        const element = node as Element;
        moveTickToEnd(element);
        sweep(element);
      }
    }
  });

  observer.observe(doc.body, { childList: true, subtree: true });
  return () => observer.disconnect();
}
