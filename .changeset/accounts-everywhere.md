---
'@plinthjs/session': patch
'@plinthjs/api-tokens': patch
'create-plinthjs-app': patch
---

New React, Vue and API apps come with accounts, as the HTML starter does: sign up, log in, password reset, email confirmation, two-factor authentication and account settings.

- The React and Vue starters have pages for all of it, using session cookies.
- The API starter answers a login with an access token. Set `FRONTEND_URL` to open password reset links in the website or app that uses the API.
- `DatabaseTokenStore` in `@plinthjs/api-tokens` keeps access tokens in a database table.
- `verifyCsrfToken()` publishes the session's current token. After logging in, the `XSRF-TOKEN` cookie held the old one, so the next request was refused.
- `npm run typecheck` in a React or Vue app also checks the frontend.
