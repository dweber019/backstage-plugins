import express from 'express';
import request from 'supertest';
import { mockServices } from '@backstage/backend-test-utils';
import { registerMswTestHooks } from '@backstage/test-utils';
import { rest } from 'msw';
import { setupServer } from 'msw/node';
import { createRouter } from './router';

const wsdlWithImport = (
  schemaLocation: string,
) => `<?xml version="1.0" encoding="UTF-8"?>
<wsdl:definitions xmlns:wsdl="http://schemas.xmlsoap.org/wsdl/"
    xmlns:xsd="http://www.w3.org/2001/XMLSchema"
    xmlns:tns="http://example.com/address"
    targetNamespace="http://example.com/address">
  <wsdl:types>
    <xsd:schema targetNamespace="http://example.com/address">
      <xsd:import namespace="http://example.com/common" schemaLocation="${schemaLocation}"/>
    </xsd:schema>
  </wsdl:types>
</wsdl:definitions>`;

const addressSchema = `<?xml version="1.0" encoding="UTF-8"?>
<xsd:schema xmlns:xsd="http://www.w3.org/2001/XMLSchema"
    targetNamespace="http://example.com/common">
  <xsd:element name="Address" type="xsd:string"/>
</xsd:schema>`;

describe('router', () => {
  const server = setupServer();
  registerMswTestHooks(server);

  const logger = mockServices.logger.mock();
  const entityLogger = mockServices.logger.mock();
  logger.child.mockReturnValue(entityLogger);
  const discovery = mockServices.discovery.mock({
    getBaseUrl: jest.fn().mockResolvedValue('http://catalog.example.com/api'),
  });

  // SaxonJS logs every transformation to the console because of its logLevel.
  let consoleError: jest.SpyInstance;
  beforeEach(() => {
    entityLogger.warn.mockClear();
    consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    consoleError.mockRestore();
  });

  const convert = async (definition: string, annotations = {}) => {
    server.use(
      rest.all(/127\.0\.0\.1/, req => req.passthrough()),
      rest.get(
        'http://catalog.example.com/api/entities/by-name/api/default/wsdl-api',
        (_, res, ctx) =>
          res(
            ctx.json({
              kind: 'API',
              metadata: {
                name: 'wsdl-api',
                namespace: 'default',
                annotations,
              },
              spec: { type: 'wsdl', definition },
            }),
          ),
      ),
    );
    const router = await createRouter({
      logger,
      discovery,
      auth: mockServices.auth(),
    });
    const response = await request(express().use(router)).get(
      '/v1/convert?entityRef=api:default/wsdl-api',
    );
    return response;
  };

  it('downloads a schema with an absolute location', async () => {
    const schema = jest.fn((_, res, ctx) => res(ctx.text(addressSchema)));
    server.use(rest.get('http://schemas.example.com/address.xsd', schema));

    const response = await convert(
      wsdlWithImport('http://schemas.example.com/address.xsd'),
    );

    expect(response.status).toBe(200);
    expect(schema).toHaveBeenCalledTimes(1);
    expect(response.text).toContain('Address');
  });

  it('resolves a relative schema location against the managed-by-location', async () => {
    const schema = jest.fn((_, res, ctx) => res(ctx.text(addressSchema)));
    server.use(
      rest.get('http://git.example.com/repo/-/raw/main/address.xsd', schema),
    );

    const response = await convert(wsdlWithImport('address.xsd'), {
      'backstage.io/managed-by-location':
        'url:http://git.example.com/repo/-/raw/main/catalog-info.yaml',
    });

    expect(response.status).toBe(200);
    expect(schema).toHaveBeenCalledTimes(1);
    expect(response.text).toContain('Address');
  });

  it('resolves a relative location in a downloaded schema against that schema', async () => {
    const nested = `<?xml version="1.0" encoding="UTF-8"?>
<xsd:schema xmlns:xsd="http://www.w3.org/2001/XMLSchema"
    targetNamespace="http://example.com/nested">
  <xsd:element name="NestedElement" type="xsd:string"/>
</xsd:schema>`;
    const outer = addressSchema.replace(
      '<xsd:element',
      '<xsd:import namespace="http://example.com/nested" schemaLocation="../shared/nested.xsd"/><xsd:element',
    );
    server.use(
      rest.get(
        'http://git.example.com/repo/schemas/address.xsd',
        (_, res, ctx) => res(ctx.text(outer)),
      ),
      rest.get('http://git.example.com/repo/shared/nested.xsd', (_, res, ctx) =>
        res(ctx.text(nested)),
      ),
    );

    const response = await convert(wsdlWithImport('schemas/address.xsd'), {
      'backstage.io/managed-by-location':
        'url:http://git.example.com/repo/catalog-info.yaml',
    });

    expect(response.status).toBe(200);
    expect(response.text).toContain('NestedElement');
  });

  it('skips a relative schema location when the entity has no base location', async () => {
    const response = await convert(wsdlWithImport('../common/address.xsd'));

    expect(response.status).toBe(200);
    expect(entityLogger.warn).toHaveBeenCalledWith(
      "Skipping ../common/address.xsd as it can't be resolved to a URL",
    );
  });

  it.each([
    [
      'an HTML page',
      200,
      '<!DOCTYPE html><html><body>Sign in<br></body></html>',
    ],
    ['an error status', 404, 'Not found'],
  ])(
    'skips a schema that answers with %s instead of failing',
    async (_, status, body) => {
      server.use(
        rest.get('http://git.example.com/repo/address.xsd', (_req, res, ctx) =>
          res(ctx.status(status), ctx.text(body)),
        ),
      );

      const response = await convert(wsdlWithImport('address.xsd'), {
        'backstage.io/managed-by-location':
          'url:http://git.example.com/repo/catalog-info.yaml',
      });

      expect(response.status).toBe(200);
      expect(entityLogger.warn).toHaveBeenCalledWith(
        'Error downloading schema for http://git.example.com/repo/address.xsd',
      );
    },
  );

  it('downloads schemas that import each other once', async () => {
    const schemaImporting = (
      name: string,
      other: string,
    ) => `<?xml version="1.0" encoding="UTF-8"?>
<xsd:schema xmlns:xsd="http://www.w3.org/2001/XMLSchema"
    targetNamespace="http://example.com/${name}">
  <xsd:import namespace="http://example.com/${other}" schemaLocation="${other}.xsd"/>
  <xsd:element name="${name}Element" type="xsd:string"/>
</xsd:schema>`;
    const a = jest.fn((_, res, ctx) =>
      res(ctx.text(schemaImporting('a', 'b'))),
    );
    const b = jest.fn((_, res, ctx) =>
      res(ctx.text(schemaImporting('b', 'a'))),
    );
    server.use(
      rest.get('http://git.example.com/repo/a.xsd', a),
      rest.get('http://git.example.com/repo/b.xsd', b),
    );

    const response = await convert(wsdlWithImport('a.xsd'), {
      'backstage.io/managed-by-location':
        'url:http://git.example.com/repo/catalog-info.yaml',
    });

    expect(response.status).toBe(200);
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(1);
  });

  it('resolves a location written with spaces around the equals sign', async () => {
    const schema = jest.fn((_, res, ctx) => res(ctx.text(addressSchema)));
    server.use(rest.get('http://git.example.com/repo/address.xsd', schema));

    const response = await convert(
      wsdlWithImport('address.xsd').replace(
        'schemaLocation="address.xsd"',
        'schemaLocation = "address.xsd"',
      ),
      {
        'backstage.io/managed-by-location':
          'url:http://git.example.com/repo/catalog-info.yaml',
      },
    );

    expect(response.status).toBe(200);
    expect(response.text).toContain('Address');
  });

  it('resolves a location against a base url that contains an ampersand', async () => {
    const schema = jest.fn((_, res, ctx) => res(ctx.text(addressSchema)));
    server.use(rest.get('http://git.example.com/a&b/address.xsd', schema));

    const response = await convert(wsdlWithImport('address.xsd'), {
      'backstage.io/managed-by-location':
        'url:http://git.example.com/a&b/catalog-info.yaml',
    });

    expect(response.status).toBe(200);
    expect(response.text).toContain('Address');
  });

  it('resolves locations of include and wsdl import with single quotes', async () => {
    const schema = jest.fn((_, res, ctx) => res(ctx.text(addressSchema)));
    server.use(rest.get('http://git.example.com/repo/address.xsd', schema));

    const response = await convert(
      `<?xml version="1.0" encoding="UTF-8"?>
<wsdl:definitions xmlns:wsdl="http://schemas.xmlsoap.org/wsdl/"
    xmlns:xsd="http://www.w3.org/2001/XMLSchema"
    targetNamespace="http://example.com/address">
  <wsdl:import namespace="http://example.com/common" location='address.xsd'/>
  <wsdl:types>
    <xsd:schema targetNamespace="http://example.com/address">
      <xsd:include schemaLocation='address.xsd'/>
    </xsd:schema>
  </wsdl:types>
</wsdl:definitions>`,
      {
        'backstage.io/managed-by-location':
          'url:http://git.example.com/repo/catalog-info.yaml',
      },
    );

    expect(response.status).toBe(200);
    expect(schema).toHaveBeenCalledTimes(1);
    expect(response.text).toContain('Address');
  });
});
