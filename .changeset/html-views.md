---
'create-plinthjs-app': patch
'@plinthjs/vite-plugin': patch
---

Server-rendered views in new web apps now use the `.html` extension instead of `.plinth`, so editors, formatters and GitHub treat them as HTML with no extra setup. The generated view helper loads `src/resources/views/**/*.html` (`auth/login.html` renders as `auth.login`), and `.gitattributes` no longer needs a custom language entry. The engine itself is unchanged: it renders any template source by name. Apps created earlier keep working, since their view helper is their own code, and the Vite plugin's default refresh paths watch both `.html` and `.plinth` templates.
