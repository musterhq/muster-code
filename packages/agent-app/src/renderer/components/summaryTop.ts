/** The gap the summary card keeps from what is above it. */
const CARD_GAP = 10;

/**
 * Where the card's top edge goes, in the conversation's own coordinates: a gap below the header, and below anything the chat shows between the
 * header and the transcript (a fork or import origin, a "Stopped" recovery notice), so the pill never sits on top of a notice's text.
 */
export function summaryTopFor(boxTop: number, headBottom: number, bannerBottoms: readonly number[]): number {
  const lowest = Math.max(headBottom, ...bannerBottoms.filter(Number.isFinite));
  return Math.max(0, Math.round(lowest - boxTop)) + CARD_GAP;
}
