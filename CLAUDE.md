# MeRM — instructions for Claude Code

> **Name:** the app is branded **MeRM** (renamed from CRMe, Dec 2026). Internal names stay `crme` on purpose — worker `crme`, databases, cookie `crme_auth`, localStorage `crme_*`, CSS/ids like `.crow.crme`/`#to-crme`, ICS UIDs `@crme` — renaming those would log people out, reset settings or duplicate calendar events. Old `CRME-` invite codes still work; new ones are `MERM-`.

MeRM is a personal CRM that looks like the iPhone Messages app. The owner is **not technical** and edits this
project only through Claude Code. Explain what you changed in plain language, avoid jargon, and always leave the
app in a working, deployed-ready state.

## THE GUIDING RULE (owner, Dec 2026 — overrides anything older below)
**Simplicity. MeRM must feel like texting a friend, never like a chore or a form.** Before adding anything, ask "does this
give the owner more work?" If yes, don't. In particular:
- **Replies** (`SYSTEM_PROMPT` in ai.ts) are short and natural, think about the real situation first, usually have NO question,
  never offer reminders or "check-ins", never announce what was saved. `src/lib/tidy.ts` `tidyReply` enforces it in code
  after the AI (drops reminder offers unless asked, "text him" advice while you're with him, question after question).
  When a message makes a NEW plan possible, chat.ts looks again after saving and adds it to the reply (`PlanIdea.say`, `addPlan`; once
  per plan via `plan_said:<id>`, never after bad news).
  Reminders are only saved when really asked for (`askedForReminder`).
- **Being with someone** ("spending the week with Lenny"): the AI returns `together`, saved as user setting
  `together:<contactId>` (`addTogether` in db.ts; `inferTogether` is the safety net). `listContacts`/`getContact` then add
  `with_until` and count those days as in touch → no tips, drive/ring pushes or heads-ups about them; list shows "👋 With you until…".
- **It learns people by itself**: `writeProfile` (ai.ts) turns the notes into the list one-liner + a profile by topic
  (`ABOUT_TOPICS`: into, health & fitness, food, people, work, hangouts, personality, gifts), cached in `summary:<id>` {v:2,…}
  (`src/lib/summaries.ts`, rewritten when notes change). `withAbout()` adds it to every AI prompt; shown at the top of the
  person card (`#about-card`). `activityFor` skips sports for injuries and drinks for non-drinkers.
- **Adding a person needs only a NAME** (the old "2+ hobbies" rule is gone); then their chat opens and asks who they are.
  Other fields sit under "More details". City isn't pre-filled any more (MeRM learns it from chat).
- **ONE message box** in a chat (`#composer`, section "One message box"): the pill `#to-toggle` switches between MeRM (blue) and
  the person (green → `#sg-send`, an sms: link; ✦ `#sg-next` writes it). No second box.
- **Draft cards**: when you ask to say something to someone, the AI fills `draft_to`/`draft_text` → message with
  `kind = "draft:<contactId>"`, a green card with Send (tap the words to edit). Check-ins come with one too.
- **"No Check-Ins" column** (`#waiting`, right of the circle; was "Set goal"): press and hold a person (or pull them sideways out of the
  column) and drop them in / back on the circle ("Press and hold a person to lift them" script section → PUT `/api/contacts/[id]`
  `{no_checkins}` → `setNoCheckins`, user setting `checkins:<id>`). Their goal is kept. People you're staying with (`with_until`) go in by
  themselves and come back when the stay ends; people with no goal are in it too (dropping them on the circle = every 30 days).
  `contact.no_checkins` → no tips, follow-up colours, drive or ring pushes. Birthday heads-ups and reminders you asked for still come.
- **Plan idea line** (`#plan-line`, `loadPlan`, `/api/suggest/[id]?idea=1` → `getIdea` → `planIdea`): shown ONLY when they could
  realistically meet (`meetWindow` in plans.ts): together now / a planned stay (`together:<id>`, with `place`), the user's own trip
  near them (setting `trips`, from the chat AI's `my_trips`), them visiting, or they live nearby (`near()` in
  `src/lib/places.ts` = metro areas and the teams that play there). Across the country with no travel = nothing. Ideas follow the
  place: staying with a hockey fan in Florida → a Panthers home game during the stay. Tap = Tickets, or Invite if you're apart.
- **Screenshots** (`#photo-input` → `images` in POST /api/chat → `readImage` in ai.ts: Claude, else free Llama 4 Scout / Gemma 4):
  MeRM reads a texting screenshot and learns from it. Pictures are never stored.
- **Home bar** `#home-bar` "Tell MeRM anything…" → general MeRM chat; notes go to the right people.
- **Check-ins are tips with a reason, never "any news about X?"** (nudges.ts `writeNudge` → {message, draft}; no question marks).
  Only: birthday, their event just happened / is coming, a real plan, or past their follow-up goal.
- **Nothing out of date, nobody you just talked to** (owner, Dec 2026): `src/lib/fresh.ts` `current()` drops notes about events that are over
  (dated: 5 days after; no date: 12 days after you mentioned it) from pushes, check-ins, suggested texts and the list one-liner, and
  `isStale(line)` rejects AI lines that bring them up anyway. Summaries are rewritten the day something ends (`until`). In the last 2 days
  in touch (`justInTouch`) → no check-in or ring push. The daily check-ins push uses the check-in's own words (`checkinPush`), ONLY for unread
  `kind = 'checkin'` messages newer than your last contact with that person.
- Automatic AI = Claude if its key is set, else free gpt-oss (reasons before answering), falling back to Llama.
- Not possible for a web app: reading or silently sending the owner's iMessages/SMS. Don't promise it.

## The look (owner, Jan 2027: "match orbit.co, the app feels cheap")
Design tokens live at the top of `src/styles/global.css` (light + dark, keep both dark blocks the same). Rules, they win over older
descriptions below:
- **One calm surface** (`--bg`) for the whole screen: no seams or divider lines between areas or rows. Cards = `--panel` + `--card` shadow,
  raised pills/buttons = `--raise` + `--lift`, text boxes/segment tracks/quiet buttons = `--field`, pop-ups = `--float`.
- **Pills**: buttons, text boxes, chips and segments are `border-radius: 999px`; cards `--r-card` (20px); sheets/dialogs 28px.
- **Type**: weight 600 at most (never 700/800), tight letter-spacing on titles, sentence case, no UPPERCASE section labels.
- **Colour only where it means something**: accent (`--blue`, Settings → Appearance) for the main action; icon buttons are neutral; strong
  neutral button = `--solid`. Pictures are a SOFT TINT of the group colour (`tint()` / `ink()`), never a loud block or thick ring.
- **Circle**: thin accent orbit lines, soft glow, white-edged pictures; follow-up status = a small DOT at the bottom right of each person
  (`.st-dot`, green→red) instead of a coloured outer ring; unread = blue dot top right (always #0a84ff so it can't be taken for "late").
- **No emoji as interface icons**: use thin line SVGs (`metaIcon` for the list's birthday/plan/last-in-touch line). Emoji stay as people's pictures.
- Don't copy Orbit's logo, name or artwork.

## What the app does
(Older descriptions; where they differ from the guiding rule above, the rule above wins.)
- **Groups** (migration 0004): customizable `groups` table (name, color, `cadence_days` catch-up goal, sort_order) +
  `contact_groups` join table — a person can be in several groups. Started as Family / Inner circle / Friends (ids
  1-3, seeded from the old `contacts.ring` column, which is kept but NO LONGER USED). Managed in Settings → Goals and groups,
  from the circle filter's "+", and as chips on the person card (`/api/groups`, `/api/groups/[id]`). A person's
  colour = the filtered group, else their first group, else grey. **Follow-up goal is per person and chosen by the owner** (migration 0007:
  `contacts.follow_up_goal`, NULL = not chosen; 0006's `follow_up_days` defaulted to 10 and is NOT USED). People with no
  goal are NOT on the circle: they wait in a column against the right edge (`#waiting`, `renderWaiting`, dashed grey
  ring, "Set goal"); tapping opens their chat. The chat header has two small wheels beside the picture: LEFT = follow-up goal, a tiny
  vertical number drum in a ring (`#fu-bar.mini` > `#fu-wheel`, "Follow-up dial" script section, scrollTop / FU_W=18:
  "—" then 1–30, 45, 60, 90, 120, 180, 365; dashed yellow "set goal" while on "—"); RIGHT = days since last contact
  (`#since-ring`, `renderSince`, fills toward the goal in the staleness colour, like `daysBadge`). The left wheel saves via PUT
  `/api/contacts/[id]` `{follow_up_goal}` and moves them onto the circle (back to "—" moves them out). `goalOf()` in
  db.ts (30 if unset) feeds nudges/AI. Ring colour = `staleness(c, follow_up_goal)` vs their goal: green < goal ≤
  yellow < 1.5× ≤ orange < 2× ≤ red; grey = no goal. `groups.cadence_days` is NO LONGER USED.
- **Emoji per person** (migration 0008: `contacts.emoji`, '' = show initials). Tapping the picture/name at the top of
  a chat (`#chat-title`) opens the picture picker `#emoji-dlg` ("Picture per person" script section, `openEmojiPicker`):
  an iPhone Contacts-style card from the top: big preview + name, round "Emoji" tile (an invisible text box
  over it — tapping it opens the phone keyboard; nothing opens on its own) and "Initials" tile (monogram). NO "recently
  used" row: every person should have a DIFFERENT emoji, so the tip warns "🐶 is already Sam's". On a computer
  (`edIsPC` = fine pointer, no touch) "Emoji" opens MeRM's own emoji keyboard `#ed-kb` (`ED_CATS` category tabs,
  emojis already used dimmed). On phones the owner picks ANY emoji from the keyboard's 😀 key. "Initials" clears it; "Contact details ›" opens the person card. From the chat, Done saves at once (PUT
  `{emoji}`). In the person card (add or edit) the "Picture" row (`#emoji-row`) opens the same picker and fills the
  hidden `#emoji-value` (name="emoji"), saved with the card. Server keeps one emoji only (`cleanEmoji` in db.ts).
  Emoji avatars (`avatarHTML`, orbit `<g>`) keep a thick ring + light tint in the person's GROUP colour, so the group
  stays visible; on the circle the outer ring is still the follow-up (green→red) colour.
- **Cities & required hobbies**: owner's city = pref `home_city` (asked at sign-up in login.astro → /api/signup, in
  Settings → Your schedule `#s-home_city`, and once via `#city-dlg` on app open if empty; `/api/state` returns `homeCity`).
  Each person has `contacts.city` (migration 0009). Plan ideas: a person in another city gets "FaceTime catch-up" casual ideas and no game
  ideas unless visiting; a game in the owner's city → "go to it together".
- **Top half** (`src/pages/index.astro`, `renderOrbit`): an SVG "solar system", locked in place (the page never
  scrolls; `.app` is `position: fixed`). "Me" in the center (it must never move — so there is NO text under the circle;
  an empty-state tip is drawn inside the SVG instead). Behind the people: static, evenly spaced bullseye rings
  labelled 1 wk / 1 mo / 3 mo / 6 mo (+ an outer band). Distance from Me = how recently you've been in touch
  (`days_apart` from `/api/state` → `radiusFor`, piecewise-linear through `TIME_MARKS` so it matches the rings). Bubble size = how
  much is going on in their life (`activity` = notes saved in the last 90 days, `sizeFor`). `placePeople` spreads
  people by golden angle and nudges overlapping bubbles apart. Under the circle: a ONE-LINE horizontal group filter (`renderFilter`,
  All + each group + "+" to add a group; fixed height so Me never moves). Tap or slide a finger along it; with many
  groups it scrolls along when the finger nears either end. Remembered in localStorage `crme_filter`.
  Outline color: green / yellow / orange / red by lateness vs the person's own goal (see Groups). 🎂 = birthday within 7 days. Blue dot = unread bot
  message. Drag around the circle to spin it (momentum); a tap on a person opens their chat (drags never do).
  **Slot machine** ("Slot machine" in the Spinning script section): a ▼ pointer (`.slot-pointer`) sits at the top; a
  fast flick (release speed > `SLOT_MIN_SPEED`) or a tap on an empty spot (`slotGo`) spins, highlights whoever passes
  under the pointer, then snaps the nearest person to the top (`slotStop`), pulses a gold ring (`.winner`) and shows
  `#slot-card` ("🎰 Reach out to X!", summary, Spin again / Message → `openThread`). Respects the group filter. **Idle nudge** ("Idle nudge" script section): when the home screen sits idle 20 s (once per visit, at most once a day — every 3 days once localStorage `crme_spins` ≥ 3; last shown in `crme_hint_at`) the circle wiggles and `#spin-hint` ("Psst… spin the circle to pick someone") appears; tapping it spins. Never while chat/settings/contacts/a dialog/the slot card is open. Positions are set by `layoutOrbit()` via `translate` on each `<g>`.
- **Rings** (owner, Dec 2026 — gamify connecting, like activity rings): up to 3 coloured goal rings drawn AROUND the
  circle (`ringsSVG` in the "Rings" script section of index.astro; the orbit viewBox widens to -44 488 when there are
  rings so "Me" stays centred). Each ring = pref `rings` (JSON `[{period: day|week|month|year, target, kind:
  any|call|text|meet, color?: "#rrggbb"}]`, colour picked per ring in Settings → Goals and groups, `ringColor`, `cleanRings` in prefs.ts, default "5 people a week") and counts DIFFERENT people reached in
  the current period in the owner's time zone (weeks Mon–Sun) from table `connections` (migration 0012: user_id,
  contact_id, kind call|text|catchup|meet). Logged by `logConnection` (rings.ts, same person+kind within 10 min = once):
  tapping any 📞/💬 tel:/sms: link (document click listener → POST reached-out `{kind}`), Send in the green box, the
  chat bot's `caught_up_with` (catchup) and notes with `with_user` true dated today or earlier (meet). `/api/state`
  returns `rings` (`ringStatus`: count, people, daysLeft, streak, best, start). Tap a ring → `#rings-dlg` (progress,
  🔥 streak, who you reached, "Try X, Y" = most overdue not counted yet, Edit → Settings → Goals and groups `#s-rings` editor).
  A ring closing pops + toast once per period per device (localStorage `crme_rings_closed`).
  **Ring nudge push** (pref `ring_nudges`, toggle in Settings → Goals and groups; `src/lib/ringpush.ts` `ringNudge`, sent from
  scheduled.ts step 2c): when a ring is ≤30% (min 1) from closing near the end of its period (days left ≤ 1 day / 3 week /
  7 month / 30 year), one push "One more person closes your weekly ring" + who (most overdue not counted yet; "Call Pat. …"
  via `reachOutPush`, or "Give Pat a call tonight" / "Send … a quick text" / "Make a plan to see …" for call/text/meet
  rings). At most once a day (`last_ring_push`) and once per ring per period (`last_ring_push_for`), only on available
  days, at max(chat_start + 30 min, check-in minute + 2 h), never after 9:30pm.
- **Month timeline** (top of the conversation half, `#mline`, "Month timeline" script section, `/api/calendar?month=YYYY-MM`
  → `monthItems` in `src/lib/calendar.ts`): one line for the month, shaded weekends, blue "today" tick + past part
  filled. Shows ONLY in-person plans (owner's request): dated notes with `notes.in_person = 1` (migration 0010;
  NULL = not checked). The chat AI sets it for new notes (`with_user` in CHAT_SCHEMA → `addNote(..., inPerson)`);
  older/unknown ones are sorted by `classifyInPerson` (ai.ts) when the month loads, 40 at a time, saved via
  `setInPerson`. Without AI, unknown notes count only if they clearly say so (`TOGETHER` words, no call/text words).
  Reminders never show. → the person's picture above the line (max 2 + "+n"). Birthdays and follow-up goals are NOT on it (`allMonthItems` kept, unused; the feed has them). ‹ › change month. Slide a finger
  along it (`touch-action: none`) → bubble `.mtip` with that day's details; on release it stays open: tap a person =
  their chat, "＋ Calendar" = add that one item to the owner's calendar app. "Calendar ›" opens the app. Pref
  `calendar_app` (apple | google | outlook, Settings → Calendar) + "Add MeRM dates to my calendar" =
  subscribe to `/api/calendar/feed.ics?key=…` (PUBLIC route whitelisted in middleware, guarded by setting
  `calendar_key`, `/api/calendar/key` GET/POST rotate; webcal:// for Apple, Google `?cid=`, Outlook addfromweb).
  Single events for Apple: `/api/calendar/event.ics`. **First tap on "Calendar ›"** (until pref `calendar_setup_done`)
  opens `#calsetup-dlg` instead: pick Google / Apple / Outlook (saves `calendar_app`), then "Link my Google Calendar"
  "Add MeRM's dates to my calendar" (`subscribeCalendar`), "Open my calendar ›". Choosing Google (keys set, not
  linked) — or tapping "Calendar ›" later as a Google user who isn't linked — opens the **link wizard** `#gwiz`
  ("Link Google Calendar wizard" script section): link (fetches `/api/google/connect?json=1` first, then opens Google
  in the SAME tap with window.open) → wait (polls `/api/google?quick=1` every 2 s + on return to the app + postMessage
  from the callback page) → pick ONE event colour (`GW_COLOURS`, recommends an unused one, live example) → "How to use
  it" 3 steps. Settings → Google Calendar's "Link" / "My MeRM colour & how it works" open it too.
  The callback is PUBLIC (middleware): iPhone home-screen apps open Google in a sheet WITHOUT the login cookie, so the
  account comes from the one-time state (global setting `gcal_state:<state>` = user id, `userForState`, 15 min) and it
  shows a small "✅ Linked — back to MeRM" page.
  **ONLY PLANS WITH PEOPLE come in** (owner's rule: physical plans — "run with Pat", "beer with Dan", "hockey with
  Dad"): `personMatcher` in `src/lib/calmatch.ts` (guest email, full name, unique first name, or a family word like
  dad/mom/sister matching ONE person's relationship). Google: a colour picked = EVERY event in that colour comes in
  (the colour is the marker; picture if the person matches, else a coloured dot); no colour = only events naming
  someone. Calendar links: only events naming someone. Google users always get the Google wizard (never the link one).
  **Calendar link (Apple / Outlook / any app, `src/lib/ics.ts`)**: the owner makes a calendar named "MeRM" (that calendar
  IS the indicator), shares it as a link (iCloud Public Calendar / Outlook Publish ICS / Google secret iCal address) and
  pastes it in the `#icswiz` wizard ("Calendar link wizard" section, per-app steps `IW_STEPS`, Paste button) →
  PUT `/api/calendar/link` (checks it, saves `ics:url`, returns plans found). `parseICS` + `icsToEvents` (TZID/UTC/all-day,
  simple RRULE daily/weekly BYDAY/monthly/yearly, EXDATE), cached 15 min in `ics:cache`. `/api/calendar` merges Google +
  link events into `google` (each has `source`). "Calendar ›" opens this wizard when nothing is linked (Apple/Outlook, or
  Google while the Google keys aren't set). Settings → Calendar: "Bring my plans with people into MeRM" / stop.
  **Google Calendar link (per account, read-only)** — `src/lib/gcal.ts`, `/api/google` (GET status + colour choices,
  PUT `{filter}`, DELETE unlink), `/api/google/connect` → Google OAuth (scope calendar.readonly, offline) →
  `/api/google/callback` → back to `/?gcal=connected#gcal` (opens Settings → Calendar). Tokens in
  user_settings `gcal:refresh` / `gcal:access` / `gcal:account` / `gcal:cache` (":" keeps them out of the export).
  Each person ticks the COLOURS to bring in (pref `gcal_filter`, keys `e:<colorId>` = an event colour, `c:<calendarId>`
  = a calendar's own colour, e.g. "Cocoa" = brown; [] = everything). Matching events come back from `/api/calendar`
  as `google` and show on the month line (person's picture if their name/email is in the event — `matcher`, unique
  first names only — else a dot in the event colour). Needs owner secrets `GOOGLE_CLIENT_ID` + `GOOGLE_CLIENT_SECRET`
  (Google Cloud OAuth "Web application" client, redirect URI `<site>/api/google/callback`, shown in Settings to admins). The Goal wheel also scrolls with a mouse wheel / click-drag.
- **Conversation-list previews**: each person's row shows (1) an AI one-line overview of what's going on in their
  life (`writeSummary` in ai.ts; without AI the 2 newest notes) and (2) what's next — 🎂 birthday within 14 days,
  else 📅 their soonest dated note within 60 days (`upcomingEvents` in db.ts), else "🕑 Last in touch …" (`metaLine`
  in index.astro). Summaries are cached in `settings` as `summary:<id>` with sig = newest note id
  (`src/lib/summaries.ts`); `/api/state` returns cached text + `summary_stale`, and the app calls POST
  `/api/summaries` in the background (a few at a time) to rewrite stale ones, then re-renders the list.
- **Bottom half**: a Messages-style conversation list (each person row has a ring badge on the right, `daysBadge`:
  days since last contact, filling toward their follow-up goal, coloured green/yellow/red) that scrolls on its own, title + search bar included (`#inbox-scroll`); the group filter applies here too
  (`renderThreads`: only that group's people, incl. members with no messages yet; header shows "● Group"), with a search bar (people by
  name/relationship/interests/phone + every message via `/api/search`, matches highlighted). One thread per person +
  a general "MeRM" thread (`contact_id IS NULL`). **Swipe right on a row** ("Swipe right on a conversation" script section, `li[data-swipe]`, only rows with messages) past 72 px → blue "Read"/"Unread" action toggles it: POST `/api/threads/[key]` `{read}` (`markThreadRead` / `markThreadUnread` = newest message back to unread). Swipe left: nothing yet. Rows of people past their follow-up goal (staleness ≥ 1) show a "Follow up" pill
  (`.t-due`, yellow/orange/red) beside the name instead of the time. Tapping a person on the circle or a row opens the chat screen.
- **AI bot** (`src/lib/ai.ts`): **Settings → Advanced** (pref `ai_provider`, pane `data-pane="ai"`, `renderAi`) picks the engine:
  `auto` (Claude if `ANTHROPIC_API_KEY` set, else Llama) · `llama` (free Workers AI `FREE_MODEL` Llama 3.3) ·
  `gpt_oss` (free Workers AI `GPT_OSS_MODEL` `@cf/openai/gpt-oss-120b` — the "free ChatGPT" option; there is NO free
  ChatGPT API) · `claude` (paid key) · `openai` (ChatGPT `OPENAI_MODEL` gpt-5-mini via fetch, paid `OPENAI_API_KEY`).
  `currentEngine()` resolves the choice; `askJSON` falls back to free Llama if the engine fails. Test: Settings → Advanced →
  "Test the selected AI" (`/api/ai/test`, `testEngine`, result saved as `last_ai_test:<engine>`), or set the
  `run_ai_test` setting (e.g. "gpt_oss,llama") in prod and the next hourly run tests them. Either way it returns a JSON reply that also
  extracts notes, profile updates (birthday, interests, short relationship label), reminders and "caught up with"
  people. It NEVER adds new people (owner's request, Dec 2026) — people are only added with the + button / imports.
  `src/pages/api/chat.ts` saves those to the database.
- **Nudges / check-ins** (`src/lib/nudges.ts`): every `nudge_interval_days` (Settings), when the app opens or from
  the hourly job, the bot posts up to `nudges_per_day` (slider, max per run) check-in questions, saved as messages
  with `kind = 'checkin'` (migration 0005). **Weekly numbers per group**: `groups.checkins_per_week` (Settings →
  Check-ins sliders, 0-7). `pickPeople` counts this week's check-ins against every group the person is in and fills
  each group's remaining number with its most-overdue members; birthdays within `birthday_lead_days` always get
  through (once — not repeated within the week); nobody is asked about twice within 3 days; people in no group get
  1 a week once overdue. **Priority order** (`pickPeople`): birthdays → "how did it go?" for a dated note
  (trip, wedding…) from the last 5 days with nothing logged since → heads-up for one in the next 2 days → overdue/group
  quotas. Each event is asked about once (`settings` `asked_note:<noteId>`). Messages are written ONE person at a time
  by `writeNudge` (ai.ts: specific, ≤22 words, first names, bans "it's been a while"); templates use the event or the
  latest note if AI fails. **Sample**: Settings → Notifications → "Send me a sample check-in" (`/api/push/sample`,
  `sendSampleCheckin`), or set the `send_sample_push` setting to any value in the prod DB and the next hourly run sends
  one and deletes the flag (use this when the owner asks you to "send me a test check-in").
- **Plan ideas** (the app's main goal: get people together): **Outside events (web/show/movie) are rare and interest-only** (owner, Dec 2026): `pickWebIdea` must match a listed
  interest/hobby; `outsideEventOk` in plans.ts lets one show for ≤2 days, then none for that person for 14 days
  (`event_idea:<id>`); check-ins (`web:"cached"`) never get outside events and never post web/show/movie plans into chats.
  The suggested texts are grounded in the person's MOST RECENT notes first (`writeTextSuggestions` prompt). `src/lib/plans.ts` `planIdea(contact, notes, prefs, today)`
  picks the best reason to meet in the next ~10 days → `{headline, context, kind, key, invite}` (invite = template
  text when there's no AI). Every idea names a REAL thing — never a vague "the game". Order: visit (+game) → game →
  their own dated note → a WEB pick (`webIdea` in plans.ts: Tavily searches from `webQueries` — "<interest> events in
  <city> this week", (interest-ONLY: no generic "things to do in <city>" — owner: no random local events) — via `webSearch` in happenings.ts, cached 3 days per query
  text in `tavily:*` so people with the same interest/city share searches; then `pickWebIdea` in ai.ts picks ONE real
  thing or nothing, cached 2 days per person in `webidea:<id>`; needs the optional `TAVILY_API_KEY` + an AI; check-ins use
  `{web:"cached"}` = never search; Settings → Advanced → "Test web search" → `/api/web/test`, saved as `last_web_test`; or set the `run_web_test` setting in prod and the next 15-min run tests it) → a show in the owner's city (`happenings.ts` `cityEvents`/`matchEvent`, Ticketmaster, ONLY if
  the optional free secret `TICKETMASTER_API_KEY` is set) → a movie (`currentMovies`/`matchMovie`, TMDB, only with
  `TMDB_API_KEY`) → a holiday within 7 days (`upcomingHolidays`, built-in CA/US list picked from the timezone;
  far-away people only get "send a note" holidays) → casual. Sports (sports.ts) also covers European soccer
  (EPL, Championship, Scottish Prem, La Liga, Bundesliga, Serie A, Ligue 1 — soccer schedules need `?fixture=true`; club
  names only count when a soccer word is present) and UFC cards (`upcomingFights`, `espn_ufc` cache); someone who
  just "loves hockey" gets the owner's city team (`sportsIn` + `localTeams`). Details:: a VISIT (dated note matching
  "in town / coming home / visiting…") + a game during it (`visit+game`), a visit alone, their TEAM'S GAME
  (`src/lib/sports.ts`: teams found in interests/notes via ESPN's free public API `site.api.espn.com` — NHL/NBA/NFL/MLB/
  MLS; team lists cached 14 days `espn_teams:*`, schedules 12 h `espn_sched:*`; everyday-word team names need a sport
  word), another upcoming event, else `casual` = `activityFor()` (beer/coffee/golf… from interests) on the next Free day
  (Settings → Your schedule). Shown as: the "PLAN IDEA" line above the green box (`#sg-plan`; tap = put the invite in the
  box) — `/api/suggest/[id]` returns `{texts, idea}` and the AI's FIRST suggested text is the invite; the slot-machine
  card; and check-ins: `pickPeople` kind `plan` (score 850, after birthdays/"how did it go"; max `PLANS_PER_WEEK` = 3,
  each idea once via `asked_plan:<key>`), regular check-ins carry the casual idea too. The chat AI asks about interests
  when unknown. (Fixed Dec 2026: `getSettingsByPrefix` now escapes `_`, so `asked_note:` really works.)
- **Reminders**: the chat AI returns `reminders` ({contact_name, text, date}); saved as notes with kind `reminder`
  + event_date. At `notify_hour` on that day the heads-up push includes "⏰ …" and a "⏰ Reminder: …" message is
  posted in that person's chat. The prompt forbids promising reminders any other way. `isoDate()` in db.ts rejects
  junk dates (old rows contain "null"/":null" text — queries filter with a GLOB on real dates).
- **Phone contacts, calls & texts**: the **+** sheet can import people. Android Chrome: the Contact Picker API
  ("Choose from my contacts", `navigator.contacts.select`, shown only when supported). iPhone (no picker by default):
  "Import a contact card" = a .vcf file shared from Contacts (parsed in the browser by `src/lib/vcard.ts`; iPhone's
  yearless birthdays use year 1604 → stored as MM-DD). One person → fills the form; several → review list with a
  group each → `/api/contacts/import` (no duplicates by name; fills missing phone/email/birthday). Contacts have
  `phone` and `email` (migration 0003). Chat header shows 💬/📞 and the person sheet shows message/call/mail, as
  `sms:` / `tel:` / `mailto:` links that open the phone's own apps.
- **iPhone "Add to MeRM" share option**: a web app can't open the Contacts app or appear in its Share menu, so the
  owner builds a one-time Apple Shortcut ("Add to MeRM", Show in Share Sheet, receives Contacts → Get Contents of
  URL POST with Request Body = File = Shortcut Input → Show Result). Instructions + private link live in the
  "Add from iPhone Contacts" dialog (Settings → Account, and the 📲 button in the + sheet on iPhone). The link is
  `/api/share/contact?key=…` — a PUBLIC route (whitelisted in `src/middleware.ts`) guarded by the `share_key`
  setting (`src/lib/share.ts`; "Make a new link" rotates it; `/api/share/key` GET/POST). It accepts raw .vcf,
  multipart .vcf files or JSON, adds people to "Friends" via `src/lib/importer.ts` (shared with the + sheet
  import, no duplicates) and replies with a plain-text sentence the Shortcut shows.
- **🎤 Voice to text** in the chat composer (`#mic-btn`, "Voice to text" script section), two modes picked
  automatically (`voiceMode`): **record** (iPhone, and fallback anywhere) = MediaRecorder → POST raw audio to
  `/api/transcribe` → free Workers AI Whisper `@cf/openai/whisper-large-v3-turbo` (base64; falls back to
  `@cf/openai/whisper` with a byte array) → text appended to the box. Needed because Apple disables the browser's
  SpeechRecognition inside home-screen apps (the old mic silently did nothing there). **live** (Chrome/Android) =
  browser SpeechRecognition with interim words; on `service-not-allowed` it switches to record mode. Tap to start,
  tap again to stop; auto-stops after 2 minutes; the mic is released after each recording.
- **Suggested texts** (✦ in the message box while it is set to the person):
  a ready-to-send text written AS the owner TO that person, based on their notes/birthday
  (`writeTextSuggestions` in `src/lib/ai.ts`; templates if no AI). `src/lib/suggest.ts` caches 3 ideas per person in
  `settings` (key `suggest:<id>`) until a new note/update, a shift in writing style, or 3 days pass; "Another idea" cycles, then fetches fresh
  (`/api/suggest/[id]?fresh=1`). The text is editable. "Send to <name>" is an `sms:` link with the body filled in
  (`sms:NUMBER&body=` on iPhone, `?body=` elsewhere) that opens the phone's Messages app; tapping it also calls
  `/api/contacts/[id]/reached-out` (sets last_contacted_at → they move closer to Me, logs "📤 Texted …" in the chat).
  If no number is saved, the card shows a phone box; the
  typed number goes into the sms: link and is saved via reached-out (so Send always opens their conversation).
  **Writing style**: `learnWritingStyle()` in suggest.ts reads the owner's own messages (texts actually sent via
  Send — the "📤 Texted X: “…”" rows, often edited — first, then what they type to MeRM), derives traits
  (lowercase, punctuation, emoji, length, slang) and passes samples + traits to the AI, whose prompt insists on a
  casual, non-formal voice. Templates follow the lowercase habit too.
- **Contacts list** (👥 button left of ⚙️ → slide-over `#contacts`, "Contacts list" script section): every person
  A–Z with letter headers, search (name/relationship/phone/email/interests/groups), filter chips All + each group
  with counts (starts on the circle's current filter), rows show groups · relationship · phone and 💬/📞 links;
  tapping a row opens the person card (`openSheet`); "＋ Add" opens a new person. Re-renders on `refresh()`.
- **Settings** (⚙️ → slide-over `#settings`; owner, Jan 2027: "too busy, condense the categories, make them descriptive"). iPhone-Settings
  style: a **home list** (`data-pane="home"`, `.set-item` rows = icon + title + one line saying what's inside) and each category opens full
  width as its own page (`showPane(key)`, title in `#set-title`, `#set-back`/phone back → list, Done closes everything). ONLY these
  categories, don't add more: **Your account** (name, email, password, download app, iPhone contacts, export, tour, log out, delete) ·
  **Your schedule** (`schedule`: city, chat/drive/free time) · **Goals and groups** (`goals`: rings, folded, tap to edit via `ringOpen`; groups =
  one list `#s-quotas`, slider = check-ins a week, tap the name = edit) · **Check-ins and notifications** (`alerts`) · **Calendar**
  (`calendar`; the Google section `#gcal-sec` shows only when linked or still needing setup, `calRows`) · **Appearance** (`look`) ·
  **Advanced** (`advanced`: AI choice, tests, usage; admin: paid keys how-to, invite codes, testers). Keep help to one short line; rare
  buttons go in a folded `<details class="set-more">`. Older names below (About you, Rings, Check-ins, AI, Alerts, Look, Profile, Pilot
  panes) map onto these. Your schedule = **About you** (two-handle time sliders `.dual` for best time to chat + morning/evening drive with on/off,
  and "Your free time": one 6am→midnight bar per weekday (`#s-week` `.wbar`, 30-min slots) — drag to paint free
  windows (several per day), drag over green to erase, pull a block's end outward to stretch it, tap = add 2 h / remove
  a block. Bars are `touch-action: none` (the drag never stops while the browser decides to scroll; scroll the pane on
  the day names) and a green bubble `.wtip` above the finger shows the edge time + "Free/Clear a – b". Saved as pref `week_free` ("start-end,start-end|…" Mon→Sun, minutes after midnight; `parseWeekFree`,
  `weekWindows`, `freeWindowsOn`, `windowsText` in prefs.ts); saving also rewrites `week_availability` (7 digits:
  0 = no free time, 1 = under 4 h, 2 = 4 h+) so `availabilityOn` keeps working. Empty `week_free` = derived from
  `week_availability`. Prefs `chat_*`, `drive_am_*`, `drive_pm_*` are times in minutes after midnight). Used by: suggested texts
  (`describeAvailability` → may propose a time / a hands-free call on a drive) and busy days (`availabilityOn` = 0 →
  no check-ins in nudges.ts and no push in scheduled.ts). Then profile (name, change password), appearance (theme Auto/Light/Dark, accent colour — applied as CSS
  variables and cached in localStorage `crme_appearance` so `Layout.astro` applies them before first paint),
  check-ins (on/off, interval, people per run, birthday heads-up), Groups (add/edit/delete, colour, goal), notifications,
  export data (`/api/export`), replay tour, log out. Values live in the `settings` table via `src/lib/prefs.ts`
  (`DEFAULT_PREFS` + `validate`) and `/api/settings` (GET/PUT); password via `/api/settings/password`.
- **Push notifications**: **Wording rule (owner, Dec 2026): ONE person per notification, short with a hook, NO emoji** —
  `src/lib/pushtext.ts` `reachOutPush` (AI `writePushLine` → title "Call Pat" / "Check in on Dad" + one-line hook; template
  fallback) and `noEmoji`. The check-ins push picks the most overdue person among unread check-ins (never "4 check-ins");
  heads-up = title "Heads-up", the top item + "(+n more)". Web Push implemented by hand with WebCrypto (`src/lib/push-crypto.ts` = encryption,
  `src/lib/webpush.ts` = VAPID keys auto-generated into `settings`, subscriptions table, sending). Service worker
  `public/sw.js`, `public/manifest.webmanifest` + PNG icons (iPhone needs "Add to Home Screen" before push works).
  **App icon** = "Bubble" design (white chat bubble with a bullseye + coloured dots on a blue gradient):
  `public/favicon.svg` is the source; `icon-192.png`, `icon-512.png`, `apple-touch-icon.png` are rendered from it
  (Playwright screenshot of the SVG). Links use `?v=2` cache-busters (Layout.astro + manifest) — bump the number when
  the icon changes; iPhones only pick up a new icon after removing and re-adding the Home Screen app.
  **Hourly cron** (`triggers` in `wrangler.jsonc`) → `src/worker.ts` `scheduled` → `src/lib/scheduled.ts`, in the
  owner's `timezone`, at most one of each per day: cron runs every 15 min. (1) **check-ins push** ONLY when available — at `checkinMinute()` (prefs.ts): a different
  moment each day (seeded by the date) inside today's free windows + best time to chat, 8am–9:30pm, never during a
  drive; never on days with no free time. (1b) **drive nudges**: in each enabled drive window (`driveMinutes`), once per
  drive per day, a "hands-free call with <most overdue person with a phone>" push (never suggests texting). A web app
  can't detect CarPlay/driving/walking, so drives and free windows from Settings stand in for that; it runs check-ins
  and summarizes new unread bot messages. (2) **Time-sensitive heads-up** at `notify_hour` (Settings →
  Notifications → "Time-sensitive reminders"), even on busy days: birthdays and dated notes happening today or
  tomorrow (`timeSensitive()`); skipped if there are none.
  The worker entry is `src/worker.ts` (wraps Astro's `handle`), not the adapter default.
  To test locally: `node scripts/dev-local.mjs --test-scheduled`, then GET `/cdn-cgi/handler/scheduled`.
- **First-use tutorial** (once per ACCOUNT, user setting `tutorial_done`, `/api/state` → `tutorialDone`, POST
  `/api/tutorial` marks it): sign-up redirects to `/welcome?tour=1&then=app` (tour starts by itself, ends in the app);
  an account that hasn't done the tutorial and whose device hasn't seen the tour is sent there too. Then
  "First-use tutorial" script section in index.astro: `#tut` dims everything except a highlighted spot (`.tut-hole`;
  four `.tut-block`s block taps elsewhere, `.tut-cover` blocks the spot on explain-only steps). Steps (`TUT`): circle,
  colours (steps 1–2 draw example people `TUT_DEMO` — Mom/Sam/Alex/Jordan at different distances and green→red rings, `tutDemo`, never saved), tap a group, tap Me → MeRM chat, the composer, back, Settings, Done, tap + → the sheet shows `#tut-final`
  ("Last step: add your first person" — From my contacts = contact picker, or on iPhone highlights the import box;
  Type it in = focus Name). Skip ends it. Admin accounts were marked done when it shipped.
- **"Download the app" button** (`src/components/InstallApp.astro`, use ONCE per page; on the welcome page, the login
  page and Settings → Account): Android / computer Chrome & Edge → the browser's own install prompt (`beforeinstallprompt`
  captured in Layout.astro as `window.__crmeInstall`; Layout also registers `/sw.js` on every page); iPhone → a sheet with
  3 simple steps (Share → Add to Home Screen → Add; Chrome on iPhone: Share is in the address bar; Instagram/Facebook
  in-app browsers → "Open in Safari first" + Copy link); Android without the prompt → ⋮ → Install app. Hidden when
  already opened from the Home Screen (display-mode standalone / navigator.standalone).
- **First-time welcome** (`src/pages/welcome.astro`, slogan under the name: "CRM for your personal life"; "Stay close to the people who matter" is only the secondary line): landing page + full-screen animated tour (4 slides, mini phone mock with a "finger" tapping through the app; edit `SLIDES` in the script), shown ONCE per device
  (localStorage `crme_intro_done`; `/welcome?tour=1` replays it). `/login` sends first-time visitors there.
- **Accounts (multi-user pilot, migration 0011)** — `src/lib/auth.ts`, `src/lib/user.ts`, `src/middleware.ts`:
  tables `users` (email UNIQUE NOCASE, name, PBKDF2 `password_hash`, `is_admin`, `disabled`), `sessions` (SHA-256 of
  the cookie `crme_auth`, one row per device), `invites` (codes like MERM-XXXX-XXXX, one use, `used_at`),
  `user_settings` (user_id, key, value) and `usage` (daily counters). Login = email + password (6 wrong tries → 10 min
  lock, `login_fail:*` in global settings). Sign-up (`/api/signup`, login.astro "Create your account") needs an unused
  invite code, except the very first account, which becomes the admin; `/login?invite=CODE` pre-fills it. New
  accounts get the 3 default groups (`seedDefaultGroups`) + city/timezone prefs. The owner (dylan, user id 1, admin)
  got all pre-pilot data; their old pre-accounts cookie still works (global setting `session_token` → admin session).
  **Data separation — the #1 rule**: every row in contacts / notes / messages / groups / push_subscriptions has
  `user_id`; contact_groups is checked through both sides. The middleware puts the signed-in user in an
  AsyncLocalStorage (`asUser`), and EVERY query in db.ts / prefs.ts / calendar.ts / suggest.ts / webpush.ts /
  search / export filters on `uid()` (throws if no user — fails closed). Inserts of notes/messages only succeed when
  the contact belongs to the user. `getSetting`/`setSetting`/`getSettingsByPrefix` = this user's `user_settings`;
  `getGlobal`/`setGlobal` = the old `settings` table, ONLY for non-personal shared things (espn_*, tavily:*, tm_events:*,
  tmdb_movies:*, vapid keys, app_origin, login_fail:*). Public routes (`/api/share/contact`, `/api/calendar/feed.ics`)
  find the account from its own private key (`userForKey` in share.ts) and run `asUser`. The 15-min cron
  (`runScheduled`) loops over non-disabled users and runs `runForAccount` as each (seeded check-in minute includes the
  user id). Any new query MUST filter by `uid()`. Isolation test script: two accounts poking each other's ids
  (contacts, notes, threads, chat, groups, search, export, calendar, feeds, Shortcut) — all must come back empty/404.
  **Daily limits** (`src/lib/limits.ts`, `DAILY_LIMITS` ai 150 / chat 40 / web 15 / voice 20, admin ×4, UTC day):
  `askJSON` calls `useQuota("ai")` for every AI request, chat.ts `useQuota("chat")` (over → friendly reply, text kept
  as a note), transcribe.ts `voice`, Tavily `webSearch` `web` (cache hits are free). Callers fall back to templates.
  **Paid AI (Claude/ChatGPT) is admin-only** (`engineReady` checks `is_admin`), testers see only free engines.
  Settings → Account shows "Signed in as", today's usage bars, export, log out (this device only), and "Delete my
  account…" (testers only, password; `/api/account/delete`). Settings → **Pilot** (admin only, `.admin-only`):
  make/copy/cancel invite codes (`/api/admin/invites`), testers list with counts only — never their data — plus
  "Reset password" (temporary password shown to the admin; there's no email service yet) and turn off/on
  (`/api/admin/users`). Forgot password for the owner: set a new `password_hash` on their `users` row (after they confirm).

## Tech stack
- Astro 7 (server output) + `@astrojs/cloudflare` adapter → runs on **Cloudflare Workers** (worker name `crme`).
- **Cloudflare D1** (SQLite) database `crme-db`, id `5ccfaac8-d81e-4baa-a6ff-74b158f5552a`, binding `env.DB`
  (previews use test DB `crme-preview-db`, id `0a78e7ba-af62-4a3f-b49f-e2f0adafdce7`).
  Access bindings/secrets with `import { env } from "cloudflare:workers"`.
- No UI framework: plain HTML/CSS + a `<script>` in `index.astro`. iOS look via CSS variables in
  `src/styles/global.css` (light + dark mode).
- AI: Workers AI binding `env.AI` (free daily allowance; model `FREE_MODEL` in `src/lib/ai.ts`). Optional Claude:
  `MODEL` constant (`claude-opus-5-5`, effort `low`, server-side refusal fallback on), used only when
  `ANTHROPIC_API_KEY` is set. Open models handle nullable fields poorly, so `askWorkersAI` swaps them for `""`.

## Files
```
src/pages/index.astro          the whole app UI (circle, list, chat, person sheet) + client script
src/pages/welcome.astro        first-time landing page + full-screen animated tour
src/pages/login.astro          create account / log in page
src/components/InstallApp.astro  "Download the app" button + Home Screen how-to
src/pages/api/*                JSON endpoints (state, chat, nudges, contacts, groups, notes, threads, search, settings, push, login, signup, logout)
src/lib/db.ts                  all database queries (every one filtered by the signed-in user) + birthday/staleness helpers
src/lib/user.ts                who is signed in (AsyncLocalStorage: asUser / uid)
src/lib/auth.ts                accounts, sessions, invites, passwords
src/lib/limits.ts              daily AI / web / voice limits per account
src/lib/admin.ts               admin-only guard + invite codes
src/lib/ai.ts                  Claude prompts and JSON schemas
src/lib/nudges.ts              check-in logic (uses prefs: interval, count, birthday lead, goals)
src/lib/prefs.ts               user settings: defaults, validation, load/save
src/lib/scheduled.ts           hourly job (check-ins + daily push)
src/lib/vcard.ts               .vcf contact card reader (used in the browser and by /api/share/contact)
src/lib/importer.ts            add people without duplicates (import + share Shortcut)
src/lib/share.ts               private key for the iPhone "Add to MeRM" Shortcut
src/lib/suggest.ts             suggested texts (AI + templates, cached per person, learns writing style)
src/lib/sports.ts / happenings.ts   real games (ESPN), holidays, shows, movies for plan ideas (plans.ts)
src/lib/gcal.ts                Google Calendar link (OAuth, colour filter, events for the month line)
src/lib/rings.ts               goal rings around the circle (connections log, progress, streaks)
src/lib/ringpush.ts            "ring almost closed" push wording
src/lib/pushtext.ts            push notification wording (one person, no emoji)
src/lib/summaries.ts           what MeRM has learned about each person (list one-liner + profile by topic)
src/lib/tidy.ts                common-sense guard rails for chat replies (pure code, no AI)
src/lib/webpush.ts / push-crypto.ts   push notifications (no packages)
src/worker.ts                  Worker entry: fetch = Astro, scheduled = hourly job
migrations/NNNN_name.sql       database schema changes (append-only)
wrangler.jsonc                 Cloudflare config (D1 binding)
```

## Commands
- `npm run build` — must pass before every commit.
- `npm run check` — TypeScript/Astro type check; must report 0 errors.
- Local test (NOTE: each `npm run build` wipes the local test database, so re-apply migrations and create a
  test account after building): `npm run build && npx wrangler d1 migrations apply crme-db --local -c dist/server/wrangler.json`,
  then `npm run dev:local` → http://localhost:8787. Workers AI can't run locally (needs Cloudflare's servers), so
  `scripts/dev-local.mjs` removes it and the bot runs in "not connected" mode. Plain `wrangler dev` will fail
  without a `CLOUDFLARE_API_TOKEN`. To test real AI replies, check the deployed site.
  Use Playwright (pre-installed) to screenshot `http://localhost:8787` at iPhone size to verify UI changes.

## Deploying
Cloudflare **Workers Builds** is connected to the GitHub repo: every push to `main` builds and deploys automatically
(build: `npm run build`, deploy: `npx wrangler deploy`). Pushes to other branches create preview versions.
So "shipping" a change = get it onto `main`.

**OWNER'S STANDING INSTRUCTION (Dec 2026): "always ship when done."** After a change is built, type-checked and
tested, push it to `main` straight away (fast-forward from the working branch: `git push origin <branch>:main`),
wait for the Workers Builds production check to succeed, and then tell the owner in plain language what's now live.
Don't wait for them to say "ship it". Exceptions — ask first: anything that deletes or rewrites their real data,
or a change whose build/tests failed. Database migrations still go to BOTH databases before shipping code that
needs them.

**Previews** (the owner has stopped using the preview window; they may be off). Pushing to any other branch builds a Preview (preview command `npx wrangler preview`). The owner
opens it from Cloudflare → Workers & Pages → `crme` → Previews; the branch Preview URL stays the same across pushes.
Workflow: build + test locally → push to the working branch → ship to `main` (standing instruction above). Previews do NOT inherit top-level bindings: they get theirs from the `previews` block in
`wrangler.jsonc`, which points `DB` at a separate TEST database `crme-preview-db`
(id `0a78e7ba-af62-4a3f-b49f-e2f0adafdce7`) plus the `AI` binding. Previews never touch the owner's real data, so the
owner can freely test there (including creating a test account). Any new binding must be added in BOTH places.

## Database changes (important)
1. Add a NEW file `migrations/000N_description.sql` (never edit an old migration).
2. Apply it to BOTH databases — production `crme-db` and preview `crme-preview-db` (ids above). Preferred: the Cloudflare MCP tool `d1_database_query` with database id above, running
   the SQL, then record it so wrangler stays in sync:
   `INSERT INTO d1_migrations (name) VALUES ('000N_description.sql');`
   Alternative (needs `CLOUDFLARE_API_TOKEN`): `npm run db:migrate`.
3. Apply locally too (`npm run db:migrate:local`) before testing.
Never drop tables or delete owner data without explicit confirmation — this is their real personal data.

## Secrets (set by the owner in the Cloudflare dashboard, never in code)
Workers & Pages → `crme` → Settings → Variables and Secrets:
- `ANTHROPIC_API_KEY` — OPTIONAL, from console.anthropic.com (paid). If set, Claude replaces the free AI — admin account only.
- `OPENAI_API_KEY` — OPTIONAL, from platform.openai.com (paid). Used only if Settings → Advanced = ChatGPT.
- `TICKETMASTER_API_KEY` — OPTIONAL, free (developer.ticketmaster.com): concerts/shows in the owner's city for plan ideas
- `TAVILY_API_KEY` — OPTIONAL, free tier (tavily.com): web search for plan ideas (events, markets, shows…)
- `TMDB_API_KEY` — OPTIONAL, free (themoviedb.org → Settings → API): movies in theatres for plan ideas
- `GOOGLE_CLIENT_ID` + `GOOGLE_CLIENT_SECRET` — OPTIONAL, free (console.cloud.google.com): lets each account link Google Calendar
- `APP_PASSWORD` — NO LONGER USED (accounts replaced it)
When you add a new secret, also add it to the `Cloudflare.Env` interface in `src/env.d.ts`.

## Conventions
- Keep it simple: no new frameworks or dependencies unless clearly needed.
- Keep the iPhone Messages look and feel (SF font stack, blue bubbles for the owner, grey for the bot).
- Must work well on a phone (it is primarily used on an iPhone, can be added to the home screen).
- Escape any user text inserted into HTML with `esc()` in the client script.
