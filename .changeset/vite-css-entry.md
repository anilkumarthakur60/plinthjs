---
'@plinthjs/vite': patch
---

`Vite.tags()` in build mode renders a CSS entry (`resources/css/app.css`) as `<link rel="stylesheet">`. It used to emit `<script type="module" src="…/app.css">`, so the styles never applied.
