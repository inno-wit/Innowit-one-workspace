import React, { useState } from 'react';
import { Check, Store, Sparkles, Building2, Save } from 'lucide-react';
import { ProductTier } from '@/types';
import { PRODUCT_TIERS, PRODUCT_TIER_LIST } from '@/modules/tier/config';
import { PageHeader } from '@/components/ui/PageHeader';
import { Surface, SurfaceHeader } from '@/components/ui/Surface';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';

interface StarterSettingsViewProps {
  productTier: ProductTier;
  onSelectTier: (tier: ProductTier) => void;
  branchName: string;
  branchAddress: string;
  branchPhone: string;
}

const SETTINGS_STORAGE_KEY = 'innowit_store_profile_v1';

export function StarterSettingsView({
  productTier,
  onSelectTier,
  branchName,
  branchAddress,
  branchPhone,
}: StarterSettingsViewProps) {
  const [storeName, setStoreName] = useState(() => {
    try {
      const saved = JSON.parse(window.localStorage.getItem(SETTINGS_STORAGE_KEY) || '{}');
      return saved.storeName || branchName;
    } catch {
      return branchName;
    }
  });
  const [phone, setPhone] = useState(() => {
    try {
      const saved = JSON.parse(window.localStorage.getItem(SETTINGS_STORAGE_KEY) || '{}');
      return saved.phone || branchPhone;
    } catch {
      return branchPhone;
    }
  });
  const [receiptFooter, setReceiptFooter] = useState(() => {
    try {
      const saved = JSON.parse(window.localStorage.getItem(SETTINGS_STORAGE_KEY) || '{}');
      return saved.receiptFooter || 'Thank you for shopping with us!';
    } catch {
      return 'Thank you for shopping with us!';
    }
  });
  const [savedBanner, setSavedBanner] = useState(false);

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      window.localStorage.setItem(
        SETTINGS_STORAGE_KEY,
        JSON.stringify({ storeName, phone, receiptFooter })
      );
    } catch {
      // Ignore storage errors
    }
    setSavedBanner(true);
    window.setTimeout(() => setSavedBanner(false), 2600);
  };

  const tierIcon = (tier: ProductTier) => {
    if (tier === 'STARTER') return Store;
    if (tier === 'GROWTH') return Sparkles;
    return Building2;
  };

  return (
    <div className="space-y-6">
      <PageHeader
        kicker="Workspace Settings"
        title="Store Profile & Product Tier"
        description="Customize your retail profile and switch between Starter, Growth, and Enterprise experiences."
      />

      {/* Interactive 3-Tier Switcher Cards */}
      <Surface padded className="space-y-4">
        <div>
          <h2 className="text-[15px] font-semibold text-[#0F172A]">Active Product Tier</h2>
          <p className="text-[12.5px] text-[#64748B] mt-0.5">
            Preview how Innowit One adapts its navigation, dashboards, and modules for each business stage.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {PRODUCT_TIER_LIST.map((tierId) => {
            const meta = PRODUCT_TIERS[tierId];
            const Icon = tierIcon(tierId);
            const isActive = productTier === tierId;

            return (
              <div
                key={tierId}
                className={`rounded-2xl border p-5 flex flex-col justify-between gap-4 transition-all ${
                  isActive
                    ? 'border-[#E03616] bg-[#E03616]/[0.025] shadow-sm'
                    : 'border-[#E6ECF2] bg-white hover:border-[#C2D0DE]'
                }`}
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div
                      className={`h-9 w-9 rounded-xl flex items-center justify-center ${
                        isActive ? 'bg-[#E03616] text-white' : 'bg-[#F1F5F9] text-[#1B2436]'
                      }`}
                    >
                      <Icon size={17} />
                    </div>
                    <Badge variant={isActive ? 'bloodOrange' : 'frost'}>
                      {isActive ? 'Active Tier' : meta.badgeText}
                    </Badge>
                  </div>

                  <div>
                    <h3 className="text-[15px] font-bold text-[#0F172A]">
                      {meta.name} <span className="font-normal text-[#64748B]">· {meta.tagline}</span>
                    </h3>
                    <p className="text-[12px] text-[#64748B] mt-1 leading-relaxed">
                      {meta.description}
                    </p>
                  </div>

                  <ul className="space-y-1.5 pt-1">
                    {meta.highlights.map((item) => (
                      <li key={item} className="flex items-center gap-2 text-[12px] text-[#334155]">
                        <Check size={13} className="text-emerald-600 shrink-0" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <Button
                  variant={isActive ? 'secondary' : 'outline'}
                  size="sm"
                  className="w-full"
                  disabled={isActive}
                  onClick={() => onSelectTier(tierId)}
                >
                  {isActive ? 'Currently Active' : `Switch to ${meta.name}`}
                </Button>
              </div>
            );
          })}
        </div>
      </Surface>

      {/* Store Profile Form */}
      <Surface>
        <SurfaceHeader
          title="Business & Receipt Details"
          description="Displayed on local retail receipts and dashboard headers."
        />
        <form onSubmit={handleSave} className="p-5 space-y-4 max-w-2xl">
          {savedBanner && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2 text-[12.5px] font-medium text-emerald-800">
              Store profile preferences saved locally.
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label htmlFor="store-name" className="text-[12px] font-medium text-[#334155]">
                Shop / Branch Name
              </label>
              <input
                id="store-name"
                type="text"
                value={storeName}
                onChange={(e) => setStoreName(e.target.value)}
                className="w-full h-9 rounded-lg border border-[#D8E2EC] px-3 text-[13px] focus:border-[#1B2436] focus:outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="store-phone" className="text-[12px] font-medium text-[#334155]">
                Contact Phone
              </label>
              <input
                id="store-phone"
                type="text"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="w-full h-9 rounded-lg border border-[#D8E2EC] px-3 text-[13px] focus:border-[#1B2436] focus:outline-none"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="store-address" className="text-[12px] font-medium text-[#334155]">
              Shop Address
            </label>
            <input
              id="store-address"
              type="text"
              readOnly
              value={branchAddress}
              className="w-full h-9 rounded-lg border border-[#E6ECF2] bg-[#F8FAFC] px-3 text-[13px] text-[#64748B]"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="receipt-footer" className="text-[12px] font-medium text-[#334155]">
              Receipt Footer Message
            </label>
            <input
              id="receipt-footer"
              type="text"
              value={receiptFooter}
              onChange={(e) => setReceiptFooter(e.target.value)}
              className="w-full h-9 rounded-lg border border-[#D8E2EC] px-3 text-[13px] focus:border-[#1B2436] focus:outline-none"
            />
          </div>

          <div className="pt-2">
            <Button type="submit" variant="primary" size="sm">
              <Save size={14} />
              Save Preferences
            </Button>
          </div>
        </form>
      </Surface>
    </div>
  );
}
