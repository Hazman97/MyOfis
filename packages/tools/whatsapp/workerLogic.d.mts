export function normJid(j: string): string;

export function createWaRateLimiter(opts: {
  filePath: string;
  maxPerHour?: number;
  maxReactsPerHour?: number;
}): {
  check(target: string, kind?: "kutipan" | "self_send" | "react", now?: number): { ok: boolean; error?: string };
  record(target: string, kind?: "kutipan" | "self_send" | "react", now?: number): void;
};

export function createLogoutGuard(opts: { onLoggedOut: (deliberate: boolean) => void }): {
  onStart(): void;
  beginDeliberateLogout(): void;
  onCloseLoggedOut(): boolean;
  finishDeliberateLogout(): void;
};

export function createReplyGate(opts: { windowMs?: number; perChatPerHour?: number; inboundPerHour?: number; perHour?: number }): {
  inbound(chat: string, now: number): boolean;
  take(chat: string, now: number): { ok: boolean; error?: string };
};
