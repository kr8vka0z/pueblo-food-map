# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog 1.1.0](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning 2.0.0](https://semver.org/spec/v2.0.0.html).

<!-- New sections are written at release time by .github/workflows/release.yml,
     directly below the Unreleased heading (see AGENTS.md "Release schedule");
     don't edit by hand. 0.1.7 and older are the release-please era, kept as-is. -->

## [Unreleased]

## [1.6.1] - 2026-12-28

### Fixed

- Pantry and meal site cards no longer show a "See hours on Plentiful" button that led nowhere useful, because Plentiful closed its public directory. ([#1027](https://github.com/kr8vka0z/pueblo-food-map/issues/1027))

## [1.6.0] - 2026-12-21

### New

- Admins can now review suggested place changes one card at a time in a swipe deck, approve or reject them on a single screen with undo, and see each changed line highlighted in place. ([#996](https://github.com/kr8vka0z/pueblo-food-map/pull/996), [#1005](https://github.com/kr8vka0z/pueblo-food-map/pull/1005))
- A monthly check against official USDA SNAP and Colorado WIC store lists now sends review suggestions when a store's benefit status changes. ([#939](https://github.com/kr8vka0z/pueblo-food-map/pull/939))
- Local special events can now be added and managed through a dedicated events API for the site's event tool. ([#990](https://github.com/kr8vka0z/pueblo-food-map/pull/990))

### Improved

- Public pages, buttons, forms, and footer links have larger tap targets, clearer focus rings, clickable contact links, and cleaner English and Spanish wording. ([#960](https://github.com/kr8vka0z/pueblo-food-map/pull/960))
- The admin Dashboard opens much faster using hourly saved numbers instead of waiting on outside services, and admin pages load with fewer delays. ([#993](https://github.com/kr8vka0z/pueblo-food-map/pull/993), [#994](https://github.com/kr8vka0z/pueblo-food-map/pull/994))
- Admin pages (the header, Dashboard, Places and Blessing Boxes lists, Events, Activity, and place edit forms) now fit phone screens cleanly with clearer sections and steadier loading. ([#961](https://github.com/kr8vka0z/pueblo-food-map/pull/961), [#997](https://github.com/kr8vka0z/pueblo-food-map/pull/997), [#998](https://github.com/kr8vka0z/pueblo-food-map/pull/998), [#999](https://github.com/kr8vka0z/pueblo-food-map/pull/999), [#1000](https://github.com/kr8vka0z/pueblo-food-map/pull/1000))
- Walking directions and the mobile event preview now use lighter native panels instead of a third-party drawer. ([#977](https://github.com/kr8vka0z/pueblo-food-map/pull/977))
- Privacy-respecting usage reporting now includes a dismissible notice, better error tracking, and stricter scrubbing of personal tokens and directions. ([#972](https://github.com/kr8vka0z/pueblo-food-map/pull/972), [#973](https://github.com/kr8vka0z/pueblo-food-map/pull/973))

### Fixed

- The home screen no longer shifts on phones when upcoming events finish loading. ([#975](https://github.com/kr8vka0z/pueblo-food-map/pull/975))
- The admin Dashboard now shows the true count of active empty-box email subscribers, avoids a chart loading error, and glides smoothly when switching time ranges. ([#1002](https://github.com/kr8vka0z/pueblo-food-map/pull/1002), [#1003](https://github.com/kr8vka0z/pueblo-food-map/pull/1003), [#1012](https://github.com/kr8vka0z/pueblo-food-map/pull/1012))
- Suggestion previews in admin now show monthly schedules instead of "Hours unknown". ([#941](https://github.com/kr8vka0z/pueblo-food-map/pull/941))
- Blessing box photos keep showing even when more than 100 boxes are live, and malformed alert requests return a clean error. ([#1006](https://github.com/kr8vka0z/pueblo-food-map/pull/1006))
- Security updates. ([#967](https://github.com/kr8vka0z/pueblo-food-map/pull/967), [#989](https://github.com/kr8vka0z/pueblo-food-map/pull/989))

## [1.5.2] - 2026-11-19

### Fixed

- Search engines and link previews now always see each venue page's title and description. ([#949](https://github.com/kr8vka0z/pueblo-food-map/pull/949))

## [1.5.1] - 2026-11-13

### Fixed

- The guided tour now highlights the sponsor section and the email-alert link on a Blessing Box card one at a time, so the highlight no longer spills across the card or off the screen. ([#934](https://github.com/kr8vka0z/pueblo-food-map/pull/934))

## [1.5.0] - 2026-11-13

### New

- Anyone can now send in a food event from a new "Share an event" page, with a live preview of the event card, and an admin reviews it before it appears on the map. ([#886](https://github.com/kr8vka0z/pueblo-food-map/pull/886))
- Event cards have a customizable action button (such as Sign up, Tickets or Donate) and show the venue name next to the address. ([#884](https://github.com/kr8vka0z/pueblo-food-map/pull/884))

### Improved

- The public site has a refreshed look, with softer hover colors, a Call, Website, Share and Save row on each place card, switch-style filters with counts, and smoother sliding panels. ([#918](https://github.com/kr8vka0z/pueblo-food-map/pull/918), [#922](https://github.com/kr8vka0z/pueblo-food-map/pull/922))
- On phones, the place card now slides up and scrolls in one smooth swipe, like other maps apps. ([#925](https://github.com/kr8vka0z/pueblo-food-map/pull/925))
- Every admin page has a new, consistent look with larger buttons and easier-to-read fields. ([#930](https://github.com/kr8vka0z/pueblo-food-map/pull/930))
- Search results show clearer titles, such as which stores accept SNAP/EBT, and the map gives up on finding your location sooner. ([#924](https://github.com/kr8vka0z/pueblo-food-map/pull/924))

### Fixed

- The home screen no longer jumps around while loading on phones. ([#924](https://github.com/kr8vka0z/pueblo-food-map/pull/924))
- The weekly venue data refresh works again after failing for two weeks. ([#892](https://github.com/kr8vka0z/pueblo-food-map/pull/892))
- Fourteen small problems are fixed, including walking directions shifting when your location updates, "Back to map" on Spanish pages, buttons that stayed active during a photo upload, and a wrong "no longer valid" message on alert links. ([#906](https://github.com/kr8vka0z/pueblo-food-map/pull/906))
- Admins' reasons for rejecting a suggestion are now saved, and the Activity log shows the right day on clock-change days. ([#905](https://github.com/kr8vka0z/pueblo-food-map/pull/905))

## [1.4.1] - 2026-11-05

### Fixed

- On laptops and tablets, the menu bar at the bottom of the map is now a compact bar in the middle instead of stretching across the whole screen. ([#888](https://github.com/kr8vka0z/pueblo-food-map/pull/888))

## [1.4.0] - 2026-11-01

### New

- The menu and footer now have a Roadmap link (in Spanish, "Ideas y novedades"). ([#864](https://github.com/kr8vka0z/pueblo-food-map/pull/864))
- The weekly data refresh now reads venue websites and sends suggested changes to the admin review queue. ([#845](https://github.com/kr8vka0z/pueblo-food-map/pull/845))

### Improved

- Returning visitors see the map screen's search bar and bottom bar right away instead of a blank page. ([#868](https://github.com/kr8vka0z/pueblo-food-map/pull/868))
- Pages load faster on slow phones, and map pins pan more smoothly. ([#863](https://github.com/kr8vka0z/pueblo-food-map/pull/863), [#847](https://github.com/kr8vka0z/pueblo-food-map/pull/847))
- The place card on desktop now always shows full details, and the last small buttons are bigger and easier to tap. ([#864](https://github.com/kr8vka0z/pueblo-food-map/pull/864))

### Fixed

- Admins can now approve older suggestion cards even after a venue's last-checked date has changed. ([#867](https://github.com/kr8vka0z/pueblo-food-map/pull/867))
- Duplicate suggestion cards disappear once one of them is approved, so admins no longer see a false error. ([#851](https://github.com/kr8vka0z/pueblo-food-map/pull/851))
- Saved blessing boxes now show up in the Saved list on every page. ([#847](https://github.com/kr8vka0z/pueblo-food-map/pull/847))
- Visitors who move from a public page into the admin area are no longer tracked there. ([#863](https://github.com/kr8vka0z/pueblo-food-map/pull/863))

## [1.3.2] - 2026-10-27

### Fixed

- Security updates. ([#859](https://github.com/kr8vka0z/pueblo-food-map/pull/859))

## [1.3.1] - 2026-10-25

No changes for visitors or administrators.

## [1.3.0] - 2026-10-25

### New

- The menu now has a Donate card that opens the donation page in a new tab. ([#825](https://github.com/kr8vka0z/pueblo-food-map/pull/825))
- The weekly data refresh now also checks Care and Share listings and sends suggested changes and new places to the review queue. ([#832](https://github.com/kr8vka0z/pueblo-food-map/pull/832))
- Admins can mark a field as "The venue told us" with a note, so automatic updates never overwrite it. ([#830](https://github.com/kr8vka0z/pueblo-food-map/pull/830))

### Improved

- Footer links and the "Open in Google Maps" link are bigger and easier to tap on phones. ([#825](https://github.com/kr8vka0z/pueblo-food-map/pull/825))
- A venue's "last verified" date now changes only when a person confirms it, not when the weekly refresh simply downloads its info. ([#830](https://github.com/kr8vka0z/pueblo-food-map/pull/830))
- Several venue website fixes, including two removals, are queued for admin review. ([#830](https://github.com/kr8vka0z/pueblo-food-map/pull/830))

### Fixed

- Monthly hours on admin review cards now show as readable text instead of "[object Object]". ([#832](https://github.com/kr8vka0z/pueblo-food-map/pull/832))

## [1.2.2] - 2026-10-25

### Improved

- The Blessing Box need is now labeled "Drinks" (Bebidas in Spanish) everywhere, including the admin check-ins list. ([#812](https://github.com/kr8vka0z/pueblo-food-map/pull/812))
- The admin Dashboard's "Places to review" card now says how many items came from the public and how many from the data refresh. ([#813](https://github.com/kr8vka0z/pueblo-food-map/pull/813))
- Pages without their own description, such as the "not found" page, now show the homepage description when shared or searched. ([#814](https://github.com/kr8vka0z/pueblo-food-map/pull/814))
- Security updates. ([#819](https://github.com/kr8vka0z/pueblo-food-map/pull/819), [#821](https://github.com/kr8vka0z/pueblo-food-map/pull/821), [#828](https://github.com/kr8vka0z/pueblo-food-map/pull/828))

### Fixed

- The "Suggest a place" form now rejects invalid category values instead of accepting them. ([#796](https://github.com/kr8vka0z/pueblo-food-map/pull/796))

## [1.2.1] - 2026-10-19

### Fixed

- The admin Dashboard's visitor and map-usage numbers load reliably again, including the 90-day view, instead of showing "unavailable". ([#816](https://github.com/kr8vka0z/pueblo-food-map/pull/816))

## [1.2.0] - 2026-10-18

### New

- A guided tour walks you through the map: how to search, use Filters, open a place's card, find food near you, see your Saved places, and check in at a Blessing Box. Start it from the welcome screen's "Take a tour" button or from the Menu. ([#785](https://github.com/kr8vka0z/pueblo-food-map/pull/785)) ([#786](https://github.com/kr8vka0z/pueblo-food-map/pull/786)) ([#787](https://github.com/kr8vka0z/pueblo-food-map/pull/787))
- A credit line for The Styx Group, who designed, built and manage Pueblo Food Map, now appears in the footer and in the Menu. ([#776](https://github.com/kr8vka0z/pueblo-food-map/pull/776)) ([#777](https://github.com/kr8vka0z/pueblo-food-map/pull/777))

### Improved

- Security updates. ([#784](https://github.com/kr8vka0z/pueblo-food-map/pull/784))

### Fixed

- Clicking a map pin now closes the "see all places as a list" search popup instead of leaving it open next to the place card, and the "Happening now" banner no longer pokes out from behind it. ([#774](https://github.com/kr8vka0z/pueblo-food-map/pull/774))

## [1.1.0] - 2026-10-04

### New

- When "Find food near me" can't get your location, we automatically try again, and if it still can't find you, a card explains why and offers other ways to find food, like seeing every place as a list. ([#740](https://github.com/kr8vka0z/pueblo-food-map/pull/740)) ([#741](https://github.com/kr8vka0z/pueblo-food-map/pull/741))

## [1.0.0] - 2026-09-29

Pueblo Food Map's public launch. Everything added since June.

### New

- Blessing Boxes are on the map: open a box's card to see whether it is stocked, check in when you use it, and read its recent activity. ([#470](https://github.com/kr8vka0z/pueblo-food-map/issues/470)) ([#471](https://github.com/kr8vka0z/pueblo-food-map/issues/471)) ([#472](https://github.com/kr8vka0z/pueblo-food-map/issues/472)) ([#473](https://github.com/kr8vka0z/pueblo-food-map/issues/473)) ([#476](https://github.com/kr8vka0z/pueblo-food-map/issues/476)) ([#552](https://github.com/kr8vka0z/pueblo-food-map/issues/552))
- Blessing Box cards have photos, a "what would help next time?" note, box and sponsor counts, and a full-size photo viewer with a "Please update this box" button. ([#490](https://github.com/kr8vka0z/pueblo-food-map/issues/490)) ([#503](https://github.com/kr8vka0z/pueblo-food-map/issues/503)) ([#505](https://github.com/kr8vka0z/pueblo-food-map/issues/505)) ([#517](https://github.com/kr8vka0z/pueblo-food-map/issues/517)) ([#518](https://github.com/kr8vka0z/pueblo-food-map/issues/518)) ([#521](https://github.com/kr8vka0z/pueblo-food-map/issues/521))
- Neighbors can sponsor a Blessing Box and sign up for email alerts, and subscribers are emailed when a box runs low, runs out, or is restocked. ([#491](https://github.com/kr8vka0z/pueblo-food-map/issues/491)) ([#494](https://github.com/kr8vka0z/pueblo-food-map/issues/494)) ([#498](https://github.com/kr8vka0z/pueblo-food-map/issues/498)) ([#683](https://github.com/kr8vka0z/pueblo-food-map/issues/683))
- The whole site is available in Spanish at /es, with its own pages that search engines can find. ([#695](https://github.com/kr8vka0z/pueblo-food-map/issues/695)) ([#697](https://github.com/kr8vka0z/pueblo-food-map/issues/697)) ([#698](https://github.com/kr8vka0z/pueblo-food-map/issues/698))
- A new bottom bar on phones (a floating bar on tablets) gives quick access to Saved places, Boxes and Help, and Help lists food assistance programs in collapsible cards. ([#449](https://github.com/kr8vka0z/pueblo-food-map/issues/449)) ([#455](https://github.com/kr8vka0z/pueblo-food-map/issues/455)) ([#463](https://github.com/kr8vka0z/pueblo-food-map/issues/463)) ([#465](https://github.com/kr8vka0z/pueblo-food-map/issues/465)) ([#520](https://github.com/kr8vka0z/pueblo-food-map/issues/520)) ([#453](https://github.com/kr8vka0z/pueblo-food-map/issues/453)) ([#454](https://github.com/kr8vka0z/pueblo-food-map/issues/454))
- Search has a Filters panel with multi-category choices, and a Map/List switch built into the search bar. ([#519](https://github.com/kr8vka0z/pueblo-food-map/issues/519)) ([#540](https://github.com/kr8vka0z/pueblo-food-map/issues/540)) ([#446](https://github.com/kr8vka0z/pueblo-food-map/issues/446)) ([#522](https://github.com/kr8vka0z/pueblo-food-map/issues/522))
- Step-by-step walking directions, with a slim route strip so you can still see the map while you walk. ([#556](https://github.com/kr8vka0z/pueblo-food-map/issues/556)) ([#523](https://github.com/kr8vka0z/pueblo-food-map/issues/523)) ([#245](https://github.com/kr8vka0z/pueblo-food-map/issues/245))
- Places with hours that change from month to month now show their real schedule. ([#628](https://github.com/kr8vka0z/pueblo-food-map/issues/628))
- Pueblo Food Map can be installed like an app on your phone and shows a basic page when you are offline. ([#638](https://github.com/kr8vka0z/pueblo-food-map/issues/638)) ([#651](https://github.com/kr8vka0z/pueblo-food-map/issues/651))
- On desktop, place cards, Saved and the Menu open in one panel on the right, so nothing hides behind the search bar. ([#688](https://github.com/kr8vka0z/pueblo-food-map/issues/688))
- New pages list all food pantries, SNAP/WIC stores, community gardens and Blessing Boxes, with a short FAQ. ([#710](https://github.com/kr8vka0z/pueblo-food-map/issues/710)) ([#712](https://github.com/kr8vka0z/pueblo-food-map/issues/712))
- Every place has an answer-first page with a plain summary, hours and nearby places, making it easier to find in search. ([#705](https://github.com/kr8vka0z/pueblo-food-map/issues/705)) ([#706](https://github.com/kr8vka0z/pueblo-food-map/issues/706)) ([#274](https://github.com/kr8vka0z/pueblo-food-map/issues/274)) ([#275](https://github.com/kr8vka0z/pueblo-food-map/issues/275)) ([#276](https://github.com/kr8vka0z/pueblo-food-map/issues/276)) ([#277](https://github.com/kr8vka0z/pueblo-food-map/issues/277)) ([#692](https://github.com/kr8vka0z/pueblo-food-map/issues/692)) ([#717](https://github.com/kr8vka0z/pueblo-food-map/issues/717))
- Admins can sign in with a 6-digit code sent by email (or a passkey), and every sign-in is recorded in an owner-only Activity log. ([#319](https://github.com/kr8vka0z/pueblo-food-map/issues/319)) ([#321](https://github.com/kr8vka0z/pueblo-food-map/issues/321)) ([#326](https://github.com/kr8vka0z/pueblo-food-map/issues/326)) ([#327](https://github.com/kr8vka0z/pueblo-food-map/issues/327)) ([#328](https://github.com/kr8vka0z/pueblo-food-map/issues/328)) ([#329](https://github.com/kr8vka0z/pueblo-food-map/issues/329)) ([#693](https://github.com/kr8vka0z/pueblo-food-map/issues/693)) ([#691](https://github.com/kr8vka0z/pueblo-food-map/issues/691))
- Admins can add, edit, review and publish places, with a Dashboard, one Places review list, and location maps. ([#242](https://github.com/kr8vka0z/pueblo-food-map/issues/242)) ([#261](https://github.com/kr8vka0z/pueblo-food-map/issues/261)) ([#263](https://github.com/kr8vka0z/pueblo-food-map/issues/263)) ([#264](https://github.com/kr8vka0z/pueblo-food-map/issues/264)) ([#266](https://github.com/kr8vka0z/pueblo-food-map/issues/266)) ([#259](https://github.com/kr8vka0z/pueblo-food-map/issues/259)) ([#268](https://github.com/kr8vka0z/pueblo-food-map/issues/268)) ([#564](https://github.com/kr8vka0z/pueblo-food-map/issues/564)) ([#686](https://github.com/kr8vka0z/pueblo-food-map/issues/686))
- Place details stay fresh automatically: the site checks sources for changes, and admins approve suggested edits, including quick bulk approval of date-only updates. ([#388](https://github.com/kr8vka0z/pueblo-food-map/issues/388)) ([#391](https://github.com/kr8vka0z/pueblo-food-map/issues/391)) ([#395](https://github.com/kr8vka0z/pueblo-food-map/issues/395)) ([#399](https://github.com/kr8vka0z/pueblo-food-map/issues/399)) ([#417](https://github.com/kr8vka0z/pueblo-food-map/issues/417)) ([#424](https://github.com/kr8vka0z/pueblo-food-map/issues/424)) ([#637](https://github.com/kr8vka0z/pueblo-food-map/issues/637)) ([#624](https://github.com/kr8vka0z/pueblo-food-map/issues/624))

### Improved

- Phone cards for places and Blessing Boxes are easier to use: swipe up to read more, with the most important details first, and phone numbers look like links and call when tapped. ([#683](https://github.com/kr8vka0z/pueblo-food-map/issues/683)) ([#554](https://github.com/kr8vka0z/pueblo-food-map/issues/554)) ([#582](https://github.com/kr8vka0z/pueblo-food-map/issues/582)) ([#579](https://github.com/kr8vka0z/pueblo-food-map/issues/579))
- The map no longer hides places with unknown hours when "Open now" is on; they show "Hours unknown - call ahead", and freshness and notes are clearer. ([#385](https://github.com/kr8vka0z/pueblo-food-map/issues/385))
- Buttons and links are bigger and easier to tap, text is easier to read, and the screen edges work better on iPhones. ([#662](https://github.com/kr8vka0z/pueblo-food-map/issues/662)) ([#663](https://github.com/kr8vka0z/pueblo-food-map/issues/663)) ([#433](https://github.com/kr8vka0z/pueblo-food-map/issues/433)) ([#430](https://github.com/kr8vka0z/pueblo-food-map/issues/430)) ([#435](https://github.com/kr8vka0z/pueblo-food-map/issues/435)) ([#641](https://github.com/kr8vka0z/pueblo-food-map/issues/641)) ([#639](https://github.com/kr8vka0z/pueblo-food-map/issues/639))
- Pages open faster: the welcome screen shows right away, and the map and admin pages load sooner. ([#719](https://github.com/kr8vka0z/pueblo-food-map/issues/719)) ([#718](https://github.com/kr8vka0z/pueblo-food-map/issues/718)) ([#625](https://github.com/kr8vka0z/pueblo-food-map/issues/625)) ([#246](https://github.com/kr8vka0z/pueblo-food-map/issues/246)) ([#351](https://github.com/kr8vka0z/pueblo-food-map/issues/351)) ([#608](https://github.com/kr8vka0z/pueblo-food-map/issues/608))
- Public wording says "place" instead of "venue", and the Menu backdrop is warmer. ([#642](https://github.com/kr8vka0z/pueblo-food-map/issues/642))
- Suggesting a place now asks for your email so we can follow up. ([#243](https://github.com/kr8vka0z/pueblo-food-map/issues/243))
- The privacy policy now matches what we collect, and email addresses are deleted after 90 days. ([#443](https://github.com/kr8vka0z/pueblo-food-map/issues/443)) ([#444](https://github.com/kr8vka0z/pueblo-food-map/issues/444)) ([#616](https://github.com/kr8vka0z/pueblo-food-map/issues/616))
- Admins are protected from overwriting each other's edits when two people save the same place. ([#633](https://github.com/kr8vka0z/pueblo-food-map/issues/633))

### Fixed

- About 218 place and report pages that were showing "not found" are back. ([#392](https://github.com/kr8vka0z/pueblo-food-map/issues/392)) ([#405](https://github.com/kr8vka0z/pueblo-food-map/issues/405))
- The map no longer opens zoomed onto every place, and Walk asks for your location instead of starting downtown. Black triangles and a broken county outline are gone too. ([#244](https://github.com/kr8vka0z/pueblo-food-map/issues/244)) ([#249](https://github.com/kr8vka0z/pueblo-food-map/issues/249)) ([#245](https://github.com/kr8vka0z/pueblo-food-map/issues/245)) ([#569](https://github.com/kr8vka0z/pueblo-food-map/issues/569)) ([#572](https://github.com/kr8vka0z/pueblo-food-map/issues/572))
- Spanish visitors no longer see English page titles or English-only pages. ([#447](https://github.com/kr8vka0z/pueblo-food-map/issues/447)) ([#605](https://github.com/kr8vka0z/pueblo-food-map/issues/605)) ([#610](https://github.com/kr8vka0z/pueblo-food-map/issues/610))
- The bottom bar, search bar and Menu no longer cover or block each other. ([#544](https://github.com/kr8vka0z/pueblo-food-map/issues/544)) ([#548](https://github.com/kr8vka0z/pueblo-food-map/issues/548)) ([#533](https://github.com/kr8vka0z/pueblo-food-map/issues/533)) ([#535](https://github.com/kr8vka0z/pueblo-food-map/issues/535)) ([#538](https://github.com/kr8vka0z/pueblo-food-map/issues/538)) ([#546](https://github.com/kr8vka0z/pueblo-food-map/issues/546)) ([#467](https://github.com/kr8vka0z/pueblo-food-map/issues/467))
- Tapping a Blessing Box opens its card instead of a blank history page. ([#634](https://github.com/kr8vka0z/pueblo-food-map/issues/634))
- Admin coordinate fields no longer change by accident when you scroll. ([#441](https://github.com/kr8vka0z/pueblo-food-map/issues/441))
- Security updates: stronger protection for the site and its forms, including spam limits, safer sign-in cookies, stricter browser security rules, and updated software. ([#283](https://github.com/kr8vka0z/pueblo-food-map/issues/283)) ([#357](https://github.com/kr8vka0z/pueblo-food-map/issues/357)) ([#371](https://github.com/kr8vka0z/pueblo-food-map/issues/371)) ([#425](https://github.com/kr8vka0z/pueblo-food-map/issues/425)) ([#606](https://github.com/kr8vka0z/pueblo-food-map/issues/606)) ([#614](https://github.com/kr8vka0z/pueblo-food-map/issues/614)) ([#618](https://github.com/kr8vka0z/pueblo-food-map/issues/618)) ([#629](https://github.com/kr8vka0z/pueblo-food-map/issues/629))

## [0.1.7](https://github.com/kr8vka0z/pueblo-food-map/compare/v0.1.6...v0.1.7) (2026-06-30)


### Added

* /about page + site footer ([#155](https://github.com/kr8vka0z/pueblo-food-map/issues/155)) ([97eae3e](https://github.com/kr8vka0z/pueblo-food-map/commit/97eae3e7422b333bd98f8029b9a1d3d5064189bc))
* observability — health endpoint + structured form-error logging ([#163](https://github.com/kr8vka0z/pueblo-food-map/issues/163)) ([#196](https://github.com/kr8vka0z/pueblo-food-map/issues/196)) ([7a8103d](https://github.com/kr8vka0z/pueblo-food-map/commit/7a8103de5240390e01856510ce3ff401b29ef5f0))
* per-venue pages + structured data ([#164](https://github.com/kr8vka0z/pueblo-food-map/issues/164) 6.3/6.4) ([#198](https://github.com/kr8vka0z/pueblo-food-map/issues/198)) ([52b644b](https://github.com/kr8vka0z/pueblo-food-map/commit/52b644b4edbd0973ef16e47d3cb517fd94c65165))
* SEO metadata, OG preview image, sitemap & robots ([#164](https://github.com/kr8vka0z/pueblo-food-map/issues/164)) ([#197](https://github.com/kr8vka0z/pueblo-food-map/issues/197)) ([765c7f6](https://github.com/kr8vka0z/pueblo-food-map/commit/765c7f65f4d8dc02f40db247bf523d8d9ffaaa69))
* update favicon ([#190](https://github.com/kr8vka0z/pueblo-food-map/issues/190)) ([844b9c1](https://github.com/kr8vka0z/pueblo-food-map/commit/844b9c1e78defcb9968ad498316fe5be2a400cf1))
* Walk/Bus/Drive directions on venue cards ([#134](https://github.com/kr8vka0z/pueblo-food-map/issues/134)) ([50d28ff](https://github.com/kr8vka0z/pueblo-food-map/commit/50d28ff15d71a7eb851dc11cf8cfa4d92e062d0d))
* walking turn-by-turn directions + Google Maps walk handoff ([#208](https://github.com/kr8vka0z/pueblo-food-map/issues/208)) ([3a9732a](https://github.com/kr8vka0z/pueblo-food-map/commit/3a9732a559d849910f28091d2c74b24854db2dda))


### Fixed

* parse 12-hour AM/PM venue hours so open/closed status is correct ([#188](https://github.com/kr8vka0z/pueblo-food-map/issues/188)) ([b63bf8d](https://github.com/kr8vka0z/pueblo-food-map/commit/b63bf8d7fc3edf01fdfc6d914371782a5a8b1b12))
* route remaining hardcoded UI strings through i18n (es support) ([#189](https://github.com/kr8vka0z/pueblo-food-map/issues/189)) ([6040908](https://github.com/kr8vka0z/pueblo-food-map/commit/6040908130db1acfdd9d76ee1070d711aeece5df))
* **security:** harden public forms & site surface ([#160](https://github.com/kr8vka0z/pueblo-food-map/issues/160)) ([#193](https://github.com/kr8vka0z/pueblo-food-map/issues/193)) ([a8140f4](https://github.com/kr8vka0z/pueblo-food-map/commit/a8140f4fd9d0c90134b1ce4933580dd14fe9440d))
* **seo:** remove next.config ?venue= redirect that 500'd the homepage on OpenNext ([443eecc](https://github.com/kr8vka0z/pueblo-food-map/commit/443eeccfd4f4e19c2d8c3265a7f51e5c73956789))


### Changed

* **agents:** correct legacy ?venue= redirect section after hotfix ([#199](https://github.com/kr8vka0z/pueblo-food-map/issues/199)) ([ad6f80b](https://github.com/kr8vka0z/pueblo-food-map/commit/ad6f80b85c1417fb8815913a0b51e98cf7cdfe7a))
* **agents:** document Resend email key arrangement ([#195](https://github.com/kr8vka0z/pueblo-food-map/issues/195)) ([695d3f6](https://github.com/kr8vka0z/pueblo-food-map/commit/695d3f62c00a1c8a2dbb3d36fdabc763171c0f6c))
* bring repo to Documentation & Comment Standard ([#183](https://github.com/kr8vka0z/pueblo-food-map/issues/183)) ([baebba4](https://github.com/kr8vka0z/pueblo-food-map/commit/baebba44fb5bfea46fbf69439bef732347778521))
* correct CF Workers Builds env-var model (no Preview environment) ([#204](https://github.com/kr8vka0z/pueblo-food-map/issues/204)) ([5d182f0](https://github.com/kr8vka0z/pueblo-food-map/commit/5d182f05e76f362ae2d3dc661d0f3468321d4df3))
* dedupe shared helpers (rate limiter, day keys, Pueblo center) ([#184](https://github.com/kr8vka0z/pueblo-food-map/issues/184)) ([83e3c5a](https://github.com/kr8vka0z/pueblo-food-map/commit/83e3c5a61b7532332a37ebc1df11b2b9b2ec6383))
* drop stale Leaflet naming in map components ([#222](https://github.com/kr8vka0z/pueblo-food-map/issues/222)) ([6c36181](https://github.com/kr8vka0z/pueblo-food-map/commit/6c3618135ade70d0902b220b943ed96d41cb8554))
* Lane A quality foundation — code health ([#166](https://github.com/kr8vka0z/pueblo-food-map/issues/166)), TBT cut ([#202](https://github.com/kr8vka0z/pueblo-food-map/issues/202)), i18n guard ([#177](https://github.com/kr8vka0z/pueblo-food-map/issues/177)), CI gates ([#161](https://github.com/kr8vka0z/pueblo-food-map/issues/161)) ([664eb2b](https://github.com/kr8vka0z/pueblo-food-map/commit/664eb2b722f2631718c6c655e050ea086e145ed9))

## [0.1.6](https://github.com/kr8vka0z/pueblo-food-map/compare/v0.1.5...v0.1.6) (2026-06-18)


### Added

* improvements for spanish translations ([#169](https://github.com/kr8vka0z/pueblo-food-map/issues/169)) ([56a4d27](https://github.com/kr8vka0z/pueblo-food-map/commit/56a4d27024beb9f816c9dfa8d3de285cf68e48c0))

## [0.1.5](https://github.com/kr8vka0z/pueblo-food-map/compare/v0.1.4...v0.1.5) (2026-06-18)


### Added

* **#126:** "Open now" filter toggle in the category dropdown ([#143](https://github.com/kr8vka0z/pueblo-food-map/issues/143)) ([038e1aa](https://github.com/kr8vka0z/pueblo-food-map/commit/038e1aa271ef82a20afac7cf79391049bb6083e9)), closes [#126](https://github.com/kr8vka0z/pueblo-food-map/issues/126)
* **#127:** SNAP/WIC benefit flags (sourced) + filters ([#145](https://github.com/kr8vka0z/pueblo-food-map/issues/145)) ([4f0cf87](https://github.com/kr8vka0z/pueblo-food-map/commit/4f0cf8704a4c5b04bcb144d989bde9f9514ece5f)), closes [#127](https://github.com/kr8vka0z/pueblo-food-map/issues/127)
* **#128:** prominent "See on Plentiful" link in venue detail ([#144](https://github.com/kr8vka0z/pueblo-food-map/issues/144)) ([424cb27](https://github.com/kr8vka0z/pueblo-food-map/commit/424cb27ed96cbaf47f7a90ce1373a51486f31f61)), closes [#128](https://github.com/kr8vka0z/pueblo-food-map/issues/128)
* **#129:** Map | List view toggle with full-screen nearest-first list ([#152](https://github.com/kr8vka0z/pueblo-food-map/issues/152)) ([3146a10](https://github.com/kr8vka0z/pueblo-food-map/commit/3146a106b892e81dfb89c34d2294b17944e8fe12))
* **#131:** add "Get help" assistance links to the menu ([#142](https://github.com/kr8vka0z/pueblo-food-map/issues/142)) ([ee4a109](https://github.com/kr8vka0z/pueblo-food-map/commit/ee4a10935642da7849f81b24f2bfdc38e6fa2595)), closes [#131](https://github.com/kr8vka0z/pueblo-food-map/issues/131)
* **#132:** "Saved places" list in the menu (slice 9c) ([#149](https://github.com/kr8vka0z/pueblo-food-map/issues/149)) ([a02249c](https://github.com/kr8vka0z/pueblo-food-map/commit/a02249c8367d06c859d89e9abce34343534c4c0f))
* **#132:** on-device favorites store + star control on detail cards ([#148](https://github.com/kr8vka0z/pueblo-food-map/issues/148)) ([c08f065](https://github.com/kr8vka0z/pueblo-food-map/commit/c08f06571bf60041ee8d0fb570f2ebee1c4864a5))
* **#132:** share a place via native share sheet + copy-link (slice 9d) ([#151](https://github.com/kr8vka0z/pueblo-food-map/issues/151)) ([1e7c4ac](https://github.com/kr8vka0z/pueblo-food-map/commit/1e7c4ac698dee6e5ba5d82caa718966f1a68a64d))
* **#132:** venue deep-link routing (?venue=&lt;id&gt;) ([#147](https://github.com/kr8vka0z/pueblo-food-map/issues/147)) ([2232adf](https://github.com/kr8vka0z/pueblo-food-map/commit/2232adfd9d0c4082d402d30a6e2af5dd65028e5d))
* add a "Favorites" filter to the search dropdown ([#153](https://github.com/kr8vka0z/pueblo-food-map/issues/153)) ([b8e35e1](https://github.com/kr8vka0z/pueblo-food-map/commit/b8e35e13b5bb8b5bd31fbdc46d4c5e60bd2ddb40))
* add Double Up Food Bucks to the "Get help" menu ([#146](https://github.com/kr8vka0z/pueblo-food-map/issues/146)) ([f23ecf7](https://github.com/kr8vka0z/pueblo-food-map/commit/f23ecf793a072bd4e7f7e7e1eff6b1beca8a0662))
* move the Map/List toggle into the hamburger menu ([#154](https://github.com/kr8vka0z/pueblo-food-map/issues/154)) ([9b93479](https://github.com/kr8vka0z/pueblo-food-map/commit/9b9347982d3d9aec9f5be474ccaf20ed54a6bf74))


### Fixed

* **#121:** venue detail card hugs content height (no dead space) ([#137](https://github.com/kr8vka0z/pueblo-food-map/issues/137)) ([e65d195](https://github.com/kr8vka0z/pueblo-food-map/commit/e65d195ae2ecd47656561212c75a48e42d132e07)), closes [#121](https://github.com/kr8vka0z/pueblo-food-map/issues/121)
* **#122:** mobile card polish — drop drag handle, move locate button up ([#138](https://github.com/kr8vka0z/pueblo-food-map/issues/138)) ([f5031ee](https://github.com/kr8vka0z/pueblo-food-map/commit/f5031eecf28f42ac576b47609ffffa3b09b20851))
* **#122:** mobile venue card expand via Show/Hide details toggle ([#135](https://github.com/kr8vka0z/pueblo-food-map/issues/135)) ([f469ed9](https://github.com/kr8vka0z/pueblo-food-map/commit/f469ed9ca37efc2ef1e9ce7c9e08a707953e3516)), closes [#122](https://github.com/kr8vka0z/pueblo-food-map/issues/122)
* **#123:** recenter flies to user even with a venue selected ([#139](https://github.com/kr8vka0z/pueblo-food-map/issues/139)) ([1bb6de5](https://github.com/kr8vka0z/pueblo-food-map/commit/1bb6de5fdb35785a324600356c22e67703f24e74)), closes [#123](https://github.com/kr8vka0z/pueblo-food-map/issues/123)
* **#124:** menu title "Pueblo Food Map"; move About to the bottom ([#140](https://github.com/kr8vka0z/pueblo-food-map/issues/140)) ([3c8764a](https://github.com/kr8vka0z/pueblo-food-map/commit/3c8764a3ad26331270ca44a63dbf80f7a377f870)), closes [#124](https://github.com/kr8vka0z/pueblo-food-map/issues/124)
* splash "Find food near me" locates immediately (no second tap) ([#141](https://github.com/kr8vka0z/pueblo-food-map/issues/141)) ([39117db](https://github.com/kr8vka0z/pueblo-food-map/commit/39117db3dba916460fb103b365eb1b5566d9dac3))

## [0.1.4](https://github.com/kr8vka0z/pueblo-food-map/compare/v0.1.3...v0.1.4) (2026-05-30)


### Added

* add Send-us-feedback form to hamburger menu ([#116](https://github.com/kr8vka0z/pueblo-food-map/issues/116)) ([#117](https://github.com/kr8vka0z/pueblo-food-map/issues/117)) ([f17cb59](https://github.com/kr8vka0z/pueblo-food-map/commit/f17cb596ed7dab2ab2fab9aafe50fa2657163269))
* auto-zoom map to fit the selected category ([#111](https://github.com/kr8vka0z/pueblo-food-map/issues/111)) ([#115](https://github.com/kr8vka0z/pueblo-food-map/issues/115)) ([f13167b](https://github.com/kr8vka0z/pueblo-food-map/commit/f13167bd28fcc224ad2bf06e9bcf92d96e5ee8bd))
* map chrome and menu refresh ([#97](https://github.com/kr8vka0z/pueblo-food-map/issues/97), [#95](https://github.com/kr8vka0z/pueblo-food-map/issues/95), [#96](https://github.com/kr8vka0z/pueblo-food-map/issues/96), [#99](https://github.com/kr8vka0z/pueblo-food-map/issues/99)) ([#103](https://github.com/kr8vka0z/pueblo-food-map/issues/103)) ([e2dfc95](https://github.com/kr8vka0z/pueblo-food-map/commit/e2dfc955b0dc955ced225321fa6114163d36de9b))
* move EN/ES language switch into the hamburger menu ([#109](https://github.com/kr8vka0z/pueblo-food-map/issues/109)) ([#113](https://github.com/kr8vka0z/pueblo-food-map/issues/113)) ([df597b0](https://github.com/kr8vka0z/pueblo-food-map/commit/df597b00048ad2d8feaf66de38f46fe4c8f822c1))
* single bottom-center location control with locating/re-center states ([#108](https://github.com/kr8vka0z/pueblo-food-map/issues/108)) ([#114](https://github.com/kr8vka0z/pueblo-food-map/issues/114)) ([e351311](https://github.com/kr8vka0z/pueblo-food-map/commit/e351311b3965ca1cd3643589ac1f649cdc9b24f5))
* **splash:** frosted overlay over live map with map lock ([#107](https://github.com/kr8vka0z/pueblo-food-map/issues/107)) ([808606f](https://github.com/kr8vka0z/pueblo-food-map/commit/808606f8e774b4f91a37e52f02db27f6a38e4e29))
* **splash:** refresh splash screen layout and content ([#100](https://github.com/kr8vka0z/pueblo-food-map/issues/100)) ([#106](https://github.com/kr8vka0z/pueblo-food-map/issues/106)) ([7913151](https://github.com/kr8vka0z/pueblo-food-map/commit/791315168085b7d445f06d6b7e8da1dc09f7e960))


### Fixed

* **#98:** scrub OSM artifacts from venue cards — clean hours strings, geocode missing addresses ([#102](https://github.com/kr8vka0z/pueblo-food-map/issues/102)) ([c1e4536](https://github.com/kr8vka0z/pueblo-food-map/commit/c1e4536df1e55a57486233d7e5a0e9f1e2da9235))
* **a11y:** dynamic aria-controls for search combobox per active listbox ([#105](https://github.com/kr8vka0z/pueblo-food-map/issues/105)) ([e08eee5](https://github.com/kr8vka0z/pueblo-food-map/commit/e08eee58df1411d61d236aeb686fbfa46510e22b))
* bump search input to 16px on mobile to stop iOS focus-zoom ([#110](https://github.com/kr8vka0z/pueblo-food-map/issues/110)) ([#112](https://github.com/kr8vka0z/pueblo-food-map/issues/112)) ([d9310f8](https://github.com/kr8vka0z/pueblo-food-map/commit/d9310f8546694cdeb097b33895240dac8f67086b))

## [0.1.3](https://github.com/kr8vka0z/pueblo-food-map/compare/v0.1.2...v0.1.3) (2026-05-28)


### Added

* add Cloudflare Workers deploy via OpenNext adapter ([#38](https://github.com/kr8vka0z/pueblo-food-map/issues/38)) ([#49](https://github.com/kr8vka0z/pueblo-food-map/issues/49)) ([189f4e5](https://github.com/kr8vka0z/pueblo-food-map/commit/189f4e56870b046b571d9ba9486133ddc3976096))
* complete Mapbox migration — tests, a11y, docs, Lighthouse re-baseline ([#48](https://github.com/kr8vka0z/pueblo-food-map/issues/48)) ([#59](https://github.com/kr8vka0z/pueblo-food-map/issues/59)) ([e162b44](https://github.com/kr8vka0z/pueblo-food-map/commit/e162b44a3d88179994fc5e776843870714bd952e))
* **i18n:** add EN/ES language toggle ([#68](https://github.com/kr8vka0z/pueblo-food-map/issues/68)) ([#86](https://github.com/kr8vka0z/pueblo-food-map/issues/86)) ([cc0a12c](https://github.com/kr8vka0z/pueblo-food-map/commit/cc0a12c2f49e9b9c425c2784f7d4dc4a1f0ba9dd))
* **map:** add collapsible category color legend ([#72](https://github.com/kr8vka0z/pueblo-food-map/issues/72)) ([#83](https://github.com/kr8vka0z/pueblo-food-map/issues/83)) ([bf2949d](https://github.com/kr8vka0z/pueblo-food-map/commit/bf2949d86cfb417416e79cd866ff3c6af078ebbb))
* **map:** add persistent wordmark that resets map state ([#61](https://github.com/kr8vka0z/pueblo-food-map/issues/61)) ([#89](https://github.com/kr8vka0z/pueblo-food-map/issues/89)) ([498f3b4](https://github.com/kr8vka0z/pueblo-food-map/commit/498f3b4ffa42e5fce711a6e3666add84b546d722))
* **map:** add sponsored by PFP credit link ([#69](https://github.com/kr8vka0z/pueblo-food-map/issues/69)) ([#80](https://github.com/kr8vka0z/pueblo-food-map/issues/80)) ([debf650](https://github.com/kr8vka0z/pueblo-food-map/commit/debf6505ef683023576799f3c54997f7ddfe2714))
* **map:** constrain map view to Pueblo County ([#62](https://github.com/kr8vka0z/pueblo-food-map/issues/62)) ([#87](https://github.com/kr8vka0z/pueblo-food-map/issues/87)) ([bfc3309](https://github.com/kr8vka0z/pueblo-food-map/commit/bfc3309c34aa4fa78f7ef18fb64e125f07a2bfcd))
* **map:** port flyTo / fitBounds / locate flow + reduced-motion guards ([#47](https://github.com/kr8vka0z/pueblo-food-map/issues/47)) ([#58](https://github.com/kr8vka0z/pueblo-food-map/issues/58)) ([e4241bc](https://github.com/kr8vka0z/pueblo-food-map/commit/e4241bcdfa5b5993a06bbb731053fee9a438c4e5))
* **map:** port tooltips, user-location dot, attribution to Mapbox ([#57](https://github.com/kr8vka0z/pueblo-food-map/issues/57)) ([17095d8](https://github.com/kr8vka0z/pueblo-food-map/commit/17095d86498cc370634463b02cc2ff4f29784844)), closes [#46](https://github.com/kr8vka0z/pueblo-food-map/issues/46)
* **map:** port venue markers to Mapbox + Lucide MapPin icon ([#45](https://github.com/kr8vka0z/pueblo-food-map/issues/45)) ([394263e](https://github.com/kr8vka0z/pueblo-food-map/commit/394263eb7c1ba5e56f4c1a2c74be8f33fb60baa3))
* **map:** swap Leaflet for Mapbox GL JS bare basemap ([#44](https://github.com/kr8vka0z/pueblo-food-map/issues/44)) ([#55](https://github.com/kr8vka0z/pueblo-food-map/issues/55)) ([692057f](https://github.com/kr8vka0z/pueblo-food-map/commit/692057f659edb7f76ced0538ad2b9ebdb7478771))
* **report:** venue issue report button + form + email send (closes [#70](https://github.com/kr8vka0z/pueblo-food-map/issues/70)) ([#92](https://github.com/kr8vka0z/pueblo-food-map/issues/92)) ([1b76e3a](https://github.com/kr8vka0z/pueblo-food-map/commit/1b76e3a1cbc2e4b7e07a870a1b2dbda35004072d))
* **search:** add live typeahead results dropdown ([#67](https://github.com/kr8vka0z/pueblo-food-map/issues/67)) ([#90](https://github.com/kr8vka0z/pueblo-food-map/issues/90)) ([edbf70f](https://github.com/kr8vka0z/pueblo-food-map/commit/edbf70f8a65b575ff5ab8f26808f7684efc31b4e))
* **security:** add Cloudflare Turnstile to submission forms (closes [#74](https://github.com/kr8vka0z/pueblo-food-map/issues/74)) ([#94](https://github.com/kr8vka0z/pueblo-food-map/issues/94)) ([0cbcb8e](https://github.com/kr8vka0z/pueblo-food-map/commit/0cbcb8e24c72a96ee3c203c70b4672183fcd3400))
* **suggest:** hamburger menu + suggest-a-venue form + email send (closes [#71](https://github.com/kr8vka0z/pueblo-food-map/issues/71)) ([#93](https://github.com/kr8vka0z/pueblo-food-map/issues/93)) ([b331461](https://github.com/kr8vka0z/pueblo-food-map/commit/b331461bc05f26f59742ccd6405a6854fb19f6f1))
* **venue:** add operator field + PFP attribution in popups ([#63](https://github.com/kr8vka0z/pueblo-food-map/issues/63)) ([#85](https://github.com/kr8vka0z/pueblo-food-map/issues/85)) ([bc58587](https://github.com/kr8vka0z/pueblo-food-map/commit/bc585871a3503092e99cc4f19e2b96c99ad9a9dd))
* **venue:** persistent venue popup header bar ([#64](https://github.com/kr8vka0z/pueblo-food-map/issues/64)) ([#88](https://github.com/kr8vka0z/pueblo-food-map/issues/88)) ([381904c](https://github.com/kr8vka0z/pueblo-food-map/commit/381904c9dcb6d1c9ad4dcd6449cda94723b1bd1d))


### Fixed

* **map:** locate button recenters on every tap ([#60](https://github.com/kr8vka0z/pueblo-food-map/issues/60)) ([#79](https://github.com/kr8vka0z/pueblo-food-map/issues/79)) ([47db6ce](https://github.com/kr8vka0z/pueblo-food-map/commit/47db6ce1b75110bb6eb7bd04186d645c3f6338dc))
* **venue:** today row highlight in hours list ([#66](https://github.com/kr8vka0z/pueblo-food-map/issues/66)) ([#81](https://github.com/kr8vka0z/pueblo-food-map/issues/81)) ([acbaf0b](https://github.com/kr8vka0z/pueblo-food-map/commit/acbaf0bbed9e71930afc079cfb15b7a0b63db057))


### Changed

* **agents:** document Cloudflare Workers deploy + CI flow ([#51](https://github.com/kr8vka0z/pueblo-food-map/issues/51)) ([6ed0779](https://github.com/kr8vka0z/pueblo-food-map/commit/6ed07797d5b0f363f8bd3f3baf05732859ed8ce7))
* **agents:** document Mapbox token management (public + secret tokens) ([#54](https://github.com/kr8vka0z/pueblo-food-map/issues/54)) ([3ab67f4](https://github.com/kr8vka0z/pueblo-food-map/commit/3ab67f49319c858436d1561d387b8f09ca8018f1)), closes [#43](https://github.com/kr8vka0z/pueblo-food-map/issues/43)
* switch production URL references to pueblofoodmap.com ([#52](https://github.com/kr8vka0z/pueblo-food-map/issues/52)) ([c3b55bc](https://github.com/kr8vka0z/pueblo-food-map/commit/c3b55bca49e73cdae8f9320e3c23d465033ada1b)), closes [#41](https://github.com/kr8vka0z/pueblo-food-map/issues/41)

## [0.1.2](https://github.com/kr8vka0z/pueblo-food-map/compare/v0.1.1...v0.1.2) (2026-05-17)


### Added

* **v2:** LocationDeniedBanner component ([#33](https://github.com/kr8vka0z/pueblo-food-map/issues/33)) ([b0a75c8](https://github.com/kr8vka0z/pueblo-food-map/commit/b0a75c804d6421a62a8c21d0bd5d80030b73bc90))
* **v2:** Lucide MapPin pin markers with category color + sage selected ring ([#27](https://github.com/kr8vka0z/pueblo-food-map/issues/27)) ([076097a](https://github.com/kr8vka0z/pueblo-food-map/commit/076097a3f2aa0fcab77cada10aaa1cf6c4b103ed))
* **v2:** searchVenues filter (name + readable category) ([#31](https://github.com/kr8vka0z/pueblo-food-map/issues/31)) ([5ef9059](https://github.com/kr8vka0z/pueblo-food-map/commit/5ef9059e0b431859881f56446035fa3121fcad3f))
* **v2:** vaul-based BottomSheet v2 with peek/quick/full snap points + Dialog.Title fix ([#32](https://github.com/kr8vka0z/pueblo-food-map/issues/32)) ([ef3bfb6](https://github.com/kr8vka0z/pueblo-food-map/commit/ef3bfb6d19b948b612e6a3482c013f3ab2406f7e))


### Fixed

* restore body height so map container can resolve h-full ([#36](https://github.com/kr8vka0z/pueblo-food-map/issues/36)) ([46ceccb](https://github.com/kr8vka0z/pueblo-food-map/commit/46ceccb0251e4f8193b4d737062901d5faa25e3e))


### Changed

* **v2:** demo-readiness checklist ([#35](https://github.com/kr8vka0z/pueblo-food-map/issues/35)) ([4798c51](https://github.com/kr8vka0z/pueblo-food-map/commit/4798c51b236ec4967c7c092c3f8bcb5b0fa1c726))

## [0.1.1](https://github.com/kr8vka0z/pueblo-food-map/compare/v0.1.0...v0.1.1) (2026-05-15)


### Added

* **data:** ingest Plentiful pantry directory for Pueblo ([#21](https://github.com/kr8vka0z/pueblo-food-map/issues/21)) ([94b731d](https://github.com/kr8vka0z/pueblo-food-map/commit/94b731d7d49073f5a0b50e22562583370fbd6f20))
* **design:** land PR 2 — new layout, custom markers, search, basemap, detail panel ([#22](https://github.com/kr8vka0z/pueblo-food-map/issues/22)) ([d21caca](https://github.com/kr8vka0z/pueblo-food-map/commit/d21cacaa33911f5e37feec598dc24ad32d76271c))
* **design:** PR 3 — Spanish translations, empty states, reduced motion ([#23](https://github.com/kr8vka0z/pueblo-food-map/issues/23)) ([a433e91](https://github.com/kr8vka0z/pueblo-food-map/commit/a433e91244a74ac7fc13b9c63f1cd099a2bfd78d))
* **design:** swap to Inter + Fraunces and add full design-system token set ([#20](https://github.com/kr8vka0z/pueblo-food-map/issues/20)) ([380f7b6](https://github.com/kr8vka0z/pueblo-food-map/commit/380f7b60ebd43714e7b1c4f1f8aaa05c01331761))
* `scripts/geocode-pfp.py` — reproducible Nominatim geocoder for the ten PFP venues, with per-id manual overrides and an audit trail in `data/raw/pfp-geocodes.json`.


### Changed

* Replaced the placeholder coordinates on every PFP community garden and edible-landscape venue with precise Nominatim geocodes (some pins moved more than four miles); La Familia Community Garden's address is now "814 E 5th St, Pueblo, CO 81001"; Ray Aguilera Community Garden uses a PFP-supplied manual coordinate.

## [0.1.0] - 2026-05-12

### Added

- Initial scaffold of the Pueblo Food Access Map proof of concept (Next.js 16
  App Router, TypeScript, Tailwind v4, Leaflet + react-leaflet).
- Static venue data file (`src/data/venues.ts`) seeded with the ten Pueblo
  Food Project community gardens and edible landscapes from
  [pueblofoodproject.org/cgsp](https://pueblofoodproject.org/cgsp/).
- Distance-sorted sidebar listing every venue with a colored category dot,
  name, type, address, and Haversine distance in miles.
- Geolocation request on first load; when granted, the sidebar sorts from the
  user's actual position and a blue "You are here" marker is drawn on the
  map. When denied or unavailable, the sidebar falls back to distance from
  downtown Pueblo and shows a status message explaining why.
- Hover-driven Leaflet tooltips on every venue marker. Mousing over a marker
  reveals name, category, address, hours, contact info, and notes. Click in
  the sidebar to fly the map to that venue and visually emphasize its
  marker.
- Mobile responsive layout (sidebar stacks above map below the `md`
  breakpoint).

### Changed

- Replaced the default Next.js scaffold page with the production map UI.

[Unreleased]: https://github.com/kr8vka0z/pueblo-food-map/compare/v0.1.7...HEAD
[0.1.0]: https://github.com/kr8vka0z/pueblo-food-map/releases/tag/v0.1.0
