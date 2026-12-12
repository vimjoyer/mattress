import type { Room } from "./types";

export const powerLevel = (room: Room | undefined, userId: string) =>
  room?.power ? (room.power.users[userId] ?? room.power.usersDefault) : 0;

export const canSendState = (room: Room | undefined, userId: string, type: string) =>
  powerLevel(room, userId) >= (room?.power?.events?.[type] ?? room?.power?.stateDefault ?? 50);

export const canSend = (room: Room, userId: string, type: string) =>
  powerLevel(room, userId) >= (room.power?.events?.[type] ?? room.power?.eventsDefault ?? 0);

export const canDelete = (room: Room, userId: string, sender: string) =>
  canSend(room, userId, "m.room.redaction") &&
  (userId === sender || powerLevel(room, userId) >= (room.power?.redact ?? 50));
