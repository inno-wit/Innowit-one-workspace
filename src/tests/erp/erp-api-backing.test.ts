/**
 * P5-AUD-007 — ERP screens must be backed by the authoritative API, not
 * localStorage demo state or `erpSeed` fixtures.
 *
 * These tests are DB-free: `fetch` is mocked and no server is started.
 * They assert both runtime behaviour of the ERP data layer and source-level
 * wiring of the screens.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import * as erpApi from '@/modules/erp/api';
import { useInventoryCatalog } from '@/modules/erp/useErpApi';

const repoRoot = process.cwd();

type FetchCall = [string, RequestInit | undefined];

function jsonResponse(body: unknown, init: { ok?: boolean; status?: number } = {}): Response {
  return {
    ok: init.ok ?? true,
    status: init.status ?? 200,
    json: async () => body,
  } as unknown as Response;
}

function mockFetch(
  handler: (url: string, init?: RequestInit) => Response | Promise<Response>
): ReturnType<typeof vi.fn> {
  const fn = vi.fn(async (input: unknown, init?: RequestInit) => handler(String(input), init));
  vi.stubGlobal('fetch', fn);
  return fn as unknown as ReturnType<typeof vi.fn>;
}

/** Remove line and block comments so comment text cannot satisfy/false-fail assertions. */
function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

function readSource(relativePath: string): string {
  return fs.readFileSync(path.join(repoRoot, relativePath), 'utf8');
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('P5-AUD-007: ERP API backing', () => {
  it('loads inventory products from the backend API (not seed/localStorage)', async () => {
    const fn = mockFetch(() =>
      jsonResponse({
        data: [{ id: 'api-product-1', name: 'API Only Product', stockOnHand: 42 }],
        pagination: { page: 1, limit: 20, total: 1, totalPages: 1 },
      })
    );

    const result = await erpApi.fetchProducts({ page: 1, limit: 20 });

    expect(fn).toHaveBeenCalledTimes(1);
    const [url, init] = fn.mock.calls[0] as unknown as FetchCall;
    expect(url).toContain('/products');
    expect(url).toContain('page=1');
    expect(init?.method ?? 'GET').toBe('GET');
    expect(result.data).toHaveLength(1);
    expect(result.data[0].id).toBe('api-product-1');
    expect(result.data[0].stockOnHand).toBe(42);
  });

  it('posts a stock adjustment to /inventory/movements and reconciles by refetching', async () => {
    const calls: FetchCall[] = [];
    mockFetch((url, init) => {
      calls.push([url, init]);
      if (url.includes('/inventory/movements') && (init?.method ?? 'GET') === 'POST') {
        return jsonResponse({ data: { id: 'mov-1' }, stockLevel: { quantity: 8 } });
      }
      if (url.includes('/inventory/stock-levels')) {
        return jsonResponse({
          data: [{ productId: 'p1', warehouseId: 'w1', quantity: 8 }],
          pagination: { page: 1, limit: 20, total: 1, totalPages: 1 },
        });
      }
      return jsonResponse({ data: [] });
    });

    await erpApi.createStockMovement({
      productId: 'p1',
      warehouseId: 'w1',
      movementType: 'ADJUSTMENT',
      quantity: 3,
      unitCost: 100,
    });

    const posted = calls.find(
      ([url, init]) => url.includes('/inventory/movements') && init?.method === 'POST'
    );
    expect(posted).toBeTruthy();
    expect(JSON.parse(String(posted![1]!.body))).toMatchObject({
      productId: 'p1',
      warehouseId: 'w1',
      movementType: 'ADJUSTMENT',
      quantity: 3,
    });

    // Reconciliation step: the client refetches server state rather than trusting local state.
    const levels = await erpApi.fetchStockLevels({ productId: 'p1' });
    expect(levels.data[0].quantity).toBe(8);
  });

  it('reflects server state after a reload (a fresh fetch re-reads the API)', async () => {
    let serverStock = 5;
    mockFetch(() =>
      jsonResponse({
        data: [{ id: 'p1', name: 'Widget', stockOnHand: serverStock }],
        pagination: { page: 1, limit: 20, total: 1, totalPages: 1 },
      })
    );

    const firstMount = await erpApi.fetchProducts();
    expect(firstMount.data[0].stockOnHand).toBe(5);

    serverStock = 9;
    const afterReload = await erpApi.fetchProducts();
    expect(afterReload.data[0].stockOnHand).toBe(9);
  });

  it('represents the loading state as a real rendered hook state', () => {
    // No fetch should occur during server rendering (effects do not run), so this
    // asserts the initial loading state the screen renders before data arrives.
    const fn = mockFetch(() => jsonResponse({ data: [], pagination: null }));

    function LoadingProbe() {
      const state = useInventoryCatalog();
      return React.createElement('span', {
        'data-loading': String(state.loading),
        'data-empty': String(state.empty),
        'data-error': String(Boolean(state.error)),
      });
    }

    const html = renderToStaticMarkup(React.createElement(LoadingProbe));
    expect(html).toContain('data-loading="true"');
    expect(html).toContain('data-error="false"');
    expect(fn).not.toHaveBeenCalled();
  });

  it('surfaces API errors and empty payloads instead of inventing data', async () => {
    mockFetch(() =>
      jsonResponse({ error: 'Upstream failure', code: 'INTERNAL' }, { ok: false, status: 500 })
    );
    await expect(erpApi.fetchProducts()).rejects.toThrow();

    mockFetch(() =>
      jsonResponse({
        data: [],
        pagination: { page: 1, limit: 20, total: 0, totalPages: 0 },
      })
    );
    const empty = await erpApi.fetchProducts();
    expect(empty.data).toEqual([]);
  });

  it('never substitutes seed/localStorage data when the API fails (no silent fallback)', async () => {
    mockFetch(() =>
      jsonResponse({ error: 'down', code: 'UNAVAILABLE' }, { ok: false, status: 503 })
    );

    let resolved: unknown = null;
    try {
      resolved = await erpApi.fetchProducts();
    } catch {
      // Expected: the failure must propagate to the error state.
    }
    expect(resolved).toBeNull();

    const apiSource = stripComments(readSource('src/modules/erp/api.ts'));
    expect(apiSource).not.toMatch(/from\s+['"][^'"]*erpSeed['"]/);
    expect(apiSource).not.toMatch(/from\s+['"]\.\/store['"]/);
  });

  it('wires the ERP screens to the API layer, not localStorage or erpSeed', () => {
    const files = [
      'src/App.tsx',
      'src/components/views/InventoryView.tsx',
      'src/components/views/ProcurementView.tsx',
      'src/modules/erp/api.ts',
      'src/modules/erp/useErpApi.ts',
    ];

    for (const relativePath of files) {
      const source = stripComments(readSource(relativePath));
      expect(source, `${relativePath} must not use localStorage`).not.toMatch(/\blocalStorage\b/);
      expect(source, `${relativePath} must not import erpSeed`).not.toMatch(
        /from\s+['"][^'"]*erpSeed['"]/
      );
    }

    const appSource = stripComments(readSource('src/App.tsx'));
    expect(appSource).toMatch(/from\s+['"]@\/modules\/erp\/useErpApi['"]/);
    expect(appSource).not.toMatch(/from\s+['"]@\/modules\/erp\/store['"]/);
    expect(appSource).not.toMatch(/\b(loadErpState|saveErpState|updateErpState|setErpState)\b/);
  });
});
