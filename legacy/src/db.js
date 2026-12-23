import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const CRITERIA = ['price', 'treatment', 'availability', 'location'];

export function emptyAggregate() {
  return {
    count: 0,
    overall: null,
    criteria: {
      price: null,
      treatment: null,
      availability: null,
      location: null,
    },
  };
}

function round2(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function mapAggregate(row) {
  if (!row || !row.n) return emptyAggregate();
  return {
    count: Number(row.n),
    overall: round2(Number(row.overall)),
    criteria: {
      price: round2(Number(row.price)),
      treatment: round2(Number(row.treatment)),
      availability: round2(Number(row.availability)),
      location: round2(Number(row.location)),
    },
  };
}

function normaliseAggregate(row) {
  return { ...mapAggregate(row) };
}

/**
 * Open the SQLite store used for visitor ratings.
 * Only keyed hashes of random device tokens are stored, never IPs or MACs.
 */
export function openDatabase(dbPath) {
  if (dbPath !== ':memory:') {
    mkdirSync(dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA busy_timeout = 5000;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS ratings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      pharmacy_id TEXT NOT NULL,
      device_hash TEXT NOT NULL,
      price INTEGER NOT NULL CHECK (price BETWEEN 1 AND 5),
      treatment INTEGER NOT NULL CHECK (treatment BETWEEN 1 AND 5),
      availability INTEGER NOT NULL CHECK (availability BETWEEN 1 AND 5),
      location INTEGER NOT NULL CHECK (location BETWEEN 1 AND 5),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (pharmacy_id, device_hash)
    );
    CREATE INDEX IF NOT EXISTS idx_ratings_pharmacy ON ratings (pharmacy_id);
    CREATE INDEX IF NOT EXISTS idx_ratings_device ON ratings (device_hash);
  `);

  const statements = {
    aggregates: db.prepare(`
      SELECT
        pharmacy_id,
        COUNT(*) AS n,
        AVG(price) AS price,
        AVG(treatment) AS treatment,
        AVG(availability) AS availability,
        AVG(location) AS location,
        AVG((price + treatment + availability + location) / 4.0) AS overall
      FROM ratings
      GROUP BY pharmacy_id
    `),
    totals: db.prepare(`
      SELECT COUNT(*) AS total_ratings, COUNT(DISTINCT pharmacy_id) AS rated_pharmacies FROM ratings
    `),
    deviceRatings: db.prepare(`
      SELECT pharmacy_id, price, treatment, availability, location, created_at, updated_at
      FROM ratings WHERE device_hash = ?
    `),
    findOne: db.prepare(`
      SELECT id FROM ratings WHERE pharmacy_id = ? AND device_hash = ?
    `),
    insert: db.prepare(`
      INSERT INTO ratings (pharmacy_id, device_hash, price, treatment, availability, location, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `),
    update: db.prepare(`
      UPDATE ratings
      SET price = ?, treatment = ?, availability = ?, location = ?, updated_at = ?
      WHERE pharmacy_id = ? AND device_hash = ?
    `),
    oneForDevice: db.prepare(`
      SELECT price, treatment, availability, location, created_at, updated_at
      FROM ratings WHERE pharmacy_id = ? AND device_hash = ?
    `),
  };

  return {
    /** Map of pharmacy_id -> aggregate object, including only rated pharmacies. */
    listAggregates() {
      const out = new Map();
      for (const row of statements.aggregates.all()) {
        out.set(row.pharmacy_id, normaliseAggregate(row));
      }
      return out;
    },

    totals() {
      const row = statements.totals.get();
      return {
        total_ratings: Number(row?.total_ratings ?? 0),
        rated_pharmacies: Number(row?.rated_pharmacies ?? 0),
      };
    },

    /** Map of pharmacy_id -> individual criteria for one device. */
    ratingsForDevice(deviceHash) {
      const out = new Map();
      if (!deviceHash) return out;
      for (const row of statements.deviceRatings.all(deviceHash)) {
        out.set(row.pharmacy_id, {
          price: row.price,
          treatment: row.treatment,
          availability: row.availability,
          location: row.location,
          created_at: row.created_at,
          updated_at: row.updated_at,
        });
      }
      return out;
    },

    createRating(pharmacyId, deviceHash, values) {
      const existing = statements.findOne.get(pharmacyId, deviceHash);
      if (existing) return { ok: false, reason: 'duplicate' };
      const now = new Date().toISOString();
      try {
        statements.insert.run(
          pharmacyId,
          deviceHash,
          values.price,
          values.treatment,
          values.availability,
          values.location,
          now,
          now,
        );
      } catch (error) {
        if (String(error?.message ?? '').includes('UNIQUE constraint failed')) {
          return { ok: false, reason: 'duplicate' };
        }
        throw error;
      }
      return { ok: true, created_at: now };
    },

    updateRating(pharmacyId, deviceHash, values) {
      const now = new Date().toISOString();
      const result = statements.update.run(
        values.price,
        values.treatment,
        values.availability,
        values.location,
        now,
        pharmacyId,
        deviceHash,
      );
      return { ok: Number(result.changes) > 0, updated_at: now };
    },

    getOneForDevice(pharmacyId, deviceHash) {
      const row = statements.oneForDevice.get(pharmacyId, deviceHash);
      if (!row) return null;
      return {
        price: row.price,
        treatment: row.treatment,
        availability: row.availability,
        location: row.location,
        created_at: row.created_at,
        updated_at: row.updated_at,
      };
    },

    close() {
      db.close();
    },
  };
}
