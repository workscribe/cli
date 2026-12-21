// Preloaded (`node --require`) when a test runs the real entry under tsx: tsup defines this at build time, and
// src/main.ts reads it, so without it the entry throws before it parses a word
globalThis.__WORKSCRIBE_VERSION__ = '0.0.0-test'
