// Build the social card (og:image) at site/og.png.
//
// The card is the landing page's character, so it is drawn the way the page
// draws it: three.js, the skinned `wave` clip, the site's own web font. The
// project's software rasterizer does not shade like that, so this needs a
// browser. The script serves scripts/templates/og.html next to site/, prints a
// URL, waits for one browser to open it, writes the PNG it posts back and exits.
//
// The GPU and font rasterizer are the browser's, so the committed PNG is the
// artifact of record: a rebuild elsewhere can differ by a few pixels.
//
//   pnpm build:og      # then open the printed URL
//
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { dirname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const site = join(root, 'site');
const W = 1200, H = 630;
const TYPES = { css: 'text/css', html: 'text/html; charset=utf-8', glb: 'model/gltf-binary' };

const server = createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  try {
    if (req.method === 'POST' && path === '/save') {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const png = Buffer.from(Buffer.concat(chunks).toString('latin1').split(',')[1], 'base64');
      const meta = await sharp(png).metadata();
      if (meta.width !== W || meta.height !== H) throw new Error(`the page drew ${meta.width}x${meta.height}, expected ${W}x${H}`);
      const info = await sharp(png).flatten({ background: '#aebbff' }).png({ compressionLevel: 9 }).toFile(join(site, 'og.png'));
      res.end('ok');
      console.log(`  og.png  ${W}x${H}  ${Math.round(info.size / 1000)} KB`);
      server.close();
      server.closeAllConnections();
      return;
    }
    const file = path === '/' ? join(root, 'scripts/templates/og.html') : normalize(join(site, path));
    if (path !== '/' && !file.startsWith(site + sep)) throw new Error('outside site/');
    const body = await readFile(file);
    res.setHeader('content-type', TYPES[file.split('.').pop()] ?? 'application/octet-stream');
    res.end(body);
  } catch (e) {
    res.statusCode = req.method === 'POST' ? 500 : 404;
    res.end(String(e.message));
    if (req.method === 'POST') console.error(e.message);
  }
});
server.listen(Number(process.env.PORT || 8874), '127.0.0.1', () => console.log(`open http://localhost:${server.address().port}/ to draw the card`));
