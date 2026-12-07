import { it, expect, vi } from "vitest";
import type {
  PluginContext,
  SandboxedPlugin,
  SandboxedRouteContext,
} from "emdash/plugin";
import plugin from "../packages/sandboxed/src/plugin";
import { template } from "../packages/core/src/index";
import { parseForm } from "../packages/core/src/index";
import { notificationMessage } from "../packages/core/src/submissions";
import type { Entry } from "../packages/sandboxed/src/entries";
import { retryDelivery } from "../packages/sandboxed/src/deliveries";
type Handler = Extract<
  NonNullable<SandboxedPlugin["routes"]>[string],
  { handler: unknown }
>["handler"];
const submit = (plugin.routes!.submit as { handler: Handler }).handler;
function fixture(failure = false) {
  const form = template("contact");
  form.status = "published";
  form.notifications = [
    {
      to: "ignored@example.com",
      subject: "Wrong condition",
      when: { field: "name", op: "eq", value: "Other" },
    },
    { to: "disabled@example.com", subject: "Disabled", enabled: false },
    {
      to: "support@example.com",
      subject: "Support request",
      when: {
        op: "and",
        rules: [
          { field: "name", op: "eq", value: "Jane" },
          { field: "email", op: "contains", value: "@example.com" },
        ],
      },
    },
  ];
  const rows = new Map<string, Entry>();
  const revisions = new Map<string, string>();
  const send = vi.fn(async () => {
    if (failure) throw new Error("Transport unavailable");
  });
  const ctx = {
    storage: {
      forms: { get: async () => ({ current: form }) },
      entries: {
        get: async (key: string) => rows.get(key) ?? null,
        getVersioned: async (key: string) =>
          rows.has(key)
            ? {
                value: structuredClone(rows.get(key)),
                revision: revisions.get(key),
              }
            : null,
        compareAndSet: async (
          key: string,
          expected: string | null,
          value: Entry,
        ) => {
          if ((revisions.get(key) ?? null) !== expected)
            return { applied: false };
          const revision = String(Number(expected) + 1);
          revisions.set(key, revision);
          rows.set(key, structuredClone(value));
          return { applied: true, revision };
        },
      },
    },
    kv: {
      getVersioned: async () => null,
      compareAndSet: async () => ({ applied: true, revision: "1" }),
    },
    settings: { get: async () => "test-only" },
    http: {
      fetch: vi.fn(async () =>
        Response.json({
          success: true,
          action: "quixforms",
          hostname: "forms.example.com",
        }),
      ),
    },
    email: { send },
  } as unknown as PluginContext;
  const request = {
    request: {
      url: "https://forms.example.com/_emdash/api/plugins/quixforms/submit",
      method: "POST",
      headers: {},
    },
    input: {
      id: "contact",
      values: {
        name: "Jane",
        email: "jane@example.com",
        message: "Help",
        recipient: "attacker@example.net",
      },
      token: "test",
      key: "00000000-0000-4000-8000-000000000001",
    },
  } as unknown as SandboxedRouteContext;
  return { ctx, request, rows, revisions, send, form };
}
it("routes notifications using accepted answers and only fixed enabled recipients", async () => {
  const f = fixture();
  expect(await submit(f.request, f.ctx)).toMatchObject({ ok: true });
  expect(f.send).toHaveBeenCalledTimes(1);
  expect(f.send).toHaveBeenCalledWith(
    expect.objectContaining({
      to: "support@example.com",
      subject: "Support request",
    }),
  );
  expect([...f.rows.values()][0]).toMatchObject({ notification: "sent" });
  expect([...f.rows.values()][0].values).not.toHaveProperty("recipient");
});
it("retains an accepted submission on email failure and does not resend on replay", async () => {
  const f = fixture(true);
  expect(await submit(f.request, f.ctx)).toMatchObject({ ok: true });
  expect([...f.rows.values()][0].notification).toBe("failed");
  expect(await submit(f.request, f.ctx)).toMatchObject({ ok: true });
  expect(f.rows.size).toBe(1);
  expect(f.send).toHaveBeenCalledTimes(1);
});
it("records skipped when no enabled notification condition matches", async () => {
  const f = fixture();
  f.form.notifications[2].enabled = false;
  expect(await submit(f.request, f.ctx)).toMatchObject({ ok: true });
  expect([...f.rows.values()][0].notification).toBe("skipped");
  expect(f.send).not.toHaveBeenCalled();
});

it("retries only the verified failed recipient once, using the accepted snapshot", async () => {
  const f = fixture();
  f.form.notifications.push({ to: "other@example.com", subject: "Second" });
  f.send.mockRejectedValueOnce(
    new Error("Transport error containing private details"),
  );
  const { reference: key } = (await submit(f.request, f.ctx)) as {
    reference: string;
  };
  const row = f.rows.get(key)!;
  expect(row.deliveries).toMatchObject([
    { skipped: "condition", count: 0 },
    { skipped: "disabled", count: 0 },
    { count: 1, attempts: [{ result: "provider-error" }] },
    { count: 1, attempts: [{ result: "sent" }] },
  ]);
  expect(JSON.stringify(row)).not.toContain("private details");
  const args = { id: f.form.id, key, revision: f.revisions.get(key), index: 2 };
  expect(await retryDelivery(f.ctx, args, "owner")).toMatchObject({
    error: "NOT_RETRYABLE",
  });
  for (const index of [0, 1, 3])
    expect(
      await retryDelivery(
        f.ctx,
        { ...args, index, confirmedFailure: true },
        "owner",
      ),
    ).toMatchObject({ error: "NOT_RETRYABLE" });
  f.form.notifications[2].to = "changed@example.net";
  f.form.notifications[2].subject = "Changed";
  const retry = () =>
    retryDelivery(f.ctx, { ...args, confirmedFailure: true }, "owner");
  const results = await Promise.all([retry(), retry()]);
  expect(results.filter((result) => result.ok)).toHaveLength(1);
  expect(f.send).toHaveBeenCalledTimes(3);
  expect(f.send.mock.calls.at(-1)).toEqual(f.send.mock.calls[0]);
  expect(f.rows.get(key)).toMatchObject({ notification: "sent" });
  expect(f.rows.get(key)!.deliveries![2].attempts).toMatchObject([
    { result: "provider-error", actor: "submission" },
    { result: "sent", actor: "owner", confirmedFailure: true },
  ]);
  await submit(f.request, f.ctx);
  expect(f.send).toHaveBeenCalledTimes(3);
});

it("keeps an interrupted attempt unconfirmed and never retries it", async () => {
  const f = fixture();
  const store = f.ctx.storage.entries;
  const original = store.compareAndSet.bind(store);
  vi.spyOn(store, "compareAndSet").mockImplementation(
    async (key, rev, value) => {
      if (
        (value as unknown as Entry).deliveries?.[2].attempts.at(-1)?.result ===
        "sent"
      )
        throw new Error("Status write interrupted");
      return original(key, rev, value);
    },
  );
  const { reference: key } = (await submit(f.request, f.ctx)) as {
    reference: string;
  };
  expect(f.rows.get(key)!.deliveries![2].attempts).toMatchObject([
    { result: "unconfirmed" },
  ]);
  expect(
    await retryDelivery(
      f.ctx,
      {
        id: f.form.id,
        key,
        index: 2,
        revision: f.revisions.get(key),
        confirmedFailure: true,
      },
      "owner",
    ),
  ).toMatchObject({ error: "NOT_RETRYABLE" });
  expect(f.send).toHaveBeenCalledTimes(1);
});

it("can recover an interrupted submission when the email was never claimed", async () => {
  const f = fixture();
  const store = f.ctx.storage.entries;
  const original = store.compareAndSet.bind(store);
  const writes = vi.spyOn(store, "compareAndSet").mockImplementation(async (key, rev, value) => {
    if (rev !== null) throw new Error("Cannot write attempt");
    return original(key, rev, value);
  });
  const { reference: key } = await submit(f.request, f.ctx) as { reference: string };
  expect(f.send).not.toHaveBeenCalled();
  expect(f.rows.get(key)!.deliveries![2].count).toBe(0);
  writes.mockRestore();
  expect(await retryDelivery(f.ctx, {
    id: f.form.id, key, revision: f.revisions.get(key), index: 2,
  }, "owner")).toMatchObject({ ok: true, outcome: "sent" });
  expect(f.send).toHaveBeenCalledTimes(1);
});

it("retries a known failure after email setup and refuses legacy or future snapshots", async () => {
  const f = fixture();
  const email = f.ctx.email;
  f.ctx.email = undefined;
  const { reference: key } = (await submit(f.request, f.ctx)) as {
    reference: string;
  };
  const args = { id: f.form.id, key, index: 2, revision: f.revisions.get(key) };
  expect(f.rows.get(key)!.deliveries![2].attempts[0].result).toBe(
    "no-provider",
  );
  f.ctx.email = email;
  expect(
    await retryDelivery(f.ctx, { ...args, id: "another" }, "owner"),
  ).toMatchObject({ error: "NOT_FOUND" });
  expect(await retryDelivery(f.ctx, args, "owner")).toMatchObject({
    ok: true,
    outcome: "sent",
  });
  const row = f.rows.get(key)!;
  Object.assign(row.form, { schemaVersion: 2, newSetting: true });
  args.revision = f.revisions.get(key);
  expect(await retryDelivery(f.ctx, args, "owner")).toMatchObject({
    error: "NO_DELIVERY",
  });
  expect(f.rows.get(key)!.form).toMatchObject({
    schemaVersion: 2,
    newSetting: true,
  });
  row.form.schemaVersion = 1;
  delete row.deliveries;
  row.notification = "failed";
  expect(await retryDelivery(f.ctx, args, "owner")).toMatchObject({
    error: "NO_DELIVERY",
  });
  expect(f.send).toHaveBeenCalledTimes(1);
});

it("preserves concurrent moderation and the total count beyond the retained history", async () => {
  const f = fixture(true);
  const { reference: key } = (await submit(f.request, f.ctx)) as {
    reference: string;
  };
  for (let i = 0; i < 10; i++) {
    expect(
      await retryDelivery(
        f.ctx,
        {
          id: f.form.id,
          key,
          revision: f.revisions.get(key),
          index: 2,
          confirmedFailure: true,
        },
        "owner",
      ),
    ).toMatchObject({ ok: true, outcome: "provider-error" });
  }
  f.send.mockImplementationOnce(async () => {
    const row = f.rows.get(key)!;
    await f.ctx.storage.entries.compareAndSet(key, f.revisions.get(key)!, {
      ...row,
      starred: true,
    });
  });
  expect(
    await retryDelivery(
      f.ctx,
      {
        id: f.form.id,
        key,
        revision: f.revisions.get(key),
        index: 2,
        confirmedFailure: true,
      },
      "owner",
    ),
  ).toMatchObject({ ok: true, outcome: "sent" });
  const row = f.rows.get(key)!;
  expect(row.starred).toBe(true);
  expect(row.deliveries![2].count).toBe(12);
  expect(row.deliveries![2].attempts).toHaveLength(10);
});
it("delivers the administrator's plain-text body with accepted answers and entry metadata", async () => {
  const f = fixture();
  f.form.notifications[2].body =
    "New entry for {form_title}\nReference: {entry_reference}\n\n{all_fields}\nThank you.";
  expect(await submit(f.request, f.ctx)).toMatchObject({ ok: true });
  expect(f.send).toHaveBeenCalledWith(
    expect.objectContaining({
      text: "New entry for Contact us\nReference: contact_00000000-0000-4000-8000-000000000001\n\nYour name: Jane\nEmail address: jane@example.com\nHow can we help?: Help\nThank you.",
    }),
  );
  expect(f.send.mock.calls[0]).not.toContain("attacker@example.net");
});
it("preserves legacy notification bodies and does not interpret tags inside visitor answers", () => {
  const form = template("contact");
  const answers = {
    name: "{entry_reference}",
    email: "a@example.com",
    message: "<b>Plain text</b>",
  };
  const expected =
    "Your name: {entry_reference}\nEmail address: a@example.com\nHow can we help?: <b>Plain text</b>";
  expect(
    notificationMessage(form, undefined, answers, "private-reference"),
  ).toBe(expected);
  expect(notificationMessage(form, "  ", answers, "private-reference")).toBe(
    expected,
  );
  expect(
    notificationMessage(form, "{all_fields}", answers, "private-reference"),
  ).toBe(expected);
  expect(
    notificationMessage(form, "A fixed message", answers, "private-reference"),
  ).toBe("A fixed message");
});
it("bounds message templates and expanded output without losing an accepted entry", async () => {
  const f = fixture();
  f.form.notifications[2].body = "x".repeat(10001);
  expect(() => parseForm(f.form)).toThrow();
  f.form.notifications[2].body = "{all_fields}".repeat(700);
  (f.request.input as { values: Record<string, string> }).values.message =
    "Answer".repeat(1000);
  expect(() =>
    notificationMessage(
      f.form,
      f.form.notifications[2].body,
      { message: "Answer".repeat(1000) },
      "ref",
    ),
  ).toThrow("too large");
  expect(await submit(f.request, f.ctx)).toMatchObject({ ok: true });
  expect([...f.rows.values()][0].notification).toBe("failed");
  expect(f.send).not.toHaveBeenCalled();
});
