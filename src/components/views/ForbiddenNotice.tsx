import React from 'react';
import { ShieldAlert, ArrowLeft, RefreshCw, KeyRound } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Surface } from '@/components/ui/Surface';
import { UserRole, SystemModule } from '@/types';
import { ROLE_METADATA } from '@/modules/auth/rbac';

interface ForbiddenNoticeProps {
  module: SystemModule;
  currentRole: UserRole;
  onOpenRoleSwitcher: () => void;
  onNavigateHome: () => void;
}

export function ForbiddenNotice({
  module,
  currentRole,
  onOpenRoleSwitcher,
  onNavigateHome,
}: ForbiddenNoticeProps) {
  const roleMeta = ROLE_METADATA[currentRole];

  return (
    <div className="flex items-center justify-center min-h-[60vh] py-10">
      <Surface padded className="max-w-xl w-full text-center space-y-5">
        <div className="h-14 w-14 mx-auto rounded-2xl bg-[#E03616]/[0.08] flex items-center justify-center text-[#E03616]">
          <ShieldAlert size={28} />
        </div>

        <div className="space-y-2">
          <Badge variant="bloodOrange">403 Access Restricted</Badge>
          <h2 className="text-[22px] font-bold text-[#0F172A] tracking-[-0.02em]">
            RBAC Permission Barrier Active
          </h2>
        </div>

        <div className="text-[12.5px] text-[#334155] leading-relaxed font-mono bg-[#F8FAFC] border border-[#EEF2F6] p-4 rounded-xl text-left">
          <div className="text-[#C42B0F] font-semibold mb-1">FORBIDDEN_INSUFFICIENT_PERMISSIONS</div>
          Role <span className="text-[#0F172A] font-semibold">{currentRole}</span> ({roleMeta.label})
          is not authorized to <span className="text-[#141D2E] font-semibold">VIEW</span> module{' '}
          <span className="text-[#0F172A] font-semibold">{module}</span>.
        </div>

        <p className="text-[13px] text-[#64748B] leading-relaxed">
          Access is governed by the 12-Role RBAC policy. Switch to an authorized role such as{' '}
          <span className="text-[#0F172A] font-medium">SUPER_ADMIN</span>,{' '}
          <span className="text-[#0F172A] font-medium">FINANCE_MANAGER</span>, or{' '}
          <span className="text-[#0F172A] font-medium">ACCOUNTANT</span> to inspect these records.
        </p>

        <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
          <Button variant="outline" size="md" onClick={onNavigateHome} className="flex items-center gap-2">
            <ArrowLeft size={14} /> Back to Channels
          </Button>
          <Button variant="primary" size="md" onClick={onOpenRoleSwitcher} className="flex items-center gap-2">
            <RefreshCw size={14} /> Switch Authorized Role
          </Button>
        </div>

        <div className="pt-4 border-t border-[#EEF2F6] text-[11.5px] text-[#64748B] font-mono inline-flex items-center justify-center gap-2">
          <KeyRound size={12} className="text-[#141D2E]" /> Session access checks recorded in audit trail
        </div>
      </Surface>
    </div>
  );
}
