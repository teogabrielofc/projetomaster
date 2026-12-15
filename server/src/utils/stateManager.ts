interface ServerState {
  consoleLogsEnabled: boolean;
  googleAuthMode: 'strict' | 'permissive';
  customNoticeMessage?: string;
  connectionCount: number;
  requestCount: number;
  errorCount: number;
  startTime: Date;
}

class StateManager {
  private state: ServerState = {
    consoleLogsEnabled: true,
    googleAuthMode: 'permissive',
    customNoticeMessage: undefined,
    connectionCount: 0,
    requestCount: 0,
    errorCount: 0,
    startTime: new Date()
  };

  get<K extends keyof ServerState>(key: K): ServerState[K] {
    return this.state[key];
  }

  set<K extends keyof ServerState>(key: K, value: ServerState[K]): void {
    this.state[key] = value;
  }

  getAll(): Readonly<ServerState> {
    return { ...this.state };
  }

  incrementRequest(): void {
    this.state.requestCount++;
  }

  incrementError(): void {
    this.state.errorCount++;
  }

  setConnectionCount(count: number): void {
    this.state.connectionCount = count;
  }

  getCustomNoticeMessage(): string | undefined {
    return this.state.customNoticeMessage;
  }

  setCustomNoticeMessage(message?: string): void {
    this.state.customNoticeMessage = message;
  }

  getGoogleAuthMode(): 'strict' | 'permissive' {
    return this.state.googleAuthMode;
  }

  setGoogleAuthMode(mode: 'strict' | 'permissive'): void {
    this.state.googleAuthMode = mode;
  }
}

export default new StateManager();
