import type { SandboxedPlugin, PluginContext } from "emdash/plugin";
import type { StorageCollection } from "emdash";
import * as z from "@emquix/quixforms-engine/schema";
// EmDash's MCP metadata contract requires classic Zod. The official compiler
// strips this metadata (and its unused import) from the sandbox runtime.
import { z as metadata } from "zod";
import {
  parseForm,
  template,
  validate,
  exportCsv,
  idSchema,
  type Form,
} from "@emquix/quixforms-engine";
import { eraseEntry } from "./entries";
import { admin } from "./ui";
import { aggregate, attemptDelivery, planDeliveries, retryDelivery } from "./deliveries";
import { digest, allowSubmission } from "./abuse";
import type { Entry } from "./entries";
import { listEntries, readEntry, updateEntry, entriesCsv } from "./entries";
export type RecordForm = {
  current: Form;
  history: Form[];
  /** Private edits to a live form. Older Core versions only serve current. */
  draft?: Form;
};
function publishedForm(record: RecordForm | null) {
  return record?.current.status === "published" ? record.current : null;
}
function editorView({ current, draft, history }: RecordForm) {
  return { current: draft ?? current, live: draft ? current : undefined, history };
}
async function captchaSettings(ctx: PluginContext) {
  const [site, secret] = await Promise.all([
    ctx.settings.get<string>("turnstileSiteKey"),
    ctx.settings.get<string>("turnstileSecret"),
  ]);
  return typeof site === "string" &&
    site.trim() &&
    typeof secret === "string" &&
    secret.trim()
    ? { siteKey: site.trim(), secret: secret.trim() }
    : null;
}
const forms = (ctx: PluginContext) =>
  ctx.storage.forms as StorageCollection<RecordForm>;
export async function readForm(ctx: PluginContext, id: string) {
  const row = await forms(ctx).getVersioned(id);
  return row && { ...row, value: editorView(row.value) };
}
export async function listForms(ctx: PluginContext, limit: number, cursor?: string) {
  const page = await forms(ctx).query({limit, cursor});
  return { ...page, items: page.items.map(row => ({...row, data: editorView(row.data)})) };
}
export async function save(ctx: PluginContext, input: unknown) {
  const p = z
    .strictObject({
      form: z.unknown(),
      revision: z.nullable(z.string().check(z.maxLength(128))),
      action: z.optional(z.enum(["draft", "publish", "unpublish"])),
    })
    .parse(input);
  const form = parseForm(p.form);
  const old = await forms(ctx).getVersioned(form.id);
  if ((old?.revision ?? null) !== p.revision)
    return { ok: false as const, error: "CONFLICT" };
  if (old && (old.value.current.schemaVersion !== 1 ||
      (old.value.draft && old.value.draft.schemaVersion !== 1) ||
      old.value.history.some(snapshot => snapshot.schemaVersion !== 1)))
    return { ok: false as const, error: "UNSUPPORTED_VERSION" };
  const live = publishedForm(old?.value ?? null);
  // Older clients signal first publication or withdrawal by changing status.
  const action = p.action ?? (form.status === "published" && !live ? "publish"
    : form.status === "draft" && live ? "unpublish" : "draft");
  form.status = action === "publish" || (action === "draft" && live) ? "published" : "draft";
  const history = [
    ...(old?.value.history ?? []),
    ...(old ? [old.value.draft ?? old.value.current] : []),
  ].slice(-10);
  const record: RecordForm = { current: form, history };
  if (action === "draft" && live && JSON.stringify(form) !== JSON.stringify(live)) {
    record.current = live;
    record.draft = form;
  }
  // Host conditional writes cap the complete document at 1 MiB, including history.
  while (
    history.length &&
    new TextEncoder().encode(JSON.stringify(record))
      .byteLength >
      900 * 1024
  )
    history.shift();
  const result = await forms(ctx).compareAndSet(form.id, p.revision, record);
  return result.applied
    ? { ok: true as const, revision: result.revision, unpublishedChanges: !!record.draft }
    : { ok: false as const, error: "CONFLICT" };
}
export async function duplicateForm(ctx: PluginContext, input: unknown) {
  const q = z
    .strictObject({
      id: idSchema,
      revision: z.string().check(z.minLength(1)).check(z.maxLength(128)),
    })
    .parse(input);
  const row = await readForm(ctx, q.id);
  if (!row || row.revision !== q.revision)
    return { ok: false as const, error: "CONFLICT" };
  const form = {
    ...structuredClone(row.value.current),
    id: "f_" + crypto.randomUUID().replaceAll("-", ""),
    title: row.value.current.title.slice(0, 190) + " (copy)",
    status: "draft" as const,
  };
  const result = await save(ctx, { form, revision: null });
  return result.ok ? { ...result, id: form.id } : result;
}
const formId = z.object({ id: idSchema });
const listInput = z.object({
  id: idSchema,
  cursor: z.optional(z.string().check(z.maxLength(2000))),
});
const plugin: SandboxedPlugin = {
  routes: {
    admin: { methods: ["POST"], permission: "plugins:manage", handler: admin },
    setup: {
      methods: ["GET"],
      permission: "plugins:manage",
      handler: async (_r, c) => {
        return {
          turnstileConfigured: !!(await captchaSettings(c)),
        };
      },
    },
    list: {
      methods: ["GET"],
      permission: "plugins:manage",
      handler: async (r, c) => {
        const p = z.object({ cursor: z.optional(z.string()) }).parse(r.input);
        return listForms(c, 20, p.cursor);
      },
    },
    read: {
      methods: ["GET", "POST"],
      permission: "plugins:manage",
      handler: async (r, c) => readForm(c, formId.parse(r.input).id),
    },
    save: {
      methods: ["POST"],
      permission: "plugins:manage",
      request: { body: "json", maxBytes: 131072 },
      handler: async (r, c) => {
        try {
          return await save(c, r.input);
        } catch {
          return { ok: false, error: "INVALID_DEFINITION" };
        }
      },
    },
    duplicate: {
      methods: ["POST"],
      permission: "plugins:manage",
      request: { body: "json", maxBytes: 4096 },
      handler: async (r, c) => {
        try {
          return await duplicateForm(c, r.input);
        } catch {
          return { ok: false, error: "INVALID_REQUEST" };
        }
      },
    },
    "revisions/restore": {
      methods: ["POST"],
      permission: "plugins:manage",
      handler: async (r, c) => {
        const q = z
          .strictObject({
            id: idSchema,
            revision: z.string().check(z.minLength(1)).check(z.maxLength(128)),
            index: z
              .number()
              .check(z.refine(Number.isSafeInteger))
              .check(z.minimum(0))
              .check(z.maximum(9)),
          })
          .parse(r.input);
        const row = await forms(c).getVersioned(q.id);
        if (!row || row.revision !== q.revision)
          return { ok: false, error: "CONFLICT" };
        const snapshot = row.value.history[q.index];
        if (!snapshot) return { ok: false, error: "NOT_FOUND" };
        return save(c, {
          form: { ...snapshot, status: "draft" },
          revision: q.revision,
          action: "draft",
        });
      },
    },
    "entries/erase": {
      methods: ["POST"],
      permission: "plugins:manage",
      handler: async (r, c) => {
        try {
          return await eraseEntry(c, r.input);
        } catch {
          return { ok: false, error: "INVALID_REQUEST" };
        }
      },
    },
    definition: {
      methods: ["GET"],
      public: true,
      handler: async (r, c) => {
        const p = formId.safeParse(r.input);
        if (!p.success) return { ok: false };
        const data = await forms(c).get(p.data.id);
        const published = publishedForm(data);
        if (!published) return { ok: false };
        const { notifications, ...form } = published;
        const captcha = await captchaSettings(c);
        return {
          ok: true,
          form,
          captchaRequired: !!captcha,
          siteKey: captcha?.siteKey ?? "",
        };
      },
    },
    submit: {
      methods: ["POST"],
      public: true,
      request: { body: "json", maxBytes: 65536 },
      handler: async (r, c) => {
        const p = z
          .strictObject({
            id: idSchema,
            values: z.unknown(),
            token: z._default(z.string().check(z.maxLength(2048)), ""),
            key: z.uuid(),
            website: z._default(z.string().check(z.maxLength(200)), ""),
          })
          .safeParse(r.input);
        if (!p.success || p.data.website)
          return { ok: false, error: "INVALID_SUBMISSION" };
        const x = p.data;
        const stored = await forms(c).get(x.id);
        const form = publishedForm(stored);
        if (!form)
          return { ok: false, error: "UNAVAILABLE" };
        if (
          !(await allowSubmission(
            c,
            x.id,
            z
              .looseObject({ ip: z.optional(z.nullable(z.string())) })
              .safeParse(r.requestMeta).data?.ip ?? null,
          ))
        )
          return { ok: false, error: "RATE_LIMIT" };
        const checked = validate(form, x.values);
        if (Object.keys(checked.errors).length)
          return { ok: false, error: "VALIDATION", errors: checked.errors };
        const key = x.id + "_" + x.key;
        const fingerprint = await digest(
          JSON.stringify(
            Object.fromEntries(
              Object.entries(checked.values).sort(([a], [b]) =>
                a.localeCompare(b),
              ),
            ),
          ),
        );
        const existing = (await c.storage.entries.get(key)) as Entry | null;
        if (existing)
          return existing.fingerprint === fingerprint
            ? { ok: true, reference: key, message: existing.form.confirmation }
            : { ok: false, error: "IDEMPOTENCY_CONFLICT" };
        const captcha = await captchaSettings(c);
        if (captcha) {
          if (!x.token) return { ok: false, error: "BOT_CHECK" };
          if (!c.http) return { ok: false, error: "PROTECTION_UNAVAILABLE" };
          try {
            const res = await c.http.fetch(
              "https://challenges.cloudflare.com/turnstile/v0/siteverify",
              {
                method: "POST",
                headers: {
                  "Content-Type": "application/x-www-form-urlencoded",
                },
                body: new URLSearchParams({
                  secret: captcha.secret,
                  response: x.token,
                }).toString(),
              },
            );
            const result = (await res.json()) as {
              success?: boolean;
              action?: string;
              hostname?: string;
            };
            if (
              !result.success ||
              result.action !== "quixforms" ||
              result.hostname !== new URL(r.request.url).hostname
            )
              return { ok: false, error: "BOT_CHECK" };
          } catch {
            return { ok: false, error: "BOT_CHECK" };
          }
        }
        const deliveries = planDeliveries(form, checked.values);
        const created = await c.storage.entries.compareAndSet(key, null, {
          fingerprint,
          formId: x.id,
          form,
          values: checked.values,
          createdAt: new Date().toISOString(),
          notification: aggregate(deliveries),
          deliveries,
          status: "inbox",
          read: false,
          starred: false,
          reference: key,
          notes: [],
        });
        if (!created.applied) {
          const winner = (await c.storage.entries.get(key)) as Entry | null;
          return winner?.fingerprint === fingerprint
            ? { ok: true, reference: key, message: winner.form.confirmation }
            : { ok: false, error: "IDEMPOTENCY_CONFLICT" };
        }
        for (const [index, delivery] of deliveries.entries()) {
          if (delivery.skipped) continue;
          try {
            await attemptDelivery(c, { id: x.id, key, index }, "submission");
          } catch {
            // The entry is accepted. A persisted, unfinished attempt cannot be resent.
            continue;
          }
        }
        return { ok: true, reference: key, message: form.confirmation };
      },
    },
    entries: {
      methods: ["GET"],
      permission: "plugins:manage",
      handler: (r, c) => listEntries(c, r.input),
    },
    "entries/read": {
      methods: ["GET"],
      permission: "plugins:manage",
      handler: (r, c) => readEntry(c, r.input),
    },
    "entries/update": {
      methods: ["POST"],
      permission: "plugins:manage",
      request: { body: "json", maxBytes: 8192 },
      handler: async (r, c) => {
        try {
          return await updateEntry(c, r.input, r.user?.id ?? "machine");
        } catch {
          return { ok: false, error: "INVALID_UPDATE" };
        }
      },
    },
    "entries/retry-notification": {
      methods: ["POST"],
      permission: "plugins:manage",
      request: { body: "json", maxBytes: 4096 },
      handler: (r, c) => retryDelivery(c, r.input, r.user?.id ?? "machine"),
    },
    export: {
      methods: ["GET"],
      permission: "plugins:manage",
      handler: async (r, c) => {
        const page = await listEntries(c, r.input, 10);
        return {
          ok: true,
          csv: entriesCsv(page.items),
          json: page.items,
          cursor: page.cursor,
        };
      },
    },
  },
  mcp: {
    tools: {
      readForm: {
        description: "Read a form definition. Does not include submissions.",
        route: "read",
        input: metadata.object({
          id: metadata
            .string()
            .regex(/^(?!constructor$|prototype$)[a-z][a-z0-9_]{0,63}$/),
        }),
        destructive: false,
      },
    },
  },
};
export default plugin;
