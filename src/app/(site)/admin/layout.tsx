/**
 * src/app/(site)/admin/layout.tsx — thin shell for every `/admin/*` page (#971).
 *
 * Deliberately performs NO auth or D1 reads so `/admin/login` never hits a
 * redirect loop (each protected page continues to enforce `getAdminDb()` and
 * render `<AdminNav />` directly — see AdminNav.tsx's header). Its only job is
 * mounting `<AdminErrorCapture />` (memory-only, error-only PostHog capture)
 * across every admin route.
 */
import type { ReactNode } from "react";
import AdminErrorCapture from "@/components/AdminErrorCapture";

export default function AdminLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <>
      <AdminErrorCapture />
      {children}
    </>
  );
}
