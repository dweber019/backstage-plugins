---
'@dweber019/backstage-plugin-endoflife-backend': patch
'@dweber019/backstage-plugin-missing-entity-backend': patch
---

Removed the deprecated `@backstage/backend-common` dependency. In `endoflife-backend` it was only used by the legacy standalone dev server (now `@backstage/backend-defaults`), and the unused `winston`/`yn` were dropped. In `missing-entity-backend`, `RouterOptions.auth` is now required; the backend plugin already supplies it, so this only affects code calling `createRouter` directly.
