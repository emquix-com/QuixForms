import type { PluginContext } from "emdash/plugin";
import type { Block, BlockResponse, ButtonElement } from "@emdash-cms/blocks";
import { retryDelivery, sendAction } from "./deliveries";
import type { AttemptResult } from "./entries";
import {
  entryQuery,
  listEntries,
  readEntry,
  updateEntry,
  eraseEntry,
  entriesCsv,
} from "./entries";
const button = (
  label: string,
  action_id: string,
  value?: unknown,
): ButtonElement => ({ type: "button", label, action_id, value });
export async function inbox(
  c: PluginContext,
  id: string,
  filter: unknown = {},
): Promise<BlockResponse> {
  const q = entryQuery.parse({
    ...(filter && typeof filter === "object" ? filter : {}),
    id,
  });
  const page = await listEntries(c, q, 10);
  return {
    blocks: [
      { type: "header", text: "Submissions" },
      {
        type: "form",
        block_id: "entry-filters:" + id,
        fields: [
          {
            type: "select",
            action_id: "status",
            label: "Folder",
            initial_value: q.status,
            options: ["all", "inbox", "spam", "trash"].map((value) => ({
              value,
              label: value,
            })),
          },
          {
            type: "select",
            action_id: "starred",
            label: "Starred entries",
            initial_value: q.starred,
            options: [
              { value: "all", label: "All entries" },
              { value: "yes", label: "Starred only" },
            ],
          },
          {
            type: "text_input",
            action_id: "reference",
            label: "Search reference prefix",
            initial_value: q.reference,
          },
        ],
        submit: { label: "Apply filters", action_id: "inbox:" + id },
      },
      {
        type: "table",
        page_action_id: "inbox:" + id,
        columns: [
          { key: "submitted", label: "Submitted" },
          { key: "status", label: "Folder" },
          { key: "read", label: "Read" },
          { key: "starred", label: "Starred" },
          { key: "notification", label: "Notification" },
          { key: "action", label: "Entry", format: "element" },
        ],
        rows: page.items.map(({ id: key, data }) => ({
          submitted: data.createdAt,
          status: data.status ?? "inbox",
          read: data.read ? "Yes" : "No",
          starred: data.starred ? "Yes" : "No",
          notification: data.notification,
          action: button("Open", "entry:" + id + ":" + key),
        })),
      },
      ...(!page.items.length
        ? [
            {
              type: "section" as const,
              text: "No entries match these filters.",
            },
          ]
        : []),
      {
        type: "actions",
        elements: [
          button("Back to form", "open:" + id),
          button("Export CSV", "entryexport:" + id, q),
          button("Export JSON", "entryexport:" + id + ":json", q),
          ...(page.cursor
            ? [
                button("Next page", "inbox:" + id, {
                  ...q,
                  cursor: page.cursor,
                }),
              ]
            : []),
        ],
      },
    ],
  };
}
export async function entryDetail(
  c: PluginContext,
  id: string,
  key: string,
  page = 0,
  notice?: string,
): Promise<BlockResponse> {
  const row = await readEntry(c, { id, key });
  if (!row)
    return {
      blocks: [
        { type: "section", text: "Entry not found." },
        { type: "actions", elements: [button("Back", "inbox:" + id)] },
      ],
    };
  const e = row.value;
  const action = (kind: string) =>
    ["entryupdate", id, key, encodeURIComponent(row.revision), kind].join(":");
  const blocks: Block[] = [
    { type: "header", text: e.form.title + " — submission" },
    {
      type: "fields",
      fields: [
        { label: "Reference", value: key },
        { label: "Submitted", value: e.createdAt },
        { label: "Folder", value: e.status ?? "inbox" },
        { label: "Notification", value: e.notification },
      ],
    },
    {
      type: "actions",
      elements: [
        button(
          e.read ? "Mark unread" : "Mark read",
          action(e.read ? "unread" : "read"),
        ),
        button(
          e.starred ? "Remove star" : "Star",
          action(e.starred ? "unstar" : "star"),
        ),
        button("Spam", action("spam")),
        button("Trash", action("trash")),
        button("Restore to inbox", action("inbox")),
        ...(e.status === "trash"
          ? [
              {
                ...button("Permanently erase", action("erase")),
                style: "danger" as const,
                confirm: {
                  title: "Erase this entry?",
                  text: "This permanently deletes the entry and its internal notes. This cannot be undone.",
                  confirm: "Erase",
                  deny: "Cancel",
                  style: "danger" as const,
                },
              },
            ]
          : []),
      ],
    },
    {
      type: "fields",
      fields: e.form.fields.slice(page * 8, page * 8 + 8).map((f) => ({
        label: f.label,
        value: (Array.isArray(e.values[f.id])
          ? (e.values[f.id] as string[]).join(", ")
          : String(e.values[f.id] ?? "—")
        ).slice(0, 4000),
      })),
    },
    { type: "section", text: "Internal notes" },
    ...(e.notes ?? []).slice(-5).map((n) => ({
      type: "section" as const,
      text: `${n.createdAt} · ${n.authorId}\n${n.text}`,
    })),
    {
      type: "form",
      block_id: "note:" + key + ":" + row.revision,
      fields: [
        {
          type: "text_input",
          action_id: "note",
          label: "Add internal note",
          multiline: true,
        },
      ],
      submit: { label: "Save note", action_id: action("note") },
    },
    {
      type: "actions",
      elements: [
        button("Back to inbox", "inbox:" + id),
        button("Email history", "delivery:" + id + ":" + key),
        ...(page > 0
          ? [button("Previous fields", `entry:${id}:${key}:${page - 1}`)]
          : []),
        ...((page + 1) * 8 < e.form.fields.length
          ? [button("More fields", `entry:${id}:${key}:${page + 1}`)]
          : []),
      ],
    },
  ];
  return {
    blocks,
    ...(notice ? { toast: { type: "info" as const, message: notice } } : {}),
  };
}
const outcomeText: Record<AttemptResult, string> = {
  unconfirmed: "Outcome unconfirmed — sending or interrupted",
  sent: "Email request completed by EmDash",
  "no-provider": "Failed — email service unavailable",
  "invalid-message": "Failed — message could not be prepared",
  "provider-error": "Send error — check the provider log",
};

async function deliveryHistory(
  c: PluginContext,
  id: string,
  key: string,
  index: number,
  notice?: string,
): Promise<BlockResponse> {
  const row = await readEntry(c, { id, key });
  if (!row) return entryDetail(c, id, key);
  const entry = row.value;
  const delivery = entry.deliveries?.[index];
  const config = entry.form.notifications?.[index];
  const blocks: Block[] = [{ type: "header", text: "Email delivery history" }];
  const nav = [button("Back to entry", "entry:" + id + ":" + key)];
  if (!entry.deliveries) {
    blocks.push({
      type: "section",
      text:
        "This older entry has only an overall notification status: " +
        entry.notification +
        ".",
    });
  } else if (delivery && config) {
    const last = delivery.attempts.at(-1)?.result;
    blocks.push({
      type: "fields",
      fields: [
        {
          label: "Notification",
          value: index + 1 + " of " + entry.deliveries.length,
        },
        { label: "Recipient", value: config.to },
        { label: "Subject", value: config.subject },
        {
          label: "Status",
          value:
            delivery.skipped === "disabled"
              ? "Skipped — disabled"
              : delivery.skipped === "condition"
                ? "Skipped — condition did not match"
                : last
                  ? outcomeText[last]
                  : "No attempt recorded",
        },
      ],
    });
    if (delivery.count > delivery.attempts.length)
      blocks.push({
        type: "context",
        text: "Showing the latest 10 of " + delivery.count + " attempts.",
      });
    for (const [i, attempt] of delivery.attempts.entries()) {
      const number = delivery.count - delivery.attempts.length + i + 1;
      blocks.push({
        type: "section",
        text:
          `#${number} · ${attempt.at} · ${attempt.actor}\n${outcomeText[attempt.result]}` +
          (attempt.confirmedFailure
            ? "\nPrevious failure verified before retry."
            : ""),
      });
    }
    const action = sendAction(delivery);
    if (action && entry.form.schemaVersion === 1) {
      const verify = action === "verify";
      const label = action === "start" ? "Send unsent email" : "Retry email";
      nav.push({
        ...button(label, "retryemail:" + id + ":" + key, {
          index,
          revision: row.revision,
          confirmedFailure: verify,
        }),
        confirm: {
          title: label + "?",
          text: verify
            ? "Check your provider’s log first. Retry only if the previous message was not accepted."
            : "Send the original notification to " + config.to + "?",
          confirm: verify ? "Verified failed — retry" : "Send",
          deny: "Cancel",
        },
      });
    }
    if (index > 0)
      nav.push(
        button(
          "Previous notification",
          "delivery:" + id + ":" + key,
          index - 1,
        ),
      );
    if (index + 1 < entry.deliveries.length)
      nav.push(
        button("Next notification", "delivery:" + id + ":" + key, index + 1),
      );
  } else {
    blocks.push({ type: "section", text: "No notification to show." });
  }
  blocks.push({ type: "actions", elements: nav });
  return {
    blocks,
    ...(notice ? { toast: { type: "info" as const, message: notice } } : {}),
  };
}
export async function entryAction(
  c: PluginContext,
  action: string,
  values: Record<string, unknown>,
  value: unknown,
  authorId: string,
): Promise<BlockResponse> {
  const [op, id, key, revision, kind] = action.split(":");
  if (op === "delivery")
    return deliveryHistory(c, id, key, typeof value === "number" ? value : 0);
  if (op === "retryemail") {
    const args = value && typeof value === "object" ? value : {};
    const result = await retryDelivery(c, { ...args, id, key }, authorId);
    const index =
      "index" in args && typeof args.index === "number" ? args.index : 0;
    return deliveryHistory(
      c,
      id,
      key,
      index,
      result.ok
        ? "Attempt recorded."
        : "Could not retry. Review the current delivery history.",
    );
  }
  if (op === "entries" || op === "inbox")
    return inbox(
      c,
      id,
      Object.keys(values).length
        ? values
        : typeof value === "string"
          ? { cursor: value }
          : value,
    );
  if (op === "entry")
    return entryDetail(
      c,
      id,
      key,
      Math.min(12, Math.max(0, Number(revision) || 0)),
    );
  if (op === "entryexport") {
    const rows = await listEntries(
      c,
      { ...(value && typeof value === "object" ? value : {}), id },
      10,
    );
    const format = key === "json" ? "json" : "csv";
    const output =
      format === "csv"
        ? entriesCsv(rows.items)
        : JSON.stringify(rows.items, null, 2);
    // Large export pages use the authenticated API, avoiding Block Kit response overflow.
    return {
      blocks: [
        {
          type: "header",
          text: "Export submissions — " + format.toUpperCase(),
        },
        {
          type: "section",
          text: "Exports use each entry’s saved field definitions. Copy this page below or use Next export page to continue. The authenticated /export API also supports cursor pagination.",
        },
        ...(new TextEncoder().encode(output).byteLength < 50000
          ? [{ type: "code" as const, code: output }]
          : [
              {
                type: "section" as const,
                text: "This page is too large to display safely. Use the authenticated export API.",
              },
            ]),
        {
          type: "actions",
          elements: [
            button("Back", "inbox:" + id),
            ...(rows.cursor
              ? [
                  button(
                    "Next export page",
                    "entryexport:" + id + (format === "json" ? ":json" : ""),
                    {
                      ...(value && typeof value === "object" ? value : {}),
                      cursor: rows.cursor,
                    },
                  ),
                ]
              : []),
          ],
        },
      ],
    };
  }
  if (kind === "erase") {
    const result = await eraseEntry(c, {
      id,
      key,
      revision: decodeURIComponent(revision),
    });
    if (result.ok) return inbox(c, id);
    return entryDetail(
      c,
      id,
      key,
      0,
      "Could not erase. Reload and check that the entry is in Trash.",
    );
  }
  const patch =
    kind === "read" || kind === "unread"
      ? { read: kind === "read" }
      : kind === "star" || kind === "unstar"
        ? { starred: kind === "star" }
        : { status: kind };
  const result = await updateEntry(
    c,
    {
      id,
      key,
      revision: decodeURIComponent(revision),
      ...(kind === "note" ? { note: values.note } : { patch }),
    },
    authorId,
  );
  return entryDetail(
    c,
    id,
    key,
    0,
    result.ok
      ? "Saved"
      : result.error === "CONFLICT"
        ? "Another administrator changed this entry. Reloaded; please retry."
        : "Could not update this entry.",
  );
}
