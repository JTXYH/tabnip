# Troubleshooting

## Connection and return

| Status | Meaning |
| --- | --- |
| `access_denied` | This process cannot check the local connection. The browser may still be online. |
| `offline` | Check the matching Chrome profile and the connection in Tabnip for Mac. |
| `unpaired` | First-time pairing needs confirmation in Chrome. See [installation](../../INSTALL.md#english). |
| `approval` | The request is waiting for site and permission review in the Chrome popup. |
| `manual`, `human` | The task is waiting for a person or under their control. Other tasks can continue. |
| `returned` | The local program is checking the return. Page operations resume only in `running`. |
| `wait_busy` | A wait already exists for this task. |
| `site_blocked` | The site is outside the allowed scope. |

## Reading and acting

| Status | Meaning |
| --- | --- |
| `loading`, `hidden_page` | The page has no readable content yet. Some sites need a visible tab. **Preview** brings the tab forward. |
| `restricted_frame` | The embedded page is outside the task’s access scope. |
| `stale` | The reference or document has changed. A new observation yields fresh references. |
| `ambiguous` | More than one target fits. |
| `verify` | A result check is running. `cancel TASK` stops the check and remaining steps. |

## Verifying changes

`status TASK` reports the last operation. `timeout` or `unknown` leaves its result unresolved. A pending check can continue in the same task without repeating the action. A preview alone cannot confirm an upload. A closed task cannot recover an unresolved result.
