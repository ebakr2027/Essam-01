// Compatibility barrel: the implementation now lives in ./db/*
// Split by concern (connection, store, audit, sessions, backup, migration, reset, sync).
export * from './db/index.js'
