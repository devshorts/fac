/** Neutral greys on white so diagrams read in light-mode viewers; meaning never rides on colour. */
export const SVG_COLOR = { stroke: '#333333', text: '#222222', fill: '#ffffff' } as const;

/** Pixels. */
const BOX_SIZING = {
  minBoxWidth: 120,
  /** Rough advance of one character, used to size boxes to the longest label. */
  charWidth: 7,
  boxPadding: 16,
} as const;

/** Pixels: wide enough for the longest label, never narrower than the minimum box. */
export function boxWidthFor(labels: readonly string[]): number {
  const longest = Math.max(0, ...labels.map(label => label.length));

  return Math.max(BOX_SIZING.minBoxWidth, longest * BOX_SIZING.charWidth + BOX_SIZING.boxPadding);
}

export function escapeXml(text: string): string {
  return text.replace(
    /[&<>"']/g,
    char => `&${{ '&': 'amp', '<': 'lt', '>': 'gt', '"': 'quot', "'": 'apos' }[char] ?? ''};`
  );
}

export function attrs(values: Record<string, number | string>): string {
  return Object.entries(values)
    .map(([name, value]) => `${name}="${escapeXml(String(value))}"`)
    .join(' ');
}

export function textElement(className: string, at: Record<string, number | string>, content: string): string {
  return `<text ${attrs({ class: className, ...at })}>${escapeXml(content)}</text>`;
}

/** The `url(#arrow)` marker that diagram arrows end in. */
export const ARROW_DEFS: readonly string[] = [
  '<defs>',
  '  <marker id="arrow" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse">',
  `    <path d="M 0 0 L 10 5 L 0 10 z" fill="${SVG_COLOR.stroke}"/>`,
  '  </marker>',
  '</defs>',
];
