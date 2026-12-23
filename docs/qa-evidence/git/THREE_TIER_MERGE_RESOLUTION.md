# Three-Tier Git Integration Resolution

Date: 2026-12-24

## Source references
- Canonical development base: `work/innowit-one-build` at `134a8d0ef8f4d37fcc4621e365f00526db3e39bc`.
- Tier and Aveline UI source: `main` at `a5a65871ff39e24364540fdeada691584ce0f1dc`.
- Common ancestor: `2178425dcb7aad9f66d476e090b370f70c02e4d2`.
- The integration is constructed as a merge commit with both branch heads as parents, preserving both histories.

## Resolution policy
The canonical development branch is the base because it contains the more mature backend-connected application and subsequent module work. New tier components and non-conflicting additions are brought over from the tier branch. Shared files are reconciled against the canonical implementation rather than replacing it wholesale.

## 37 conflicting paths
Five shared files were reconciled:
- `src/App.tsx`: retains authenticated startup, API-backed state, existing module routes, production-switch safeguards and business operations; adds tier-aware route rendering and switching.
- `src/components/shell/Sidebar.tsx`: retains the canonical eight Enterprise navigation groups and adds separate Starter/Growth navigation; preserves role permission checks.
- `src/components/shell/TopBar.tsx`: retains branch, notifications, sign-out and operational controls; adds product-tier switcher and limits the existing eTIMS environment control to Enterprise.
- `src/components/ui/Button.tsx`: preserves canonical icon, loading and full-width props; adds compatible selected and brand-orange variants.
- `src/types/index.ts`: adds the `ProductTier` union without replacing existing domain types.

The remaining 32 conflicting paths retain their canonical development-branch versions to protect later API-backed accounting, collaboration, CRM, ERP, eTIMS, audit and responsive work:
- `.env.example`
- `src/components/accounting/AccountLedgerDrawer.tsx`
- `src/components/accounting/CreateInvoiceModal.tsx`
- `src/components/accounting/FinancialReportsView.tsx`
- `src/components/accounting/RecordPaymentModal.tsx`
- `src/components/collaboration/HuddleModal.tsx`
- `src/components/collaboration/MessageComposer.tsx`
- `src/components/collaboration/SharedNotesView.tsx`
- `src/components/collaboration/ThreadDrawer.tsx`
- `src/components/collaboration/WorkspaceFilesView.tsx`
- `src/components/crm/CrmDashboardView.tsx`
- `src/components/crm/CustomerDetailDrawer.tsx`
- `src/components/crm/CustomersDirectoryView.tsx`
- `src/components/crm/DealsKanbanView.tsx`
- `src/components/crm/TasksManagerView.tsx`
- `src/components/erp/hr/CreateEmployeeModal.tsx`
- `src/components/ui/Badge.tsx`
- `src/components/ui/Modal.tsx`
- `src/components/views/AuditLogsView.tsx`
- `src/components/views/ChartOfAccountsView.tsx`
- `src/components/views/CollaborationView.tsx`
- `src/components/views/CrmView.tsx`
- `src/components/views/EtimsView.tsx`
- `src/components/views/ExecutiveBiView.tsx`
- `src/components/views/HrPayrollView.tsx`
- `src/components/views/InventoryView.tsx`
- `src/components/views/JournalEntriesView.tsx`
- `src/components/views/Phase8HardeningView.tsx`
- `src/components/views/ProcurementView.tsx`
- `src/components/views/RbacMatrixView.tsx`
- `src/components/views/WorkflowAutomationsView.tsx`
- `src/index.css`

## Non-conflicting additions
- `docs/qa-evidence/ai-studio-ui/AI_STUDIO_AVELINE_POLISH_REPORT.md`
- `docs/qa-evidence/ai-studio-ui/AI_STUDIO_BEFORE_AFTER_EVIDENCE.md`
- `docs/qa-evidence/ai-studio-ui/AI_STUDIO_RESPONSIVE_ACCEPTANCE_MATRIX.md`
- `docs/qa-evidence/ai-studio-ui/AI_STUDIO_RESPONSIVE_UI_AUDIT.md`
- `docs/qa-evidence/ai-studio-ui/AI_STUDIO_UI_IMPLEMENTATION_REPORT.md`
- `docs/qa-evidence/ai-studio-ui/AI_STUDIO_VISUAL_REDESIGN_REPORT.md`
- `public/assets/aistudio/INNOWIT_ONE_AI_STUDIO_RESPONSIVE_UI_PROMPT_57c5200d.md`
- `public/assets/aistudio/INNOWIT_ONE_VISUAL_REDESIGN_OVERRIDE_PROMPT_9f1171c5.md`
- `src/components/accounting/InvoicesView.tsx`
- `src/components/erp/hr/NewPayrollRunModal.tsx`
- `src/components/erp/inventory/StockTransferModal.tsx`
- `src/components/erp/procurement/CreatePurchaseOrderModal.tsx`
- `src/components/erp/procurement/CreateSalesOrderModal.tsx`
- `src/components/erp/procurement/CreateSupplierModal.tsx`
- `src/components/erp/procurement/GoodsReceiptModal.tsx`
- `src/components/etims/CreateCreditNoteModal.tsx`
- `src/components/shell/CommandPalette.tsx`
- `src/components/shell/RoleSwitcherModal.tsx`
- `src/components/tiers/BusinessAssistantView.tsx`
- `src/components/tiers/EnterpriseDashboardView.tsx`
- `src/components/tiers/GrowthDashboardView.tsx`
- `src/components/tiers/GrowthOrdersView.tsx`
- `src/components/tiers/StarterDashboardView.tsx`
- `src/components/tiers/StarterPosView.tsx`
- `src/components/tiers/StarterReportsView.tsx`
- `src/components/tiers/StarterSettingsView.tsx`
- `src/components/ui/Charts.tsx`
- `src/components/ui/KpiCard.tsx`
- `src/components/ui/PageHeader.tsx`
- `src/components/ui/SectionTabs.tsx`
- `src/components/ui/Surface.tsx`
- `src/components/views/ForbiddenNotice.tsx`
- `src/modules/tier/config.ts`

## Security and product boundaries
- Role-based module permission checks remain in place for tier routes and sidebar entries.
- Tier selection remains a local presentation/navigation preference, not a subscription entitlement or authorization boundary.
- The existing backend-connected application startup and module routes are retained.
- No production database, payment provider or live KRA eTIMS connection was accessed.
- No deployment or release was performed.

## Verification status
Git tree construction and source-level integration assertions are the only checks performed in this browser-connected environment. A local TypeScript check, production build, five acceptance gates, 19 assertions and authenticated visual regression screenshots have not been run here. The integration must not be treated as release-ready until those checks are completed.
