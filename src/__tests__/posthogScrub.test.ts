import { describe, test, expect } from "vitest";
import { scrubErrorText, scrubLocation } from "@/lib/errorScrub";
import {
  isAlertTokenPath,
  isSensitivePath,
  mapStrings,
  maskCapturedNetworkRequest,
  scrubPostHogEvent,
} from "@/lib/posthogScrub";

describe("scrubLocation", () => {
  test("strips ?t= token from /alerts/confirm and /alerts/stop URLs", () => {
    expect(scrubLocation("https://pueblofoodmap.com/alerts/confirm?t=secret1234567890abcdef")).toBe(
      "https://pueblofoodmap.com/alerts/confirm",
    );
    expect(scrubLocation("/alerts/stop?t=abc123&extra=1#hash")).toBe("/alerts/stop");
    expect(scrubLocation("https://pueblofoodmap.com/es/alerts/confirm?t=tok")).toBe(
      "https://pueblofoodmap.com/es/alerts/confirm",
    );
    expect(scrubLocation("https://pueblofoodmap.com/api/public/alerts/stop?t=tok")).toBe(
      "https://pueblofoodmap.com/api/public/alerts/stop",
    );
  });

  test("strips trailing-slash and URL-encoded alert token URLs", () => {
    expect(scrubLocation("https://pueblofoodmap.com/alerts/confirm/?t=secret123")).toBe(
      "https://pueblofoodmap.com/alerts/confirm/",
    );
    expect(scrubLocation("https://pueblofoodmap.com/alerts/confirm%3Ft%3Dsecret123")).toBe(
      "https://pueblofoodmap.com/alerts/confirm",
    );
    expect(scrubLocation("https%3A%2F%2Fpueblofoodmap.com%2Falerts%2Fstop%3Ft%3Dsecret123")).toBe(
      "https%3A%2F%2Fpueblofoodmap.com%2Falerts%2Fstop",
    );
  });

  test("preserves normal public URLs and UTM params", () => {
    const url = "https://pueblofoodmap.com/food-pantries?utm_source=flyer&utm_campaign=fall";
    expect(scrubLocation(url)).toBe(url);
  });
});

describe("scrubErrorText", () => {
  test("does not scrub bare ::, CSS pseudo-elements, or clock times while still scrubbing IPv6 addresses", () => {
    expect(scrubErrorText("Error in ::before and ::after and std::vector at 12:34:56")).toBe(
      "Error in ::before and ::after and std::vector at 12:34:56",
    );
    expect(scrubErrorText("Client ::1 and 2001:db8::8a2e:370:7334 and ::ffff:192.0.2.1")).toBe(
      "Client [ip] and [ip] and [ip]",
    );
  });
  test("strips emails, phones, IPs, query strings, bearer tokens, API keys, and opaque tokens while keeping UUIDs", () => {
    const uuid = "550e8400-e29b-41d4-a716-446655440000";
    const input =
      `Failed for jane.doe@example.com phone (719) 555-0199 from 203.0.113.42 ` +
      `at /admin/places?q=Jane#top Bearer supersecret999 phc_abcdef1234567890 ` +
      `tok_123456789012345678901234 id=${uuid}`;
    const out = scrubErrorText(input);
    expect(out).not.toContain("jane.doe@example.com");
    expect(out).not.toContain("555-0199");
    expect(out).not.toContain("203.0.113.42");
    expect(out).not.toContain("q=Jane");
    expect(out).not.toContain("supersecret999");
    expect(out).not.toContain("phc_abcdef1234567890");
    expect(out).not.toContain("tok_123456789012345678901234");
    expect(out).toContain(uuid);
    expect(out).toContain("[email]");
    expect(out).toContain("[phone]");
    expect(out).toContain("[ip]");
    expect(out).toContain("Bearer [redacted]");
    expect(out).toContain("[secret]");
  });
});

describe("posthogScrub", () => {
  test("classifies sensitive and alert-token paths", () => {
    expect(isAlertTokenPath("/alerts/confirm")).toBe(true);
    expect(isAlertTokenPath("/alerts/stop?t=abc")).toBe(true);
    expect(isAlertTokenPath("/es/alerts/confirm")).toBe(true);
    expect(isAlertTokenPath("/venue/pantry-1")).toBe(false);

    expect(isSensitivePath("/alerts/confirm")).toBe(true);
    expect(isSensitivePath("/events/share")).toBe(true);
    expect(isSensitivePath("/feedback")).toBe(true);
    expect(isSensitivePath("/suggest")).toBe(true);
    expect(isSensitivePath("/report/pantry-1")).toBe(true);
    expect(isSensitivePath("/venue/pantry-1")).toBe(false);
  });

  test("mapStrings scrubs object keys and merges array collisions for $$heatmap", () => {
    const ts = new Date("2026-12-07T12:00:00.000Z");
    const event = {
      event: "$$heatmap",
      timestamp: ts,
      properties: {
        $current_url: "https://pueblofoodmap.com/alerts/confirm?t=tokenA",
        $heatmap_data: {
          "https://pueblofoodmap.com/alerts/confirm?t=tokenA": [{ x: 10, y: 20 }],
          "https://pueblofoodmap.com/alerts/confirm?t=tokenB": [{ x: 30, y: 40 }],
        },
      },
    };

    const scrubbed = scrubPostHogEvent(event);
    expect(scrubbed.timestamp).toBe(ts);
    expect(scrubbed.timestamp instanceof Date).toBe(true);
    expect(scrubbed.properties.$current_url).toBe("https://pueblofoodmap.com/alerts/confirm");
    expect(scrubbed.properties.$heatmap_data).toEqual({
      "https://pueblofoodmap.com/alerts/confirm": [
        { x: 10, y: 20 },
        { x: 30, y: 40 },
      ],
    });
  });

  test("strips $el_text, $elements, and $elements_chain on sensitive routes, keeps them on public map/venue routes", () => {
    const sensitive = scrubPostHogEvent({
      event: "$autocapture",
      properties: {
        $pathname: "/events/share",
        $el_text: "Jane Doe private note",
        $elements: [{ text: "Jane" }],
        $elements_chain: 'div:text="Jane"',
        custom: "ok",
      },
    });
    expect(sensitive.properties).not.toHaveProperty("$el_text");
    expect(sensitive.properties).not.toHaveProperty("$elements");
    expect(sensitive.properties).not.toHaveProperty("$elements_chain");
    expect(sensitive.properties.custom).toBe("ok");

    const publicVenue = scrubPostHogEvent({
      event: "$autocapture",
      properties: {
        $pathname: "/venue/pueblo-pantry",
        $el_text: "Get directions",
        $elements: [{ tag_name: "a" }],
        $elements_chain: "a",
      },
    });
    expect(publicVenue.properties.$el_text).toBe("Get directions");
    expect(publicVenue.properties.$elements).toEqual([{ tag_name: "a" }]);
  });

  test("mapStrings preserves non-plain instances", () => {
    const d = new Date("2026-12-07T00:00:00Z");
    expect(mapStrings({ when: d }, (s) => s)).toEqual({ when: d });
  });

  test("maskCapturedNetworkRequest drops Mapbox walking directions URLs (raw GPS) and scrubs alert token URLs", () => {
    expect(
      maskCapturedNetworkRequest({
        name: "https://api.mapbox.com/directions/v5/mapbox/walking/-104.6091,38.2544;-104.6122,38.2601?geometries=geojson&access_token=pk.abc",
      }),
    ).toBeNull();
    expect(
      maskCapturedNetworkRequest({
        name: "https://pueblofoodmap.com/alerts/confirm?t=secret-token",
      }),
    ).toEqual({ name: "https://pueblofoodmap.com/alerts/confirm" });
    expect(
      maskCapturedNetworkRequest({
        name: "https://pueblofoodmap.com/api/public/blessing-boxes",
      }),
    ).toEqual({ name: "https://pueblofoodmap.com/api/public/blessing-boxes" });
  });
});
