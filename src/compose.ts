import { createSignal } from "solid-js";
import type { TimelineEvent } from "./matrix/types";

export const [replyTo, setReplyTo] = createSignal<TimelineEvent>();
export const [editing, setEditing] = createSignal<TimelineEvent>();
export const [threadRoot, setThreadRoot] = createSignal<{ roomId: string; eventId: string }>();
