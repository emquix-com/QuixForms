# Changelog

## 0.1.5 — working drafts, embedding and email history

- Inspect individual notifications and manually retry a failed email from the sandboxed inbox. Each retry uses the original recipient, subject and submitted answers.
- Save and restore working drafts while the last published form continues accepting submissions. Choose **Publish changes** to update the visitor form.
- Copy a form link, HTML iframe or Astro component from **Embed & setup**. The companion can serve all published forms from a single route.

## 0.1.4 — sandboxed Core on EmDash 1.5.x through 1.7.x

- Added EmDash 1.5.x, 1.6.x and 1.7.x to the registry install and update range. Existing EmDash 1.3.x sites from 1.3.1 remain eligible.

## 0.1.3 — screenshot gallery

- Added real screenshots of the sandboxed builder and submissions inbox.
- Demonstration submissions use synthetic data; no runtime or permission changes.

## 0.1.2 — registry artwork

- Added the EmQuix Forms family icon and a wide featured banner.
- Branding only: form behavior, permissions and host compatibility are unchanged.

## 0.1.1 — registry renderer connection

- Embed instructions use EmDash's actual installed plugin ID.
- Renderer 0.1.1 accepts that ID for both definition and submission requests.
- Verified the generated-ID journey after a fresh signed registry installation.

## 0.1.0 — first sandboxed release

- Sandboxed form storage, native Block Kit builder and submission inbox.
- Shared templates, 15 field types and nested conditional logic.
- Revision-checked edits, draft duplication, publication and revision restoration.
- Conditional notifications with customizable plain-text message bodies.
- Optional Turnstile, bounded requests, rate limits and payload-bound retries.
- Entry notes, moderation, revision-checked erasure and CSV/JSON exports.
- Separate free Astro renderer and Advanced editor in the public source repository.
- Runtime reduced below EmDash's publishing file-size limit using the lightweight validation build.

See the repository's release report for executed test evidence and deployment limitations.
