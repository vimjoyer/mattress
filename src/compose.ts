import { createSignal } from "solid-js";
import type { TimelineEvent } from "./matrix/types";

export const [replyTo, setReplyTo] = createSignal<TimelineEvent>();
