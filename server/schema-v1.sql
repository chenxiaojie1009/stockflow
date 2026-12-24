CREATE TABLE IF NOT EXISTS people (
      id INTEGER PRIMARY KEY, name TEXT NOT NULL, department TEXT NOT NULL,
      phone TEXT NOT NULL, created TEXT NOT NULL, demo INTEGER NOT NULL DEFAULT 0
    );
CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY, person INTEGER REFERENCES people(id), expires INTEGER NOT NULL
    );
CREATE TABLE IF NOT EXISTS records (
      id INTEGER PRIMARY KEY, number TEXT UNIQUE, person INTEGER NOT NULL REFERENCES people(id),
      name TEXT NOT NULL, department TEXT NOT NULL, phone TEXT NOT NULL,
      kind TEXT NOT NULL, items TEXT NOT NULL, purpose TEXT NOT NULL,
      expected TEXT, warehouse TEXT, created TEXT NOT NULL, status TEXT NOT NULL,
      requestKey TEXT NOT NULL, UNIQUE(person, requestKey)
    );
CREATE INDEX IF NOT EXISTS personal_records ON records(person,created DESC);
CREATE INDEX IF NOT EXISTS recent_records ON records(created DESC);
CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY, record INTEGER NOT NULL REFERENCES records(id),
      status TEXT NOT NULL, note TEXT NOT NULL, created TEXT NOT NULL
    );
CREATE INDEX IF NOT EXISTS history ON events(record,id);
