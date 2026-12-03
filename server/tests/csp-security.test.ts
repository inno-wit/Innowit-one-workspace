import { describe, it, expect } from 'vitest';
import express from 'express';
import helmet from 'helmet';
import { AddressInfo } from 'net';
import { buildCspDirectives, buildHelmetOptions } from '../config/security';

describe('CSP Security Configuration', () => {
  it('enables strict CSP in production without unsafe-eval or wildcards', () => {
    const options = buildHelmetOptions('production', 'https://app.innowit.co.ke');
    expect(options.contentSecurityPolicy).not.toBe(false);

    const directives = buildCspDirectives('https://app.innowit.co.ke');
    expect(directives.defaultSrc).toEqual(["'self'"]);
    expect(directives.scriptSrc).toEqual(["'self'"]);
    expect(directives.scriptSrc).not.toContain("'unsafe-eval'");
    expect(directives.scriptSrc).not.toContain("'unsafe-inline'");
    expect(directives.objectSrc).toEqual(["'none'"]);
    expect(directives.frameAncestors).toEqual(["'none'"]);
    expect(directives.baseUri).toEqual(["'self'"]);
    expect(directives.formAction).toEqual(["'self'"]);

    // No broad '*' wildcard in any directive
    for (const values of Object.values(directives)) {
      expect(values).not.toContain('*');
    }

    // Required frontend, WebSocket, and font resources are permitted
    expect(directives.connectSrc).toContain("'self'");
    expect(directives.connectSrc).toContain('https://app.innowit.co.ke');
    expect(directives.connectSrc).toContain('wss://app.innowit.co.ke');
    expect(directives.styleSrc).toContain('https://fonts.googleapis.com');
    expect(directives.fontSrc).toContain('https://fonts.gstatic.com');
  });

  it('disables CSP in non-production environments', () => {
    expect(buildHelmetOptions('development', 'http://localhost:3002').contentSecurityPolicy).toBe(false);
    expect(buildHelmetOptions('test', 'http://localhost:3002').contentSecurityPolicy).toBe(false);
  });

  it('includes explicit split-origin API and WebSocket origins when apiUrl is provided', () => {
    const directives = buildCspDirectives('https://app.innowit.co.ke', 'https://api.innowit.co.ke');
    expect(directives.connectSrc).toContain("'self'");
    expect(directives.connectSrc).toContain('https://app.innowit.co.ke');
    expect(directives.connectSrc).toContain('wss://app.innowit.co.ke');
    expect(directives.connectSrc).toContain('https://api.innowit.co.ke');
    expect(directives.connectSrc).toContain('wss://api.innowit.co.ke');
    for (const values of Object.values(directives)) {
      expect(values).not.toContain('*');
    }
  });

  it('emits Content-Security-Policy header on HTTP responses in production mode', async () => {
    const app = express();
    app.use(helmet(buildHelmetOptions('production', 'https://app.innowit.co.ke')));
    app.get('/health', (_req, res) => res.json({ status: 'ok' }));

    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', () => resolve()));
    try {
      const { port } = server.address() as AddressInfo;
      const res = await fetch(`http://127.0.0.1:${port}/health`);
      const cspHeader = res.headers.get('content-security-policy');

      expect(res.status).toBe(200);
      expect(cspHeader).toBeTruthy();
      expect(cspHeader).toContain("default-src 'self'");
      expect(cspHeader).toContain("script-src 'self'");
      expect(cspHeader).toContain("object-src 'none'");
      expect(cspHeader).toContain("frame-ancestors 'none'");
      expect(cspHeader).not.toContain('unsafe-eval');
      expect(cspHeader).toContain('wss://app.innowit.co.ke');
    } finally {
      server.close();
    }
  });
});
