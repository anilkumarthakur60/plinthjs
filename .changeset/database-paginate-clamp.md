---
'@plinthjs/database': patch
'@plinthjs/orm': patch
---

`forPage()`, `paginate()` and `simplePaginate()` normalise the page and page size (new `normalizePage()` / `normalizePerPage()`): `?page=0`, negatives and `NaN` read as page 1, huge pages are capped at `MAX_PAGE`. They used to produce `OFFSET -10` (a syntax error on MySQL) or `OFFSET 1e+301`.
