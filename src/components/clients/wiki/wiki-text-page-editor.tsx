"use client";

/**
 * The WYSIWYG editor for a wiki Page (§180): what you see is what the client's wiki draws.
 *
 * Built from `pageExtensions` (src/lib/wiki-pages/markdown-page.ts), which allows exactly what
 * `renderWikiMarkdown` can draw — headings, lists, quotes, code, rules, tables, bold, italic,
 * code and links — and nothing it can't, so no toolbar button produces text the client sees as
 * stray Markdown. The page is stored as Markdown; this converts on the way in and on every edit.
 */

import { useEffect, useState } from "react";
import { EditorContent, useEditor, useEditorState, type Editor } from "@tiptap/react";
import {
  ArrowUturnLeftIcon,
  ArrowUturnRightIcon,
  BoldIcon,
  ChatBubbleBottomCenterTextIcon,
  CodeBracketIcon,
  CodeBracketSquareIcon,
  H1Icon,
  H2Icon,
  H3Icon,
  ItalicIcon,
  LinkIcon,
  ListBulletIcon,
  MinusIcon,
  NumberedListIcon,
  TableCellsIcon,
} from "@heroicons/react/24/outline";
import { cn } from "@/lib/format";
import { safeUrl } from "@/lib/markdown";
import { markdownToPage, pageExtensions, pageToMarkdown } from "@/lib/wiki-pages/markdown-page";

/** The editing surface, styled to match the wiki's rendered page (src/lib/wiki-markdown.tsx). */
const SURFACE = cn(
  "min-h-[320px] px-4 py-3 text-sm leading-6 text-[var(--text-2)] outline-none",
  "[&_h1]:mt-4 [&_h1]:mb-3 [&_h1]:text-[20px] [&_h1]:font-bold [&_h1]:text-[var(--text-1)]",
  "[&_h2]:mt-6 [&_h2]:mb-2 [&_h2]:border-b [&_h2]:border-[var(--border-2)] [&_h2]:pb-1.5 [&_h2]:text-[17px] [&_h2]:font-semibold [&_h2]:text-[var(--text-1)]",
  "[&_h3]:mt-5 [&_h3]:mb-1.5 [&_h3]:text-[15px] [&_h3]:font-semibold [&_h3]:text-[var(--text-1)]",
  "[&_p]:my-1.5 [&_ul]:my-2 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:my-2 [&_ol]:list-decimal [&_ol]:pl-5 [&_li_p]:my-0.5",
  "[&_blockquote]:my-3 [&_blockquote]:rounded-r-[6px] [&_blockquote]:border-l-[3px] [&_blockquote]:border-[var(--brand-500)] [&_blockquote]:bg-[var(--surface-0)] [&_blockquote]:px-4 [&_blockquote]:py-1",
  "[&_pre]:my-3 [&_pre]:overflow-x-auto [&_pre]:rounded-[6px] [&_pre]:bg-[var(--surface-1)] [&_pre]:p-3 [&_pre]:font-mono [&_pre]:text-[12.5px]",
  "[&_:not(pre)>code]:rounded [&_:not(pre)>code]:bg-[var(--surface-1)] [&_:not(pre)>code]:px-1 [&_:not(pre)>code]:font-mono [&_:not(pre)>code]:text-[12px] [&_:not(pre)>code]:text-[var(--brand-700)]",
  "[&_a]:text-[var(--brand-700)] [&_a]:underline [&_hr]:my-5 [&_hr]:border-[var(--border-2)]",
  "[&_table]:my-4 [&_table]:w-full [&_table]:border-collapse [&_td]:border [&_td]:border-[var(--border-2)] [&_td]:px-3 [&_td]:py-1.5 [&_th]:border [&_th]:border-[var(--border-2)] [&_th]:bg-[var(--surface-0)] [&_th]:px-3 [&_th]:py-1.5 [&_th]:text-left [&_th]:font-semibold [&_th]:text-[var(--text-1)]",
  "[&_.selectedCell]:bg-[var(--brand-50)]",
);

export function WikiTextPageEditor({
  value,
  onChange,
  ariaLabel = "Page content",
}: {
  /** Markdown, read once when the editor opens. */
  value: string;
  onChange: (markdown: string) => void;
  ariaLabel?: string;
}) {
  const editor = useEditor({
    extensions: pageExtensions,
    content: markdownToPage(value).toJSON(),
    // Rendering the editor during SSR throws in TipTap 3.
    immediatelyRender: false,
    editorProps: {
      attributes: { role: "textbox", "aria-multiline": "true", "aria-label": ariaLabel, class: SURFACE, "data-text-page-editor": "" },
    },
    onUpdate({ editor: instance }) {
      onChange(pageToMarkdown(instance.state.doc));
    },
  });

  return (
    <div className="overflow-hidden rounded-[8px] border border-[var(--border-2)] bg-[var(--surface-0)]">
      {editor ? <Toolbar editor={editor} /> : <div className="h-10 border-b border-[var(--border-2)] bg-[var(--surface-1)]" />}
      <EditorContent editor={editor} />
    </div>
  );
}

function Toolbar({ editor }: { editor: Editor }) {
  const state = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      h1: e.isActive("heading", { level: 1 }),
      h2: e.isActive("heading", { level: 2 }),
      h3: e.isActive("heading", { level: 3 }),
      bold: e.isActive("bold"),
      italic: e.isActive("italic"),
      code: e.isActive("code"),
      link: e.isActive("link"),
      bullets: e.isActive("bulletList"),
      numbers: e.isActive("orderedList"),
      quote: e.isActive("blockquote"),
      codeBlock: e.isActive("codeBlock"),
      table: e.isActive("table"),
      canUndo: e.can().undo(),
      canRedo: e.can().redo(),
    }),
  });
  const chain = () => editor.chain().focus();
  const [linking, setLinking] = useState(false);

  return (
    <div className="border-b border-[var(--border-2)] bg-[var(--surface-1)]">
      <div className="flex flex-wrap items-center gap-0.5 px-1.5 py-1" role="toolbar" aria-label="Formatting">
        <Btn label="Heading" active={state.h1} onClick={() => chain().toggleHeading({ level: 1 }).run()} icon={H1Icon} />
        <Btn label="Section heading" active={state.h2} onClick={() => chain().toggleHeading({ level: 2 }).run()} icon={H2Icon} />
        <Btn label="Subheading" active={state.h3} onClick={() => chain().toggleHeading({ level: 3 }).run()} icon={H3Icon} />
        <Sep />
        <Btn label="Bold (⌘B)" active={state.bold} onClick={() => chain().toggleBold().run()} icon={BoldIcon} />
        <Btn label="Italic (⌘I)" active={state.italic} onClick={() => chain().toggleItalic().run()} icon={ItalicIcon} />
        <Btn label="Inline code" active={state.code} onClick={() => chain().toggleCode().run()} icon={CodeBracketIcon} />
        <Btn label={state.link ? "Edit or remove the link" : "Link"} active={state.link || linking} onClick={() => setLinking((v) => !v)} icon={LinkIcon} />
        <Sep />
        <Btn label="Bulleted list" active={state.bullets} onClick={() => chain().toggleBulletList().run()} icon={ListBulletIcon} />
        <Btn label="Numbered list" active={state.numbers} onClick={() => chain().toggleOrderedList().run()} icon={NumberedListIcon} />
        <Btn label="Quote" active={state.quote} onClick={() => chain().toggleBlockquote().run()} icon={ChatBubbleBottomCenterTextIcon} />
        <Btn label="Code block" active={state.codeBlock} onClick={() => chain().toggleCodeBlock().run()} icon={CodeBracketSquareIcon} />
        <Btn label="Divider" onClick={() => chain().setHorizontalRule().run()} icon={MinusIcon} />
        <Btn
          label="Table"
          active={state.table}
          onClick={() => (state.table ? undefined : chain().insertTable({ rows: 3, cols: 2, withHeaderRow: true }).run())}
          icon={TableCellsIcon}
          disabled={state.table}
        />
        <Sep />
        <Btn label="Undo (⌘Z)" onClick={() => chain().undo().run()} icon={ArrowUturnLeftIcon} disabled={!state.canUndo} />
        <Btn label="Redo (⇧⌘Z)" onClick={() => chain().redo().run()} icon={ArrowUturnRightIcon} disabled={!state.canRedo} />
      </div>
      {linking ? <LinkBar editor={editor} close={() => setLinking(false)} /> : null}
      {state.table ? (
        <div className="flex flex-wrap items-center gap-1 border-t border-[var(--border-2)] px-2 py-1 text-[12px]" data-text-page-table-tools>
          <span className="mr-1 text-[var(--text-4)]">Table</span>
          <TextBtn onClick={() => chain().addRowAfter().run()}>+ Row</TextBtn>
          <TextBtn onClick={() => chain().addColumnAfter().run()}>+ Column</TextBtn>
          <TextBtn onClick={() => chain().deleteRow().run()}>Delete row</TextBtn>
          <TextBtn onClick={() => chain().deleteColumn().run()}>Delete column</TextBtn>
          <TextBtn onClick={() => chain().deleteTable().run()}>Delete table</TextBtn>
        </div>
      ) : null}
    </div>
  );
}

/** Add, change or remove the link on the selection. Only http(s), mailto and site links are kept. */
function LinkBar({ editor, close }: { editor: Editor; close: () => void }) {
  const current = (editor.getAttributes("link").href as string | undefined) ?? "";
  const [href, setHref] = useState(current);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setHref(current), [current]);
  const apply = () => {
    const raw = href.trim();
    if (!raw) {
      editor.chain().focus().extendMarkRange("link").unsetLink().run();
      return close();
    }
    const url = safeUrl(raw);
    if (!url) return setError("Use a web address (https://…) or an email (mailto:…).");
    const chain = editor.chain().focus().extendMarkRange("link");
    if (editor.state.selection.empty && !editor.isActive("link")) chain.insertContent({ type: "text", text: raw, marks: [{ type: "link", attrs: { href: url } }] }).run();
    else chain.setLink({ href: url }).run();
    close();
  };
  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-[var(--border-2)] px-2 py-1.5">
      <input
        className="app-input h-8 min-w-0 flex-1 px-2 text-[16px] sm:text-sm"
        value={href}
        placeholder="https://…"
        aria-label="Link address"
        autoFocus // eslint-disable-line jsx-a11y/no-autofocus
        onChange={(e) => {
          setHref(e.target.value);
          setError(null);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            apply();
          }
          if (e.key === "Escape") close();
        }}
      />
      <button type="button" className="app-button app-button-primary app-button-sm h-8" onClick={apply}>
        {href.trim() ? "Apply" : "Remove link"}
      </button>
      {error ? <span className="w-full text-[12px] text-red-700">{error}</span> : null}
    </div>
  );
}

function Btn({
  label,
  icon: Icon,
  onClick,
  active = false,
  disabled = false,
}: {
  label: string;
  icon: typeof BoldIcon;
  onClick: () => void;
  active?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      disabled={disabled}
      // Keep the selection in the editor: a mousedown on the button would otherwise take focus.
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={cn(
        "app-button app-button-tertiary app-button-icon-sm",
        active ? "bg-[var(--surface-0)] text-[var(--brand-700)] shadow-[inset_0_0_0_1px_var(--border-2)]" : "text-[var(--text-3)]",
      )}
    >
      <Icon className="h-4 w-4" />
    </button>
  );
}

function TextBtn({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={onClick} className="app-button app-button-tertiary app-button-sm h-7 px-2">
      {children}
    </button>
  );
}

function Sep() {
  return <span aria-hidden className="mx-1 h-5 w-px bg-[var(--border-2)]" />;
}
