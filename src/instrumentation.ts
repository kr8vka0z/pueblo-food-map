/**
 * instrumentation.ts — Next.js instrumentation hook loaded automatically by
 * vinext (#971, matching Rescue Ready #1118).
 *
 * Every unhandled crash during SSR, a route handler, or a Server Action is
 * reported once to PostHog Error Tracking with the scrubbed path and route
 * pattern. vinext's accompanying `[vinext]` console.error is skipped by
 * `installConsoleErrorCapture` so each crash is reported once.
 */
import type { Instrumentation } from "next";
import { reportError } from "@/lib/posthogError";

export const onRequestError: Instrumentation.onRequestError = (error, request, context) => {
  reportError(error, {
    source: "request",
    path: request.path,
    routeType: context.routeType,
    routePath: context.routePath,
  });
};
