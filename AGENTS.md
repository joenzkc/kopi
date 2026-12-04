# Kopi

## Versioning

Before committing any changes, bump the version in `package.json` and update both the top-level and root package version entries in `package-lock.json` to match. Include the version bump in the same commit as the changes. Settings displays the version from `package.json`.

Pick the part to bump by what changed for the person using Kopi. When unsure, bump the patch.

- **Patch** (1.8.5 → 1.8.6) is the default. Use it for fixes, polish, animation, layout and copy changes, redesigns of an existing screen, and small additions to an existing screen (a new option, sheet, filter or swipe action).
- **Minor** (1.8.6 → 1.9.0) is only for a new capability Kopi didn't have before: a new tab or page, a new integration, or a new kind of data it tracks (for example email import, bills, or RSU tracking). Expect this to happen rarely, not every few days.
- **Major** (1.9.0 → 2.0.0) is for changes that need action from the person, such as re-running setup, signing in again on every device, or losing saved data.

## Frontend UI

For any frontend UI change, load and follow the `impeccable` and `frontend-design` skills (especially `impeccable/reference/operate.md` and `impeccable/reference/craft-floor.md`), run `impeccable detect --json --changed`, and visually inspect rendered screenshots at both desktop and mobile viewports before finishing.

## Privacy & Personal Information

Never commit any personal information to the repository—including in source code, placeholders, tooltips, comments, unit tests, mock fixtures, documentation, or commit messages.

- Do not include real employer names, company-specific equity terminology, real stock tickers tied to the user's holdings/compensation, exact grant counts/prices/dates, salaries, balances, account numbers, or card digits from the user's personal data.
- Do not commit personal names, usernames, email addresses, private/Tailscale IPs, hostnames, API keys, tokens, or `.env*` files (except `.env.example` with dummy placeholders).
- Always use clearly synthetic, generic values (e.g. `AAPL`, `400`, `100`, `2026-01-15`, `you@example.com`) in examples, placeholders, tests, and mock API fixtures.
