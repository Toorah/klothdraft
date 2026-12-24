// Pairing server: a letterbox where a tablet and a computer leave each other one short note while they link.
// Notes are encrypted with a key that is only in the QR code (src/project/letterbox.ts), are handed out once, and are
// kept in memory for five minutes at most. Nothing is written to disk or logged. Patterns never come here: they go directly from device to device.
//
//   POST /<box>  with a note leaves it, replacing the one that is there
//   POST /<box>  with nothing takes the note: 200 with the note, or 204 if there is none
//   GET  /       says that the server runs
//
// Run it with Node 18 or newer, see server/README.md: node server/pairing.mjs
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';

const BOX = /\/([0-9a-f]{32})$/;
const MAX_NOTE = 2000;
const MAX_NOTES = 1000;
const KEEP_MS = 5 * 60_000;

/** `origin` is the address of the app without a path: other sites cannot use the server. */
export function createPairingServer(origin) {
  /** @type {Map<string, { note: string }>} */
  const notes = new Map();

  return createServer(async (req, res) => {
    const reply = (status, body) =>
      res.writeHead(status, { 'Access-Control-Allow-Origin': origin, 'Cache-Control': 'no-store', 'Content-Type': 'text/plain' }).end(body);
    try {
      if (req.method === 'GET' && req.url === '/') return reply(200, 'ok');
      const box = BOX.exec(req.url)?.[1];
      if (req.method !== 'POST' || !box || req.headers.origin !== origin) return reply(404);
      let note = '';
      for await (const chunk of req.setEncoding('latin1')) {
        note += chunk;
        if (note.length > MAX_NOTE) return reply(413);
      }

      if (note) {
        if (notes.size >= MAX_NOTES && !notes.has(box)) return reply(503);
        const entry = { note };
        notes.set(box, entry);
        setTimeout(() => {
          if (notes.get(box) === entry) notes.delete(box);
        }, KEEP_MS).unref();
        return reply(204);
      }
      const found = notes.get(box);
      notes.delete(box);
      return found ? reply(200, found.note) : reply(204);
    } catch {
      res.destroy(); // the device went away while sending
    }
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const port = Number(process.env.PORT ?? 8787);
  const origin = process.env.APP_ORIGIN ?? 'https://toorah.github.io';
  // Render and Docker stop a program with SIGTERM, which Node ignores as the first process of a container.
  process.on('SIGTERM', () => process.exit(0));
  createPairingServer(origin).listen(port, process.env.HOST, () => console.log(`Pairing server for ${origin} on port ${port}`));
}
