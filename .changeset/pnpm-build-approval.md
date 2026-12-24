---
'create-plinthjs-app': patch
---

A new app works with current pnpm. It ships a `pnpm-workspace.yaml` that lets esbuild run its install script, so the install no longer stops at `ERR_PNPM_IGNORED_BUILDS`. It also asks for `@plinthjs/*` packages at least as new as the scaffolder, because pnpm could otherwise pick older ones that the generated code does not work with.
