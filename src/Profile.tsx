import type { Room } from "./matrix/types";

export const powerLevel = (room: Room | undefined, userId: string) =>
  room?.power ? (room.power.users[userId] ?? room.power.usersDefault) : 0;

export const roleOf = (level: number) => (level >= 100 ? "Admin" : level >= 50 ? "Moderator" : undefined);

export function openProfile(_userId: string, _anchor: HTMLElement, _roomId?: string, _side?: string) {}
