const path = require('path');
const sqlite3 = require('sqlite3');
const { open } = require('sqlite');

let database;

async function getDb() {
  if (!database) {
    database = open({
      filename: path.join(__dirname, 'cyberguard.db'),
      driver: sqlite3.Database,
    });
  }

  return database;
}

async function init() {
  const db = await getDb();

  await db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      timestamp INTEGER NOT NULL,
      ip TEXT,
      username TEXT,
      success INTEGER NOT NULL,
      user_agent TEXT
    );

    CREATE TABLE IF NOT EXISTS alerts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      timestamp INTEGER NOT NULL,
      type TEXT NOT NULL,
      severity TEXT NOT NULL,
      description TEXT NOT NULL,
      related_ip TEXT,
      related_username TEXT,
      event_count INTEGER
    );

    CREATE INDEX IF NOT EXISTS idx_events_username_timestamp
      ON events (username, timestamp);
    CREATE INDEX IF NOT EXISTS idx_events_ip_timestamp
      ON events (ip, timestamp);
  `);
}

module.exports = { getDb, init };
