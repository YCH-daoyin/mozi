/**
 * The skeleton's icons: four linear glyphs, drawn inline.
 *
 * Inline SVG rather than an icon font or an emoji: no network request, no second
 * dependency, and `currentColor` means one icon works on every surface. Stroke
 * weight is 1.5 at 20px to match the restrained weight of the copy.
 *
 * @module dsh-plugin-ui-copilot/client/ui/icon
 */

const PATHS = {
  shield: <path d="M10 2.75 4.75 4.9v4.2c0 3.3 2.1 6.3 5.25 7.15 3.15-.85 5.25-3.85 5.25-7.15V4.9L10 2.75Z" />,
  coins: (
    <>
      <ellipse cx="10" cy="5.6" rx="5.4" ry="2.4" />
      <path d="M4.6 5.6v4.4c0 1.33 2.42 2.4 5.4 2.4s5.4-1.07 5.4-2.4V5.6" />
      <path d="M4.6 10v4.4c0 1.33 2.42 2.4 5.4 2.4s5.4-1.07 5.4-2.4V10" />
    </>
  ),
  pulse: <path d="M2.8 10.4h3l1.8-4.2 2.6 8 2-5.4 1.2 1.6h3.8" />,
  scroll: (
    <>
      <rect x="4.6" y="3.2" width="10.8" height="13.6" rx="1.6" />
      <path d="M7.2 7h5.6M7.2 10h5.6M7.2 13h3.4" />
    </>
  ),
  spark: <path d="M10 2.8v3.4M10 13.8v3.4M2.8 10h3.4M13.8 10h3.4M5 5l2.2 2.2M12.8 12.8 15 15M15 5l-2.2 2.2M7.2 12.8 5 15" />,
  code: <path d="M7.4 6.6 3.8 10l3.6 3.4M12.6 6.6 16.2 10l-3.6 3.4" />,
}

/**
 * One icon.
 * @param root0 - props.
 * @param root0.name - glyph name.
 * @param root0.size - pixel size, default 20.
 * @returns the svg element.
 */
export function Icon({ name, size = 20 }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {PATHS[name] ?? PATHS.spark}
    </svg>
  )
}
