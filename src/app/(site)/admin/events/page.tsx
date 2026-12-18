/**
 * /admin/events — the Events tab (#757): list of special events with name,
 * date, status and an edit link; "Add event" lives in the list's empty state
 * and above the table.
 *
 * Same chain as every admin page (AGENTS.md "Admin authentication"):
 * getAdminDb() gates the page and fails closed via handlePageAuthError. The
 * events READ deliberately fails soft on its own (`.catch`), apart from that gate: the
 * `events` table may not exist yet (the production migration is a manual
 * step), and a missing table must show EventsList's "couldn't load, retry"
 * panel, not a 500. Auth failures still redirect/403 as usual. Events are
 * live (no Publish step), so this page has no Publish panel.
 *
 * "Sent in by the public" (#883) sits above the list: pending "Share an
 * event" submissions, read the same fail-soft way (the event_submissions
 * table may not exist yet). A failed read shows no section rather than an
 * error, because the events list right under it already reports a D1 problem.
 */

import { headers } from "next/headers";
import { getAdminDb } from "@/lib/adminDb";
import { handlePageAuthError } from "@/lib/adminAuthErrors";
import { loadAdminNavCounts } from "@/lib/adminNavCounts";
import { loadEventList } from "@/lib/adminEventReads";
import AdminNav from "@/components/AdminNav";
import EventsList from "@/components/EventsList";
import EventSubmissionsList from "@/components/EventSubmissionsList";
import { pageBodyClass, pageTitleClass } from "@/lib/adminCardStyles";
import { loadPendingEventSubmissions } from "@/lib/eventSubmissions";
import { adminPageMetadata } from "@/lib/site";

export const metadata = adminPageMetadata("Events", "/admin/events");

export default async function AdminEventsPage({ searchParams }: { searchParams?: Promise<{ show?: string }> } = {}) {
  const { show } = searchParams ? await searchParams : {};
  const { db, identity } = await getAdminDb(await headers()).catch(handlePageAuthError);
  const [events, navCounts, submissions] = await Promise.all([
    loadEventList(db).catch(() => null), // null = "couldn't load" state, see header
    loadAdminNavCounts(db),
    loadPendingEventSubmissions(db).catch(() => []),
  ]);

  return (
    <div className="min-h-screen bg-[var(--color-bone-50)]">
      <AdminNav email={identity.email} active="events" counts={navCounts} showActivity={identity.isOwner === true} />
      <main id="admin-main" tabIndex={-1} className={pageBodyClass}>
        <h2 className={pageTitleClass}>Events</h2>
        <EventSubmissionsList items={submissions} />
        {/* key: a navigation that changes the address (the Events tab from
            ?show=past) remounts the list, so its chips follow the address. */}
        <EventsList key={show ?? ""} events={events} now={new Date().toISOString()} initialShow={show} />
      </main>
    </div>
  );
}
