import { useEffect, useLayoutEffect, useRef, useState } from 'react';

type Box = { x: number; y: number; w: number; h: number; radius: string };

/**
 * The selected option's highlight in a segmented control, which slides to the option you pick instead of jumping.
 * Put it first inside a `relative` track; give the options `relative` (so they paint above it) and no background of
 * their own. It measures the selected option, so options may differ in width, and takes that option's corner radius.
 * `index` counts the option buttons; -1 shows no highlight.
 */
export function SegmentThumb({ index, color = 'var(--accent)' }: { index: number; color?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [box, setBox] = useState<Box | null>(null);
  // The first placement doesn't slide in from the corner; later moves do.
  const [settled, setSettled] = useState(false);

  useLayoutEffect(() => {
    const thumb = ref.current;
    const track = thumb?.parentElement;
    if (!thumb || !track) return;
    let wasHidden = false;
    const measure = () => {
      // Radio groups inside a form insert hidden inputs alongside their buttons. Count only the
      // controls so those inputs cannot shift the highlight onto a different option.
      const option = [...track.children].filter((el) => el.matches('button, [role="radio"], [role="tab"]'))[index] as HTMLElement | undefined;
      if (!option) {
        setBox(null);
        return;
      }
      // Hidden (its tab or sheet is display:none): everything measures 0, so keep the last place. When it's shown
      // again, take the new place without sliding, as if it had been there all along.
      if (option.offsetWidth === 0) {
        wasHidden = true;
        return;
      }
      if (wasHidden) {
        wasHidden = false;
        setSettled(false);
      }
      const next = { x: option.offsetLeft, y: option.offsetTop, w: option.offsetWidth, h: option.offsetHeight, radius: getComputedStyle(option).borderRadius };
      setBox((prev) => (prev && prev.x === next.x && prev.y === next.y && prev.w === next.w && prev.h === next.h && prev.radius === next.radius ? prev : next));
    };
    measure();
    // Re-measure when the track changes size: rotation, a sheet finishing layout, a hidden tab shown again.
    const observer = new ResizeObserver(measure);
    observer.observe(track);
    return () => observer.disconnect();
  }, [index]);

  useEffect(() => {
    if (!box || settled || box.w === 0) return;
    const frame = requestAnimationFrame(() => setSettled(true));
    return () => cancelAnimationFrame(frame);
  }, [box, settled]);

  return (
    <span
      ref={ref}
      aria-hidden="true"
      className="segment-thumb"
      data-settled={settled || undefined}
      style={
        box
          ? { transform: `translate(${box.x}px, ${box.y}px)`, width: box.w, height: box.h, borderRadius: box.radius, backgroundColor: color }
          : { display: 'none' }
      }
    />
  );
}
