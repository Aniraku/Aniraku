export interface TimelineSkipSegment {
  start: number;
  end: number;
}
export interface TimelineSkipSegments {
  intro?: TimelineSkipSegment | null;
  outro?: TimelineSkipSegment | null;
}
export const TIMELINE_MARKER_DEFINITIONS: Readonly<
  Record<string, Readonly<{ label: string; color: string }>>
>;
export function formatTimelineTime(seconds: number): string;
export function getTimelineMarkers(
  segments?: TimelineSkipSegments,
  duration?: number,
): unknown[];
export function getTimelineHoverState(args?: {
  ratio?: number;
  duration?: number;
  segments?: TimelineSkipSegments;
}): unknown;
export interface TimelineHoverOptions {
  /** Hover frame element, stacked above the time label inside the tooltip. */
  frame?: HTMLElement | null;
  /** Element whose pointer events drive the tooltip; defaults to the track. */
  pointerTarget?: Element | null;
  /** Element the tooltip floats in; defaults to document.body. */
  mount?: Element | null;
}
export function createTimelineHoverPreview(
  video: HTMLVideoElement | null,
  progressInner: Element | null,
  getSegments?: () => TimelineSkipSegments,
  options?: TimelineHoverOptions,
): { refresh: () => void; cleanup: () => void; reposition: () => void };
