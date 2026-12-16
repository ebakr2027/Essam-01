import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  closeDbConnection
} from './connection.js'

const __filename = fileURLToPath(import.meta.url)

const __dirname = path.dirname(__filename)

const ROOT_DIR = path.resolve(__dirname, '..', '..')


const DATA_DIR = path.join(ROOT_DIR, 'server', 'data')

const BACKUPS_DIR = path.join(DATA_DIR, 'backups')


let customDbPath = process.env.MEAT_FACTORY_DB_PATH || null

let customLegacyJsonDb = process.env.MEAT_FACTORY_JSON_PATH || null

let customLegacyJsonAudit = process.env.MEAT_FACTORY_AUDIT_PATH || null

let customBackupsPath = process.env.MEAT_FACTORY_BACKUPS_PATH || null


export function getBackupsPath() {
  return customBackupsPath || BACKUPS_DIR
}


export function setBackupsPath(newPath) {
  customBackupsPath = newPath
}


export function setDbPath(newPath) {
  closeDbConnection()
  customDbPath = newPath
}


export function getDbPath() {
  return customDbPath || path.join(DATA_DIR, 'meat_factory.db')
}


export function setLegacyJsonPaths(jsonPath, auditPath) {
  customLegacyJsonDb = jsonPath
  customLegacyJsonAudit = auditPath
}


export function getLegacyJsonDbPath() {
  return customLegacyJsonDb || path.join(DATA_DIR, 'meat_factory_db.json')
}


export function getLegacyJsonAuditPath() {
  return customLegacyJsonAudit || path.join(DATA_DIR, 'audit_logs.json')
}

// Ensure directory tree exists

export function ensureDirs() {
  const currentDbDir = path.dirname(getDbPath())
  if (!fs.existsSync(currentDbDir)) {
    fs.mkdirSync(currentDbDir, { recursive: true })
  }
  const backupsPath = getBackupsPath()
  if (!fs.existsSync(backupsPath)) {
    fs.mkdirSync(backupsPath, { recursive: true })
  }
}

