# Changelog

## 0.0.1 · Unreleased developer preview

### Mac and Chrome

- The universal Mac app registers the Chrome extension, manages pairing and checks the local connection.
- Dock and menu bar icons can be shown independently. Quitting the app leaves Chrome tasks running.
- The extension supports English and Chinese, light and dark themes, keyboard navigation and reduced motion.

### Tasks

- Each task has a tab group and its own access scope. Routine reads and edits run in the background.
- The toolbar popup shows site icons, task names and progress. Preview a tab, take over to sign in or stop a task while keeping its page.
- The [progress card](docs/tabnip-card.md#english) groups tasks in chat and collapses when the last one ends.
- Tabnip removes its tab group when a task ends, even if you keep the page open.
- The task window opens on demand and recovers a missing standby page. Settings control when it minimizes and closes.
- The [command line](docs/cli.md) supports page search, forms, dialogs, same-origin frames, web terminals and file uploads.
- Pending actions can be checked after a delay without sending them again.

### Permissions and privacy

- New profiles run HTTP and HTTPS tasks automatically after pairing. Existing profiles keep their settings. Users can require approval or block sites.
- Access is read-only by default. [Page results](PRIVACY.md#english) reach the requesting program without automatic redaction.
- Task lifetime, history retention and concurrency limits are configurable. The default task lifetime is two hours and history stays on this Mac for seven days.
