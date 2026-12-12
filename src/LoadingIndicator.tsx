import { useId } from "react";

export function LoadingIndicator({
  size = 16,
  label,
}: {
  size?: number;
  label?: string;
}) {
  const id = useId().replace(/:/g, "");
  const color = `loading-color-${id}`;
  const halo = `loading-halo-${id}`;
  return (
    <svg
      className="loading-indicator"
      width={size * 2}
      height={size}
      viewBox="0 0 40 20"
      fill="none"
      role={label ? "status" : undefined}
      aria-label={label}
      aria-hidden={!label || undefined}
    >
      <defs>
        <linearGradient id={color} x1="0" y1="0" x2="1" y2="1">
          <stop stopColor="#5d85ff" />
          <stop offset="1" stopColor="#a078ed" />
        </linearGradient>
        <radialGradient id={halo}>
          <stop stopColor="#8490ff" stopOpacity="0.34" />
          <stop offset="1" stopColor="#8490ff" stopOpacity="0" />
        </radialGradient>
      </defs>
      {[8, 20, 32].map((x) => (
        <g className="loading-track" transform={`translate(${x} 11)`} key={x}>
          <g className="loading-dot">
            <circle r="6.5" fill={`url(#${halo})`} />
            <circle r="3" fill={`url(#${color})`} />
          </g>
        </g>
      ))}
    </svg>
  );
}
