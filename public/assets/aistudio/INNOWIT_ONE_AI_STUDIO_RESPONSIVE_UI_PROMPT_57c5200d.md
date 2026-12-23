# INNOWIT ONE BUSINESS SUITE
# Comprehensive Responsive UI Maturity & Enterprise Visual Modernization

## 1. Your role and mission

You are acting as a senior enterprise product designer, responsive UI architect, React engineer and visual quality assurance specialist.

Your assignment is to finish and polish the existing Innowit One Business Suite UI.

This is an existing, substantial business application. You must understand its architecture, inspect its components and improve its actual implementation.

**You are not authorized to recreate the application, replace its business logic, or build a separate demonstration ERP.**

Your mission is to establish a consistent, professional and fully responsive user experience across the eight existing modules.

## 2. Repository and technical architecture

Repository: `inno-wit/Innowit-one-workspace`

Base commit: `134a8d0ef8f4d37fcc4621e365f00526db3e39bc`

Working branch: `ai-studio/responsive-ui-maturity`

Existing development branch to preserve:
`work/innowit-one-build`

Technology stack:

- React 19.
- TypeScript.
- Vite 8.
- Tailwind CSS 4.
- Express backend.
- Prisma ORM.
- PostgreSQL.
- Tauri desktop integration.
- Lucide React icons.

Preserve the installed architecture, dependencies and existing application conventions.

Do not migrate the application to Next.js, Firebase, Supabase or another framework.

Do not introduce new backend services or a new database architecture.

Do not add Gemini API functionality to the business application merely because you are working inside Google AI Studio.

## 3. Existing visual identity — mandatory preservation

The established design identity is:

**Alpine Frost / Slate Blue / Blood Orange**

The design distribution is approximately:

- 60% Alpine Frost — primary backgrounds and surfaces.
- 30% Slate Blue — navigation, structural elements and secondary surfaces.
- 10% Blood Orange — brand accents and important actions.

Inspect and build upon:

- `src/design-tokens.ts`
- `src/index.css`
- `src/components/ui/`

Use the existing color, typography, spacing, border, semantic and component conventions.

Do not introduce an entirely new visual identity.

### Desired design qualities

The final interface should feel:

- Premium and professional.
- Enterprise-grade.
- Modern and uncluttered.
- Financially precise.
- Visually consistent.
- Easy to navigate.
- Comfortable during extended business use.

Avoid excessive decorative gradients, oversized headings, unnecessary animations, excessive card nesting and decorative components that compromise information density.

Maintain appropriate visual hierarchy.

Use consistent spacing, typography, alignment, borders, radii, icon sizes and interactive states.

Gradually eliminate unnecessary duplicated styling where this can be done safely through existing reusable tokens and components.

## 4. Scope — all eight modules

Modernize the actual existing application.

### Module 1 — Collaboration

Inspect and improve:

- Channels and messaging.
- Message lists.
- Message composer.
- Thread drawer.
- Shared notes.
- Workspace files and vault.
- Collaboration tabs.
- Huddle interface presentation.

Ensure chat and collaboration layouts are usable on narrow screens.

On mobile, the message list, composer, channel navigation and thread details must not compete for insufficient width.

**Restriction:** Huddles infrastructure remains separately blocked. Do not fabricate live calls, signaling or media functionality.

### Module 2 — CRM & Sales

Inspect and improve:

- CRM dashboard.
- KPI cards.
- Customer directory.
- Customer detail drawers.
- Deal pipeline.
- Kanban columns and deal cards.
- Tasks and activities.
- Customer/deal creation forms.

Ensure financial KPI figures remain readable.

On mobile, adapt the deal pipeline using an appropriate compact or horizontally navigable arrangement. Never silently remove stages or deal information.

Maintain useful desktop density while ensuring tablet and mobile usability.

### Module 3 — ERP Operations

Inspect and improve:

- Inventory.
- Warehouse views.
- Stock movements.
- Stock adjustment and transfer dialogs.
- Fixed assets.
- Procurement.
- Purchase orders.
- Goods receipt notes.
- Sales fulfillment.
- Sales returns.
- HR and payroll.
- Attendance.
- Leave management.

Tables, forms and operational workflows must remain usable at smaller sizes.

Maintain clear separation between records, actions, approval status and financial values.

### Module 4 — Business Intelligence & Automations

Inspect and improve:

- Executive BI dashboards.
- KPI cards.
- Financial visualizations.
- Charts.
- Reporting tables.
- Workflow automation screens.
- Automation forms and configuration panels.

Charts must adapt to their containers.

Legends, labels, tooltips and data points must remain readable.

Avoid chart overflow, clipped legends and illegible labels.

Do not change financial data calculations or scheduler behavior.

### Module 5 — Accounting & Finance

Inspect and improve:

- Chart of Accounts.
- Journal Entries.
- Invoices.
- Supplier Bills.
- Fiscal Periods.
- FX Rates.
- Budgets.
- Bank Reconciliation.
- Financial Reports.
- Accounting ledgers and detail drawers.

Financial interfaces require especially careful attention to precision and information hierarchy.

Never truncate, round or conceal important financial values to accommodate a layout.

Maintain clear monetary alignment and currency readability.

### Module 6 — Tax Codes & VAT

Inspect and improve:

- Tax Codes.
- VAT summary cards.
- Tax-code creation forms.
- Tax-code tables.
- Validation states.
- Empty and loading states.

Preserve all existing backend contracts and KRA tax-code semantics.

### Module 7 — Tax Compliance

Inspect and improve the existing eTIMS presentation:

- Configuration.
- Submission queue.
- Fiscal Control Record inspector.
- Credit Notes.
- Three-way reconciliation.
- Status indicators.
- Sandbox and production presentation.
- Tables and dialogs.

**Strict integration restriction:**

KRA eTIMS must remain the final application integration in the overall development sequence.

This assignment authorizes visual improvements only.

Do not:

- Connect to KRA services.
- Change KRA API endpoints.
- Initiate sandbox or production integrations.
- Alter OSCU/VSCU business logic.
- Change payload serialization.
- Change transmission handlers.
- Remove existing air-gap controls.
- Bypass production approval gates.
- Create simulated successful tax transmissions.

Preserve existing security and authorization behavior exactly.

### Module 8 — System Governance & Audit

Inspect and improve:

- System Audit Trail.
- RBAC Matrix.
- Role-switching interface.
- System hardening.
- Security status presentation.
- Audit filters and records.
- Dialogs and drawers.

Ensure matrix tables and administrative interfaces remain usable on tablets and mobile devices without concealing essential permissions or audit information.

## 5. Responsive-first implementation

This is the central requirement.

The application must not merely shrink desktop layouts.

It must respond intelligently to the available screen width.

### Required reference viewports

| Device category | Viewport |
|---|---|
| Large desktop | 1920 × 1080 |
| Desktop | 1440 × 900 |
| Laptop | 1366 × 768 |
| Tablet landscape | 1024 × 768 |
| Intermediate tablet | 820 × 1180 |
| Tablet portrait | 768 × 1024 |
| Large mobile | 430 × 932 |
| Standard mobile | 390 × 844 |
| Small mobile | 360 × 800 |
| Minimum-width check | 320 × 720 |

Also test intermediate widths around every breakpoint.

### Application shell

Improve:

- Sidebar behavior.
- Mobile navigation drawer.
- TopBar.
- Branch selector.
- Search/command palette.
- Notifications.
- User profile and sign-out.
- Main content viewport.

Preserve the existing eight-section sidebar order:

1. Collaboration.
2. CRM & Sales.
3. ERP Operations.
4. Business Intelligence & Automations.
5. Accounting & Finance.
6. Tax Codes & VAT.
7. Tax Compliance.
8. System Governance & Audit.

### Layout requirements

At every applicable screen size:

- No unintended horizontal page overflow.
- No clipped buttons.
- No overlapping controls.
- No overlapping icons and text.
- No squeezed financial cards.
- No inaccessible navigation.
- No inaccessible dialog actions.
- No hidden table actions.
- No unreadable charts.
- No fixed-width content forcing a page beyond its viewport.
- Appropriate vertical and horizontal scrolling.
- Appropriate touch-target sizing.
- Keyboard-accessible controls.
- Visible focus states.
- Reduced-motion support.

Use responsive transformations that respect the purpose of each module.

## 6. Shared component architecture

Build upon the existing 20 components in `src/components/ui/`.

Review their behavior and usage across the application.

Priority components include:

- Button.
- Badge.
- Card.
- Table.
- Tabs.
- Modal.
- Tooltip.
- Alert.
- Skeleton.
- EmptyState.
- KPICard.
- Dropdown.
- Breadcrumb.
- Avatar.
- Progress.
- Input.
- Select.
- Chart.

Improve reusable components first where a shared defect affects multiple modules.

Avoid duplicating component implementations across individual module views.

Where useful, establish shared responsive page headers, section headers, filter toolbars and content containers.

Do not centralize styles through a disruptive rewrite of the existing Tailwind v4 architecture.

## 7. Tables, forms, dialogs and drawers

These are critical across the application.

### Tables

- Support narrow screens.
- Use controlled horizontal scrolling where appropriate.
- Keep headers and column relationships understandable.
- Preserve row actions.
- Maintain financial column alignment.
- Avoid forcing the entire application to scroll horizontally.
- Ensure users can access essential information and actions.

### Forms

- Use responsive grids.
- Adapt multi-column layouts to one column where necessary.
- Keep labels, validation messages and controls readable.
- Avoid clipped selects and date controls.
- Keep action buttons accessible.

### Dialogs and drawers

- Respect viewport height and width.
- Support internal scrolling.
- Keep primary actions visible.
- Prevent dialogs from extending beyond mobile screens.
- Preserve keyboard navigation and accessible dismissal.

## 8. Visual consistency and interaction polish

Ensure consistency in:

- Page headers.
- Subheadings.
- Content width.
- Section spacing.
- Card hierarchy.
- Tables.
- Filters.
- Buttons.
- Status badges.
- Empty states.
- Loading states.
- Error states.
- Confirmation dialogs.

Transitions must be purposeful and lightweight.

Respect `prefers-reduced-motion`.

Do not animate important financial data in ways that reduce readability.

Do not introduce unnecessary visual complexity.

## 9. Existing business logic and security preservation

This is mandatory.

You are improving presentation and responsive behavior, not changing business semantics.

Do not modify:

- Financial calculations.
- Accounting posting logic.
- Invoice/payment records.
- ERP inventory logic.
- Stock movements.
- Procurement approval logic.
- Payroll calculations.
- Attendance rules.
- Leave balances.
- Tax calculations.
- Authentication.
- Authorization and RBAC.
- Database schemas.
- Prisma migrations.
- API request/response contracts.
- Existing integration logic.
- Tauri process lifecycle.
- Secrets management.
- eTIMS air-gap protections.

Do not expose credentials or introduce environment secrets.

Do not connect the preview environment to production systems.

If a visual issue reveals an underlying functional defect, record it for OpenCode instead of silently modifying backend behavior.

## 10. Preview and development environment

First determine whether the imported project can run in the available AI Studio browser preview without modifying the established architecture.

The desktop application uses Tauri and local PostgreSQL infrastructure. The AI Studio web preview must not be mistaken for a complete installed-desktop runtime.

Use an isolated browser/UI preview.

Where local backend functionality is unavailable:

- Use existing safe fixture/demo support where available.
- If a preview-only adapter is necessary, isolate it behind a development-only mechanism.
- Never replace the real API implementation.
- Never send test credentials or database access tokens into generated frontend code.
- Never embed default administrator credentials in new UI code.
- Clearly document functionality that could not be verified.

Do not create a Cloud Run deployment or provision Firebase for this task.

## 11. Testing and acceptance

Perform a systematic responsive audit across the complete existing navigation surface, not just a selection of dashboards.

Include all eight modules and relevant subpages, tabs, dialogs, drawers and interactions.

The existing responsive audit artifact has 60 locator-timeout errors. Investigate the test methodology instead of treating those errors as proof of visual defects or as successful tests.

Use authenticated test sessions in an authorized non-production environment wherever supported.

Capture genuine screenshots for each applicable route and viewport.

Record:

- Screenshot filename.
- Route.
- Viewport dimensions.
- Authentication state.
- SHA-256 hash.
- Visual result.
- Any remaining defect.

Verify all applicable existing build and regression tests without weakening assertions.

Do not claim a screen passed if it was not actually rendered and inspected.

## 12. Implementation sequence

Work in bounded stages:

1. Audit the inherited UI architecture.
2. Inspect the design tokens and common components.
3. Improve the shared application shell and navigation.
4. Improve reusable components.
5. Modernize and responsively polish Modules 1–8.
6. Verify tables, forms, charts, drawers and dialogs.
7. Perform viewport-by-viewport browser verification.
8. Fix demonstrated visual defects.
9. Re-run regression and build gates.
10. Capture final evidence and provide formal handback.

Prefer fixing shared issues once rather than patching individual views repeatedly.

## 13. Git and governance restrictions

Work only on:

`ai-studio/responsive-ui-maturity`

Preserve base commit:

`134a8d0ef8f4d37fcc4621e365f00526db3e39bc`

Do not push to:

- `main`
- `work/innowit-one-build`
- `Thee-keem/Innowit-one-workspace`

Do not force-push, rewrite history, overwrite existing source or discard inherited changes.

Do not merge your work into the development branch.

Do not modify the canonical master project status document. OpenCode retains integration and final reconciliation responsibility.

Do not deploy, publish or release the application.

## 14. Required deliverables

Create:

`docs/qa-evidence/ai-studio-ui/AI_STUDIO_RESPONSIVE_UI_AUDIT.md`

`docs/qa-evidence/ai-studio-ui/AI_STUDIO_UI_IMPLEMENTATION_REPORT.md`

`docs/qa-evidence/ai-studio-ui/AI_STUDIO_RESPONSIVE_ACCEPTANCE_MATRIX.md`

Capture supporting screenshots under:

`docs/qa-evidence/ai-studio-ui/screenshots/`

Reports must include:

- Initial architecture findings.
- Exact files changed.
- Design-system improvements.
- Eight-module implementation summary.
- Responsive results for each route and viewport.
- Before/after screenshots.
- Build and test results.
- Any functional limitations.
- Outstanding defects.
- Git branch and commit information.

## 15. Final handback

At completion, provide:

1. Summary of all UI improvements.
2. Eight-module visual acceptance matrix.
3. Responsive acceptance matrix.
4. Screenshot evidence.
5. Exact files modified.
6. Regression and build results.
7. Remaining defects.
8. Feature branch and commit SHA.
9. Confirmation that existing business functionality and integration boundaries were preserved.

Return the work to OpenCode for independent review and integration.

**Final objective:** Deliver an enterprise-quality Innowit One Business Suite UI that works elegantly across desktop, laptop, tablet and mobile, while preserving the existing application architecture and establishing a reusable foundation for future native mobile application development.

---

## 16. Existing development environment configuration (context only)

The project previously used the following local-development configuration. Treat it as historical reference for understanding the existing runtime; do not assume it is present, current, safe, or suitable for the AI Studio preview.

| Setting | Previous development value / purpose |
|---|---|
| `DATABASE_URL` | Local PostgreSQL at `localhost:5432`, database `innowit_one`, schema `public` |
| `NODE_ENV` | `development` |
| `PORT` | `3001` |
| `HOST` | `localhost` |
| `FRONTEND_URL` | `http://localhost:3002` |
| `JWT_SECRET` | Previously set to a weak development placeholder; do not reuse |
| `JWT_EXPIRES_IN` | `15m` |
| `REFRESH_TOKEN_EXPIRES_IN` | `7d` |
| `ENCRYPTION_KEY` | Previously set to a development placeholder; do not reuse |
| `ETIMS_SANDBOX_URL` | `https://etims-sandbox.kra.go.ke` |
| `ETIMS_PRODUCTION_URL` | `https://etims.kra.go.ke` |
| `RATE_LIMIT_WINDOW_MS` | `900000` |
| `RATE_LIMIT_MAX_REQUESTS` | `100` |
| `LOG_LEVEL` | `debug` |

### Environment and secret-handling rules

1. The values above are context, not authorization to connect to any database or external service.
2. Do not connect to, inspect, modify, migrate, seed, or write to any production database. Do not connect the AI Studio preview to the local database or any external database.
3. Do not copy `.env` values into frontend source, browser bundles, screenshots, reports, prompts, Git commits, or public artifacts.
4. Never reuse the previous development `JWT_SECRET` or `ENCRYPTION_KEY`. If either value has ever been used beyond an isolated local test environment, treat it as compromised and arrange rotation through the authorized project owner. Do not rotate or modify secrets as part of this UI assignment.
5. Do not expose or reproduce default administrator/demo credentials. Do not add credentials to preview adapters or fixtures.
6. Keep environment-specific configuration on the server side. If the AI Studio preview cannot run the backend safely, use only existing safe fixture/demo support or document the limitation. Do not invent replacement infrastructure.
7. Do not contact either KRA endpoint, test eTIMS connectivity, change endpoint configuration, or initiate sandbox/production transactions. eTIMS remains the final separately authorized application integration.
8. Preserve existing environment-variable names and application configuration conventions. Do not rewrite `.env`, `.env.example`, secrets management, authentication, encryption, or backend configuration for visual convenience.
9. Do not commit any `.env` file or secret-bearing configuration. Confirm that environment files remain excluded from version control.
10. The local frontend/backend ports are historical reference only. Detect the actual available preview configuration rather than assuming these ports are available or changing project configuration to force them.

This appendix supplements the original UI scope. It does not expand the assignment into backend, database, authentication, secrets-management, or integration work.
