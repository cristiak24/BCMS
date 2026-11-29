import { useEffect, useRef, useState } from 'react';

/**
 * True while the person scrolls down (reading a list), false again as soon as
 * they scroll up, stop near the top, or reach the end. Used to tuck a floating
 * action button away so it never sits on top of a row's own controls (the „⋯”
 * menu on Lot); scrolling back up brings it right back.
 *
 * Listens in the capture phase on the document, so it follows whichever
 * element actually scrolls (the window or the shell's <main>).
 */
export function useHideOnScrollDown(enabled: boolean, threshold = 8): boolean {
  const [hidden, setHidden] = useState(false);
  const last = useRef(new WeakMap<object, number>());

  useEffect(() => {
    if (!enabled || typeof document === 'undefined') {
      setHidden(false);
      return undefined;
    }
    const onScroll = (event: Event) => {
      const target = event.target === document ? document.scrollingElement : (event.target as Element | null);
      if (!target || !(target instanceof Element)) return;
      const top = target.scrollTop;
      // A scroller seen for the first time started at the top.
      const prev = last.current.get(target) ?? 0;
      const delta = top - prev;
      if (Math.abs(delta) < threshold) return;
      last.current.set(target, top);
      const atEnd = top + target.clientHeight >= target.scrollHeight - 24;
      setHidden(delta > 0 && top > 80 && !atEnd);
    };
    document.addEventListener('scroll', onScroll, { capture: true, passive: true });
    return () => document.removeEventListener('scroll', onScroll, { capture: true } as EventListenerOptions);
  }, [enabled, threshold]);

  return enabled && hidden;
}
