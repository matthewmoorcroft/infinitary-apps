# A GitHub project can name the GitHub CLI account it uses

The captain asked that some projects go to one GitHub account and others to another, with every token for a project coming from its own GitHub CLI account.
INA-3's plan, approved on its card, put the setting on the project, and this change is that part.

What changed for the first mate:

- `project-settings` accepts `githubLogin`, the GitHub CLI login a GitHub project's tokens come from; `null` follows GitHub CLI's active account. The setting is saved like any other project setting and the host refuses a login that is not a GitHub login.
- `project-settings` reads `githubLogin` back, as `null` when none is named, so the first mate sees which account a project uses before it changes one.

Home: the `project-settings` action's `line` in `src/shared/actions.ts` and `projectSettingsRead`, which are the one home of the setting.
The line grows by about 40 tokens of fixed context (characters / 4).

Served sentences removed or altered (`node scripts/served-sentences.ts`): none removed; the `project-settings` sentence listing its keys gains one clause.
