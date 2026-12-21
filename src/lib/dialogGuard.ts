/**
 * isNativeDialogOpen — true when a native `<dialog>` (PhotoViewer.tsx, #508,
 * RouteStrip.tsx's Steps sheet, #531, or ShareEventForm's mobile preview, #976)
 * is showing modally anywhere in the document.
 *
 * WHY this exists: ScrollSheet.tsx (document capture-phase Escape listener) and
 * DesktopVenueWindow.tsx (document bubble-phase Escape listener) each own their
 * own Escape-to-dismiss handling. Checking `isNativeDialogOpen()` first ensures
 * Escape closes only an open modal `<dialog>` (such as PhotoViewer or Steps)
 * without also dismissing or collapsing the underlying card sheet.
 *
 * See vitest.setup.ts's note on why the jsdom Escape-closes-dialog polyfill
 * defers via `queueMicrotask` rather than closing synchronously: it must not
 * flip this to `false` before document keydown guards read it during the same
 * keydown dispatch.
 */
export function isNativeDialogOpen(): boolean {
  return typeof document !== "undefined" && document.querySelector("dialog[open]") !== null;
}
