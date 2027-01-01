# Browser smoke test

A real-browser (Chromium via Playwright) test of the **production Docker stack**: Caddy over HTTPS,
same-origin `/api`, the real CSP and `Secure` refresh cookie, email delivered to a mail sink.

```bash
e2e/run.sh            # builds + starts an isolated stack, runs the test, tears it all down
KEEP=1 e2e/run.sh     # leave the stack running afterwards for poking around
```

Needs Docker with the compose plugin and Node 20+. The first run downloads Chromium (~130 MB).
Ports used on the host: 8443, 8088 (Caddy), 8126 (mail sink UI/API) and 9443 (mock IdP); override with
`HTTPS_PORT` / `HTTP_PORT` / `MOCK_IDP_PORT`.

## What it checks
- Protected pages redirect to sign-in and return you afterwards; no protected content is rendered while signed out
- Registration (consent box), email verification link, sign-in, wrong-password message
- Creating a project, a task with a long description, a comment, a subtask; attachment upload and authenticated download
- A daily repeating task marked done reopens with the next due date and shows the completed cycle
- Kanban: moving a card to another bucket (select, persists after reload) and dragging it back
- Creating a subproject (breadcrumb and parent link), moving a task to another project
- Sharing a project read-only with a second user; that user sees no Share/New subproject, inherits access to the
  subproject, is refused when commenting, and gets a permission message on a project not shared with them
- Task status change, duplicate-label error message, sessions list, data export download, account-deletion request/cancel
- API tokens limited to chosen projects: the picker (subprojects, shared marks, no Archive for ideas), the leak warning
  coming and going, no empty token, a project in the trash shown as gone (and reaching nothing), the form in Czech
- Silent refresh with an expired or missing access token (HttpOnly + Secure + SameSite=Strict cookie scoped to `/api/auth`)
- Single sign-on against a mock OpenID Connect provider (`mock-idp/`, https with a throwaway CA): admin setup with
  step-up, linking by verified email, matching by `sub`, refusals (no account, unverified email, cancelled, a
  forged answer), linking from settings with a different email, unlinking by the user and by an admin
- Skip link, accessible names, page titles, 404 page, admin area hidden from non-admins, mobile drawer and no horizontal scroll
- `state.mjs`, what the browser does by itself: typed text survives a lost connection, a theme change and an app update in
  another window; a late answer never lands on the next task; windows follow an account change; changes made offline survive
  an expired session (not another account), full storage, a refusal by the server and a busy one; quick add keeps its labels
  offline; what is typed while the text before is being saved stays
- `views.mjs`, everyday views: every task is on some page, the board and the timeline show them all, search puts the closest
  title first, the dashboard's numbers, column limits, subtasks in a project's calendar and timeline, a date far away, and
  a reader is offered only what works; status boxes show what was really saved, pickers offer only what can be used
- `collab.mjs`, working together: comments (several lines, corrected, removed by the owner), two people writing one
  description, whose reminder it is, assigning and somebody who lost access, relations from both ends, the history in
  words, what a reader is offered, leaving a team or project, the admin's audit log, team roles and quotes
- `pages.mjs`, the other everyday pages: an idea being typed is not lost, converting says where the result is, what cannot
  be brought back is asked about first and by name, a drop on the mind map asks when others gain or lose the item and has
  Undo, the archive and trash offer only what works, finding people, role changes and saving the admin settings
- `documents.mjs`, Markdown documents of tasks, projects and ideas: writing and preview, order by mouse and keyboard, a text two
  people change, unsaved text, import and download, versions, the trash, search, public links, hostile texts, offline
- `dialogs.mjs`, the less-used dialogs: recovery codes, new tokens, calendar and public links are not lost by a stray key or
  click nor made twice, moving two-factor sign-in to a new phone, wrong expiry dates, changing and pausing webhooks, a
  repeat rule with something missing, what an import leaves out, a public link while the server does not answer.
- `first-hour.mjs`, a newcomer's first hour: signing up with a mistyped address, links opened twice, by somebody else or
  without a connection, invitations, signing in with an address, the question about the time zone, a server without mail
- `a11y.mjs`, use without a mouse, with a screen reader and on a phone: axe-core finds nothing on any kind of page (both
  themes, 1280 px in English and 360 px in Czech) and no page is wider than the screen; menus, dialogs, tabs, the phone
  menu, inline editors and the board keep the keyboard focus; page titles, "nothing found" and late tasks are said in
  words; errors stay until closed; one click on the theme button is enough
- No Content-Security-Policy violations or uncaught script errors on any page

`state.mjs`, `views.mjs`, `collab.mjs`, `pages.mjs`, `dialogs.mjs`, `documents.mjs`, `first-hour.mjs` and `a11y.mjs` take test names (`node a11y.mjs byHand`) and share `common.mjs`, which also says how to run them
against a local dev server.

On failure, screenshots and `stack.log` are written to `e2e/artifacts/` (CI uploads them).
This test creates users and data in a throwaway database; it never touches a real deployment.
