# Changelog

All notable changes to Timesheet for Jira are documented in this file. The extension's Changelog shows the released versions.

Versions before 1.2.0 were development milestones. Their history is in Git (tags v1.0.0 and v1.1.0); they aren't listed here as product releases.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

<!--
How to maintain this file (see "Changelog" under "Development and tests" in README.md):
- Add each user-facing change under [Unreleased], in Added, Changed, Deprecated, Removed, Fixed, or Security.
- Items are plain text: no code spans, bold, links, or HTML.
- An item may have sub-items, one level: "  - " (two spaces, then "- ") under it, plain text too.
- End an item with the highlight marker (an HTML comment, see README.md) to show it in the update announcement.
- To release, move the Unreleased items into a new "## [X.Y.Z] - YYYY-MM-DD" section with 1 to 3 highlights,
  leave [Unreleased] empty, and set the same version in manifest.json and package.json. Packaging fails until
  all of that holds. Then tag the release commit: git tag -a vX.Y.Z -m "Timesheet for Jira X.Y.Z".
-->

## [Unreleased]

## [1.4.0] - 2026-12-22

### Changed

- Time Off is now part of your timesheet, recorded like work rather than set up in Settings. Time Off, the new button beside Sync in the calendar navigation, records a full-day absence for a day or a range of days, with its reason (Annual Leave, Personal Leave, Sick Leave, or Other), the connections it's for (all of them or one), and an optional description. <!-- highlight -->
  - Every day of it shows a Time off badge beside the day number, in Today's place and style (both show on a day off today), along with its calendar icon and faint stripes. Time off has a soft gold of its own, on its badges and icons wherever it shows.
  - The selected day lists its time off after its worklogs (Annual Leave, Time off), with buttons to edit or delete it, and its panel tells the time worked apart from the time off, which never counts as worked time.
  - Time off stays in your timesheet once its days are over: go back to its week, or find it in Timesheet History, to see, edit, or delete it. Working Hours & Targets leave it out as before, and the worklogs on those days stay as they are.
- Worklog History is now Timesheet History, and lists the time off you recorded beside the worklogs you submitted, both by when they were submitted. <!-- highlight -->
  - A new Type filter shows All types (the default), Worklogs, or Time Off. The search looks in a worklog's issue key or summary, and in time off's reason or description.
  - A time off row shows its reason, its days with how many calendar days and working days they are, and its description, with buttons to edit or delete it.
  - The totals keep the time worked and the time off apart: time off never counts as worked time.
- Sync, in the calendar navigation, is now its icon alone, beside Time Off; hover over it to see its name.

### Removed

- The Time Off section of Settings. The time off added there carries over as it was, with its dates, reasons, descriptions, and connections, and now shows in the calendar.

## [1.3.0] - 2026-12-22

### Added

- Save as many Jira connections as you use, of either edition (two Cloud sites and a Data Center, for example), and switch between them from the Jira Account card or Settings. <!-- highlight -->
  - Each connection is a workspace of its own: its Worklog Queue with its custom groups, its Additional Assignment Fields, Public Holidays, Working Hours & Targets, custom views, and My Work group order. Only Calendar Preferences are shared by every connection.
  - Settings lists the saved connections, with the one in use marked and how many worklogs wait in each one's Worklog Queue. Edit opens a connection's form in place of the list, and Add connection opens a blank one. A connection with queued worklogs or a running timer can't be removed, or moved to another URL or edition, until they're submitted or discarded.
  - The Jira Account card's menu lists the saved connections, with the one in use checked, and Manage connections opens them in Settings. It works from the keyboard too.
  - Switching shows the other connection's week, issues, and Worklog Queue at once, in every open tab. There's one timer for all of them: it stays with the connection it was started on, and the Active timer names that site. A worklog is only ever submitted to the Jira site it was tracked on.
  - After an update from 1.2.3, your connections, timer, Worklog Queue, and settings carry over, and every connection starts with the Public Holidays and Working Hours & Targets you had.
- A worklog changed after it was created, in Jira or here, by you or anyone else, shows a small gray Edited badge just left of its duration. Jira's own timestamps decide, so nothing more is asked of Jira. <!-- highlight -->
- The weekday cards can be collapsed with the chevron right of the Daily, Weekly Summary, and Worklog History tabs, for more room below; the tabs and the cards now share one box. Collapsed, only the tabs show, and the chevron brings the cards back. Week navigation, the weekly progress, the Active timer, and the selected day work as before, and your choice stays as you switch views, days, or weeks while the page is open.
- Time Off, a new section at the end of Settings: add the days you won't be working, such as annual leave, personal leave, or sick leave, each for every connection or one of them, with an optional description. The list shows each one's length in calendar days and in working days, and lets you edit or delete it.
  - Time off on a working day takes its target away, as a public holiday does: the weekly target, the time remaining, and the weekly progress leave it out, and it's never shown as below target or overtime. A day that's already a public holiday or a non-working day isn't taken off twice.
  - Days off have faint stripes and a small calendar icon on their weekday cards, and the selected day's panel names the reason. Worklogs on those days stay as they are.

### Changed

- The weekly progress has a container of its own, like the Active timer's, and its figures in two columns under the bar: the time logged, with how far ahead or behind schedule under it; and on the right the time remaining, with the weekly target and today's under it. Today's target is new: 6h daily target, for example, or Non-working day or Public holiday when today has no target. It follows the Working Hours & Targets and Public Holidays of the connection in use, and is left out while you look at another week.
- The Active timer moved out of My Work. In the Daily view it's now just below the weekly progress, and on the Weekly Summary and Worklog History it's at the top, so a running or paused timer is in view on every tab. It's hidden while no timer is active. <!-- highlight -->

## [1.2.3] - 2026-12-03

### Added

- Working Hours & Targets in Settings: set the hours you're expected to work each weekday, for full-time, part-time, or uneven schedules. The weekly total is the sum of the days; enter a total to spread it evenly across your working days. Without a schedule of your own, it's 8 hours, Monday to Friday. <!-- highlight -->
  - The weekday cards' totals and progress bars show each day against its target: amber below it, blue once it's reached, and green when it's exceeded by more than the overtime threshold you choose, as a percentage of each day's target (30% by default) or, in a linked field, as the time it adds to your first working day. Settings shows when overtime starts for each daily target. Days off and public holidays are neutral, and today and the days ahead are never shown as below target.
  - The Weekly Summary opens with the week's hours: total logged and weekly target side by side, how far you are from schedule so far (extra time, behind schedule, or on target), and a bar with the share of the target reached and the time remaining. Worklogs and Jira issues follow in a compact row. Each day's bar in Daily totals takes its status color, as on the weekday cards.
  - The Daily view shows the week's progress below the weekday cards: the time logged against the weekly target as a bar, and whether you're behind schedule, on target, or have extra time, and by how much, comparing what you logged with what's expected so far: the targets of the days already over, and today's as far as you've logged it, so the hours you haven't worked yet today never count against you (the whole week once it's over). It takes the colors chosen for below target, target reached, and overtime.
  - A public holiday on a working day counts as a day off. With several countries selected, choose whose holidays count with Primary holiday country, in Public Holidays' settings. Upcoming Public Holidays marks that country with a green circle before the flag. Removing it passes the choice to another of your countries. Choose its mark with Primary country indicator, below the countries: a green circle (the default), a green checkmark, or a favorite star. The flags, names, and dates stay lined up whichever you choose.
  - Turn it off with Enable Working Hours & Targets to go back to the usual day cards. Your schedule and colors are kept for when you turn it on again.
  - Choose the color of each status in Status Colors: amber, orange, green, purple, blue, red, teal, or grey. Reset to defaults brings back amber, blue, and green.
  - The section expands and collapses like Jira Connection; collapsed, it shows your weekly target.
- Log work has a Save button beside Log work. It keeps the work in the Worklog Queue, under Pending, without sending it to Jira, so you can submit it later. The form is checked as Log work checks it, and the new pending worklog is highlighted in the queue.
- A worklog under Pending in the Worklog Queue has a play button that starts the timer from it. The timer keeps the worklog's issue, date and start time, and comment, and counts on from its duration. While it runs, the worklog is the timer rather than a row in the queue, so it's never listed twice. Stopping the timer puts it back under Pending with the time added, to edit, submit, or leave for later. A timer already running on another issue stops first and waits in the queue, as when you start one from Issues. Nothing goes to Jira until you submit it.
- Edit pending worklog has a Submit to Jira button beside Save. It sends the form's values, saved or not, and closes the panel once Jira has the worklog. If Jira refuses it, the panel stays open and says why.
- A worklog you've just saved is highlighted in its list for 3 seconds: a soft green band with a check, which brightens once and then fades away. This covers logging work, editing a worklog, saving a pending worklog, and a pending worklog submitted to Jira, once it shows in the week.
- Public Holidays can show the holidays of several countries at once. Add each country from the list in Settings, and remove one with its ✕ button. A country you selected before is kept. <!-- highlight -->
  - The weekday cards show the flags of the countries with a holiday that day, after the weekday's name: up to two flags, then "+N" for the others (one flag and "+N" on a narrow card). Hover over them, or select the day, to see each holiday with its country and date.
- The Next Public Holiday banner is now Upcoming Public Holidays: the next public holiday in each of your selected countries, however far away, in date order, each with its country's flag and name, its festive icon, and its date. Click a holiday to go to its week.
  - Click the banner's header to expand or collapse it. Its header always shows how many holidays are coming and the date of the next one. It stays as you left it.
  - Boxing Day, St. Stephen's Day, and the Day of Goodwill on December 26 have their own icon, a gift.
  - The Show Next Public Holiday setting is now Show Upcoming Public Holidays, and keeps its value.
- Calendar Preferences in Settings, before Working Hours & Targets: choose whether your weeks start on Monday (the default) or Sunday. Sunday weeks run Sunday to Saturday everywhere: the weekday cards, the week's dates, Previous and Next week, the week picker, the Weekly Summary, the weekly totals, and the weekly target and progress. Working Hours & Targets lists the weekdays from the same day. Week numbers still follow ISO 8601: a week starting on Sunday takes the number of its Monday. The section expands and collapses like the others; collapsed, it shows your week ("Mon–Sun" or "Sun–Sat").
  - Choose the time format in the same section: 24-hour (the default, such as 13:45) or 12-hour (such as 1:45 PM). It applies to every time shown: worklog start times, the Worklog Queue, the delete confirmation, the connection test, and the start time field in Log work and Edit worklog, where you can type a time either way. Only how times are shown changes: durations and what's sent to Jira stay the same. Collapsed, the section shows both choices ("Mon–Sun · 24-hour").
- The week navigation shows the week's ISO 8601 number after its dates, on the same line: "Nov 23 – 29, 2026 · Week 48". It follows ISO 8601 whichever day your weeks start on, also around New Year.
- Worklog History, a third view beside Daily and Weekly Summary: the worklogs you submitted to Jira in the last 7 days, newest first, grouped by the day you submitted them, with each day's total. It lists every worklog of yours, whether it was logged in Jira, in Timesheet for Jira, or in another tool, so you can spot a mistake, such as too many hours on an issue or work logged against the wrong date. <!-- highlight -->
  - Each row shows when you submitted the worklog, its issue (the key and summary open it in Jira), its worklog date (the day the work was logged against), its duration, and its comment. When the worklog date isn't the day you submitted it, the row says how far apart they are ("27 days earlier"), in amber for a later date. A worklog changed since it was submitted is marked Edited.
  - Choose a longer period with Submitted: the last 7, 14, 30, 45, or 90 days. Search by issue key or summary; Clear search shows every worklog again. Sort lists them Newest first (the default) or Oldest first, by when you submitted them: the days and the worklogs in each day; your choice is remembered in this browser. The period, the search, and the order work together, and the line above the list counts the worklogs shown and their total time.
  - It asks Jira for your worklogs only once you open it, and again on Sync or after you log, edit, delete, or submit a worklog here. It stays open, with your search and filters, as you move between weeks. It's for reviewing your worklogs: change them from the week, as before.

### Changed

- Log work opens on today's date and the current time, whichever + button opened it: the selected day's, a worklog's, or an issue's in Issues or the Weekly Summary. Today is selected in the week when it's shown; choose another day in the calendar, or change the date, to log work on it.
- The Weekly Summary shows Daily totals before Time distribution.
- My Work shows a running or paused timer in a container of its own, under its header: Active timer (or Timer paused), then the issue's key and summary with the time, Pause or Resume, and Stop. The header has just My Work's title. The timer still shows while My Work is collapsed.
- In Settings, Additional Assignment Fields and Public Holidays expand and collapse from their headers, like Jira Connection, and start collapsed. Collapsed, each header sums up its settings: how many fields you chose ("3 fields", or "Not configured"), and how many countries ("2 countries", or "Disabled" while it's off).

## [1.2.2] - 2026-11-16

### Added

- A Weekly Summary view beside Daily, above the weekday cards, shows the week's total time, worklogs, and issues, its time by issue, and each day's total on one scale. Each issue has timer and Log work buttons. The view you choose stays as you move between weeks. <!-- highlight -->
- The selected day has Worklogs and Summary tabs. Summary shows the day's time by issue, with a bar split by issue and each issue's total and share of the day. The tabs are hidden on a day without worklogs.
- Worklog Queue has Pending and On Hold tabs, each with its count and its own color: blue and amber. Your pending worklogs, and every new one, start in Pending. <!-- highlight -->
- Each pending worklog's ⋯ menu moves it to Pending or On Hold. This only files it in this browser: nothing is sent to Jira, and the worklog itself doesn't change.
- Select worklogs, beside the tabs, picks several pending worklogs to move at once, one by one or with Select all. A bar shows how many are selected and their total time, with the tabs they can move to. Once they've moved, selection mode closes by itself; any that couldn't move stay selected, marked Not moved, with the reason.
- Reloading the page keeps the week and day you were looking at, and loads them from Jira again. When you were on today, it stays on today.
- Custom views can filter by Epic: choose one or more epics, found by key or summary, with In or Not in. It works on Jira Cloud and Jira Data Center, each searched the way the site relates issues to epics.
- Create up to five groups of your own in Worklog Queue, such as Overtime, as tabs beside Pending and On Hold. Use + to add one and the pencil to rename or delete it. Move worklogs between groups from their ⋯ menu or the selection bar. Groups only organize worklogs in this browser; to submit a group's worklogs, move them to Pending. Deleting a group moves its worklogs to On Hold. <!-- highlight -->

### Changed

- Pending Worklogs in My Work is now called Worklog Queue.
- The Worklog Queue header names the selected tab and its count in the tab's color, such as Worklog Queue · Pending (2), and totals that tab.
- The Issues header names the selected view and its count in blue, such as Issues · Reported (12).
- The running timer shows on the My Work title's line, with its issue, elapsed time, Pause or Resume, and Stop, whether My Work is expanded or collapsed. On a narrow window it goes on a line of its own below the title.
- Collapsing or expanding the selected day now applies to every day: selecting another day or week, or switching to the Weekly Summary and back, leaves it as it is. It's kept while the page is open.

### Fixed

- Starting the timer from the Log work form now keeps what you entered. The timer keeps the date and start time and counts on from the duration you entered, so 2h entered starts it at 2:00:00. Without a duration, it counts from the start time, so 20:30 entered at 21:15 starts it at 0:45:00. Its pending worklog keeps the work description. Nothing is sent to Jira until you submit it.

## [1.2.1] - 2026-11-07

### Added

- In My Work, drag Issues or Pending Worklogs by the handle at the start of its header to put it above or below the other, or press Alt+Shift+Up or Down Arrow on its header. The order is saved for each Jira site. <!-- highlight -->
- The Pending Worklogs header shows the total time of all pending worklogs on its right. <!-- highlight -->

### Changed

- In My Work, My Issues is now called Issues.
- The My Work heading is a single line. Issues and Pending Worklogs each sit in their own bordered container, with a roomier header showing an icon and the count, and more compact rows.
- The selected day's worklogs sit together in one bordered container, divided by subtle lines like Pending Worklogs, instead of each in its own card. Each shows its start time and author below the summary, then its comment. <!-- highlight -->
- The calendar icon is now before the week's date range.

## [1.2.0] - 2026-11-04

### Added

- What's New, in the header, shows what the latest version brings, with a NEW badge until you've seen it. After an update, a short announcement lists the new version's highlights. <!-- highlight -->
- The bottom of Settings shows the extension's name and version.
- Custom views in My Work: create your own Jira issue views to organize and find the issues that matter to you. <!-- highlight -->
  - Create up to five custom views, displayed as tabs beside Active in My Issues.
  - Reorder tabs by dragging.
  - Define multiple conditions using status, priority, assignee, reporter, or custom fields from your Jira site.
  - See the first 20 matching issues you have permission to access, sorted in your chosen order (most recently updated first by default).

### Changed

- A pending worklog shows its comment after its date and start time.
- Selecting a day, or going to another week, shows that day's worklogs.
- My Active Issues is now called My Work, and its Active Issues list is now called My Issues, whose Active tab lists your issues as before.
- My Work is shown below the selected day's worklogs.
- In My Work, My Issues and Pending Worklogs are two groups that expand and collapse separately, instead of tabs. The Show recently logged switch is just below the Active tab.
- Turning Show recently logged on or off keeps the issues listed, with a small spinner beside the switch, until the new list is in. If it can't be loaded, the issues stay and a message says why.
