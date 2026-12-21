/**
 * BoxesToReviewBox — the /admin/boxes tab's "To review" summary box (issue
 * #677, "fold Photo review and Sponsor requests into the Blessing Boxes
 * tab"): "N to review: X photos (Y reported by a visitor) and Z sponsor
 * requests," with a "Review N boxes" link (#992; was "Show them") that applies the table's own "To
 * review" filter via `?show=review` (src/app/(site)/admin/boxes/page.tsx reads it
 * server-side into AllBoxesTable's `initialShowReview` prop — same
 * `?show=review` convention #674 established for the Places tab's
 * ToReviewSummaryBox.tsx). Replaces BoxesWaitingChips.tsx entirely (task
 * spec: "BoxesWaitingChips goes away too").
 *
 * Plain server component, not a client one — a single Link needs no
 * interactive state of its own (same "presentational" posture
 * WaitingToPublishBox.tsx already takes for a comparable summary box).
 * Renders nothing when there's nothing pending, same "hide when empty"
 * convention every other summary box on this app's admin pages follows.
 */

import Link from "next/link";
import { pluralize } from "@/lib/pluralize";
import { BOXES_REVIEW_HREF } from "@/lib/useReviewLinkJump";
import { cardSlimClass, secondaryButtonClass } from "@/lib/adminCardStyles";

export interface BoxesToReviewBoxProps {
  /** Boxes with at least one photo or sponsor request pending — the "N" in the summary line, and what the "To review" chip/column count matches. */
  reviewingBoxCount: number;
  /** Every pending/flagged photo across every box (not just the one this box's own table column can show per row) — the old /admin/box-photos queue's own count, so "counts match the old tabs" holds. */
  photosCount: number;
  /** The subset of photosCount that's flagged (reported by a visitor), not merely a new upload. */
  flaggedPhotosCount: number;
  /** Every pending sponsor request across every box — the old /admin/box-adopters queue's own count. */
  sponsorRequestsCount: number;
}

export default function BoxesToReviewBox({
  reviewingBoxCount,
  photosCount,
  flaggedPhotosCount,
  sponsorRequestsCount,
}: BoxesToReviewBoxProps) {
  if (reviewingBoxCount === 0) return null;

  return (
    <div className={cardSlimClass}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold tabular-nums text-[var(--color-ink-700)]">
          {reviewingBoxCount} to review: {pluralize(photosCount, "photo")}
          {flaggedPhotosCount > 0 && ` (${flaggedPhotosCount} reported by a visitor)`} and{" "}
          {pluralize(sponsorRequestsCount, "sponsor request")}
        </p>
        {/* #992: the same first button as the Places summary box, saying what
            it shows. The list scrolls its count line to the top and focuses it
            (AllBoxesTable); scroll={false} so the framework doesn't undo that. */}
        <Link href={BOXES_REVIEW_HREF} scroll={false} className={secondaryButtonClass}>
          Review {reviewingBoxCount} {reviewingBoxCount === 1 ? "box" : "boxes"}
        </Link>
      </div>
    </div>
  );
}
