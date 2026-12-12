import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

// Measure the final content, independently of the animated clipping box.
export function AnimatedRegion({
  open,
  className,
  children,
  layoutKey,
}: {
  open: boolean;
  className: string;
  children: ReactNode;
  layoutKey?: boolean;
}) {
  const content = useRef<HTMLDivElement>(null);
  const previousChildren = useRef(children);
  const hasChildren =
    children !== false && children !== null && children !== undefined;
  if (hasChildren) previousChildren.current = children;
  const [height, setHeight] = useState(0);
  useLayoutEffect(() => {
    const element = content.current;
    if (!element) return;
    const measure = () => setHeight(element.getBoundingClientRect().height);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [open, layoutKey]);
  return (
    <div
      className={`animated-region ${className}`}
      data-region-open={open}
      data-region-height={open ? height : 0}
      style={{ height: open ? height : 0, opacity: open ? 1 : 0 }}
      inert={!open}
      aria-hidden={!open}
    >
      <div ref={content}>
        {hasChildren ? children : previousChildren.current}
      </div>
    </div>
  );
}
