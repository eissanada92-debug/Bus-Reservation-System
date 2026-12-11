// name=seed.js
const bcrypt = require('bcrypt');
const { getDb, init } = require('./db');

function now() { return Math.floor(Date.now() / 1000); }

(async () => {
  await init();
  const db = await getDb();

  const insertUser = async (u, p) => {
    try {
      await db.run('INSERT OR IGNORE INTO users (username, password_hash) VALUES (?, ?)', [u, p]);
    } catch (e) { /* ignore */ }
  };

  const pw1 = await bcrypt.hash('P@ssw0rd', 10);
  const pw2 = await bcrypt.hash('secret', 10);
  await insertUser('alice', pw1);
  await insertUser('bob', pw2);

  const ips = ['203.0.113.5','198.51.100.12','192.0.2.45','203.0.113.9','198.51.100.99'];
  const insertEvent = async (t, ip, username, success, ua) => {
    await db.run('INSERT INTO events (timestamp, ip, username, success, user_agent) VALUES (?, ?, ?, ?, ?)', [t, ip, username, success ? 1 : 0, ua]);
  };

  for (let i = 0; i < 400; i++) {
    const t = now() - Math.floor(Math.random() * 60 * 60 * 24);
    const ip = ips[Math.floor(Math.random() * ips.length)];
    const username = Math.random() < 0.7 ? (Math.random() < 0.5 ? 'alice' : 'bob') : ('user' + Math.floor(Math.random() * 10));
    const success = Math.random() < 0.8;
    await insertEvent(t, ip, username, success, 'seed-agent');
  }

  const burstIp = '198.51.100.77';
  const burstUser = 'victim';
  const base = now() - 30;
  for (let i = 0; i < 12; i++) {
    await insertEvent(base + i, burstIp, burstUser, false, 'bad-bot/1.0');
  }

  const ip2 = '203.0.113.77';
  const user2 = 'alice';
  const base2 = now() - 300;
  for (let i = 0; i < 6; i++) {
    await insertEvent(base2 + i * 20, ip2, user2, false, 'bad-bot/1.0');
  }

  console.log('Seed data inserted into cyberguard.db');
  process.exit(0);
})();