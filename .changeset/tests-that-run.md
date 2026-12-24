---
'create-plinthjs-app': patch
---

Tests in a new app can run its `plinth` commands, with an example in `tests/feature/console.test.ts`. Before, a test failed when a command imported another file of the app. In an existing app, copy `vitest.config.ts` from a new one.
