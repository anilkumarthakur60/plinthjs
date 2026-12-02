---
'create-plinthjs-app': patch
'@plinthjs/vite-plugin': patch
---

Generated apps now keep all their code under `src/`.

- `resources/` (views and frontend sources) moved to `src/resources/`, and the HTTP entry moved from `public/index.ts` to `src/server.ts`, next to `src/console.ts`. `public/` now holds static files only.
- Scripts are `tsx watch src/server.ts`, `tsx src/server.ts` and `tsup src/server.ts`. The Vite entries are `src/resources/js/app.ts(x)`. The root `tsconfig.json` includes `src` and `tests` and leaves `src/resources` to the frontend's own `tsconfig.json`.
- `@plinthjs/vite-plugin`: the default `refresh: true` paths now cover `src/resources/views`, `src/routes` and `src/app` as well as the same folders at the project root.
- Existing apps keep their layout; only newly scaffolded apps change.
