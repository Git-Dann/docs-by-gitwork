/*
 * AvatarStack / Badge / Button — the three components `PresenceCluster` needs.
 *
 * ⚠️ NOT upstream code. Upstream imports these from `@schnsrw/design-system`, which is a private
 * package: it is **404 on npm and an EMPTY directory** in the public repository, so the published
 * source cannot be built as it stands. Written here so the fork builds from its own source, which
 * is the entire point of owning it (§224).
 *
 * Deliberately small and dependency-free. They are used on exactly one surface — the co-editing
 * presence cluster in the title bar — and Foundry does not run a collaboration transport, so this
 * renders only if a host wires `renderTitleBarRight`. Styling goes through the editor's own
 * `--color-*` custom properties so it follows the Foundry skin like the rest of the chrome.
 */

import type { CSSProperties, ReactNode } from 'react';

export type BadgeTone = 'success' | 'warning' | 'neutral' | 'danger';

const TONE: Record<BadgeTone, { fg: string; bg: string; dot: string }> = {
  success: { fg: '#067647', bg: '#ecfdf3', dot: '#17b26a' },
  warning: { fg: '#b54708', bg: '#fffaeb', dot: '#f79009' },
  neutral: { fg: '#414651', bg: '#f5f5f4', dot: '#a4a7ae' },
  danger: { fg: '#b42318', bg: '#fef3f2', dot: '#f04438' },
};

/** A deterministic colour from a name, so the same peer is always the same hue. */
function hue(name: string): string {
  let h = 0;
  for (let i = 0; i < name.length; i += 1) h = (h * 31 + name.charCodeAt(i)) % 360;
  return `hsl(${h} 52% 42%)`;
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  return (parts[0]![0]! + (parts.length > 1 ? parts[parts.length - 1]![0]! : '')).toUpperCase();
}

export interface AvatarPerson {
  name: string;
  color?: string;
  active?: boolean;
}

export function AvatarStack({
  people,
  size = 24,
  max = 4,
}: {
  people: AvatarPerson[];
  size?: number;
  max?: number;
}) {
  const shown = people.slice(0, max);
  const rest = people.length - shown.length;
  const circle = (extra: CSSProperties = {}): CSSProperties => ({
    width: size,
    height: size,
    borderRadius: '50%',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    fontSize: Math.round(size * 0.4),
    fontWeight: 600,
    color: '#fff',
    // The overlap, and a ring in the surface colour so stacked avatars stay separable.
    marginLeft: -Math.round(size * 0.28),
    boxShadow: '0 0 0 2px var(--color-surface, #fff)',
    ...extra,
  });

  return (
    <span style={{ display: 'inline-flex', paddingLeft: Math.round(size * 0.28) }}>
      {shown.map((person) => (
        <span
          key={person.name}
          title={person.name}
          aria-label={person.name}
          style={circle({
            background: person.color ?? hue(person.name),
            // The "active now" ring the upstream kit's Avatar carries.
            outline: person.active === false ? 'none' : '2px solid #17b26a',
            outlineOffset: 1,
          })}
        >
          {initials(person.name)}
        </span>
      ))}
      {rest > 0 && (
        <span
          style={circle({ background: 'var(--color-surface-alt, #e9eaeb)', color: 'var(--color-text, #414651)' })}
        >
          {`+${rest}`}
        </span>
      )}
    </span>
  );
}

export function Badge({
  children,
  tone = 'neutral',
  dot = false,
}: {
  children: ReactNode;
  tone?: BadgeTone;
  dot?: boolean;
}) {
  const t = TONE[tone];
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 5,
        padding: '2px 8px',
        borderRadius: 9999,
        fontSize: 11,
        fontWeight: 600,
        color: t.fg,
        background: t.bg,
        whiteSpace: 'nowrap',
      }}
    >
      {dot && (
        <span
          aria-hidden="true"
          style={{ width: 6, height: 6, borderRadius: '50%', background: t.dot }}
        />
      )}
      {children}
    </span>
  );
}

export function Button({
  children,
  onClick,
  variant = 'secondary',
  size = 'sm',
  icon,
}: {
  children: ReactNode;
  onClick?: () => void;
  variant?: 'primary' | 'secondary';
  size?: 'sm' | 'md';
  /** Upstream passes a name (e.g. `share`); this kit draws one glyph and ignores the rest. */
  icon?: string;
}) {
  const primary = variant === 'primary';
  return (
    <button
      type="button"
      onClick={onClick}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        height: size === 'sm' ? 28 : 32,
        padding: size === 'sm' ? '0 10px' : '0 12px',
        borderRadius: 6,
        fontSize: 12,
        fontWeight: 600,
        cursor: 'pointer',
        color: primary ? '#fff' : 'var(--color-text, #414651)',
        background: primary ? 'var(--color-accent, #2563eb)' : 'var(--color-surface, #fff)',
        border: primary ? 'none' : '1px solid var(--color-border, #d5d7da)',
      }}
    >
      {icon === 'share' && (
        <svg width="13" height="13" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <path d="M7.5 11.5 12 9m-4.5 2.5L12 14M7.5 11.5a2 2 0 1 1-3-2 2 2 0 0 1 3 2ZM14 7.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4Zm0 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
      {children}
    </button>
  );
}
