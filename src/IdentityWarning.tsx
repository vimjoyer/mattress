import { createEffect, createMemo, on, Show } from "solid-js";
import { Check, ShieldAlert, ShieldOff, UserCheck } from "lucide-solid";
import { joinedMembers, loadMembers, settleIdentity, state, verifyUser, watchTrust } from "./matrix/client";
import { session } from "./matrix/session";
import "./EncryptionBanner.css";
import "./IdentityWarning.css";

const localpart = (userId: string) => userId.replace(/^@/, "").split(":")[0] ?? userId;

export function IdentityWarning(props: { roomId: string }) {
  const members = createMemo(() =>
    state.rooms[props.roomId]?.encrypted
      ? joinedMembers(props.roomId)
          .map(([userId]) => userId)
          .filter((userId) => userId !== session()?.userId)
          .sort()
          .join("\n")
      : "",
  );
  createEffect(() => state.rooms[props.roomId]?.encrypted && loadMembers(props.roomId));
  createEffect(on(members, (users) => users && watchTrust(users.split("\n"))));

  const flagged = () =>
    members()
      .split("\n")
      .find((userId) => state.trust[userId] === "changed" || state.trust[userId] === "reset");

  return (
    <Show when={flagged()} keyed>
      {(userId) => {
        const name = () => state.members[props.roomId]?.[userId]?.name || localpart(userId);
        const changed = () => state.trust[userId] === "changed";
        return (
          <div class="key-banner warning identity-warning" role="status">
            <span class="key-banner-icon">
              <ShieldAlert size={18} />
            </span>
            <span class="key-banner-text">
              <strong>{changed() ? `${name()}'s identity changed` : `${name()}'s identity was reset`}</strong>
              <span>{changed() ? "You verified them before. Verify them again." : "Check with them if this is unexpected."}</span>
            </span>
            <Show
              when={changed()}
              fallback={
                <button class="button" onClick={() => settleIdentity(userId, false)}>
                  <Check size={16} />
                  OK
                </button>
              }
            >
              <button class="button" onClick={() => settleIdentity(userId, true)}>
                <ShieldOff size={16} />
                Withdraw verification
              </button>
              <button class="button primary" onClick={() => verifyUser(userId)}>
                <UserCheck size={16} />
                Verify
              </button>
            </Show>
          </div>
        );
      }}
    </Show>
  );
}
