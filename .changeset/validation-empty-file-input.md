---
'@plinthjs/validation': patch
---

Fix a 0.1.10 regression: an empty file input (no file chosen, which browsers still post as a part with `filename=""`) is no longer passed to validation, so `nullable|image` passes again and `required` fails as expected. Before, every form with an optional file input failed with "The … must be an image."
