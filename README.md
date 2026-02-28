# Genshin HoYoLAB Daily Check-In

TypeScript + Playwright script that automates the HoYoLAB daily check-in flow you described.

## What it does

1. Opens [HoYoLAB](https://www.hoyolab.com/)
2. Waits for login popup and fills:
   - `.hyv-dialog-container input[name="username"]`
   - `.hyv-dialog-container input[name="password"]`
3. Submits login via `.hyv-dialog-container button[type="submit"]`
4. Dismisses interest popup with `.mhy-interest-selector__header .normal__quaternary button` (when shown)
5. Clicks `.tools-list .tools-item .mhy-tool-main[aria-label="Check-In"]`
6. Handles redirect/new tab, then closes guide popup class prefix `components-home-assets-__sign-guide_---guide-close` (when shown)
7. Finds pending marker class prefix `components-home-assets-__sign-content-test_---red-point`
8. Goes to parent class prefix `components-home-assets-__sign-content-test_---sign-item` and clicks it

## Setup

```bash
npm install
npm run install:browsers
cp accounts.example.json accounts.json
npm run typecheck
```

`accounts.json` is required.
Template: `accounts.example.json`.

```json
{
  "options": {
    "headless": true,
    "slowMo": 0,
    "defaultTimeoutMs": 30000
  },
  "accounts": [
    {
      "username": "your_first_email_or_username",
      "password": "your_first_password"
    },
    {
      "username": "your_second_email_or_username",
      "password": "your_second_password"
    }
  ]
}
```

## Run manually

```bash
npm run checkin
```

Run in visible browser mode for debugging:

```bash
npm run checkin:debug
```

Use a custom config path:

```bash
npm run checkin -- --config /path/to/your/accounts.json
```

## Daily automation (cron)

Run every day at 09:00:

```bash
crontab -e
```

Add:

```cron
0 9 * * * cd /var/www/node/genshincheckin && /usr/bin/npm run checkin >> /var/www/node/genshincheckin/checkin.log 2>&1
```

## Notes

- Multi-account runs are sequential and isolated in separate browser contexts.
- `label` is optional; if omitted, the username is used in logs.
- If no red-point is found, the script exits successfully with a message (likely already checked in today).
- Login is handled for both regular popup fields and the newer iframe popup (`#hyv-account-frame`).
- If HoYoLAB adds CAPTCHA or changes selectors, selectors may need updates.
- For debugging, use `--headed`.
