# Installation

## Sandboxed Core

Sandboxed Core 0.1.4 and 0.1.5 support EmDash 1.5.x, 1.6.x and 1.7.x, plus 1.3.x starting at 1.3.1. Enable the official sandbox, open Registry, find **QuixForms** by **@emquix.com**, review permissions and install a compatible release.

Open **QuixForms** in the sidebar to create, edit and publish forms. The optional native Advanced editor and its installer target EmDash 1.3.1.

## Public forms require a renderer

With the matching 0.1.5 source checkout, install the Astro companion and React integration on the server-rendered site. Import `formPages` from `@emquix/quixforms-astro/pages` and add `formPages({ pluginId: "YOUR_INSTALLED_PLUGIN_ID" })` to the existing Astro integrations. Rebuild once. Sites already serving `/forms/[id]` can use that route.

Open **Embed & setup** for the form, publish it, then copy the link to share or paste the iframe into a page that accepts HTML. Existing links and embeds pick up subsequent publications on the same URL.

For direct placement inside an Astro page, import the component:

```astro
---
import Form from '@emquix/quixforms-astro/Form.astro';
---
<Form id="YOUR_PUBLISHED_FORM_ID" pluginId="YOUR_INSTALLED_PLUGIN_ID" />
```

Download the [matching 0.1.5 source](https://github.com/emquix-com/QuixForms/tree/v0.1.5) and follow the [Astro companion setup](https://github.com/emquix-com/QuixForms/blob/v0.1.5/packages/astro/README.md) to build and install its local tarballs.

Copy both IDs from Core's **Embed & setup**. Registry installs receive a generated plugin ID, different from the slug. Renderer 0.1.1 supports `pluginId`; config-managed installs default to `quixforms`.

## Email and CAPTCHA

Notifications use your site's configured EmDash email transport. Add an enabled notification with a fixed recipient, subject and optional plain-text message body. A stored entry does not guarantee email delivery; verify your provider before launch.

Turnstile is optional. Without both keys, forms accept submissions without CAPTCHA. With both keys configured, successful verification is required. Server validation and rate limits remain active in both modes. reCAPTCHA is not included.

Before sharing a form, test the public page, stored entry, email delivery and export on the intended deployment. Back up your database and retain the previous deployment before upgrading.
