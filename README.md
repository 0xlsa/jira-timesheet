# Timesheet for Jira

**Timesheet for Jira** is a browser extension that shows your Jira worklogs as a weekly timesheet and lets you log new work and edit or delete existing worklogs from that view. It works with Jira Cloud and with Jira Data Center / Server 8.14 or later, and runs in Google Chrome (and other Chromium-based browsers) and Mozilla Firefox 140 or later (desktop) from a single Manifest V3 codebase.

## Table of contents

- [Screenshots](#screenshots)
- [Features](#features)
- [Supported browsers, Jira editions, and authentication](#supported-browsers-jira-editions-and-authentication)
- [Installation](#installation)
- [Configuration](#configuration)
- [Usage](#usage)
- [Privacy and security](#privacy-and-security)
- [Development and tests](#development-and-tests)
- [Architecture and project structure](#architecture-and-project-structure)
- [Known limitations](#known-limitations)
- [License](#license)

## Screenshots

The weekly timesheet shows each day's total and the week's total, with the selected day's worklogs below. A banner shows the upcoming public holidays, and a running or paused timer shows below the week's progress, with its issue, time, Pause or Resume, and Stop. It has light and dark themes.

![Timesheet for Jira: weekly overview, light theme](docs/screenshots/weekly-overview-light.png)

![Timesheet for Jira: weekly overview, dark theme](docs/screenshots/weekly-overview-dark.png)

Switch to the Weekly Summary for the week's time by issue and each day's total:

![Timesheet for Jira: the Weekly Summary](docs/screenshots/weekly-summary.png)

Time your work on an issue with the timer. A stopped timer leaves a pending worklog that you review and then submit to Jira:

![Timesheet for Jira: a running timer and a pending worklog](docs/screenshots/timer-and-pending-worklogs.png)

Log work on a day by finding the issue by its key:

![Timesheet for Jira: logging work](docs/screenshots/worklog-log-work.png)

Connect to Jira Cloud with your Atlassian account email and an API token, or to Jira Data Center / Server with a personal access token:

![Timesheet for Jira: connection settings for Jira Cloud](docs/screenshots/connection-settings-cloud.png)

![Timesheet for Jira: connection settings for Jira Data Center / Server](docs/screenshots/connection-settings-data-center.png)

Show the official public holidays of one or more countries on the timesheet:

![Timesheet for Jira: Public Holidays settings](docs/screenshots/public-holidays-settings.png)

Record time off from the calendar, for every connection or one; it shows on each of its days, beside the day's worklogs:

![Timesheet for Jira: recording time off from the calendar](docs/screenshots/time-off.png)

Press **?** for the keyboard shortcuts:

![Timesheet for Jira: keyboard shortcuts](docs/screenshots/keyboard-shortcuts.png)

The screenshots were taken in Chrome, with demonstration data; the extension looks and works the same in Firefox. [`docs/screenshots/source/`](docs/screenshots/source/README.md) describes how they are captured; `task screenshots` captures them all again, with the store tiles.

## Features

**Weekly timesheet**
- Shows your worklogs for one week, Monday through Sunday, grouped by day in your browser's local time zone.
- Previous week, next week, and **Today** navigation, plus a **Sync** button to reload from Jira.
- Reloading the page (F5) keeps the week and day you were looking at, and loads them from Jira again. When you were on today, it stays on today, even if the reload is on a later day or week. A new tab opens on today. The week is remembered only in that tab (`sessionStorage`), never stored.
- With Public Holidays on, select as many countries as you need in Settings (the country list shows names only). Each one's official public holidays show on the weekday cards as the country's flag, right after the weekday's name: one or two flags, or two and "+N" for the others (a card too narrow for that shows one flag and "+N"). Hover over the flags, or select the day, for each holiday's country, name, and date.
- The **Upcoming public holidays** banner above the week navigation lists the next public holiday in each of your selected countries, however far away, in date order, each with its flag, country, name, festive icon, and date (for example, "🇿🇦 South Africa · Day of Reconciliation 🎉 · Dec 16"). Click a holiday to go to its week. Click the banner's header to expand or collapse it; either way, it shows the count and the next date ("Upcoming public holidays (3) · Next: Dec 16"). It stays as you left it, in every tab and after a restart. It's hidden when no holiday is known yet. Turn it off with **Show Upcoming Public Holidays** in Settings.
- Seven weekday cards with each day's total, worklog count, and a progress bar, full at the day's target (8 hours on a day without one). Today is marked, and weekend cards have a subtle background.
- The view tabs and the weekday cards share one box. The chevron right of the tabs collapses the cards, for more room below, leaving only the tabs; click it again to expand them. They start expanded, and your choice stays as you switch views, select days, or move between weeks; the chevron shows only in Daily. It's kept while the page is open, not stored.
- **Working Hours & Targets** in Settings sets your expected hours for each weekday, so full-time, part-time, and uneven schedules all work (the default is 8 hours, Monday to Friday). Like Jira Connection, it's a section you expand and collapse from its header, which shows your weekly target while collapsed ("40h/week"). It starts collapsed, and stays as you leave it while the page is open. Click a weekday to turn it on or off, and type its hours (`8`, `7.5`, `7:30`, or `7h 30m`). The weekly total is always the sum of the days; type a total instead (`40`, `35`, `20`) to spread it evenly across your working days. When the days already on all have the same hours (as after typing a total), turning a day on or off keeps the weekly total and spreads it again over every day on: 32 hours is 8 hours a day Monday to Thursday, and 6:24 a day once Friday is turned on, whatever hours Friday had before. When you've set different hours for different days, turning a day off removes just that day, and turning one on adds it with its own hours; the total follows. Changes apply at once, in every open tab, and are kept for every Jira site.
  - **Enable Working Hours & Targets**, the section's first setting, turns the feature on (the default) or off. Off, the day cards look as they did before it, there's no weekly progress, the Weekly Summary shows only its totals, and the collapsed header says "Disabled". Your schedule, threshold, and colors are kept, and come back as they were when you turn it on again. Collapsing the section never turns it off.
  - Each card's total and progress bar show the day against its target: amber below it, blue from the target up to the overtime threshold, and green only when strictly over it (the defaults; see Status Colors). Set it under **Overtime threshold**, in either of two linked fields: **Percentage** of each day's target (30% by default; up to 200%, with two decimals), or **Additional time**, the same threshold in hours and minutes on your first working day's target (named beside it). Type in one and the other follows, rounded to the minute or the hundredth of a percent: on a 6h 24m day, 20% is 1h 17m, and 1h 30m is 23.44%. The percentage is what's saved, and each day is compared with its own target: 20% is 1h 36m on an 8-hour day and 48m on a 4-hour one. Below them, one compact line for each daily target shows its working days and when overtime starts (for example, "Mon–Fri · Daily target: 6h 24m · Overtime after: 8h 00m" at 25%). The selected day's total, in the summary card above and in its panel, takes the same color. Non-working days and public holidays are neutral grey. Today and days still to come are never shown as below target: they stay blue until they reach their target. Hover over a card for its target and status. The selected card keeps its green border.
  - **Status Colors** shows each status (below target, target reached, overtime) with its meaning, and lets you choose its color from amber, orange, green, purple, blue, red, teal, and grey, each readable in both themes. A choice applies at once, everywhere the status shows. **Reset to defaults** brings back amber, blue, and green, and changes nothing else. Colors you've already chosen are kept.
  - **Weekly progress**, right below the weekday cards in the Daily view, shows the time logged this week against the weekly target (the sum of the days' targets, less public holidays): a bar, full at the target (hover over it for the share reached, which can go past 100%). Above the bar, whether you're **Behind schedule**, **On target**, or have **Extra time**; below it, in two columns, the time logged with by how much under it ("28h 30m logged", "+8h 30m extra time"), and on the right the time remaining with, in smaller text, the weekly target and today's under it ("11h 30m remaining", "40h weekly target · 8h daily target"). It has a container of its own, like the Active timer's. Today's target says **Non-working day**, **Public holiday**, or **Time off** when today has no target, and is left out of any other week. It compares everything logged in the week with what's expected so far: the full targets of the days already over, and today's target only as far as you've logged it. Your schedule sets how many hours each day has, not when they start, so today is in progress, as on its card: hours not logged yet today never put you behind, and time past today's target is extra. Once the week is over, it's compared with the whole week. Days still to come, days off, public holidays, and time off expect nothing, and within 5 minutes either way counts as on target. A week still to come says "Upcoming week", and a week without any target shows only the time logged. Behind schedule, On target, and Extra time take the Status Colors of below target, target reached, and overtime. It follows every worklog you log, edit, or delete, every sync, and every change to your schedule at once, and the Weekly Summary shows the same figures in its overview. It never changes a day's status.
  - A public holiday on a working day takes the day off: its target is 0, and its weekday card is greyed out like a weekend's. One on a non-working day changes nothing. With several countries selected, choose whose holidays are days off in **Primary holiday country**, in Public Holidays' settings: a list of your selected countries, each with its flag. Upcoming Public Holidays marks that country with the **Primary country indicator** chosen just above it (a green circle by default, or a green checkmark or a favorite star). Adding a country keeps the choice (or makes the new country the primary one when there was none); removing the chosen one passes it to the first country left. A choice of all of them or none, saved before the list existed, is kept until you choose a country.
  - **Time Off** is recorded in the timesheet, as work is recorded as worklogs, not set up in Settings: see **Time off** below. Time off on a working day takes it off, as a public holiday does: its target is 0, so the weekly target, the time remaining, and the weekly progress leave it out, and it's never Below target or Overtime. A day that's already a public holiday (of the primary holiday country) or a non-working day stays as it is, so nothing is taken off twice. Time off for one connection applies only while that connection is in use.
- Summary cards for the week total, the selected day's total, and the connected Jira account and edition.

**Time off**
- **Time Off**, beside **Sync** in the calendar navigation, opens the Record time off panel in the worklog panel's place: the first and last day (both included; the selected day to start with, so there's no day to pick first), the reason (Annual Leave, Personal Leave, Sick Leave, or Other), **Applies to**, which is **All connections** (the default) or one of your saved Jira connections, and an optional description. Under the dates, how long it is in calendar days and working days ("7 calendar days · 5 working days", by the connection in use's Working Hours & Targets, less its primary holiday country's public holidays). Time off is a full-day absence, at most a year long.
- Every day of it shows a **Time off** badge beside the day number, in Today's place and style but in time off's soft gold (both show on a day off today), with faint diagonal stripes and a small gold calendar icon after the weekday name; the same gold marks time off in the day's list and in Timesheet History; hover over the card for the reason. Selecting the day names the reason under its date, and lists the time off after the day's worklogs ("Annual Leave", with its days (`Full day`, or its dates with how many calendar days and working days they are) and **All connections** when it's for every connection, and **Time off** where a worklog has its duration), with buttons to edit or delete it. On a day with time off, the panel says the time **worked** ("1 worklog • 4h 00m worked"), and its Summary tab shows the time worked and the time off apart: time off is never worked time.
- Time off stays in the timesheet once its days are over: go back to its week, or find it in **Timesheet History**, to see, edit, or delete it. Edit opens the same panel, filled in; delete asks first. Worklogs on its days stay as they are, and still count toward the day's and week's totals.
- Time off is kept in this browser, never sent to Jira, nor stored as a worklog. Changes apply at once, in every open tab. The time off added in Settings in 1.3.0 carries over as it was.
- Below the cards, the selected day's panel lists its worklogs. Click its header (or the day's total) to collapse or expand them; the date, count, and total stay in view. The panel starts expanded, and your choice applies to every day: selecting another day or week, or switching to the Weekly Summary and back, leaves it as it is. It's kept while the page is open, not stored.
- Totals are calculated in whole seconds, so the week total always equals the sum of the daily totals, and each daily total equals the sum of that day's worklogs.

**Worklogs** (for the selected day, in start-time order, together in one container with a line between each)
- The issue key, linked to the issue in Jira.
- The issue's current Jira status, with a colored dot for its status category (gray for To Do, blue for In Progress, green for Done, and gray for custom or unknown categories). No status is shown when Jira doesn't return one.
- The issue summary, with the start time and author below it, then the worklog comment (as plain text, keeping its paragraphs and line breaks).
- The duration, always in hours and two-digit minutes (for example, `1h 00m` or `0h 45m`).
- **Edited**, small and grey, just left of the duration on the same row, when the worklog was changed after it was created, in Jira or here, by you or anyone else. Jira's own timestamps decide: its `updated` time later than its `created` time (the tooltip says when). Without both, it isn't shown. They come with the week's worklogs, so nothing more is asked of Jira.
- **+** (log work), **✎** (edit), and trash (delete) buttons, directly beneath the duration. They stay in the same place whatever the length of the title or comment.

**Summary** (the selected day's second tab)
- Below the day's header, two tabs of equal width: **Worklogs**, with the day's worklog count, lists the worklogs as above; **Summary**, with the number of distinct issues, shows the day's time by issue. Worklogs is selected when the page opens; the tab you choose stays selected as you move between days, until the page is closed.
- A thin bar split by issue, each part as wide as its share of the day's time, then one row per issue, most time first: its color in the bar, its key (linked to Jira), its summary (cut short with an ellipsis when long), its total time, and its share of the day. Worklogs on the same issue are added together; the shares are whole percentages that always add up to 100%.
- The Summary is read-only and uses the worklogs already loaded: switching tabs sends nothing to Jira, and the Summary follows every worklog you log, edit, or delete, and every sync.

**Weekly Summary**
- Above the weekday cards, three views of equal width: **Daily** (the weekday cards and the selected day's panel, with its Worklogs and Summary tabs), **Weekly Summary**, and **Timesheet History**. Daily is shown when the page opens; the view you choose stays as you move between weeks, until the page is closed. The week navigation, the summary cards, and My Work stay in place in each.

**Timesheet History**
- Lists the worklogs you submitted to Jira and the time off you recorded in the last 7 days, newest first, grouped by the day you submitted them (`Submitted today · 30 Nov 2026`, with that day's time worked). It's for reviewing what you logged, such as too many hours on an issue or work logged against the wrong date. Worklogs have no actions here: change one from its week. Jira is the worklogs' only source, so it lists the worklogs you logged in Jira or another tool too, on any issue you can see. (Formerly Worklog History.)
- **Type** chooses what's listed: **All types** (the default), **Worklogs**, or **Time Off**. Time Off needs nothing from Jira, so it shows at once, even while the worklogs load or when Jira can't be reached.
- A time off row shows when you recorded it, a grey **Time off** badge and its reason where a worklog has its issue, its days (`Time off dates Mon, Dec 21 – Thu, Dec 31, 2026`) with how many calendar days and working days they are, and its description, with buttons to edit or delete it, as in the day's list. It has no issue, link, or duration: time off is never worked time. Edited marks one changed since it was recorded. Time off recorded before 1.4.0 (in 1.3.0's Settings, say) has no record of when it was recorded: it's listed as submitted when the page first opens in 1.4.0.
- Each row shows when you submitted the worklog (Jira's `created` time), its issue key and summary (either opens the issue in Jira), its **Worklog date** (the day and start time the work was logged against), its duration, and its comment. When the worklog date isn't the submission day, a pill says how far apart they are (`27 days earlier`; amber for `2 days later`). A worklog changed since it was submitted is marked **Edited**.
- **Submitted** chooses the period: the last 7 (the default each time the page opens), 14, 30, 45, or 90 days, from midnight at the start of its first day. Time off is in the period by when it was recorded, never by its days. The search matches a worklog's issue key or summary and time off's reason or description (with **Time Off**, only those), and **Clear search** clears it. The period, the type, the search, and the order work together; there's no filter by worklog date or time off date, which each row shows. **Sort** lists the entries **Newest first** (the default) or **Oldest first**, by when they were submitted, never by worklog date or time off date: the days, and the rows in each day, follow it, worklogs and time off alike. The order is remembered in this browser (`localStorage`); the period and the type aren't. The line above the list counts what's shown, the time worked and the time off apart: `18 entries · 28h 30m worked · Time off: 3 entries, 11 working days` (All types), `3 of 12 worklogs · 5h 30m` (Worklogs), `3 time off entries · 14 calendar days · 11 working days` (Time Off). Time off never adds to a total of time. Thirty rows show at first, and **Show 30 more** adds more; each day's total is always the whole day's worklogs'.
- It asks Jira for the worklogs only once its tab is selected. A shorter period reuses what's loaded for a longer one. It loads again on **Sync**, **Retry**, and after you log, edit, delete, or submit a worklog in the timesheet. JQL can't search by when a worklog was created, so it searches the issues with worklogs of yours that were updated (adding a worklog updates its issue) or have work logged in the period, then keeps your own worklogs created in it. On Jira Cloud, an issue with more than 20 worklogs has them read from the newest back, only as far as the period; Data Center / Server reads its full list, as for the week.
- The Weekly Summary shows the week's dates and an overview of its hours, then its time by issue, with the same bar and rows as the day's Summary, for the whole week; and each of the seven days' totals on one scale (the week's longest day fills its bar), with the days without time in grey.
- The overview puts the week's hours first: **Total logged** and **Weekly target** side by side (the sum of the days' targets, less public holidays), and on the right the **Schedule**: "+2h 52m Extra time", "2h 52m Behind schedule", or "On target". The schedule compares what you logged with what's expected so far (the days already over, and today as far as you've logged it, as in the Daily view), never the whole week's target, or with the whole week once it's over; a week still to come says "Upcoming week". Below them, a bar of the time logged against the weekly target (full at 100%), with the share reached ("49% of target") and the time still to log ("16h 20m remaining"), then the week's worklogs and Jira issues in a quiet row. Total logged and the schedule take the Status Colors (Behind schedule in the below target color, On target in the target reached color, Extra time in the overtime color). With Working Hours & Targets off, it shows the total and the counts only. Each week stands alone: nothing carries over.
- It's drawn from the week already loaded, with each worklog on the day the Daily view puts it, so it adds no requests to Jira and follows every worklog you log, edit, or delete, and every sync. Going back to Daily keeps the selected day and its tab.

**Editing worklogs**
- Change the date, start time, duration (hours and minutes), and work description (comment). The issue key, title, and status are read-only.
- Only the fields you changed are sent to Jira. An untouched comment keeps its Jira formatting.
- **Delete worklog** needs a separate confirmation.
- Closing, cancelling, switching worklogs or tabs, or leaving the page with unsaved changes asks first.

**Deleting worklogs**
- The trash button on a worklog, or **Delete worklog** in the edit panel, asks for confirmation first. The worklog's confirmation shows the issue, date and start time, and duration, and says the deletion can't be undone.
- The worklog disappears and the totals change only after Jira confirms the deletion. If Jira refuses (for example, without permission), the reason is shown and the worklog stays.

**Logging work**
- **+** on a worklog opens a **Log work** form for that worklog's issue.
- The circular **+** beside the selected day's total opens the same form on that day, where you find the issue by its key (such as `ABC-123`); matching issues are suggested as you type.
- The date defaults to today and the start time to the current time, whichever **+** opened the form (today is then selected in the calendar when it's in the displayed week). While the form is open, selecting another day in the calendar moves the date to that day, and entering a date in the displayed week selects that day.
- 15m, 30m, and 1h buttons fill in the duration; **Custom** moves to the hours field. The work description is optional.
- **Save**, beside **Log work**, keeps the work in this browser instead of sending it to Jira: it's checked as Log work checks it, then added to the Worklog Queue under **Pending**, highlighted there, just as a stopped timer's session would be. Edit, file, or submit it to Jira from there whenever you're ready.
- The play button beside **Log work** starts a timer on the issue instead of logging the work. The timer keeps what you entered: it uses the date and start time as the worklog's start and counts on from the duration (2h entered starts it at 2:00:00), and its pending worklog keeps the work description. Without a duration, it counts from the start time (20:30 entered at 21:15 starts it at 0:45:00). The start time can't be later than now. With nothing entered, the timer starts now, from zero. Nothing goes to Jira until you submit the pending worklog.

After you save, edit, or delete a worklog, the affected days, the week total, and the counts update from Jira's response without reloading the week.

**Connection settings**
- Choose **Jira Cloud** or **Data Center / Server**. Each edition keeps its own instance URL and token, so switching editions never overwrites the other.
- Save as many Jira connections as you use, of either edition (two Cloud sites and a Data Center, for example). Each is a workspace of its own: its connection, its Worklog Queue with its custom groups, its Additional Assignment Fields, Public Holidays, and Working Hours & Targets, and its custom views and My Work group order. Only Calendar Preferences are the same for every connection; time off is for every connection or one, as you choose. After an update from 1.2.3, every connection starts with the Public Holidays and Working Hours & Targets you had, and a connection added later starts from them too, until you change its own.
- Settings lists the saved connections, with the one in use marked and how many worklogs wait in each one's Worklog Queue. **Edit** opens the form for a connection in place of the list, its name at the top; **+ Add connection** opens a blank one, which becomes the connection in use when you save it. **Save Settings** saves and goes back to the list, **Cancel** goes back without saving, and **Test Connection** keeps the form open with the result. **Switch** changes the connection in use. **Remove** asks you to click again to confirm, and isn't offered for the connection in use; a connection with queued worklogs or a running timer can't be removed, nor moved to another URL or edition, until they're submitted or discarded.
- Click the **Jira Account** card to switch from the timesheet: its menu lists the saved connections, the one in use checked, and **Manage connections** opens them in Settings. It works from the keyboard too (Enter, Space, or the arrow keys on the card; Escape closes it).
- Switching shows the other connection's week, issues, and Worklog Queue at once, in every open tab, and switching back finds the queue as you left it. There's one timer for all of them: it stays with the connection it was started on (the Active timer names that site), and starting a timer on another connection stops it into its own connection's Worklog Queue. A worklog is only ever submitted to the Jira site it was tracked on.
- **Test Connection** shows the connected account (and the Jira version on Data Center / Server). The result is cleared as soon as a connection setting changes.
- A button in the URL field opens the entered instance in a new tab (valid HTTPS URLs only).
- Instance URLs can include a context path, such as `https://jira.example.com/jira`.

**Custom views of My Work**
- My Work has two groups, each expanding and collapsing on its own: **Issues** and **Worklog Queue**. Each header shows the group's icon and name, then the selected tab's name and count, in that tab's color: Issues names its selected view in blue (`Issues · Active (30)`), and Worklog Queue names its selected tab (`Worklog Queue · Pending (2)`) and shows that tab's total time on the right. The My Work heading itself is a single line. Drag a group by the six-dot handle at the start of its header to put it above or below the other (a line shows where it goes; Escape cancels), or press **Alt+Shift+↑** or **↓** on its header. The rest of the header still expands and collapses the group. The order is saved per Jira site, apart from whether each group is expanded, and other open tabs follow it at once; without a saved order, Issues comes first.
- At the top of Issues, its views side by side as tabs, each with its count: **Active** (the built-in view: your issues, exactly as before) and up to five custom views of your own per Jira site (**20+** when more match). **+** creates a view, until there are five; the selected custom view's ✎ renames, changes, or deletes it. Drag a custom view's tab left or right to reorder the tabs (a line shows where it goes; Escape cancels), or press **Alt+Shift+←** or **→** on it; Active always stays first. The order is saved per Jira site, apart from the views, so moving a tab never searches Jira again; a new view goes last. The one list below shows the selected view. The selected tab is remembered, and views changed in another tab show at once.
- Worklog Queue has two tabs, each with its count and its own color: **Pending** (blue, like the selected view tabs) and **On Hold** (amber). Every pending worklog starts in Pending, including those from before the tabs existed and those filed under Ready, its earlier name. The header names, counts, and totals the selected tab, collapsed or not, which is remembered in this browser. On a narrow window, the tab's name in the header gives way first, then the title; the count stays whole, and the total stays on the right. A worklog's **⋯** menu moves it to the other tab (**Mark as Pending** or **Put On Hold**); the arrow keys move through the menu, and Escape closes it. Moving a worklog only files it in this browser: it never changes the worklog or sends anything to Jira, and Submit, Edit, and Discard work the same in every tab.
- Up to five custom groups of your own per Jira site, such as **Overtime**, sit beside Pending and On Hold as tabs, in the Issues view tabs' look, each with its count: `Pending (4)` `On Hold (1)` `Overtime (8)` ✎ **+**. **+** creates a group from a name, until there are five; the selected group's ✎ renames or deletes it (Pending and On Hold can't be renamed or deleted, and their names can't be used). Selecting a group lists its worklogs, and the header names, counts, and totals it in blue (`Worklog Queue · Overtime (8)`). A worklog is always in exactly one group: the **⋯** menu offers **Move to** each other group, and the bulk bar lists every group the selected worklogs can move to. Groups only organize worklogs in this browser: they aren't Jira statuses, and nothing about them is sent to Jira. To submit a group's worklogs, select them and move them to Pending. Deleting a group never deletes its worklogs: they move to On Hold. Groups are saved per Jira site, and other open tabs follow changes at once.
- **Select worklogs**, at the right of the tabs, turns on selection mode for the selected tab: a checkbox on each row (a click on the row toggles it too), **Select all** (every worklog in the tab) and **Deselect all**, and, once one is selected, a bar such as `2 selected · 20h 10m` with the tabs they can move to. **Done** turns it off. Choosing another tab clears the selection, so it never carries over. All the selected worklogs move in one change, and you stay on the same tab (which shows its empty note once nothing is left). When every one moved, selection mode closes by itself. If some can't move (one being submitted to Jira, or one submitted or discarded in another tab), the rest still do, selection mode stays on, and the ones left stay selected, each marked **Not moved**, with the bar naming them and why; nothing is reported as moved that wasn't. Other open tabs follow at once.
- A worklog under **Pending** has a play button, first among its actions, that starts the timer from it: the timer keeps the worklog's issue, date and start time, and comment, and counts on from its duration (1h 30m pending starts it at 1:30:00). While it runs, the worklog is the timer, not a row in the queue, so it's never listed twice. **Stop** puts it back under Pending with the time added, to edit, submit, or leave for later; nothing goes to Jira until you submit it. A timer already running on another issue stops first and waits in the queue, as when you start one from Issues (the button's tooltip names it). On Hold and custom groups have no play button: move a worklog to Pending to time it. It's unavailable while the worklog is being submitted, once Jira may already have it, for a worklog from another Jira site, or for one that starts later than now; the tooltip says why.
- A pending worklog's **Edit** button opens it in the worklog panel. **Save** changes it in this browser only; **Submit to Jira** (the paper plane, beside Save) sends the form's values, saved or not, as the row's Submit does, and closes the panel once Jira has the worklog. If Jira refuses it or doesn't answer, the panel stays open, says why, and the values sent are kept on the pending worklog.
- **Show recently logged** belongs to Active: it's just below the tabs while Active is selected, and hidden while a custom view is. It never changes a custom view's results. Flipping it keeps the issues listed, with a small spinner beside it, until Jira's new list replaces them in one go; if that load fails, they stay and a message says why. Flipped quickly several times, only the last flip's list is shown.
- A custom view is a Jira search of its own, apart from Active: it lists the first 20 issues you can see in Jira that match its condition, whether Active lists them or not, in the view's order. It makes one request and never asks for more pages; when more issues match, it says so ("Showing the first 20 of 147 matching issues."; Jira Cloud's search doesn't give the count, so there it says "Showing the first 20 matching issues."). A view is searched when it's shown (selected, with Issues expanded), then kept for as long as the page is open; **Sync** searches again, as does **Retry** after a failure.
- A view has a name (up to 30 characters, unique, not "Active" or "All") and one or more conditions, all of which an issue must meet (AND). **+ Add Condition** adds one, and each condition's **Delete** takes it away. Each condition is a card whose header (chevron and number) expands and collapses it; collapsed, one line sums it up, such as `Status · Not in · Pending, Verify`. A view with several conditions opens with them collapsed; a new condition, a single one, and one with something to fix on **Save** show expanded. A condition is a field, **In** or **Not in**, and one or more values; choosing another field starts it afresh (In, no values), and changing the operator keeps the values. The values chosen are listed first, then the others, each alphabetically; choosing or clearing one moves it at once, and filtering or searching the values never hides a chosen one. Each field can have one condition. The fields are Status and Priority (every value Jira lists, with a filter for long lists), Epic (the issues in one or more epics, found by key or summary as you type, the most recently updated first; see below), custom single-select and radio-button fields (the values Jira suggests as you type), and Assignee, Reporter, and custom single-user fields such as a QA Assignee (your Additional Assignment Fields, and every other user picker Jira can search, found through `GET /field`), which only compare with **Me** (In or Not in). Multi-user fields aren't offered: "Me" there would mean "among them", not "assigned to me". Two fields with the same name show their IDs.
- A view also has an order: **Order by** Updated, Created, Priority, Due date, Status, or Issue key (Jira's own sortable fields, checked on Jira Cloud and Data Center), **Ascending** or **Descending**. A new view, and one saved before views had an order, is ordered by Updated, descending. Jira sorts the issues before it takes the first 20, as `ORDER BY <field> <direction>`, then by key in the same direction, so issues with the same value come back in the same order. Status sorts by the workflow's order of statuses and Priority by the site's order of priorities, as in Jira; sorting descending, Jira puts issues without a value (such as no due date) first. Changing a view's order searches Jira again, keeping the issues shown until the new ones are in.
- A view adds no condition of its own: Status Not in Pending, Verify lists every issue in another status you can see in Jira, whoever it's assigned to or reported by. Only a condition you add, such as Assignee In Me or QA Assignee In Me, limits it to your issues. **Not in** also lists issues where the field is empty (Assignee Not in Me includes unassigned issues; QA Assignee Not in Me, issues without a QA), which Jira's own `NOT IN` leaves out; Status is never empty. Views saved with the operators views had before (Equals, Is one of) are read as In, with their values.
- The view's JQL is built from its conditions and order alone, one clause per condition joined with `AND`, from allow-listed fields, operators, and orders: statuses and priorities by Jira's IDs, a custom field by its number (`cf[13931]`), its options by name, in quotes (Jira Data Center doesn't accept option IDs in JQL, so an option renamed in Jira stops matching until you edit the view), and Me as `currentUser()`. For example, `status not in (10100, 10200) AND priority in (1, 2) AND cf[13931] in (currentUser()) ORDER BY updated DESC, key DESC`, or `(assignee not in (currentUser()) OR assignee is EMPTY)` for Assignee Not in Me. Nothing you type goes into the JQL unquoted, and no other person can be chosen. A view's JQL is at most 2,000 characters: its search is a GET request, which Jira refuses much over 8 KB once encoded.
- **Epic** is one field on both editions, searched the way the connected site relates issues to epics. On Jira Cloud it's the `parent` field (`parent in (10003, 10007)`), and the epics to choose are the issue types at the epic level of the hierarchy, team-managed projects' own epics included. On Jira Data Center it's Jira Software's Epic Link field, found by its type, never its name, and searched by its number (`cf[10001] in (161539)`); the epic issue type is the one Jira Software's own epic suggestions have. Epics are stored by their issue ID, so a view keeps working when an epic moves to another project, and shown as `KEY - Summary`. On Data Center without Jira Software, Epic isn't offered. On Data Center, a view whose epic no longer exists shows Jira's error ("No issues have a parent epic with id …") until you edit it; Cloud lists no issues for it.
- Views are saved per Jira site in the browser's extension storage; the issues they find are only kept while the page is open. A view whose field is gone from Jira says so, with **Edit view**. A custom view's rows have the same timer and log work buttons as Active's, on the same timer; only Active lists the running timer's issue when Jira doesn't.

**What's New**
- The **What's New** button in the header opens a drawer that shows what the latest release brings: its version, date, and changes under **New features**, **Improvements**, **Bug fixes**, and **Security updates** (only the ones with entries), with the release's highlights marked by a star. Only the latest release is shown; the full history stays in `CHANGELOG.md`. It works offline: the release notes are packaged with the extension.
- After an update, a **NEW** badge on the button stays until you've seen the latest release notes in What's New. Opening another drawer, or closing the announcement below, doesn't remove it.
- The first time you open the timesheet after an update, a small announcement at the top, **What's New in vX.Y.Z**, lists the new version's highlights (at most three), with **Explore updates** to open What's New and a close button. It appears once per release and never blocks the page. A fresh install shows neither the announcement nor the badge.

**General**
- Light and dark themes, with a toggle in the header.
- No runtime dependencies, and no build step apart from generating the release notes for What's New (see [Changelog](#changelog)).

## Supported browsers, Jira editions, and authentication

### Browsers

| Browser | Support |
| --- | --- |
| Chrome and Chromium-based browsers | Manifest V3. The manifest doesn't declare a minimum Chrome version. |
| Firefox | Desktop, 140 or later (`browser_specific_settings.gecko.strict_min_version` in `manifest.json`), the first version that supports the `data_collection_permissions` declaration (`optional_host_permissions` needs 128). |
| Firefox for Android | Not supported. The manifest has no `browser_specific_settings.gecko_android`, so the add-on is offered on desktop Firefox only. It hasn't been tested on Android; supporting it would need `gecko_android` with a minimum of 142. |

Both browsers use the same `manifest.json`. It declares `background.service_worker` (used by Chrome) and `background.scripts` (used by Firefox), so the repository folder loads unpacked in either browser. The store packages each get a copy without the other browser's keys (see [Packaging for the browser stores](#packaging-for-the-browser-stores)). See [Known limitations](#known-limitations) for what hasn't been verified in Firefox.

### Jira editions and authentication

| Jira edition | Authentication | REST API version |
| --- | --- | --- |
| Jira Cloud (`*.atlassian.net`) | Atlassian account email + API token, sent as HTTP Basic (`Authorization: Basic base64(email:token)`) | v3 (`/rest/api/3/...`) |
| Jira Data Center / Server 8.14 or later | Personal access token (PAT), sent as `Authorization: Bearer <PAT>` | v2 (`/rest/api/2/...`) |

Jira Server and Data Center versions before 8.14 don't support personal access tokens. The extension doesn't support username/password or session-cookie login, so those versions aren't compatible.

## Installation

The extension isn't published in a browser extension store. Load it from a local copy of this repository.

### Chrome and Chromium-based browsers

1. Open `chrome://extensions/`.
2. Turn on **Developer mode**.
3. Click **Load unpacked** and select the repository folder (the one containing `manifest.json`).
4. Click the extension's toolbar icon to open the timesheet in a new tab.

### Firefox (140 or later)

1. Open `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on…** and select `manifest.json` in the repository folder.
3. Click the extension's toolbar icon to open the timesheet in a new tab.

Firefox removes temporary add-ons when it restarts.

On first install, the extension opens its page automatically so you can configure the connection.

## Configuration

Click the cog in the header to open the **Connection Settings** drawer beside the timesheet. **Escape**, its close button, or the cog again closes it. The drawer always opens with your saved settings: changes you didn't save, including a different Jira edition, are discarded when you close it. Until your connection details are saved, the section's header reads **Configure Jira Connection** and the section starts expanded; after that, the header reads **Jira Connection** and the section starts collapsed. Click the header to expand or collapse it. Once **Save Settings** succeeds, the drawer stays open with **Jira Connection** collapsed (click its header to reopen it) and a toast confirms that the settings were saved; if saving fails, Jira Connection stays expanded with the error and your entries.

### Jira Cloud

1. Create an API token at [id.atlassian.com/manage-profile/security/api-tokens](https://id.atlassian.com/manage-profile/security/api-tokens).
2. Under **Jira Edition**, select **Jira Cloud**.
3. Enter your **Jira Instance URL**, for example `https://your-domain.atlassian.net`.
4. Enter your **Atlassian Account Email** and the **Atlassian API Token**.
5. Click **Test Connection**. Your browser asks you to allow the extension to access your Jira site; choose **Allow**. Check that your account is shown.
6. Click **Save Settings**.

### Jira Data Center / Server

1. In Jira, open your profile, select **Personal Access Tokens**, and create a token.
2. Under **Jira Edition**, select **Data Center / Server**.
3. Enter your **Jira Instance URL**, including any context path, for example `https://jira.your-company.com/jira`.
4. Enter the **Personal Access Token (PAT)**.
5. Click **Test Connection**. Your browser asks you to allow the extension to access your Jira site; choose **Allow**. Check that your account and Jira version are shown.
6. Click **Save Settings**.

The instance URL must use HTTPS and can't contain a username or password, a query string, or a fragment. If you paste a URL that ends in a REST path such as `/rest/api/2/myself`, or in a Jira page path such as `/browse/PROJ-1` or `/secure/...`, that suffix is removed.

### Access to your Jira site

The extension has no access to any website when you install it. The first time you click **Test Connection** or **Save Settings** for a Jira site, your browser asks whether to allow Timesheet for Jira to access that one site (for example `https://jira.your-company.com/*`). The browser doesn't ask again for a site you've already allowed.

- If you decline, settings are still saved, and the weekly timesheet shows an **Allow Access** button instead of loading worklogs.
- If you remove the extension's access to the site later (Chrome: the extension's **Site access** settings; Firefox: the **Permissions** tab in the Add-ons Manager), the weekly timesheet offers **Allow Access** again.
- When you save a different instance URL, access to Jira sites that are no longer in your settings is removed. Every saved connection's site is kept, so switching connections doesn't ask again.
- Access is per host, on any port: Firefox doesn't support ports in permission patterns, so `https://jira.internal:8443` is requested as `https://jira.internal/*`.

## Usage

### Viewing your week

The weekly timesheet loads the current week. Use the arrows to move between weeks, **Today** to return, and **Sync** to reload from Jira. To go to any week, click the date range between the arrows and choose a day in the calendar: that day's week opens with the day selected. In the calendar, the arrow keys move between days, **Page Up** and **Page Down** change the month, and **Escape** closes it. Click a weekday card to list that day's worklogs. Selecting a day doesn't change any totals.

The timesheet shows worklogs that you authored. It finds them with the JQL query `worklogAuthor = currentUser() AND worklogDate >= … AND worklogDate <= …`, then keeps only worklogs whose start falls in the week in your browser's time zone.

### Editing a worklog

1. Click **✎** on a worklog card. The **Edit worklog** panel opens, and the card is highlighted.
2. Change the date, start time, duration, or work description, then click **Save changes**. **Save changes** is enabled only when something has changed.
3. You can also delete the worklog from the panel: click **Delete worklog**, then confirm.

If the comment has formatting from Jira Cloud (bold, lists, mentions, and so on), the panel warns that editing it here saves it as plain text. If you don't change the comment, its formatting is kept.

### Deleting a worklog

1. Click the trash button on a worklog card. A confirmation opens with the issue key and summary, the date and start time, and the duration.
2. Click **Delete worklog** to delete it from Jira, or **Cancel** (or press **Escape**) to keep it.

Nothing is deleted until you confirm. While the request runs, the buttons are disabled, so it can't be sent twice. The trash button is shown on every one of your worklogs, because Jira doesn't report in advance whether you may delete a given worklog; if it refuses, the confirmation shows Jira's reason and the worklog stays.

### Logging work

1. Click **+** on a worklog card. The **Log work** panel opens for that card's issue. Or select a day and click the circular **+** beside its total, then, in **Issue**, type the issue key with at least one digit of its number (such as `ABC-1`) and choose the issue with the mouse, or with the arrow keys and **Enter**.
2. Check the date and start time, then enter a duration (or click 15m, 30m, or 1h).
3. Optionally, describe the work, then click **Log work**. Or click **Save** to keep it in the Worklog Queue, under Pending, and submit it to Jira later.

The new worklog appears on its day, and the timesheet switches to that day if it's in the displayed week.

The issue search finds issues by key only, not by summary. For `ABC-3` it asks Jira for ABC-3 and the ten keys one digit longer (ABC-30 to ABC-39), at most 10 issues with only their summary and status, and lists the exact key first. Only the typed key, or the typed key followed by more digits, is ever suggested: `ABC-30864` never suggests ABC-3086. If the typed key isn't among the results, it's looked up directly, which also finds an issue that moved to another key. Typing pauses for 300 ms before a search, earlier answers are reused, and a search that a newer one replaces is cancelled. **Enter** picks the highlighted issue, or else the one whose key is exactly what you typed.

### Panel layout and keyboard

The panel slides in over the right side of the timesheet, like the Connection Settings and keyboard shortcuts drawers, without moving it; below 720 px it fills the window. **Escape** closes the panel (asking first if there are unsaved changes). Save buttons are disabled while a request is in progress, so a form can't be submitted twice.

### Errors

If Jira rejects a change, the panel stays open with your input and shows the reason. There are specific messages for an expired or revoked token, missing permission, Jira's cross-site request (XSRF) protection rejecting a request, a worklog or issue that no longer exists, values Jira doesn't accept (with Jira's own message), server errors, timeouts, and network failures.

## Privacy and security

The [privacy policy](docs/store-listing/common/privacy-policy.md) explains what the extension stores, what it sends to your Jira site, and what it never collects.

- **Where credentials are stored:** the instance URLs, Cloud account email, and tokens are saved with the WebExtensions `storage.local` API in your browser profile. This is **not encrypted secret storage** (such as an OS keychain); anyone with access to your browser profile can read it. On shared computers, use a separate browser profile or operating-system account. Use tokens with only the access you need, and revoke them in Jira or Atlassian when you no longer use the extension.
- **Where requests go:** all Jira requests are made by `JiraClient`, which checks that every request URL has the same origin as the configured instance URL before adding credentials. The extension contains no analytics or other remote services.
- **HTTPS only:** the instance URL must use HTTPS.
- **Tokens stay in headers:** credentials are sent only in the `Authorization` header, never in URLs. Requests are sent with `credentials: 'omit'`, so browser cookies for the Jira site aren't used.
- **Logging:** the auth providers keep tokens in private fields and redact them from `toJSON()` and `toString()`, and error messages don't include tokens. This reduces the chance of a token reaching a log; it isn't a guarantee for code that reads the tokens directly.
- **Permissions:** `manifest.json` requests the `storage` permission at install time and no host permissions. `https://*/*` is listed only under `optional_host_permissions`, the upper bound of what the extension may ask for, because the instance URL is entered by the user. At run time it requests only the configured Jira site, after you click **Test Connection**, **Save Settings**, or **Allow Access** (see [Access to your Jira site](#access-to-your-jira-site)). `task package:chrome` fails if the Chrome manifest lists any `host_permissions`.
- **Content Security Policy:** extension pages use `script-src 'self'; object-src 'self';`, so only the extension's own scripts can run.
- **No HTML from strings:** the UI builds its elements with DOM APIs (`src/ui/dom.js`) and never assigns `innerHTML`. Jira data such as issue summaries, statuses, worklog comments, names, and error messages is always set as text or as an attribute value, so it can't become markup.
- **Jira permissions apply:** the extension can only read, create, edit, or delete what your Jira account is allowed to. Jira enforces this, and its errors are shown in the panel.
- **XSRF header:** every request includes `X-Atlassian-Token: no-check`, which Jira Data Center / Server expects on REST calls.

## Development and tests

There are no runtime dependencies and no build step. Edit the files and reload the extension in the browser. The one generated file is the release notes What's New shows, `src/changelog/changelog.json`. It's committed, so the extension loads unpacked with its release notes. After editing `CHANGELOG.md`, run `npm run changelog` (any `task build:*` also does it) to update it; the tests fail until it matches `CHANGELOG.md`, and What's New says so when its newest release is older than the installed version (see [Changelog](#changelog)).

The tests use Node.js's built-in test runner, with no dependencies to install. They were last run with Node.js 22.

```bash
npm test
```

This runs `node --test tests/*.test.js`, as defined in `package.json`.

### Changelog

[`CHANGELOG.md`](CHANGELOG.md) is the only record of release history, written by hand in the [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) format with [Semantic Versioning](https://semver.org/). Version 1.2.0 is the first documented release; the versions before it were development milestones, whose history is in Git (tags `v1.0.0` and `v1.1.0`).

- Add each user-facing change under `## [Unreleased]`, in `### Added`, `Changed`, `Deprecated`, `Removed`, `Fixed`, or `Security`.
- Items are plain text on one line (or continued on lines indented by two spaces): no code spans, bold, emphasis, links, images, or HTML. The check names the line of anything else.
- An item may have sub-items, one level only: `  - ` (two spaces, then `- `) under it, plain text too, continued on lines indented by four spaces. What's New lists them under their item; the update announcement shows only a highlight's own text. A sub-item can't be a highlight.
- End an item with `<!-- highlight -->` to make it one of its release's highlights, which the update announcement lists.
- Releases are `## [X.Y.Z] - YYYY-MM-DD`, newest first, one for every published version, patch releases included. Versions are numbers only, since browser manifests allow no pre-release suffix.

`scripts/changelog.mjs` checks the file and turns it into the JSON the extension shows (`src/changelog/changelog.json`, generated, never edited by hand). The extension never reads `CHANGELOG.md` itself. There are two outputs, marked by the JSON's `channel`:

| | Development output | Release output |
| --- | --- | --- |
| Written by | `npm run changelog` and every `task build:*` or `task package:*` (into `src/`, for loading the extension unpacked from the repository; committed, and checked against `CHANGELOG.md` by the tests), and `task build:*` (into `dist/`) | `task package:*` (into `dist/`, then the zip) |
| `[Unreleased]` | Included, and previewed first in What's New as **What's New — Unreleased** | Never included |
| Released versions | Included | Included |

The preview is never a release: it has no version or date, isn't marked Latest, and never turns on the NEW badge, shows the update announcement, or counts as read or announced. Only released versions do.

The checks differ for development and release:

| Check | Development (`npm run changelog`, `task build:*`) | Release (`task package:*`) |
| --- | --- | --- |
| `CHANGELOG.md` follows the format | Required | Required |
| `[Unreleased]` has changes | Allowed | Fails: it must be empty |
| Released versions | None needed | At least one; the latest equals the version in `manifest.json` and `package.json` |
| Highlights in the latest release | Not checked | 1 to 3 |
| Packaged release notes | — | Must be the release output (`channel` is `release`, and there's no `unreleased`) |

Between releases, the manifest and `package.json` keep the last version number (currently 1.2.1) and the changes stay under `[Unreleased]`, so development builds work and packaging fails.

To release a version (1.3.0 next):

1. Move the `[Unreleased]` changes into a new `## [1.3.0] - YYYY-MM-DD` section, with the actual release date, and leave an empty `## [Unreleased]` above it.
2. Mark 1 to 3 of its changes with `<!-- highlight -->`.
3. Set the same version in `manifest.json` and `package.json`.
4. Run `npm test`, then `task package:chrome` and `task package:firefox`. Both stop if anything above doesn't hold.
5. Commit, then tag the release commit with an annotated tag and push it: `git tag -a v1.3.0 -m "Timesheet for Jira 1.3.0"` and `git push origin v1.3.0`.

```bash
npm run changelog                                   # check CHANGELOG.md and write the development output into src/
node scripts/changelog.mjs                          # only check CHANGELOG.md
node scripts/changelog.mjs --check-release 1.3.0    # check it's ready to release 1.3.0
```

### Packaging for the browser stores

Packaging uses [Task](https://taskfile.dev/) and needs `jq`, `zip`, `unzip`, and Node.js or Docker (to generate the release notes). `scripts/node.sh` runs Node.js: `NODE` when it's set (another Node.js command, one executable path), then `node` when it's installed, and otherwise the `node:22-alpine` image in Docker, with no network, as the current user, and at most half the machine's memory. Without Node.js, Docker needs no setup. From the repository root:

```bash
task package:chrome    # release/timesheet-for-jira-chrome.zip, for the Chrome Web Store and Microsoft Edge Add-ons
task package:firefox   # release/timesheet-for-jira-firefox.zip, for Firefox Add-ons
```

Each task deletes the browser's previous zip, then copies the runtime files (the manifest, `background.js`, the options page, `icons/`, and `src/`) into `dist/chrome/` or `dist/firefox/`, and generates the release notes there from `CHANGELOG.md` (`src/changelog/changelog.json`, replacing any copy from `src/`): the development output for `task build:*`, the release output for `task package:*`. The zip contains only these files, not the repository: no tests, docs, store listings, `CHANGELOG.md`, `scripts/`, `package.json`, or hidden files. The manifest copy differs per browser:

- **Chrome** leaves out the Firefox-only keys (`browser_specific_settings` and `background.scripts`).
- **Firefox** leaves out `background.service_worker`. Firefox doesn't run extension service workers, so it runs `background.js` from `background.scripts` instead.

The task then checks the build and stops with an error, without writing a zip, if any check fails:

- **Both:** the manifest is valid JSON with Manifest V3, a name, a description, a 128 px icon, and a version that matches `package.json`. It has no `host_permissions`, and `optional_host_permissions` includes `https://*/*`. Every file the manifest names, every local file the HTML pages load, and every relative import resolves inside the build. The release notes in the build are the release output, never the development one; `[Unreleased]` is empty; and `CHANGELOG.md`'s latest release is the manifest's version, with 1 to 3 highlights (see [Changelog](#changelog)).
- **Chrome:** the description is at most 132 characters, and there's a background service worker. Because the same zip goes to Microsoft Edge Add-ons, it also checks what Edge requires: no `update_url`, and no "Chrome" in the name or description.
- **Firefox:** `browser_specific_settings.gecko.id` is set and is an email-like ID or a GUID in braces. The task prints it, because it's the ID the add-on is published under (currently `timesheet-for-jira@0xlsa`); changing it in `manifest.json` publishes a different add-on. `strict_min_version` is set (the task prints it), and it's at least 128 when the manifest uses `optional_host_permissions` and at least 140 when it declares `data_collection_permissions`. With `gecko_android`, the Android minimum must be at least 142; without it, the task reports that Android isn't supported. `background.scripts` is set and `background.service_worker` isn't, and no script calls `chrome.*` directly outside `src/compat/browser-api.js`. A missing `browser_specific_settings.gecko.data_collection_permissions` is reported as a warning, not an error; the declaration and its reasoning are in `docs/store-listing/firefox/listing.md`.

Finally, it writes the zip with `manifest.json` at its root, tests the archive, and checks that it holds exactly the files of the build. File order, timestamps, and permissions are fixed, so the same sources always produce the same zip. `task --list` shows the separate `build:*`, `verify:*`, and `clean` tasks. Packaging doesn't run the tests, so run `npm test` before a release.

To check a package yourself:

```bash
unzip -l release/timesheet-for-jira-firefox.zip                 # manifest.json is listed without a folder
unzip -p release/timesheet-for-jira-firefox.zip manifest.json | jq .
npx web-ext lint --source-dir dist/firefox                      # Mozilla's linter (optional)
```

Upload `release/timesheet-for-jira-chrome.zip` as a new item or a new version in the [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole). Upload the same `release/timesheet-for-jira-chrome.zip`, unchanged, to [Microsoft Edge Add-ons in Partner Center](https://partner.microsoft.com/dashboard/microsoftedge/overview). Edge runs Chrome's Manifest V3 extensions, and the package already meets Microsoft's porting requirements (every API it uses is supported, there's no `update_url`, and the name and description don't mention Chrome), so there's no Edge build or Edge zip. `task package:chrome` prints both stores' upload lines. Upload `release/timesheet-for-jira-firefox.zip` in the [Firefox Add-on Developer Hub](https://addons.mozilla.org/developers/addon/submit/distribution). Firefox doesn't need a source code upload, because the package holds the original, unminified source. Building a package doesn't make it ready to publish: the store listings in `docs/store-listing/` list the decisions and assets still needed before submission.

Each release goes to all three stores, with the same version:

1. Run `npm test`, then `task package:chrome` and `task package:firefox`.
2. **Chrome Web Store:** in the [Developer Dashboard](https://chrome.google.com/webstore/devconsole), open the item, choose **Package** > **Upload new package**, upload `release/timesheet-for-jira-chrome.zip`, and submit it for review.
3. **Microsoft Edge Add-ons:** in [Partner Center](https://partner.microsoft.com/dashboard/microsoftedge/overview), open the extension (or, the first time, **Create new extension**), go to **Packages**, upload the same `release/timesheet-for-jira-chrome.zip`, check the listing, and click **Publish**. Add what changed in **Notes for certification**. Certification can take up to seven business days. The first submission's listing fields are in `docs/store-listing/edge/listing.md`.
4. **Firefox Add-ons:** in the [Developer Hub](https://addons.mozilla.org/developers/addon/submit/distribution), upload `release/timesheet-for-jira-firefox.zip` as a new version.

Each store only accepts a version higher than the one it has. A fix after a store rejects a package is therefore a new version; publish it to all three, so they stay on the same version.

The tests run without a browser or a Jira server: Jira responses come from a fake `fetch`, and the UI tests run against a minimal DOM in `tests/support/fakeDom.js`, which has no HTML parser and serializes nodes back to escaped HTML for assertions. There are no browser-level (end-to-end) tests in the repository.

| Test file | Covers |
| --- | --- |
| `JiraUrlValidator.test.js` | HTTPS enforcement; rejecting credentials, query strings, fragments, and malformed or empty input; context paths and custom ports; stripping REST API suffixes; same-origin checks; edition-specific example URLs |
| `JiraAuthProviders.test.js` | Basic and Bearer headers, identity endpoints, input validation, and token redaction in `toJSON()` and `toString()` |
| `JiraClient.test.js` | Test Connection on Cloud (including the v3-to-v2 fallback) and Data Center (including `serverInfo`); 401, 403, 404, and 500 errors; network failures, timeouts, and non-JSON responses; tokens never appearing in results or errors |
| `JiraClientWorklog.test.js` | JQL search and pagination on Cloud (`nextPageToken`) and Data Center / Server (`startAt`); fetching all worklogs for issues with more than 20; filtering by author and local date; issue status in the search results |
| `JiraClientWorklogWrite.test.js` | Creating, updating, and deleting worklogs on both editions: request paths and bodies, ADF comments on Cloud, validation before sending, the non-browser User-Agent on writes, and error messages (including XSRF rejections and plain-text error bodies) |
| `WorklogUtils.test.js` | Monday-based weeks and month boundaries, date keys, week range labels, duration formatting, comment parsing (plain text and ADF), aggregation and deduplication, issue status pass-through |
| `WorklogEdit.test.js` | Edit and Log work form values in local time, ADF comment conversion, Jira date/time format and UTC offsets, validation (including daylight-saving gaps), which fields count as changed, and the values a timer starts from (no duration counting from the start time, no start later than now) |
| `SavedHighlight.test.js` | The highlight on a worklog just saved: 3 seconds (one slow blink, 1 second up, then a 2-second fade, in one motion), one at a time (a later save replaces it), found by the worklog's ID after a reorder or a refresh, never on another row, the row's actions and selection unchanged, cleared from the rows drawn, the styles (reduced motion included), and the page highlighting only once a save is confirmed |
| `WorklogEditor.test.js` | The editor session (save, validation, errors, duplicate submits, unsaved changes, delete confirmation, Log work mode), the panel markup, the card's action buttons, and logging work from a day: choosing the issue in the panel, then saving it on that day |
| `IssueKeySearch.test.js` | Which input is searched (any project prefix, a digit after the hyphen), the JQL, exact-key-first ordering with keys that are prefixes of each other (EKB-308, EKB-3086, EKB-30864; KAN-1, KAN-10) against a fake Jira that behaves like Cloud and like Data Center, and each edition's endpoint, 10-result limit, fields, exact-key lookup, errors, and cancellation |
| `IssuePicker.test.js` | The issue search's 300 ms debounce, cancelled and ignored stale searches, reused answers, the 10-suggestion limit, empty and failed searches, and the field's keyboard and mouse use, including **Enter** picking the exact key |
| `DeleteWorklogDialog.test.js` | The delete confirmation: the details shown (local date, start time, duration), success, failures that keep the error, ignoring a second click while deleting, and escaping |
| `DaySummary.test.js` | The selected day's time by issue (grouping by key, then ID; most time first; whole percentages adding up to 100; empty days, missing details, and invalid durations); the Worklogs and Summary tabs (equal widths, counts, switching in place, keyboard, kept across days, empty states), the bar and rows, and following worklogs created, edited, and deleted |
| `WeeklySummary.test.js` | The Daily and Weekly Summary views (Daily by default, equal widths, switching in place, kept across weeks, back to the same day and tab); the week's dates, totals, and distinct issues from that week only; its time by issue across days; all seven days' totals on one scale; an empty week; and following worklogs created, edited, and deleted |
| `WeekStripCollapse.test.js` | Collapsing the weekday cards: the tabs and cards in one box, the chevron right of the tabs, expanded at first, only the tabs left when collapsed, the sections below unaffected, kept across views, days, and weeks, and only in Daily |
| `WeekView.test.js` | Issue status labels and their theme colors; the original weekday cards and selected-day panel; the selected day's circular add button, its label, and its date across weeks; a new worklog appearing on its day with the updated totals |
| `EditedWorklog.test.js` | The Edited badge: Jira timestamps parsed with or without the offset's colon; edited only when `updated` is later than `created` (compared as instants), never when equal, missing, or invalid, whoever made the change; Cloud and Data Center responses keeping `created`, `updated`, and `updateAuthor` with no extra request; Jira's answers to a save and to Log work; the badge left of the duration on its row, above the actions, with nothing else in the card changed |
| `SafeRendering.test.js` | Jira text containing markup (such as `<img src=x onerror=alert(1)>`) shown as text in worklog cards, the weekly view, the edit and Log work panel, the delete confirmation, and connection status messages; the DOM helpers refusing event handler attributes; the weekly view's day and edit buttons |
| `WeeklyWorklogService.test.js` | Week ranges across a daylight-saving change, loading a week, and recalculating day and week totals after creating, editing, or deleting a worklog |
| `WeeklyWorklogIntegration.test.js` | Total invariants, chronological order within days, week navigation boundaries, and day selection not changing totals |
| `SettingsStore.test.js` | Per-edition URLs and tokens, settings saved by older versions, the "configured" rule, the Cloud email, and the last connection test result |
| `SettingsDraft.test.js` | The Connection Settings form's unsaved values: a copy of the saved settings, switching editions without losing either edition's values, and saving or discarding them |
| `CompositionAndPlatform.test.js` | The Jira client factory, worklog author matching, and the platform adapter (extension APIs and the non-extension fallback) |
| `BackgroundMessages.test.js` | The background script's `TEST_CONNECTION` and `FETCH_WORKLOGS` message handlers |
| `Changelog.test.js` | The `CHANGELOG.md` format and every rule the generator checks, the development and release outputs (only the development one has `[Unreleased]`), the release check (empty `[Unreleased]`, version, and 1 to 3 highlights), the repository's own `CHANGELOG.md` (and the committed release notes matching it), and the command line |
| `ChangelogState.test.js` | Reading the generated release notes (unreleased changes only from the development output), when the update announcement and the NEW badge show (update, fresh install, an update from before What's New), recording what was announced and read, and release notes older than the installed version |
| `CustomViews.test.js` | Custom views' rules: storage per site (and entries from other versions left untouched), names (Active and All reserved), the five-view limit, the tab order (saved order, new views last, gone ones skipped, moves, where a drag drops across wrapped rows), one or more conditions (each checked, one per field, combined with AND), In and Not in (empty fields kept by Not in, no implicit conditions, Equals and Is one of read as In), operators by field, Me only for people, which custom fields qualify, the views' JQL (IDs, quoted option names, `currentUser()`, refused fields, operators, and values, injection attempts), the views' orders (Jira's sortable fields, ASC or DESC, Updated descending by default and for views saved without one, nothing else ever in the JQL), and Jira's value suggestions |
| `CustomViewsScope.test.js` | Active's search exactly as before, and each view's own search: one request of 20 on Cloud and Data Center / Server, issues outside Active Issues, Jira's total and "more match", no other page, no person read, Jira's refusals, the value suggestions, GET /field (single-select and single-user fields, multi-user ones left out), an issue found only through a custom user field such as QA Assignee, In and Not in against a Jira that evaluates them (other people's issues found, only explicit user conditions narrowing to you, the intersection, empty fields kept by Not in, unbrowsable issues never shown), views saved with Equals or Is one of read as In, the lists of statuses and priorities, and per-site storage |
| `ActiveIssuesRefresh.test.js` | Show recently logged keeping Active's issues while they load again: one replacement once Jira answers, the issues kept after a failure, only the last of quick flips applied, the spinner beside the switch, and custom views left alone |
| `CustomViewSearch.test.js` | The views' results for the page: searched once when shown, no duplicate searches, refresh and Sync, edited and deleted views' results dropped, an edited view's issues kept until its new search answers, late answers ignored, and failures |
| `EpicFilter.test.js` | Epic in custom views: finding the site's epic field (Cloud's parent with the epic-level issue types, Data Center's Epic Link by its type, its epic issue type from Jira Software, none without it), Epic conditions by issue ID, their JQL on each edition (one epic, several, Not in, with Status), searching epics by key or summary (nothing typed can change the query), saving and reading views back, and the editor (Epic offered with the standard fields, searching, choosing several, restoring a saved condition) |
| `CustomViewsUI.test.js` | The view tabs in Issues (dragging and Alt+Shift+arrow moves, Active never moved, no tab chosen by a drag, the move announced, Active and the custom views side by side, one list, Active by default with Show recently logged, counts and 20+, + and ✎, what each view searches, the searching, empty, more-match, error, and missing-field states, the same timer buttons with no timer-only row, keyboard and ARIA) and the view editor (conditions added, removed, and renumbered, each with its own field, operator, and values, a new field starting afresh, each condition's errors, fields and operators, Jira's values, custom user fields, a custom field's values searched as you type, the order, validation, save, delete, cancel) |
| `WorklogGroups.test.js` | The Worklog Queue's custom groups: IDs, names (Pending and On Hold reserved), the five-group limit, storage per site (and entries from other versions left untouched), a worklog in one group at a time, kept through edits and gone once submitted, a deleted group's worklogs moved to On Hold (and read as On Hold before), counts adding up, the tabs in the view tabs' look with ✎ and +, the header, the ⋯ menu and bulk bar, the group editor, and no Jira calls |
| `PendingTimer.test.js` | Starting the timer from a Pending worklog: the timer keeps its issue, start, comment, and duration, in one write that takes it out of the queue; stopping puts one worklog back under Pending with the time added (through a pause too); a timer on another issue, or paused on the same one, stops first; a failed submission forgotten; refused, changing nothing, when gone, On Hold or in a custom group, being submitted, maybe in Jira, from another site, or later than now; then submitted once through the usual flow, to its original date; the play button on Pending rows only, its tooltip, disabled states, and focus |
| `PendingClassification.test.js` | The Worklog Queue group's Pending and On Hold tabs: the classification stored on each pending worklog (Pending by default, Ready and unknown values read as Pending, kept through edits and failed submissions), one write for a bulk change, worklogs refused while being submitted or once gone, nothing written when nothing changes or the write fails, other tabs following; each tab's count and total, the header following the selected tab, empty tabs; the ⋯ menu's actions, keyboard, and focus; selection mode (rows unchanged without it, checkboxes, Select all from the stored worklogs, Deselect all, a selection never carried to another tab), the bulk bar's summary and actions, partial and failed changes keeping the selection, and no Jira calls |
| `WorklogHistory.test.js` | Timesheet History: the 7-day default and the periods, the JQL, submitted worklogs found by their `created` time whatever their worklog date (Cloud and Data Center paging, Cloud issues with more than 20 worklogs read back only as far as the period, other people's and older worklogs left out, each once, newest first), the search (the only filter: no worklog date filter, the worklog date still on each row) with the period, Sort (Newest or Oldest first by submission time, days and rows, remembered), day groups and totals (whole days across Show more), the loader (once per period, cancelled by a newer load, another site's never shown), the rows and their links, empty, loading, and error states, the third view beside Daily and Weekly Summary (kept across redraws), and the page asking Jira only while it shows; time off: Type (All types, Worklogs, Time Off), its search by reason or description, its place in the period and the order by when it was recorded (never its days; entries from before 1.4.0 dated once, when the page first opens), its rows with their days and edit and delete buttons, the summaries with the time worked and the time off apart (time off never in a total of time), and Time Off shown without waiting for Jira |
| `WorkingIssuesGroupOrder.test.js` | Moving the My Work groups: the order saved per Jira site (Issues first by default, other sites' orders untouched), dragging by the handle only, the line where a group goes, Escape, Alt+Shift+Up and Down, groups moved in place with their contents and expanded state, the header still expanding and collapsing its group, the move announced, and an order changed in another tab followed in place |
| `ChangelogDrawer.test.js` | The What's New drawer (only the latest release, in full, under user-friendly category labels, with its highlights; the What's New — Unreleased preview, never read; read only once the latest is on screen; load failures; the note when the release notes are older than the installed version) and the update announcement (at most three highlights; closing it never counts as reading), both showing release notes as text only |
| `Screenshots.test.js` | `task screenshots`: capturing the scenarios named (every one by default), then rendering and checking the promo tiles only when `app-overview` was captured, listing the changed images, `task screenshots:tiles`, the tools checked first, and the scripts it names existing |
| `WeekSelection.test.js` | The week and day kept across a reload: the ones shown, or today when today was selected or this week was shown and the week has changed since; a new tab, a damaged entry, or storage that can't be used opening on today |
| `EdgeDistribution.test.js` | Microsoft Edge Add-ons getting the Chrome package unchanged: no Edge build or zip, the Edge upload lines after the Chrome Web Store's, and the Chrome build refused when Edge wouldn't accept it (an `update_url`, or "Chrome" in the name or description) |
| `ChangelogPage.test.js` | What's New's place in the page: its header button and drawer, one drawer at a time, the announcement, the background's install record, and the build and packaging steps (every build refreshing the committed release notes) |
| `ConnectionSettingsScope.test.js` | Each connection's own Additional Assignment Fields, Public Holidays, and Working Hours & Targets (`publicHolidaysBySite`, `workingHoursBySite`): switching shows each one's, with its targets and overtime, Calendar Preferences shared, two Cloud connections kept apart, a 1.2.3 install's settings kept for every connection, adding, editing, and removing never overwriting another's, a moved site taking its own along, and settings saved before any connection used by the first |
| `TimeOff.test.js` | Time Off entries: calendar dates far from UTC and across a daylight saving change, single days, several days, and an entry spanning two weeks, every connection's and one connection's (kept when switching, moved with a connection's URL), the 30-hour week with three days off (12 hours), public holiday and non-working day overlaps never taken off twice, worklogs on a day off left as they are, the schedule, nothing changed without time off, recording, editing, and deleting one entry at a time (1.3.0's periods read unchanged, and a stored entry this version can't read never dropped), the Time off badge beside Today's, the entries after the day's worklogs with the time worked apart, past entries kept, the Record time off panel (dates, reason, connection, description, delete, discard), and each entry's calendar days and working days |
| `ConnectionMenu.test.js` | The Jira Account card's connection menu (`src/ui/connectionMenu.js`): every saved connection with its account, host, and edition, the one in use checked, switching through the connections store with the card following, Manage connections opening Settings, closing on a click outside, Escape, or Tab, the keyboard, and other tabs' switches followed while it's open |
| `TimerCompatibility.test.js` | The timer beside several connections: 1.2.3 timer data read as it is (the running timer's elapsed time, every queued worklog), connection changes never writing `timeTracking`, starting and stopping as before, and timer data of another version, including the marker an unreleased build left, refused and never overwritten |
| `WorklogQueueWorkspaces.test.js` | The Worklog Queue in My Work on each connection: shown beside Issues with its empty state when nothing is queued, the active connection's worklogs only, switching and switching back, its row actions, and left out only while the timer's data can't be read |
| `Workspaces.test.js` | Several Jira connections (`src/settings/connections.js`): Cloud, Data Center, and a second Cloud side by side, a duplicate site refused, switching changing the connection every reader uses, edits leaving other connections alone, a connection's site changed only without queued worklogs (its settings moving with it), removal; each workspace's Worklog Queue and custom groups its own, kept across switches, the one timer keeping its connection and stopping into its own queue, wrong-site submissions refused before Jira is asked, global preferences shared; a 1.2.3 install keeping every connection, timer, worklog, group, and preference in one write, settling again changing nothing, changes by an earlier version adopted, failed, partial, lost, and crashed writes completing on the next load, a fresh install writing nothing until its first save, and tabs changing connections at once ending consistent |

## Architecture and project structure

The entry points (`options.js` and `background.js`) compose small ES modules and pass dependencies in explicitly, so the logic runs in Node tests without a browser. The options page calls Jira directly through `JiraClient`. The background script (`src/background/launch.js`) opens the page from the toolbar icon, from the icon's right-click **Settings** item (with the Connection Settings drawer open), and on first install; when the timesheet is already open in a tab, it brings that tab forward instead of opening another. It also handles `TEST_CONNECTION`, `GET_SETTINGS`, and `FETCH_WORKLOGS` messages, which the current page doesn't use.

```mermaid
graph TD
  UI[options.html / options.js] --> WeekView[ui/weekView]
  UI --> Editor[ui/worklogEditor]
  UI --> DeleteDialog[ui/deleteWorklogDialog]
  UI --> Store[settings/settingsStore]
  UI --> Factory[jira/createJiraClient]
  UI --> Service[worklog/weeklyWorklogService]
  UI --> Platform[compat/browser-api]
  Editor --> Edit[worklog/worklogEdit]
  Background[background.js] --> Store
  Background --> Factory
  Background --> Service

  Store --> Storage[(storage.local or in-memory)]
  Platform --> Storage
  Factory --> Validator[validation/JiraUrlValidator]
  Factory --> Client[jira/JiraClient]
  Factory --> CloudProvider[auth/JiraCloudTokenProvider]
  Factory --> PatProvider[auth/JiraPatProvider]
  Service --> Client
  Service --> Utils[worklog/worklogUtils]
  Client --> Edit
  Client --> JiraAPI[Jira REST API]
```

- **Auth providers (`src/auth/`):** `JiraAuthProvider` defines the contract (`getAuthHeaders`, `getIdentityEndpoint`, `getDeploymentType`, `validate`). `JiraCloudTokenProvider` implements Basic authentication with an email and API token, and `JiraPatProvider` implements Bearer authentication with a PAT.
- **Jira client (`src/jira/JiraClient.js`):** all Jira REST calls, with a 15-second timeout and the origin check. `createJiraClient.js` validates the instance URL and picks the auth provider for the edition.
- **Worklog logic (`src/worklog/`):** `worklogUtils.js` has pure functions for weeks, local-time grouping, duration formatting, and aggregation. `worklogEdit.js` converts between worklogs and the edit form, validates input, and formats Jira dates and ADF comments. `weeklyWorklogService.js` loads a week and applies created, edited, or deleted worklogs to it.
- **UI (`src/ui/`):** `weekView.js` renders the weekday cards and the selected day's worklogs. `worklogEditor.js` holds the Edit worklog / Log work panel: an editing session with no DOM dependency, plus the markup and DOM wiring. `issuePicker.js` is the panel's issue field, with the same split: a suggester that decides when to search (debounce, cancellation, reused answers), plus the combobox markup and wiring. `deleteWorklogDialog.js` is the delete confirmation, a native `<dialog>` with the same split.
- **Settings (`src/settings/settingsStore.js`):** owns the storage keys, per-edition URLs and tokens, and the last connection test result. It takes the storage area as a parameter (`storage.local` in the extension, in-memory in tests).
- **Connections (`src/settings/connections.js`):** the saved Jira connections, each a workspace, under one `connections` key: its data is what's stored for its Jira site, as before (the per-site settings maps, and the timer's and Worklog Queue's records, which each carry their site). The active connection is also written, in the same write, to the keys every version reads, so the background, the Jira client, and the settings store use it unchanged. The first page load after an update from 1.2.x turns the saved Cloud and Data Center connections into connections in one write (a site with queued worklogs but no connection gets one), and later loads adopt any change an earlier version made; a fresh install writes nothing until its first save. Changes run under the timer's lock. `src/ui/connectionList.js` draws the Settings list, and `src/ui/connectionMenu.js` the Jira Account card's menu.
- **Platform (`src/compat/browser-api.js`):** one implementation for Chrome and Firefox, with an in-memory storage and `window.open` fallback when the page runs outside an extension. Its `hostAccess` checks, requests, and removes access to Jira sites through the `permissions` API.

### Jira REST endpoints

| Purpose | Jira Cloud | Data Center / Server |
| --- | --- | --- |
| Current user | `GET /rest/api/3/myself` (falls back to `/rest/api/2/myself` on 404) | `GET /rest/api/2/myself` |
| Jira version (Test Connection only) | — | `GET /rest/api/2/serverInfo` |
| Find the week's worklogs | `GET /rest/api/3/search/jql`, paged with `nextPageToken` | `GET /rest/api/2/search`, paged with `startAt` |
| Suggest issues for a typed key | `GET /rest/api/3/search/jql` with `maxResults=10&fields=summary,status` | `GET /rest/api/2/search` with `validateQuery=warn&maxResults=10&fields=summary,status` |
| Look up the exact typed key (when it isn't among the suggestions) | `GET /rest/api/3/issue/{key}?fields=summary,status` | `GET /rest/api/2/issue/{key}?fields=summary,status` |
| A custom view's issues (one page, never more) | `GET /rest/api/3/search/jql` with the view's JQL and `maxResults=20&fields=summary,status` | `GET /rest/api/2/search` with the view's JQL and `startAt=0&maxResults=20&fields=summary,status` |
| A custom view's values: statuses, priorities, fields | `GET /rest/api/3/status`, `GET /rest/api/3/priority/search`, `GET /rest/api/3/field` | `GET /rest/api/2/status`, `GET /rest/api/2/priority`, `GET /rest/api/2/field` |
| A custom field's values for a view, as you type | `GET /rest/api/3/jql/autocompletedata/suggestions?fieldName=cf[…]&fieldValue=…` | `GET /rest/api/2/jql/autocompletedata/suggestions?fieldName=cf[…]&fieldValue=…` |
| Timesheet History: issues with your worklogs submitted in the period | `GET /rest/api/3/search/jql` with `worklogAuthor = currentUser() AND (updated >= "…" OR worklogDate >= "…")` and `fields=summary,status,worklog` | `GET /rest/api/2/search` with the same JQL and fields |
| All worklogs of an issue (when it has more than 20) | `GET /rest/api/3/issue/{issue}/worklog` | `GET /rest/api/2/issue/{issue}/worklog` |
| Log work | `POST /rest/api/3/issue/{issue}/worklog` | `POST /rest/api/2/issue/{issue}/worklog` |
| Edit a worklog | `PUT /rest/api/3/issue/{issue}/worklog/{id}` | `PUT /rest/api/2/issue/{issue}/worklog/{id}` |
| Delete a worklog | `DELETE /rest/api/3/issue/{issue}/worklog/{id}` | `DELETE /rest/api/2/issue/{issue}/worklog/{id}` |

The search requests `fields=summary,status,worklog`, so each worklog has its issue's summary and status without extra requests. Search uses GET rather than POST because Firefox adds an `Origin` header to extension POST requests, which Jira's XSRF protection or a proxy can reject.

### Project structure

```text
├── manifest.json                 # Manifest V3, shared by Chrome and Firefox
├── options.html                  # Weekly timesheet and settings page
├── options.css                   # Light and dark themes
├── options.js                    # Page controller: view state and wiring
├── background.js                 # Toolbar action, first-install page, message handlers
├── src/
│   ├── auth/
│   │   ├── JiraAuthProvider.js        # Auth provider contract
│   │   ├── JiraCloudTokenProvider.js  # Basic auth (email + API token)
│   │   └── JiraPatProvider.js         # Bearer auth (PAT)
│   ├── background/
│   │   └── launch.js                  # Opens the timesheet: toolbar icon, its Settings item, first install
│   ├── changelog/
│   │   ├── changelogState.js          # Release notes, and what was announced and read
│   │   └── changelog.json             # Generated from CHANGELOG.md (npm run changelog, task build:*); committed, checked by the tests
│   ├── compat/
│   │   └── browser-api.js             # WebExtensions access and platform adapter
│   ├── jira/
│   │   ├── JiraClient.js              # Jira REST client
│   │   ├── customViews.js             # Custom views of Issues: storage, checks, their JQL
│   │   ├── customViewSearch.js        # Custom views' search results, kept for the page
│   │   ├── issueKeySearch.js          # Partial issue keys: JQL and matching
│   │   ├── worklogHistory.js          # Timesheet History's periods and its JQL
│   │   └── createJiraClient.js        # Builds a client from connection settings
│   ├── settings/
│   │   ├── settingsDraft.js           # Unsaved Connection Settings form values
│   │   └── settingsStore.js           # Settings and credential persistence
│   ├── ui/
│   │   ├── dom.js                     # Builds elements without parsing HTML
│   │   ├── connectionStatus.js        # Connection status messages on the settings page
│   │   ├── weekView.js                # Weekday cards and worklog cards
│   │   ├── workingHoursSettings.js    # Working Hours & Targets section of Settings
│   │   ├── worklogEditor.js           # Edit worklog / Log work panel
│   │   ├── timeOffEditor.js           # Record time off / Edit time off panel
│   │   ├── issuePicker.js             # Issue field with key autocomplete
│   │   ├── deleteWorklogDialog.js     # Delete worklog confirmation
│   │   ├── changelogDrawer.js         # What's New drawer
│   │   ├── customViewEditor.js        # Custom view editor drawer
│   │   ├── worklogGroupEditor.js      # Worklog Queue group editor (in the custom view editor's drawer)
│   │   ├── tabBarButtons.js           # The ✎ and + buttons beside the view and group tabs
│   │   ├── pendingWorklogs.js         # Worklog Queue: tabs, rows, selection mode, and the bulk bar
│   │   ├── worklogHistory.js          # Timesheet History view: filters, worklog and time off rows by submission day, Show more
│   │   ├── timerIcon.js               # The timer buttons' play, pause, and stop icons
│   │   ├── pendingActionsMenu.js      # A pending worklog's ⋯ menu (Pending, On Hold, custom groups)
│   │   └── updateAnnouncement.js      # What's new, after an update
│   ├── validation/
│   │   └── JiraUrlValidator.js        # URL validation and origin checks
│   └── worklog/
│       ├── worklogUtils.js            # Weeks, time zones, durations, aggregation
│       ├── timeDistribution.js        # Time by issue (the day's Summary tab and the Weekly Summary)
│       ├── worklogEdit.js             # Edit form conversion, validation, Jira formats
│       ├── pendingClassification.js   # Worklog Queue's tabs, actions, selection, and classification changes
│       ├── worklogGroups.js           # Worklog Queue's custom groups: storage per site, names, the five-group limit
│       ├── workingHours.js            # Daily targets, overtime threshold, and the week's schedule
│       ├── timeOff.js                 # Time Off entries: dates, reasons, which connection, the days they take off
│       ├── worklogHistory.js          # Timesheet History's filters, day groups, and totals
│       ├── worklogHistoryLoader.js    # Loads Timesheet History's worklogs once it shows; a newer load cancels an older one
│       └── weeklyWorklogService.js    # Loads a week and applies worklog changes
├── icons/                        # Extension icons (16, 32, 48, and 128 px)
├── tests/                        # Node test suite (see above)
├── docs/
│   ├── store-listing/             # Store listing drafts; common/privacy-policy.md is the privacy policy
│   ├── store-assets/chrome/       # Chrome Web Store promo tiles
│   └── screenshots/               # Screenshots used in this README and the store listings
│       └── source/                # How the screenshots are captured (capture.py; run with task screenshots)
├── scripts/
│   └── changelog.mjs              # Checks CHANGELOG.md and writes the release notes: development or release output (not packaged)
├── CHANGELOG.md                  # Release history, the source of What's New
├── package.json                  # Metadata, the test script, and npm run changelog
├── Taskfile.yml                  # Store packaging (task package:chrome, task package:firefox)
├── LICENSE                       # MIT License
└── README.md
```

## Known limitations

- **Day shortcuts on macOS.** Previous Day and Next Day are Ctrl + ← / → on Windows and Linux, where no browser uses them, and ⌘ + ← / → on macOS. On a Mac, Chrome, Edge, and Firefox normally use ⌘ + ← / → for Back and Forward; on the timesheet page the day shortcuts take those over (in text fields the keys still move the caret). The week and sync shortcuts (Ctrl/⌘ + Shift + ← → ↑ ↓) aren't browser shortcuts on any platform. Whether every browser lets a page take over ⌘ + ← / → hasn't been tested on a Mac.
- **Issue search is by key only.** The Log work panel finds issues by key (such as `ABC-12`), not by words in their summary, and only after a digit of the number is typed. Each search covers the typed key and keys one digit longer; type more digits to reach longer keys.
- **Firefox and Jira's XSRF check.** Jira rejects a `POST` that has a browser User-Agent unless its `Origin` is the Jira site itself, and Firefox's extension requests don't pass that check, so logging work failed in Firefox with a 403. Creating, editing, and deleting worklogs therefore send `User-Agent: Timesheet-for-Jira`, Atlassian's documented workaround (Firefox honors it; Chrome ignores it and doesn't need it). Search uses GET for the same reason. If a proxy or a future Jira change still rejects a request, the panel shows Jira's reason, for example "XSRF check failed".
- **Remaining estimate.** When you log, edit, or delete work, Jira adjusts the issue's remaining estimate automatically (Jira's default), as it does in Jira itself.
- **Comment formatting.** Worklog cards show comments as plain text. Editing a Jira Cloud comment with formatting saves it as plain text; the panel warns you first.
- **More than 20 worklogs per issue.** Jira's search returns at most 20 worklogs per issue. When an issue has more, the extension fetches the full list from `/issue/{issue}/worklog`.
- **Time zones near midnight.** Jira evaluates `worklogDate` in the server's or user profile's time zone, which can differ from the browser's. The JQL query adds one day on each side of the week, and the extension then filters by the browser's local time zone.
- **Jira permissions.** Issues you can't browse, and worklogs you can't view, aren't returned by Jira's search.
- **Jira versions before 8.14.** Not supported (no personal access tokens).
- **SSO and SAML.** If your instance redirects REST requests to an interactive SSO login, API tokens or PATs must be allowed to reach `/rest/api/*` directly.
- **Credential storage.** Credentials are stored in `storage.local`, which isn't encrypted secret storage (see [Privacy and security](#privacy-and-security)).

## License

Timesheet for Jira is released under the [MIT License](LICENSE). Copyright (c) 2026 Luciano de Sa.
