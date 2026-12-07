import type { PluginContext } from "emdash/plugin";
import { evaluate, type Form, type Values } from "@emquix/quixforms-engine";
import { notificationMessage } from "@emquix/quixforms-engine/submissions";
import * as z from "@emquix/quixforms-engine/schema";
import {
  entries,
  entryRead,
  type AttemptResult,
  type Delivery,
  type Entry,
} from "./entries";

export function planDeliveries(form: Form, values: Values): Delivery[] {
  return form.notifications.map((notification) => {
    const delivery: Delivery = { count: 0, attempts: [] };
    if (notification.enabled === false) delivery.skipped = "disabled";
    else if (!evaluate(notification.when, values))
      delivery.skipped = "condition";
    return delivery;
  });
}

export function sendAction(delivery: Delivery) {
  if (delivery.skipped) return;
  if (delivery.count === 0) return "start";
  switch (delivery.attempts.at(-1)?.result) {
    case "provider-error":
      return "verify";
    case "no-provider":
    case "invalid-message":
      return "retry";
  }
}

export function aggregate(deliveries: Delivery[]): Entry["notification"] {
  const active = deliveries.filter((d) => !d.skipped);
  if (!active.length) return "skipped";
  const results = active.map((d) => d.attempts.at(-1)?.result);
  if (
    results.some(
      (r) =>
        r === "provider-error" ||
        r === "no-provider" ||
        r === "invalid-message",
    )
  )
    return "failed";
  return results.every((r) => r === "sent") ? "sent" : "pending";
}

const retryInput = z.strictObject({
  ...entryRead.shape,
  index: z
    .number()
    .check(z.refine(Number.isSafeInteger), z.minimum(0), z.maximum(4)),
  revision: z.string().check(z.minLength(1), z.maxLength(128)),
  confirmedFailure: z.optional(z.boolean()),
});
type Target = { id: string; key: string; index: number };

// Re-read after moderation or another notification changes the same entry.
// Only the storage transition is retried here, never the email call.
async function changeDelivery(
  c: PluginContext,
  target: Target,
  expected: string | undefined,
  change: (current: Delivery) => Delivery | undefined,
) {
  const collection = entries(c);
  for (let i = 0; i < 5; i++) {
    const row = await collection.getVersioned(target.key);
    if (!row || row.value.formId !== target.id)
      return { error: "NOT_FOUND" } as const;
    if (expected !== undefined && expected !== row.revision)
      return { error: "CONFLICT" } as const;
    const entry = row.value;
    const all = entry.deliveries;
    const current = all?.[target.index];
    if (
      entry.form.schemaVersion !== 1 ||
      !all ||
      !current ||
      !entry.form.notifications[target.index]
    )
      return { error: "NO_DELIVERY" } as const;
    const changed = change(current);
    if (!changed) return { error: "NOT_RETRYABLE" } as const;
    const deliveries = all.slice();
    deliveries[target.index] = changed;
    const result = await collection.compareAndSet(target.key, row.revision, {
      ...entry,
      deliveries,
      notification: aggregate(deliveries),
    });
    if (result.applied) return { entry } as const;
  }
  return { error: "CONFLICT" } as const;
}

async function send(
  c: PluginContext,
  entry: Entry,
  target: Target,
): Promise<AttemptResult> {
  if (!c.email) return "no-provider";
  const n = entry.form.notifications[target.index];
  let text: string;
  try {
    text = notificationMessage(entry.form, n.body, entry.values, target.key);
  } catch {
    return "invalid-message";
  }
  try {
    await c.email.send({ to: n.to, subject: n.subject, text });
    return "sent";
  } catch {
    // A provider can accept mail before its response is lost. EmDash exposes
    // no receipt or idempotency key and errors can contain credential material.
    return "provider-error";
  }
}

export async function attemptDelivery(
  c: PluginContext,
  target: Target,
  actor: string,
  revision?: string,
  confirmedFailure = false,
) {
  const attemptId = crypto.randomUUID();
  const claim = await changeDelivery(c, target, revision, (current) => {
    const action = sendAction(current);
    if (!action || (revision === undefined && action !== "start")) return;
    if (action === "verify" && !confirmedFailure) return;
    return {
      ...current,
      count: current.count + 1,
      attempts: [
        ...current.attempts.slice(-9),
        {
          id: attemptId,
          at: new Date().toISOString(),
          actor,
          result: "unconfirmed",
          ...(action === "verify" ? { confirmedFailure: true } : {}),
        },
      ],
    };
  });
  if (!claim.entry) return { ok: false, error: claim.error };
  const outcome = await send(c, claim.entry, target);
  const saved = await changeDelivery(c, target, undefined, (current) => {
    const last = current.attempts.at(-1);
    if (last?.id !== attemptId || last.result !== "unconfirmed") return;
    return {
      ...current,
      attempts: [
        ...current.attempts.slice(0, -1),
        { ...last, result: outcome },
      ],
    };
  });
  return saved.entry
    ? { ok: true, outcome }
    : { ok: false, error: "RESULT_UNCONFIRMED" };
}

export async function retryDelivery(
  c: PluginContext,
  input: unknown,
  actor: string,
) {
  const q = retryInput.safeParse(input);
  if (!q.success) return { ok: false, error: "INVALID_REQUEST" };
  return attemptDelivery(
    c,
    q.data,
    actor,
    q.data.revision,
    q.data.confirmedFailure,
  );
}
