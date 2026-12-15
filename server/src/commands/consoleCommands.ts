import readline from 'readline';
import logger from '../utils/logger';
import stateManager from '../utils/stateManager';

export class ConsoleCommands {
  private rl: readline.Interface;
  private io?: any;

  constructor(io?: any) {
    this.io = io;
    this.rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout
    });

    this.rl.on('line', (input) => {
      this.handleCommand(input.trim());
    });

    this.rl.on('SIGINT', () => {
      logger.info('Shutting down gracefully...');
      this.rl.close();
      process.exit(0);
    });
  }

  private handleCommand(input: string) {
    if (!input.startsWith('/')) {
      logger.info(`Use /help to see available commands`);
      return;
    }

    const [command, ...args] = input.slice(1).split(' ');
    const fullCommand = command.toLowerCase();

    switch (fullCommand) {
      case 'help':
        this.showHelp();
        break;
      case 'config':
        this.showConfig();
        break;
      case 'logs':
        this.showLogsStatus();
        break;
      case 'toggle-logs':
        this.toggleLogs();
        break;
      case 'set-message':
        if (args.length === 0) {
          logger.error('Usage: /set-message <message>');
          return;
        }
        this.setMessage(args.join(' '));
        break;
      case 'google-mode':
        this.setGoogleMode(args[0]);
        break;
      case 'status':
        this.showStatus();
        break;
      case 'clear':
        this.clearConsole();
        break;
      case 'exit':
        this.exitServer();
        break;
      default:
        logger.error(`Unknown command: /${command}. Use /help to see available commands.`);
    }
  }

  private showHelp() {
    logger.info('\n=== Available Commands ===');
    logger.info('/help          - Show all available commands');
    logger.info('/config        - Show current server configuration');
    logger.info('/logs          - Show if logs are active');
    logger.info('/toggle-logs   - Enable/disable console logs');
    logger.info('/set-message <msg> - Change the notice message');
    logger.info('/google-mode <strict|permissive> - Change Google auth mode');
    logger.info('/status        - Show server statistics');
    logger.info('/clear         - Clear the console');
    logger.info('/exit          - Stop the server');
    logger.info('=========================\n');
  }

  private showConfig() {
    logger.info('\n=== Current Configuration ===');
    logger.info(`NODE_ENV: ${process.env.NODE_ENV}`);
    logger.info(`PORT: ${process.env.PORT}`);
    logger.info(`DATABASE_URL: ${process.env.DATABASE_URL?.substring(0, 20)}...`);
    logger.info(`CORS_ORIGIN: ${process.env.CORS_ORIGIN}`);
    logger.info(`GOOGLE_CLIENT_ID: ${process.env.GOOGLE_CLIENT_ID ? 'Configured' : 'Not configured'}`);
    logger.info(`JWT_SECRET: ${process.env.JWT_SECRET ? 'Configured' : 'Not configured'}`);
    logger.info(`RONGCLOUD_APP_KEY: ${process.env.RONGCLOUD_APP_KEY ? 'Configured' : 'Not configured'}`);
    logger.info(`JPUSH_APP_KEY: ${process.env.JPUSH_APP_KEY ? 'Configured' : 'Not configured'}`);
    logger.info('============================\n');
  }

  private showLogsStatus() {
    const enabled = stateManager.get('consoleLogsEnabled');
    logger.info(`Console logs are ${enabled ? 'ENABLED' : 'DISABLED'}`);
  }

  private toggleLogs() {
    const current = stateManager.get('consoleLogsEnabled');
    const newState = !current;
    stateManager.set('consoleLogsEnabled', newState);
    
    if (newState) {
      logger.transports[0].silent = false;
      logger.info('Console logs ENABLED');
    } else {
      logger.transports[0].silent = true;
      logger.warn('Console logs DISABLED (file logs still active)');
    }
  }

  private setMessage(message: string) {
    stateManager.setCustomNoticeMessage(message);
    logger.info(`Notice message updated to: "${message}"`);
  }

  private setGoogleMode(mode: string) {
    if (mode !== 'strict' && mode !== 'permissive') {
      logger.error('Usage: /google-mode <strict|permissive>');
      return;
    }
    stateManager.setGoogleAuthMode(mode);
    logger.info(`Google auth mode set to: ${mode}`);
    
    if (mode === 'strict') {
      logger.warn('Strict mode: Only valid Google tokens will be accepted');
    } else {
      logger.warn('Permissive mode: Any token will be accepted (development)');
    }
  }

  private showStatus() {
    const state = stateManager.getAll();
    const uptime = Date.now() - state.startTime.getTime();
    const uptimeMinutes = Math.floor(uptime / 60000);
    const uptimeSeconds = Math.floor((uptime % 60000) / 1000);
    
    logger.info('\n=== Server Status ===');
    logger.info(`Uptime: ${uptimeMinutes}m ${uptimeSeconds}s`);
    logger.info(`Active connections: ${state.connectionCount}`);
    logger.info(`Total requests: ${state.requestCount}`);
    logger.info(`Total errors: ${state.errorCount}`);
    logger.info(`Console logs: ${state.consoleLogsEnabled ? 'Enabled' : 'Disabled'}`);
    logger.info(`Google auth mode: ${state.googleAuthMode}`);
    logger.info(`Custom notice message: ${state.customNoticeMessage || 'Not set'}`);
    if (this.io) {
      logger.info(`Socket.IO clients: ${this.io.sockets.sockets.size}`);
    }
    logger.info('====================\n');
  }

  private clearConsole() {
    process.stdout.write('\x1Bc');
  }

  private exitServer() {
    logger.info('Shutting down server...');
    this.rl.close();
    
    if (this.io) {
      this.io.close();
    }
    
    process.exit(0);
  }

  public close() {
    this.rl.close();
  }
}

export default ConsoleCommands;
