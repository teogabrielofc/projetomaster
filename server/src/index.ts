import express, { Application, Request, Response, NextFunction } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { createServer } from 'http';
import { Server as SocketIOServer } from 'socket.io';
import dotenv from 'dotenv';
import { config, validateRoomAuthTokenSecret } from './config';
import logger from './utils/logger';
import { errorHandler, notFoundHandler } from './middleware/errorHandler';
import { requestLogger } from './middleware/requestLogger';
import { apiLimiter } from './middleware/rateLimiter';
import stateManager from './utils/stateManager';
import { ConsoleCommands } from './commands/consoleCommands';
import { startPomeloServer } from './pomeloServer';

import authRoutes from './routes/authRoutes';
import friendRoutes from './routes/friendRoutes';
import gameRoutes from './routes/gameRoutes';
import commentRoutes from './routes/commentRoutes';
import paymentRoutes from './routes/paymentRoutes';
import shopRoutes from './routes/shopRoutes';
import systemRoutes from './routes/systemRoutes';
import feedbackRoutes from './routes/feedbackRoutes';

dotenv.config();
validateRoomAuthTokenSecret();

const app: Application = express();
const httpServer = createServer(app);
const io = new SocketIOServer(httpServer, {
  cors: {
    origin: config.cors.origin,
    credentials: config.cors.credentials
  }
});

app.use(helmet());
app.use(cors(config.cors));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.use((req: Request, res: Response, next: NextFunction) => {
  stateManager.incrementRequest();
  next();
});

app.use(requestLogger);

app.use('/', apiLimiter);

app.use('/', authRoutes);
app.use('/', friendRoutes);
app.use('/', gameRoutes);
app.use('/', commentRoutes);
app.use('/', paymentRoutes);
app.use('/', shopRoutes);
app.use('/', systemRoutes);
app.use('/', feedbackRoutes);

app.get('/health', (req: Request, res: Response) => {
  res.json({
    code: 200,
    msg: 'Server is healthy',
    data: {
      status: 'ok',
      timestamp: new Date().toISOString(),
      version: '1.0.0'
    }
  });
});

app.use(notFoundHandler);
app.use(errorHandler);

io.on('connection', (socket) => {
  logger.info('New client connected', { socketId: socket.id });
  
  const connectionCount = io.sockets.sockets.size;
  stateManager.setConnectionCount(connectionCount);

  socket.on('join_room', (data: { room: string; userId: string }) => {
    socket.join(data.room);
    logger.info(`User ${data.userId} joined room ${data.room}`);
  });

  socket.on('leave_room', (data: { room: string; userId: string }) => {
    socket.leave(data.room);
    logger.info(`User ${data.userId} left room ${data.room}`);
  });

  socket.on('send_message', (data: { room: string; userId: string; nickname: string; message: string }) => {
    io.to(data.room).emit('receive_message', {
      userId: data.userId,
      nickname: data.nickname,
      message: data.message,
      timestamp: new Date().toISOString()
    });
  });

  socket.on('friend_request', (data: { toUserId: string; fromUserId: string; fromNickname: string }) => {
    io.to(data.toUserId).emit('receive_friend_request', {
      fromUserId: data.fromUserId,
      fromNickname: data.fromNickname,
      timestamp: new Date().toISOString()
    });
  });

  socket.on('game_invite', (data: { toUserId: string; fromUserId: string; gameId: string; gameName: string; fromNickname: string }) => {
    io.to(data.toUserId).emit('receive_game_invite', {
      fromUserId: data.fromUserId,
      fromNickname: data.fromNickname,
      gameId: data.gameId,
      gameName: data.gameName,
      timestamp: new Date().toISOString()
    });
  });

  socket.on('disconnect', () => {
    logger.info('Client disconnected', { socketId: socket.id });
    const count = io.sockets.sockets.size;
    stateManager.setConnectionCount(count);
  });
});

const PORT = config.port;

httpServer.listen(PORT, () => {
  logger.info(`Server is running on port ${PORT} in ${config.nodeEnv} mode`);
  startPomeloServer();
  
  console.log('\n========================================');
  console.log('  Multiplayer Master Server Started!  ');
  console.log('========================================');
  console.log(`\nServer listening on http://localhost:${PORT}`);
  console.log(`Environment: ${config.nodeEnv}`);
  console.log('\n🎮 Interactive Console Commands:');
  console.log('  /help          - Show all commands');
  console.log('  /status        - Show server statistics');
  console.log('  /config        - Show configuration');
  console.log('  /logs          - Show logs status');
  console.log('  /toggle-logs   - Enable/disable console logs');
  console.log('  /set-message   - Change notice message');
  console.log('  /google-mode   - Change auth mode (strict/permissive)');
  console.log('  /clear         - Clear console');
  console.log('  /exit          - Stop server');
  console.log('========================================\n');
  
  const consoleCommands = new ConsoleCommands(io);
});

export default app;
