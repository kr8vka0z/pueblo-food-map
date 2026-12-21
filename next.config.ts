/**
 * Next.js / vinext config: security headers (static CSP without nonces),
 * Workers-safe settings, and retired-path redirects.
 */
import type { NextConfig } from "next";

// Static CSP without nonces: nonces require dynamic rendering per request, which
// conflicts with static + dynamicParams=false pages. 'unsafe-inline' is required
// for RSC hydration scripts, inline React styles, and mapbox-gl DOM nodes.
// HSTS is intentionally omitted here because the Cloudflare zone sends it at the edge.
const CSP = [
  "default-src 'self'",
  // static.cloudflareinsights.com: edge-injected Web Analytics beacon; challenges.cloudflare.com: Turnstile.
  "script-src 'self' 'unsafe-inline' https://static.cloudflareinsights.com https://challenges.cloudflare.com",
  "style-src 'self' 'unsafe-inline'",
  // data:/blob: required for mapbox-gl canvas/sprite rendering.
  "img-src 'self' data: blob: https://api.mapbox.com https://*.tiles.mapbox.com",
  "font-src 'self'",
  // Mapbox API/tiles/telemetry plus Cloudflare Web Analytics reporting endpoint.
  "connect-src 'self' https://api.mapbox.com https://*.tiles.mapbox.com https://events.mapbox.com https://cloudflareinsights.com",
  // mapbox-gl runs tile processing in a blob: Web Worker.
  "worker-src 'self' blob:",
  "child-src blob:",
  "frame-src https://challenges.cloudflare.com",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  // report-uri (over report-to) needs no companion Report-To header and has full browser support.
  "report-uri /api/csp-report",
].join("; ");

const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: "geolocation=(self), camera=(self), microphone=(), payment=(), usb=()",
  },
  { key: "Content-Security-Policy", value: CSP },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Disable streaming metadata for all UAs so generateMetadata emits canonical
  // and hreflang inside <head> rather than <body> (Google ignores them in <body>).
  htmlLimitedBots: /.*/,
  // Dev-only: allows HMR over Tailscale HTTPS for iPhone geolocation checks.
  allowedDevOrigins: ["kyles-macbook-air.tail433d07.ts.net"],
  experimental: {
    // Enables next/navigation's forbidden() (HTTP 403 via src/app/(site)/forbidden.tsx).
    authInterrupts: true,
    // Multiple root layouts ((site)/ and es/) require app/global-not-found.tsx for unmatched URLs.
    globalNotFound: true,
  },
  images: {
    // Cloudflare Workers lacks the Node APIs Next.js image optimization requires.
    unoptimized: true,
  },
  // Do NOT add a `has`-query redirect on `source: "/"`: it 500'd the live homepage
  // on Cloudflare Workers despite a green build. Legacy ?venue= links are handled client-side.
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: securityHeaders,
      },
      {
        // Override Referrer-Policy on alert token routes so `?t=` never leaks in outbound Referers.
        source: "/alerts/:path*",
        headers: [{ key: "Referrer-Policy", value: "no-referrer" }],
      },
    ];
  },
  async redirects() {
    return [
      // Legacy pantry URL converted to a blessing box (dropped from published-venues.ts,
      // so dynamicParams=false would 404 before any page-level redirect could run).
      {
        source: "/venue/plentiful-blessing-box-216-w-routt-plentiful-1454",
        destination: "/?venue=plentiful-blessing-box-216-w-routt-plentiful-1454",
        permanent: true,
      },
      // Retired admin review routes moved to tab filters (307 so bookmarks aren't permanently cached).
      { source: "/admin/submissions", destination: "/admin/places?show=review&from=public", permanent: false },
      { source: "/admin/box-photos", destination: "/admin/boxes?show=review", permanent: false },
      { source: "/admin/box-adopters", destination: "/admin/boxes?show=review", permanent: false },
    ];
  },
};

export default nextConfig;
