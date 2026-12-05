import { createSignal } from "solid-js";
import type { TimelineEvent } from "./matrix/types";

export const [replyTo, setReplyTo] = createSignal<TimelineEvent>();
export const [editing, setEditing] = createSignal<TimelineEvent>();
export const [threadRoot, setThreadRoot] = createSignal<{ roomId: string; eventId: string }>();
export const [editPreview, setEditPreview] = createSignal<{ eventId: string; body: string; parts: { text: string; kind: "same" | "removed" | "added" }[] }>();
