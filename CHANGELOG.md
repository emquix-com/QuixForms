# Changelog

## 0.1.5 — sandboxed notification delivery candidate

New entries record email attempts per notification. Open **Email history** in
the inbox to review recipients, subjects, timestamps and outcomes. An admin can
retry a failed notification using its submission-time snapshot. If the provider
returned an error, verify the failure in its log before retrying. An interrupted
attempt stays unconfirmed. Older entries retain their original summary.

## 0.1.4 — EmDash 1.5.x through 1.7.x registry candidate

Sandboxed Core adds support for EmDash 1.5.x, 1.6.x and 1.7.x alongside the existing 1.3.x range starting at 1.3.1. Core passed the typecheck and Worker Loader integration suite on EmDash 1.5.0, 1.6.0 and 1.7.0.

## 0.1.3 — registry screenshot gallery

Added real screenshots of the sandboxed form builder and submissions inbox using synthetic data on a disposable registry-installed EmDash site. No runtime, permission or host compatibility changes.

Uploaded and verified; public listing approval is blocked by a registry assessment error (`required-coverage-unavailable`). See the release report and operator handoff. Version 0.1.2 remains the approved listing.

## 0.1.2 — registry artwork, published 2026-11-21

Added the EmQuix Forms family icon and a wide QuixForms banner as declared release artifacts. No runtime behavior, permission or host compatibility changes. Renderer remains 0.1.1; other native companions remain 0.1.0.

## 0.1.1 — sandboxed registry release, 2026-11-20

The first clean registry installation revealed EmDash assigns an installation ID rather than the local `quixforms` ID. The Astro renderer accepts `pluginId` for definition and submission requests, and Core's embed instructions provide the actual ID. Added browser regression coverage and verified a real registry-backed public submission, inbox, CSV export and restart persistence. The signed update retained the form and entry. Core and renderer are 0.1.1; other native companions remain 0.1.0.

## 0.1.0 — sandboxed registry release, 2026-11-20

Published sandboxed Core as `@emquix.com/quixforms`; profile and release passed registry assessment. The public PDS archive's SHA-256 and byte count were verified. Native companions remain free, separately source-installed packages. See the release report for verification and deployment scope.

### 2026-11-20 release preparation

Transferred public source to `emquix-com/QuixForms`. Prepared the sandboxed registry release under the verified `@emquix.com` publisher with full listing documentation. Core and Advanced remain free and MIT licensed. Added the focused sandboxed builder, Advanced workspace, optional CAPTCHA, embedded contact example, notification message templates and a Zod Mini runtime below the registry size limit. The local release gate passes 110 tests and official bundle validation; registry publication and clean registry installation remain pending.

Initial shared schema and validation engine, nested conditions, revision-protected sandbox storage, paginated Block Kit editing, native React builder, shared Astro renderer, restricted submission and CSV APIs, Turnstile verification and configured EmDash email transport integration. Release acceptance is incomplete.

### Continued development

Added Core/React submissions inboxes, entry notes and moderation, snapshot-preserving CSV/JSON exports, rate limiting, payload-bound submission retries, isolated CAPTCHA widgets, shared template library, autosave concurrency protection, hidden section/page handling, byte-bounded revision history, and Chromium workflow tests. Synced the private GitHub repository.

### Manual acceptance candidate

Added independent package exports, checksum-verified local artifacts, a TypeScript-AST installer with backups/dry-run/build rollback/removal, a clean Node example, nested Core logic and conditional-required editing, native conditional-required controls, notification/appearance settings, saved revision restore, permanent entry erasure, native overview pagination and manual acceptance instructions. Executed real passkey-authenticated Core → React → Core editing on a Node production build with the official workerd sandbox runner. Registry bundle validation passes; publication remains unapproved.

### 2026-10-25 acceptance hardening

Added conditional notification editors in both interfaces, whole-form draft duplication, complete React CSV/JSON exports with bounded memory, paginated Core JSON exports, readable rule operators and automated WCAG checks. Fixed Block Kit input-state reuse across screens using contextual form identities and saved-configuration fingerprints. Real installed Core → React notification editing now passes; host transport capture verifies conditional routing, and failure tests verify accepted entries survive email errors without duplicate resend.
