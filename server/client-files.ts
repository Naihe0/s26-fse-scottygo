import express, { type Handler } from 'express';

/** Built scripts and styles, such as map.1a2b3c4d.js: a change renames them. */
const HASHED_FILE = /\.[0-9a-f]{8}\.(?:js|css)(?:\.map)?$/;

/** The built client. Pages are checked on every visit, hashed files never. */
export function clientFiles(directory: string): Handler {
  return express.static(directory, {
    setHeaders: (res, file) => {
      if (HASHED_FILE.test(file))
        res.set('Cache-Control', 'public, max-age=31536000, immutable');
    }
  });
}
