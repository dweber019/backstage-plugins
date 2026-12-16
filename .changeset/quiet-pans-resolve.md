---
'@dweber019/backstage-plugin-api-docs-module-wsdl-backend': patch
---

Resolve relative `schemaLocation` and `location` references against the entity's `backstage.io/managed-by-location` or the importing document instead of failing with `Invalid URL`. Relative references are skipped if the entity has no URL location.
