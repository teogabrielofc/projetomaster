export type ConnectedFriendSession = {
  userId: string;
  sessionId: string;
};

type SessionPresence = {
  userId: string;
  sockets: Set<object>;
};

export class FriendPresenceRegistry {
  private readonly sessions = new Map<string, SessionPresence>();
  private readonly socketSessions = new WeakMap<object, string>();

  track(socket: object, userId: string, sessionId: string): void {
    if (!userId || !sessionId || (socket as { destroyed?: boolean }).destroyed) return;

    const currentSessionId = this.socketSessions.get(socket);
    if (currentSessionId === sessionId) {
      const current = this.sessions.get(sessionId);
      if (current?.userId === userId) current.sockets.add(socket);
      return;
    }

    if (currentSessionId) this.untrack(socket);

    let presence = this.sessions.get(sessionId);
    if (presence && presence.userId !== userId) return;
    if (!presence) {
      presence = { userId, sockets: new Set<object>() };
      this.sessions.set(sessionId, presence);
    }

    presence.sockets.add(socket);
    this.socketSessions.set(socket, sessionId);
  }

  untrack(socket: object): void {
    const sessionId = this.socketSessions.get(socket);
    if (!sessionId) return;

    this.socketSessions.delete(socket);
    const presence = this.sessions.get(sessionId);
    if (!presence) return;

    presence.sockets.delete(socket);
    if (presence.sockets.size === 0) this.sessions.delete(sessionId);
  }

  connectedSessions(): ConnectedFriendSession[] {
    return Array.from(this.sessions, ([sessionId, presence]) => ({
      userId: presence.userId,
      sessionId
    }));
  }
}

export const friendPresence = new FriendPresenceRegistry();
