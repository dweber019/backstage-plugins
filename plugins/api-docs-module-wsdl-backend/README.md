# @dweber019/backstage-plugin-api-docs-module-wsdl-doc-backend

Backend for the `@dweber019/backstage-plugin-api-docs-module-wsdl` frontend plugin. Assists in converting WSDL to HTML.

## Setup

```
yarn --cwd packages/backend add @dweber019/backstage-plugin-api-docs-module-wsdl-backend
```

Then integrate the plugin using the following default setup for `src/plugins/apiDocsModuleWsdl.ts`:

```ts
import { Router } from 'express';
import { createRouter } from '@dweber019/backstage-plugin-api-docs-module-wsdl-backend';
import { PluginEnvironment } from '../types';

export default async function createPlugin(
  env: PluginEnvironment,
): Promise<Router> {
  return await createRouter(env);
}
```

And then add to `packages/backend/src/index.ts`:

```ts
// In packages/backend/src/index.ts
import apiDocsModuleWsdlDoc from './plugins/apiDocsModuleWsdl';
// ...
async function main() {
  // ...
  const apiDocsModuleWsdlDocEnv = useHotMemoize(module, () => createEnv('apiDocsModuleWsdl'));
  // ...
  apiRouter.use('/api-docs-module-wsdl', await apiDocsModuleWsdlDoc(apiDocsModuleWsdlDocEnv));
```

### New Backend System

The backend plugin has support for the [new backend system](https://backstage.io/docs/backend-system/), here's how you can set that up:

In your `packages/backend/src/index.ts` make the following changes:

```ts
import { createBackend } from '@backstage/backend-defaults';

backend.add(import('@dweber019/backstage-plugin-api-docs-module-wsdl-backend'));

backend.start();
```

## Imported schemas

Schemas imported by the WSDL are read through the Backstage `UrlReader`, so imports hosted on a configured
[integration](https://backstage.io/docs/integrations/) (for example GitHub or GitLab) use its credentials.
Other hosts are downloaded directly without credentials.

Relative `schemaLocation` and `location` values are resolved against the `backstage.io/managed-by-location` of the entity,
nested ones against the document that imports them. They are skipped with a warning if the location is not a URL,
for example a `file:` location.

If the definition lives in a subdirectory, for example when it is included with `$text`, set the
`backstage.io/wsdl-definition-url` annotation, see the [frontend plugin](../api-docs-module-wsdl/README.md).

## Development

This plugin is based on the work of the [wsdl-viewer](https://github.com/tomi-vanek/wsdl-viewer) and uses
[SaxonJS](https://www.saxonica.com/saxon-js/index.xml) for the `XSLT` transformation.

If you like to future improve the `XSLT` you have to make changes to `./wsdl-viewer.xsl` and convert it to a `SEF` file.

```shell
xslt3 -t -xsl:./wsdl-viewer.xsl -export:./src/stylesheet.sef.json -nogo
```

## Local development

There is a local setup at `plugins/api-docs-module-wsdl-backend/dev` which can be started with `yarn --cwd plugins/api-docs-module-wsdl-backend start` from the root.

## License

SaxonJS is free of charge but not open source, you can find the license [here](https://www.saxonica.com/saxon-js/documentation2/index.html#!conditions/public-license).
