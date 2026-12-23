import { ProductTier } from '@/types';

const TIER_STORAGE_KEY = 'innowit_product_tier_v1';

export interface ProductTierMeta {
  id: ProductTier;
  name: string;
  tagline: string;
  audience: string;
  description: string;
  defaultPath: string;
  badgeText: string;
  highlights: string[];
}

export const PRODUCT_TIERS: Record<ProductTier, ProductTierMeta> = {
  STARTER: {
    id: 'STARTER',
    name: 'Starter',
    tagline: 'Small Retail',
    audience: 'Shops, kiosks & single-location retailers',
    description:
      'Essential point-of-sale checkout, stock tracking, customer list, expense log, invoicing, and simple daily reports—without complex ERP overhead.',
    defaultPath: '/starter/dashboard',
    badgeText: 'Small Retail',
    highlights: [
      'POS & quick retail checkout',
      'Product inventory & low-stock alerts',
      'Customer directory & invoicing',
      'Basic expenses & daily sales reports',
    ],
  },
  GROWTH: {
    id: 'GROWTH',
    name: 'Growth',
    tagline: 'SME & Online Store',
    audience: 'Growing SMEs & omnichannel merchants',
    description:
      'Everything in Starter plus e-commerce order tracking, CRM lead pipeline, simple workflow automations, and an in-app Business Assistant.',
    defaultPath: '/growth/dashboard',
    badgeText: 'SME & Online',
    highlights: [
      'All Starter retail features',
      'e-Commerce orders (online vs in-store)',
      'CRM leads & deals pipeline',
      'Simple automations & Business Assistant',
    ],
  },
  ENTERPRISE: {
    id: 'ENTERPRISE',
    name: 'Enterprise',
    tagline: 'Mid & Large Orgs',
    audience: 'Multi-branch Kenyan enterprises',
    description:
      'Full eight-module suite spanning Collaboration, CRM, ERP Operations, Executive BI, Double-Entry Accounting, Tax Compliance (eTIMS), and Governance.',
    defaultPath: '/enterprise/dashboard',
    badgeText: 'Full Suite',
    highlights: [
      'All Starter & Growth features',
      'Multi-warehouse ERP & statutory HR/Payroll',
      'Double-entry GL & financial statements',
      'KRA eTIMS sandbox, RBAC & audit trail',
    ],
  },
};

export const PRODUCT_TIER_LIST: ProductTier[] = ['STARTER', 'GROWTH', 'ENTERPRISE'];

export function loadProductTier(): ProductTier {
  try {
    const raw = window.localStorage.getItem(TIER_STORAGE_KEY);
    if (raw === 'STARTER' || raw === 'GROWTH' || raw === 'ENTERPRISE') {
      return raw;
    }
  } catch {
    // Ignore storage access errors in restricted preview contexts
  }
  return 'ENTERPRISE';
}

export function saveProductTier(tier: ProductTier): void {
  try {
    window.localStorage.setItem(TIER_STORAGE_KEY, tier);
  } catch {
    // Ignore storage access errors
  }
}

export function isPathAllowedInTier(tier: ProductTier, path: string): boolean {
  if (tier === 'ENTERPRISE') return true;

  if (tier === 'STARTER') {
    return (
      path === '/starter/dashboard' ||
      path === '/starter/pos' ||
      path === '/starter/reports' ||
      path === '/starter/settings' ||
      path.startsWith('/inventory') ||
      path === '/crm/customers' ||
      path === '/accounting/invoices'
    );
  }

  // GROWTH
  return (
    path === '/growth/dashboard' ||
    path === '/growth/orders' ||
    path === '/growth/assistant' ||
    path === '/starter/dashboard' ||
    path === '/starter/pos' ||
    path === '/starter/reports' ||
    path === '/starter/settings' ||
    path.startsWith('/inventory') ||
    path.startsWith('/crm') ||
    path === '/accounting/invoices' ||
    path === '/bi/automations'
  );
}

export function exportRowsToCsv(
  filename: string,
  headers: string[],
  rows: Array<Array<string | number | boolean | null | undefined>>
): void {
  const escapeCell = (val: string | number | boolean | null | undefined) => {
    const s = String(val ?? '');
    if (s.includes(',') || s.includes('"') || s.includes('\n')) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };
  const csv = [headers.map(escapeCell).join(','), ...rows.map((r) => r.map(escapeCell).join(','))].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
