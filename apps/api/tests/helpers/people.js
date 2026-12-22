const request = require('supertest');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const User = require('../../src/models/User');
const Team = require('../../src/models/Team');

const PASSWORD = 'Password@123';
const PASSWORD_HASH = bcrypt.hashSync(PASSWORD, 4); // a cheap hash, made once: these tests create many people

let number = 0;
// insertMany skips the hooks that would hash the hash again and hand out employee numbers
const add = async (name, role, extra = {}) =>
  (await User.insertMany([{ name, email: `${name.toLowerCase().replace(/\s/g, '.')}@x.com`, role, passwordHash: PASSWORD_HASH, employeeId: `T${(number += 1)}`, ...extra }]))[0];

/** Two teams with a manager and an employee each, plus an admin. */
const createCompany = async () => {
  const admin = await add('Admin', 'admin');
  const managerA = await add('Manager A', 'manager');
  const managerB = await add('Manager B', 'manager');
  const teamA = await Team.create({ name: 'Team A', leadUserId: managerA._id });
  const teamB = await Team.create({ name: 'Team B', leadUserId: managerB._id });
  const employeeA = await add('Employee A', 'employee', { teamId: teamA._id });
  const employeeB = await add('Employee B', 'employee', { teamId: teamB._id });
  return { admin, managerA, managerB, teamA, teamB, employeeA, employeeB };
};

const tokenFor = (user, tokenVersion = user.tokenVersion || 0) => jwt.sign({ id: user._id, tokenVersion }, process.env.JWT_SECRET, { expiresIn: '1h' });

/** as(app, user).post('/api/...') sends a signed-in request. */
const as = (app, user, headers = {}) =>
  Object.fromEntries(
    ['get', 'post', 'put', 'patch', 'delete'].map((method) => [
      method,
      (url) => request(app)[method](url).set({ Authorization: `Bearer ${tokenFor(user)}`, 'x-portal-role': user.role, ...headers }),
    ])
  );

/** Connects the way a portal or phone does and keeps every live notice it receives. */
const listen = (port, user) =>
  new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/socket.io/?EIO=4&transport=websocket`);
    const got = [];
    ws.onerror = () => reject(new Error(`${user.name} could not connect`));
    ws.onmessage = ({ data }) => {
      if (data.startsWith('0')) ws.send(`40${JSON.stringify({ token: tokenFor(user) })}`);
      else if (data === '2') ws.send('3');
      else if (data.startsWith('42')) {
        const [event, payload] = JSON.parse(data.slice(2));
        if (event === 'socket:ready') resolve({ got, events: () => got.map((g) => g.event), clear: () => got.splice(0), close: () => ws.close() });
        else got.push({ event, data: payload });
      }
    };
  });

module.exports = { PASSWORD, add, createCompany, tokenFor, as, listen };
