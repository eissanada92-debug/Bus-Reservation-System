// name=server.js (مقتطف)
const express = require('express');
const bodyParser = require('body-parser');
const session = require('express-session');
const bcrypt = require('bcrypt');
const PDFDocument = require('pdfkit');
const { getDb, init } = require('./db');

function now() { return Math.floor(Date.now() / 1000); }

(async () => {
  await init();
  const db = await getDb();

  const app = express();
  app.use(bodyParser.json());
  app.use(bodyParser.urlencoded({ extended: true }));
  app.use(session({ secret: 'cyberguard-secret', resave: false, saveUninitialized: true }));
  app.use(express.static('public'));

  async function createAlert(type, severity, description, related_ip = null, related_username = null, event_count = null) {
    await db.run('INSERT INTO alerts (timestamp, type, severity, description, related_ip, related_username, event_count) VALUES (?, ?, ?, ?, ?, ?, ?)', [now(), type, severity, description, related_ip, related_username, event_count]);
  }

  async function checkAlertsForEvent(event) {
    if (event.success) return;

    const oneMin = now() - 60;
    const fiveMin = now() - 300;

    const cntUser1 = (await db.get('SELECT COUNT(*) as c FROM events WHERE username = ? AND success = 0 AND timestamp >= ?', [event.username, oneMin])).c;
    if (cntUser1 >= 10) await createAlert('BruteForceUser', 'HIGH', `Detected ${cntUser1} failed login attempts for user ${event.username} within 1 minute`, null, event.username, cntUser1);

    const cntIp1 = (await db.get('SELECT COUNT(*) as c FROM events WHERE ip = ? AND success = 0 AND timestamp >= ?', [event.ip, oneMin])).c;
    if (cntIp1 >= 10) await createAlert('BruteForceIP', 'HIGH', `Detected ${cntIp1} failed login attempts from IP ${event.ip} within 1 minute`, event.ip, null, cntIp1);

    const cntUser5 = (await db.get('SELECT COUNT(*) as c FROM events WHERE username = ? AND success = 0 AND timestamp >= ?', [event.username, fiveMin])).c;
    if (cntUser5 >= 5 && cntUser5 < 10) await createAlert('SuspiciousUser', 'MEDIUM', `Detected ${cntUser5} failed attempts for user ${event.username} within 5 minutes`, null, event.username, cntUser5);

    const cntIp5 = (await db.get('SELECT COUNT(*) as c FROM events WHERE ip = ? AND success = 0 AND timestamp >= ?', [event.ip, fiveMin])).c;
    if (cntIp5 >= 5 && cntIp5 < 10) await createAlert('SuspiciousIP', 'MEDIUM', `Detected ${cntIp5} failed attempts from IP ${event.ip} within 5 minutes`, event.ip, null, cntIp5);
  }

  app.post('/api/login', async (req, res) => {
    const { username, password } = req.body;
    const ip = req.headers['x-forwarded-for'] || req.connection.remoteAddress || req.ip;
    const userAgent = req.get('User-Agent') || '';

    const user = await db.get('SELECT * FROM users WHERE username = ?', [username]);
    let success = 0;
    if (user) {
      const ok = await bcrypt.compare(password, user.password_hash);
      success = ok ? 1 : 0;
    } else {
      success = 0;
    }

    const ts = now();
    await db.run('INSERT INTO events (timestamp, ip, username, success, user_agent) VALUES (?, ?, ?, ?, ?)', [ts, ip, username, success, userAgent]);

    const event = { timestamp: ts, ip, username, success, user_agent: userAgent };
    if (!success) await checkAlertsForEvent(event);

    if (success) req.session.user = username;

    res.json({ success: !!success });
  });

  // مثال لبقية الroutes: استخدم db.all و db.get مع await كما فعلنا أعلاه.

  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => {
    console.log(`CyberGuard server running on http://localhost:${PORT}`);
  });
})();