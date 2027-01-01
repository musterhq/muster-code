/** "Fit width" zoom for a page `pageWidth` points wide in a pane `width` px wide: never wider than paper (1100 px).
 *  A converted Office document never fits below 100%, so its text keeps at least its point size in px (#1265 D30). */
export function fitZoom(width: number, pageWidth: number, converted: boolean): number {
  const fit = Math.min(width, 1100) / pageWidth;
  return converted ? Math.max(1, fit) : fit;
}
