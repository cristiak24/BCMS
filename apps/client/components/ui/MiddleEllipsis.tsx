import type { CSSProperties } from 'react';

/**
 * One line of text that, when it does not fit, is cut in the MIDDLE and keeps
 * its end: „gheorghita-marioara.const…escu2@club.ro”. For email addresses that
 * share a long start (two invitations in one family), cutting at the end made
 * them identical. The whole value is in `title` (hover) and stays the
 * accessible name.
 *
 * Pure CSS: the head shrinks with an ellipsis, the tail (last `tail` characters
 * of the local part + the domain) never shrinks.
 */
export default function MiddleEllipsis({
  text,
  tail = 8,
  className,
  style,
}: {
  text: string;
  /** Characters kept before the „@” (or at the end, for text without one). */
  tail?: number;
  className?: string;
  style?: CSSProperties;
}) {
  const at = text.lastIndexOf('@');
  const cut = Math.max(0, (at >= 0 ? at : text.length) - tail);
  const head = text.slice(0, cut);
  const end = text.slice(cut);
  return (
    <span
      className={className}
      title={text}
      style={{ display: 'flex', minWidth: 0, maxWidth: '100%', whiteSpace: 'nowrap', ...style }}
    >
      <span aria-hidden="true" style={{ overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0, flexShrink: 1 }}>{head}</span>
      <span aria-hidden="true" style={{ flexShrink: 0 }}>{end}</span>
      <span className="sr-only">{text}</span>
    </span>
  );
}
