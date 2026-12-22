const { Server } = require('socket.io');
const jwt = require('jsonwebtoken');
const User = require('./models/User');
const { corsOptions } = require('./config/cors');

let io = null;

/**
 * Parses raw Cookie header string into an object.
 */
const parseCookies = (cookieHeader) => {
  const cookies = {};
  if (!cookieHeader) return cookies;
  const items = cookieHeader.split(';');
  for (const item of items) {
    const parts = item.split('=');
    if (parts.length >= 2) {
      const key = parts[0].trim();
      const val = parts.slice(1).join('=').trim();
      cookies[key] = decodeURIComponent(val);
    }
  }
  return cookies;
};

/**
 * Initialize Socket.io with HTTP server.
 */
const initSocket = (server) => {
  io = new Server(server, {
    cors: corsOptions,
    transports: ['websocket', 'polling'],
  });

  // JWT Authentication Middleware for Socket.io
  io.use(async (socket, next) => {
    try {
      let token = socket.handshake.auth?.token;

      // If token not directly passed in handshake auth, parse from cookies
      if (!token) {
        const cookies = parseCookies(socket.handshake.headers?.cookie);
        token = cookies.token_manager || cookies.token_employee || cookies.token_admin;
      }

      if (!token) {
        // Allow unauthenticated guest sockets (e.g. login screen awaiting device request approval)
        socket.isGuest = true;
        return next();
      }

      let decoded;
      try {
        decoded = jwt.verify(token, process.env.JWT_SECRET);
      } catch (err) {
        socket.isGuest = true;
        return next();
      }

      const user = await User.findById(decoded.id).populate('teamId', 'name leadUserId');
      // Same rule as the API: a session ended by a password change or device swap gets no live data.
      if (!user || !user.isActive || (decoded.tokenVersion || 0) !== (user.tokenVersion || 0)) {
        socket.isGuest = true;
        return next();
      }

      socket.user = user;
      next();
    } catch (err) {
      console.error('[Socket Auth Error]:', err.message);
      socket.isGuest = true;
      next();
    }
  });

  io.on('connection', (socket) => {
    // 0. Handle Unauthenticated / Guest Sockets
    if (socket.isGuest || !socket.user) {
      socket.on('join:device_request', (requestId) => {
        if (requestId) {
          const reqIdStr = requestId.toString();
          socket.join(`device_req:${reqIdStr}`);
        }
      });
      return;
    }

    const user = socket.user;
    const userIdStr = user._id.toString();

    // 1. Personal Room
    socket.join(`user:${userIdStr}`);

    // 2. Role room. There is no room for a team: news about a person goes only to the people
    // chosen in services/liveNotices.service.js.
    socket.join({ manager: 'managers', admin: 'admins' }[user.role] || 'employees');

    socket.emit('socket:ready', { userId: userIdStr, role: user.role });
  });

  console.log('⚡ Socket.io initialized successfully');
  return io;
};

/** Closes this person's live connections, for example after their sessions are revoked. */
const disconnectUser = (userId) => {
  if (io) io.in(`user:${userId.toString()}`).disconnectSockets(true);
};

const getIO = () => {
  return io;
};

/**
 * Get all connected (online) user IDs.
 */
const getOnlineUserIds = () => {
  if (!io) return [];
  const ids = new Set();
  for (const [_, socket] of io.sockets.sockets) {
    if (socket.user && socket.user._id) {
      ids.add(socket.user._id.toString());
    }
  }
  return Array.from(ids);
};

/**
 * Emit event to a specific user's personal room.
 */
const emitToUser = (userId, event, data) => {
  if (!io) return;
  const idStr = userId?._id ? userId._id.toString() : userId.toString();
  io.to(`user:${idStr}`).emit(event, data);
};

/**
 * Emit event to all managers. For company settings only: news about a person goes through
 * services/liveNotices.service.js, which picks the managers who may act on them.
 */
const emitToManagers = (event, data) => {
  if (!io) return;
  io.to('managers').emit(event, data);
};

/**
 * Emit event to all admins.
 */
const emitToAdmins = (event, data) => {
  if (!io) return;
  io.to('admins').emit(event, data);
};

/**
 * Emit event to a specific device request room (guest/login listener).
 */
const emitToDeviceRequest = (requestId, event, data) => {
  if (!io || !requestId) return;
  const reqIdStr = requestId?._id ? requestId._id.toString() : requestId.toString();
  io.to(`device_req:${reqIdStr}`).emit(event, data);
};

/** Emit event to every employee. */
const emitToEmployees = (event, data) => {
  if (!io) return;
  io.to('employees').emit(event, data);
};

/**
 * Emit event to everyone who is signed in. Visitors on the sign-in page are connected too, and get nothing.
 */
const emitToAll = (event, data) => {
  emitToEmployees(event, data);
  emitToManagers(event, data);
  emitToAdmins(event, data);
};

module.exports = {
  initSocket,
  getIO,
  getOnlineUserIds,
  disconnectUser,
  emitToUser,
  emitToEmployees,
  emitToManagers,
  emitToAdmins,
  emitToDeviceRequest,
  emitToAll,
};
