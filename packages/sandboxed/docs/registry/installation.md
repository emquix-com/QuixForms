# Installation

## Sandboxed Core

On EmDash 1.3.x (from 1.3.1), 1.5.x, 1.6.x or 1.7.x, enable the official sandbox. In Registry, find **QuixForms** by **@emquix.com**, review permissions and install.

Open **QuixForms** in the sidebar to create, edit and publish forms. The optional native Advanced editor and its installer target EmDash 1.3.1.

## Public forms require a renderer

Build the renderer from the [0.1.5 source](https://github.com/emquix-com/QuixForms/tree/v0.1.5) using the [companion setup guide](https://github.com/emquix-com/QuixForms/blob/v0.1.5/packages/astro/README.md). On your server-rendered Astro site with React, import `formPages` from `@emquix/quixforms-astro/pages`, add `formPages({ pluginId })` to integrations and rebuild once. Sites already serving `/forms/[id]` can use that route.

Open **Embed & setup** for the form, publish it, then copy the link to share or paste the iframe into a page that accepts HTML. Existing links and embeds pick up subsequent publications on the same URL.

For direct placement inside an Astro page, import the component:

```astro
---
import Form from '@emquix/quixforms-astro/Form.astro';
---
<Form id="YOUR_PUBLISHED_FORM_ID" pluginId="YOUR_INSTALLED_PLUGIN_ID" />
```

Copy both IDs from **Embed & setup**. Registry installs use a generated plugin ID. Config-managed installs default to `quixforms`.

## Email and CAPTCHA

Enable a notification with a fixed recipient and configure your site's EmDash email transport. Verify delivery through your provider.

Turnstile verification is required when both keys are set. Before launch, submit through the public page and check the stored entry, email and export.
