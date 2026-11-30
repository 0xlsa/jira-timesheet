# Privacy Policy for Timesheet for Jira

**Effective date:** `[SET ON PUBLICATION: the date this version is first published, e.g. 2026-11-02]`

**Applies to:** Timesheet for Jira browser extension, version 1.0.0, for Chrome and Firefox

**Contact:** [GitHub Issues](https://github.com/0xlsa/jira-timesheet/issues)

Timesheet for Jira shows your Jira worklogs as a weekly timesheet and lets you log, edit, and delete worklogs. This policy explains what data the extension handles, where it's kept, and where it's sent.

## Summary

- The extension stores your Jira connection settings in your browser and nowhere else.
- It sends requests only to the Jira site you configure, over HTTPS.
- It doesn't use analytics, advertising, tracking, or any server run by the developer. The developer doesn't receive any of your data.
- It doesn't sell or share data with anyone.

## Data the extension stores in your browser

The extension uses the browser's extension storage (`storage.local`) to keep:

| Data | Why |
| --- | --- |
| Jira instance URL, separately for Jira Cloud and for Data Center / Server | To know which Jira site to connect to |
| The selected Jira edition | To use the right authentication method |
| Atlassian account email (Jira Cloud) | Part of Jira Cloud authentication |
| API token (Jira Cloud) or personal access token (Data Center / Server) | To authenticate your requests to Jira |
| The result of your last successful **Test Connection**: your Jira display name, username, account ID or user key, email address as Jira reports it, and, on Data Center / Server, the Jira version, deployment type, and server title | To show which account is connected |
| When you last saved your settings | Kept with the settings |
| Your custom views of My Work, for each Jira site: their names, the conditions each one searches for (each a field, an operator, and values: Jira's IDs and names for statuses and priorities, option names for custom fields; for a person, only "Me"), and the order it sorts by; and the order of their tabs. The issues they find aren't stored. | To show your views |
| The order of the two groups in My Work (Issues and Worklog Queue), for each Jira site | To show them in the order you chose |

It also stores your light or dark theme choice in the page's local storage.

**This storage isn't encrypted.** Browser extension storage is kept in your browser profile, not in an encrypted vault such as your operating system's keychain. Anyone with access to your browser profile could read it. On a shared computer, use a separate browser profile or operating-system account. Give your token only the access you need, and revoke it in Atlassian or Jira when you stop using the extension.

## Data sent to Jira

To show and change your worklogs, the extension sends requests directly from your browser to the Jira site you entered:

- **With every request:** your token (and, for Jira Cloud, your account email) in the `Authorization` header, never in the URL. Requests don't include your browser's cookies for the Jira site.
- **To show your week:** a search for issues with worklogs you authored in the selected week, which returns those issues' keys, summaries, and statuses, and your worklogs on them.
- **When you look up an issue to log work on:** the issue key you typed (such as `ABC-12`), to find matching issues, which returns their keys, summaries, and statuses.
- **When you log, edit, or delete work:** the worklog's date and start time, duration, and work description, or the request to delete it.
- **With Worklog History in My Work:** while it's expanded, a search for issues with worklogs you authored that were updated, or have work logged, in the period you chose (the last 7 days unless you choose another), which returns those issues' keys, summaries, and statuses, and the worklogs on them. Only your own worklogs submitted in that period are shown.
- **With custom views of My Work:** each view you open runs its own search, built from its conditions (for a person, only "Me", sent as the current user) and order, which returns the first 20 matching issues you can see in Jira, with their keys, summaries, and statuses. When you create or edit a view, your Jira site's lists of statuses, priorities, and fields, and, for a custom field, the values Jira suggests for what you type. Your views themselves are never sent to Jira, only the searches built from them.

Jira data received this way is used only to display your timesheet and is kept in memory while the page is open. Apart from the connection-test result described above, it isn't saved.

Your Jira site processes these requests under the terms of whoever runs it: Atlassian for Jira Cloud, or your organization for Data Center / Server. This policy doesn't cover how that Jira site handles your data.

The extension only sends requests to the configured site's own address (same origin), only over HTTPS, and only when you use it.

In Firefox, this is declared as data the extension transmits: authentication information (your token, and on Jira Cloud your account email as the username), personally identifying information (your Jira Cloud account email), and website content (the worklogs you log or edit). Firefox 140 and later shows these categories when you install the extension. They describe what's sent to your own Jira site; none of it goes to the developer.

## Data the extension doesn't handle

The extension doesn't read your browsing history or the content of web pages you visit, doesn't use analytics or crash reporting, and doesn't contact any server other than your Jira site. The settings page links to Atlassian's API token page; opening that link is up to you.

## Permissions

- **Storage:** to keep the settings described above in your browser.
- **Access to your Jira site:** the extension has no access to any website when you install it. When you test or save your settings, your browser asks you to allow access to the one Jira site you entered (for example `https://your-domain.atlassian.net/*`). Because that can be any HTTPS address (`*.atlassian.net` or your organization's own domain), the extension declares `https://*/*` as optional access it may ask for, but it only asks for, and only sends requests to, the site you configured. You can remove this access at any time in your browser's extension settings.

## Your choices

- Change or remove your Jira URL and token at any time in **Connection Settings**.
- Uninstalling the extension removes the data it stored in your browser.
- Revoke your token in your Atlassian account (Jira Cloud) or Jira profile (Data Center / Server) to stop it from working anywhere.

## Changes to this policy

If this policy changes, the new version will be published at <https://github.com/0xlsa/jira-timesheet/blob/main/docs/store-listing/common/privacy-policy.md> with a new effective date. Earlier versions are in the [history of this file](https://github.com/0xlsa/jira-timesheet/commits/main/docs/store-listing/common/privacy-policy.md) in the extension's public repository.

## Contact

Questions about this policy: open an issue at <https://github.com/0xlsa/jira-timesheet/issues>. Issues are public, so don't include your API token, personal access token, or other private details.
