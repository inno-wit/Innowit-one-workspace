# INNOWIT ONE — MANDATORY VISUAL REDESIGN OVERRIDE
## Replace the legacy 2015-era interface with a cohesive, modern enterprise product

**Repository:** `inno-wit/Innowit-one-workspace`  
**Base commit:** `134a8d0ef8f4d37fcc4621e365f00526db3e39bc`  
**Work branch only:** `ai-studio/responsive-ui-maturity`  
**Existing development branch to preserve:** `work/innowit-one-build`  
**Visual reference supplied by the user:** `Aveline-Template.html`

---

## 1. This is a corrective implementation order — not another audit

The first AI Studio import/preview still presents the old Innowit One interface. It has not been transformed into the modern, cohesive product experience requested. The interface still feels dated, visually fragmented, and like separate screens assembled from unrelated components.

**Do not report that the UI is modernized merely because the repository was imported, the app builds, tokens exist, or a few isolated components were polished.**

Your task now is to make a substantial, visible, application-wide transformation in the actual Innowit One source code. The user must be able to see and navigate the redesigned application in the running preview. Do not stop after producing recommendations, wireframes, a design audit, a theme file, or a handful of sample screens.

The existing app must look and feel like one intentionally designed, premium enterprise business suite — not eight products with loosely shared styling.

## 2. Treat Aveline-Template.html as the visual quality reference

The user supplied `Aveline-Template.html`. Inspect it directly and use it as the primary visual benchmark for visual sophistication, composition, typography, information hierarchy, chart presentation, spacing, and responsive behavior.

It is a compiled, standalone Aveline finance application, not an Innowit source-code module. Therefore:

- Use it as a visual/design reference, not as code to transplant wholesale.
- Do not rename Innowit One to Aveline.
- Do not copy Aveline's personal-finance workflows, labels, data, branding, or business logic into Innowit One.
- Do not replace Innowit's established Alpine Frost / Slate Blue / Blood Orange brand identity.
- Translate the reference's visual principles into an enterprise ERP/CRM/accounting product appropriate to Innowit One.

### Visual qualities to extract and adapt

The reference demonstrates a more considered visual system than the current Innowit UI. Study and adapt:

- Strong, deliberate page composition rather than a stack of generic cards.
- Clear editorial hierarchy: concise page titles, restrained section kickers, meaningful subheads, and differentiated data typography.
- A polished interface typeface system; use the existing available fonts where practical and select a coherent modern sans-serif for interface text, with a restrained display treatment for high-level headings where appropriate.
- Purposeful negative space and consistent rhythm without wasting operational screen area.
- Sophisticated surfaces, fine borders, controlled radii, subtle tonal layering, and restrained accent use.
- Dashboard compositions that combine key metrics, meaningful visualizations, trend/context panels, and supporting records into a coherent analytical story.
- Charts with intentional layout, legible axes/labels, clean tooltips, useful legends, and clear comparison states.
- Strong alignment and visual grouping so related information reads as one workflow.
- Responsive composition that rearranges intelligently instead of merely shrinking.
- Refined hover, focus, selected, loading, empty, error, and transition states.

Do not copy the reference's exact palette. Preserve Innowit's 60/30/10 identity:
- 60% Alpine Frost: primary canvas and light surfaces.
- 30% Slate Blue: navigation, structure, and secondary surfaces.
- 10% Blood Orange: brand emphasis and important actions.

The result should feel current, premium, confident, calm, precise, and suitable for daily use by a serious multi-branch business.

## 3. Mandatory design transformation — eliminate the fragmented legacy feel

The present UI must not remain recognizable as the old interface with a new coat of paint.

### 3.1 Establish one product-wide design language

Create and apply a coherent design system across the entire application:

- One consistent application shell, navigation language, page grid, content width system, and spacing scale.
- Consistent typography roles for page titles, section titles, body text, labels, metadata, financial figures, and technical identifiers.
- Consistent button hierarchy and sizing.
- Consistent input, select, search, date-picker, filter, dropdown, tabs, tooltip, badge, alert, modal, drawer, table, and pagination treatments.
- Consistent card/surface hierarchy; stop nesting generic cards inside other generic cards without a clear reason.
- Consistent icon family, icon scale, stroke weight, alignment, and icon-to-label spacing.
- Consistent status colors and semantics across all modules.
- Consistent page-header pattern with title, concise context, primary action, and relevant secondary actions.
- Consistent responsive breakpoints and behavior.
- Consistent motion language, with reduced-motion support.

Build shared page-level patterns and shared components, then migrate actual screens to them. Do not simply add another layer of CSS while leaving conflicting legacy patterns in place.

### 3.2 Redesign the application shell

The shell must visually unify all modules:

- Premium, purposeful sidebar with clear hierarchy and active states.
- The eight module groups must remain in the established order.
- A clean top bar with branch context, global search, notifications, and user controls.
- Main content must have deliberate margins, consistent max-width behavior, and clear page rhythm.
- Sidebar, top bar, content and mobile navigation must feel like parts of the same product.
- Avoid the dated admin-template look: bulky borders, crowded navigation, repetitive boxes, tiny labels, arbitrary gradients, and inconsistent spacing.
- Preserve existing navigation routes and working interactions.

### 3.3 Redesign real screens, not just the shell

Apply the design system to all eight modules and their actual routes:

1. Collaboration
2. CRM & Sales
3. ERP Operations
4. Business Intelligence & Automations
5. Accounting & Finance
6. Tax Codes & VAT
7. Tax Compliance
8. System Governance & Audit

Every module must visibly inherit the new design language. Do not leave old screens untouched behind a polished dashboard or login page.

## 4. Dashboards and data visualization must be first-class

The current product must not feel like a collection of tables and statistic boxes. Use meaningful data visualization wherever the underlying business data and existing functionality support it.

Examples of appropriate visualization patterns:

- CRM: sales pipeline/funnel, deal-stage distribution, sales trend, conversion and activity summaries.
- ERP: stock levels and movement trends, inventory composition, procurement status, operational exceptions.
- BI: executive KPI trends, revenue/expense/profit trends, branch comparisons, performance breakdowns and drill-downs.
- Accounting: cash flow, income/expense trends, receivables/payables ageing, budget-versus-actual, reconciliation status.
- Tax: VAT/tax summaries and filing/compliance status where supported by actual data.
- Collaboration: useful activity and workload summaries where the product already has suitable data.

Requirements:

- Prefer clear, purposeful visualizations over decorative charts.
- Use the existing charting stack where possible; do not add a chart dependency without demonstrating that the current one is inadequate.
- Charts must be responsive and visually consistent.
- Include useful axes, units, legends, tooltips, date ranges and comparison context.
- Keep financial figures exact; never round or truncate important values for visual convenience.
- Do not fabricate real business results, invent successful transactions, or disguise missing data.
- If only fixture/sample data is available, label it clearly as sample/demo data.
- Empty and loading states must be designed, not represented as broken blank chart areas.
- A chart is not an acceptable substitute for a required table or record-level workflow. Keep the detailed operational data accessible.

## 5. Preserve Innowit's product identity and architecture

Inspect and build on the existing:
- `src/design-tokens.ts`
- `src/index.css`
- `src/components/ui/`
- Application shell and existing module views.

Preserve:
- React 19, TypeScript, Vite 8, Tailwind CSS 4, Express, Prisma, PostgreSQL, Tauri 2 and existing project conventions.
- Alpine Frost / Slate Blue / Blood Orange identity and 60/30/10 distribution.
- Existing eight-module navigation order and routes.
- Existing business workflows, API contracts, database schema, financial calculations, accounting posting, inventory, procurement, payroll, tax logic, authentication, authorization and RBAC.
- Existing Tauri lifecycle and integration boundaries.

Do not migrate to another framework or introduce Firebase, Supabase, Cloud Run, new backend services, or a new database architecture.

## 6. Strict functional, security and integration boundaries

This is a UI redesign authorization only.

Do not modify:
- Financial calculations or accounting posting logic.
- Invoice/payment records or payment integration.
- Inventory/stock movement, procurement approval, payroll, attendance or leave rules.
- Tax calculations or tax-code semantics.
- Authentication, authorization, RBAC or credential handling.
- Database schemas, Prisma migrations, API request/response contracts or backend behavior.
- Tauri process lifecycle or secrets management.
- KRA eTIMS endpoints, OSCU/VSCU behavior, payload serialization, transmission handlers, sandbox/production connections, or air-gap controls.

**KRA eTIMS remains the final separately authorized application integration.** Do not initiate it during this task.

### Environment safeguards

The previously supplied `.env` is historical local-development context only:
- PostgreSQL was configured at `localhost:5432`, database `innowit_one`.
- Backend/frontend ports were previously `3001` and `3002`.
- Previous JWT and encryption values were development placeholders and must not be reused.
- Do not connect AI Studio to the local database, production systems, or KRA.
- Do not expose environment variables or secrets in frontend code, browser bundles, screenshots, reports, or Git.
- Do not commit `.env` files.
- Do not add default administrator/demo credentials.
- Use existing safe preview fixtures if available; otherwise clearly show a designed empty/unavailable state. Do not fabricate live data.

If a visual issue reveals a functional defect, document it for OpenCode rather than changing protected business/backend behavior.

## 7. Responsive quality is part of the design, not a later patch

Verify the redesigned screens at:
- 1920 × 1080
- 1440 × 900
- 1366 × 768
- 1024 × 768
- 820 × 1180
- 768 × 1024
- 430 × 932
- 390 × 844
- 360 × 800
- 320 × 720

Include intermediate widths around breakpoints.

No page-level horizontal overflow, clipped actions, overlapping controls, inaccessible navigation, squeezed financial figures, unreadable chart labels, or dialogs extending outside the viewport.

Tables may use intentional contained horizontal scrolling or an appropriate mobile record layout. Preserve essential columns, row actions and information. Ensure touch targets, keyboard access, focus visibility, and reduced-motion behavior.

## 8. Work in actual implementation stages — do not stop at analysis

1. Run the current app and capture baseline screenshots of representative routes.
2. Inspect the Aveline reference and document the design principles being translated.
3. Audit the existing shell, design tokens, shared components, and all module views.
4. Define the product-wide design system and page composition rules.
5. Implement the redesigned shell and shared primitives.
6. Migrate the actual screens across all eight modules to the new visual language.
7. Redesign dashboards and data visualizations where supported by existing data.
8. Redesign tables, forms, dialogs, drawers, filters, empty/loading/error states.
9. Verify all relevant routes and interactions at the required viewports.
10. Fix demonstrated defects and capture genuine final screenshots.
11. Run the existing build and regression gates without weakening tests.
12. Deliver a clear handback to OpenCode.

Work in coherent end-to-end slices, but do not declare the task complete until the entire navigation surface has been addressed. If time or tool limits prevent full completion, state exactly what has and has not been implemented; do not imply that untouched screens are modernized.

## 9. Visual acceptance — objective proof required

A successful build is not proof of visual modernization.

For each module, provide:
- Before and after screenshots from the actual running app.
- Route and viewport dimensions.
- Confirmation that the authenticated application view rendered (not a sign-in screen).
- What changed in layout, typography, hierarchy, surfaces, components and visualizations.
- Any remaining old/legacy screen or defect.

At minimum, inspect:
- Application shell and navigation.
- One meaningful dashboard/overview in each module where one exists.
- Core record/table workflow in each module.
- Representative create/edit form and modal/drawer workflows.
- BI charts and financial visualizations.
- Mobile and tablet rendering.

Use genuine screenshots and record SHA-256 hashes. Do not claim a route passed if it was not actually opened and visually inspected.

### Completion test

The redesign is not accepted if:
- Only the sidebar, top bar, login screen or one dashboard changed.
- Existing module screens still look like the old UI.
- Each module has its own unrelated spacing, typography, buttons or card styles.
- The result is still mostly generic bordered cards and tables without clear page composition.
- Charts are absent from screens that already have supported analytical data.
- The new theme exists only in tokens/CSS but has not been applied to actual screens.
- The app looks modern at desktop but breaks at tablet/mobile.
- Screenshots are unauthenticated or show the sign-in page instead of the requested route.

## 10. Git governance

- Work only on `ai-studio/responsive-ui-maturity`.
- Preserve base commit `134a8d0ef8f4d37fcc4621e365f00526db3e39bc`.
- Do not push to `main`, `work/innowit-one-build`, or `Thee-keem/Innowit-one-workspace`.
- Do not force-push, rewrite history, discard inherited changes, or merge into the development branch.
- Do not modify `INNOWIT_ONE_MASTER_PROJECT_STATUS.md`.
- Do not deploy, publish, or release.
- Return the completed feature branch and evidence to OpenCode for independent review and integration.

## 11. Required deliverables

Write under `docs/qa-evidence/ai-studio-ui/`:

1. `AI_STUDIO_VISUAL_REDESIGN_REPORT.md`
2. `AI_STUDIO_RESPONSIVE_ACCEPTANCE_MATRIX.md`
3. `AI_STUDIO_BEFORE_AFTER_EVIDENCE.md`
4. `screenshots/` — genuine before/after screenshots, organized by module and viewport.

The report must state:
- Design principles extracted from Aveline and how they were adapted to Innowit.
- Exact files changed.
- Shared design-system and shell changes.
- Actual implementation completed in each of the eight modules.
- Dashboard/chart improvements and data provenance.
- Route-by-route and viewport-by-viewport results.
- Build/test results.
- Known limitations and untouched areas.
- Branch name and exact commit SHA.

## 12. Final instruction

**Do not give the user another explanation of what a modern UI could look like. Implement it in the imported Innowit One application.**

The required outcome is a visibly transformed, cohesive, premium, modern enterprise suite inspired by the supplied Aveline reference's level of design quality, while remaining unmistakably Innowit One and preserving its established brand, workflows, architecture, data integrity, security boundaries, and integration sequence.

Return to OpenCode for independent review. Do not claim completion without the visual evidence above.
