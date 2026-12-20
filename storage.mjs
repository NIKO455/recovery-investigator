import {DatabaseSync} from 'node:sqlite';
import {writeFileSync, renameSync} from 'node:fs';
export function ledger(file) {
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA journal_mode=WAL;
  PRAGMA synchronous=FULL;
  CREATE TABLE IF NOT EXISTS probes(key TEXT PRIMARY KEY,born INTEGER,due INTEGER,expires INTEGER,batch INTEGER);
  CREATE TABLE IF NOT EXISTS tickets(key TEXT,policy TEXT,attempt TEXT,PRIMARY KEY(key,policy,attempt));
  CREATE TABLE IF NOT EXISTS findings(key TEXT PRIMARY KEY,checked INTEGER,extra INTEGER,safe INTEGER);
  CREATE TABLE IF NOT EXISTS windows(batch INTEGER PRIMARY KEY,result TEXT);
  CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY,stamp TEXT,batch INTEGER,stage TEXT,details TEXT);`);
  return db;
}
export function atomic(path, text) {
  writeFileSync(path+'.tmp', text, {flush:true});
  renameSync(path+'.tmp', path);
}
export function transaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const value = fn();
    db.exec('COMMIT');
    return value;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
