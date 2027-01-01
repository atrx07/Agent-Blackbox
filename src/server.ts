import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { readdir, readFile, realpath, lstat } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { claude } from './adapters/claude.js';
import { capture, replay } from './core/index.js';
import { demo, example } from './demo.js';
import type { Recording } from './model.js';

async function discover(directory: string) {
  const list: Recording[] = [];
  const files = new Map<string, string>();
  const root = await realpath(directory).catch(() => null);
  let projects = 0;
  async function walk(dir: string, project?: string) {
    const entries = await readdir(dir, {withFileTypes:true}).catch(() => []);
    for (const entry of entries) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) await walk(path, project ?? `Project ${++projects}`);
      if (!entry.isFile() || !entry.name.endsWith('.jsonl')) continue;
      const stat = await lstat(path).catch(() => null);
      if (!stat?.isFile()) continue;
      const id = randomUUID();
      files.set(id, path);
      list.push({ id, project:project ?? 'Ungrouped', modified:stat.mtimeMs, title:`Session ${list.length+1}` });
    }
  }
  if (root) await walk(root);
  list.sort((a,b) => b.modified - a.modified);
  return {list, files};
}

const assets: Record<string,string> = {
  '/':'web/index.html', '/style.css':'web/style.css', '/app.js':'dist/web/app.js',
  '/src/core/analysis.js':'dist/src/core/analysis.js',
  '/format.js':'dist/web/format.js', '/export.js':'dist/web/export.js', '/charts.js':'dist/web/charts.js', '/icons.js':'dist/web/icons.js',
};
export async function blackbox(directory?: string, indexDirectory?: string) {
  const {list, files} = directory ? await discover(directory) : {list:[],files:new Map<string,string>()};
  const index = directory && indexDirectory
    ? new (await import('./storage/index.js')).SessionIndex(indexDirectory) : undefined;
  const server = createServer(async (req,res) => {
    const host = `127.0.0.1:${req.socket.localPort}`;
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Cross-Origin-Resource-Policy','same-origin');
    res.setHeader('Referrer-Policy','no-referrer');
    const send = (status: number, type: string, body: string) => {
      res.writeHead(status, {'Content-Type': `${type}; charset=utf-8`});
      res.end(body);
    };
    const json = (data: unknown) => send(200,'application/json',JSON.stringify(data));
    const path = req.url ?? '';
    try {
      if (req.method !== 'GET' || req.headers.host !== host ||
        (req.headers.origin && req.headers.origin !== `http://${host}`) || req.headers['sec-fetch-site'] === 'cross-site') {
        return send(403,'text/plain','Not allowed');
      }
      if (Object.hasOwn(assets,path)) {
        const type = path === '/' ? 'text/html' : path.endsWith('.css') ? 'text/css' : 'text/javascript';
        return send(200,type,await readFile(assets[path],'utf8'));
      }
      if (path === '/api/sessions') {
        res.setHeader('X-Blackbox-Index', index ? 'enabled' : 'off');
        return json([...list, demo]);
      }
      if (path === '/api/sessions/demo') return json(await example());
      const file = files.get(/^\/api\/sessions\/([a-f0-9-]+)$/.exec(path)?.[1] ?? '');
      if (file && await realpath(file) === file && (await lstat(file)).isFile()) {
        if (index) {
          const { trace, mode } = await index.load(file);
          res.setHeader('X-Blackbox-Index', mode);
          return json(replay(trace));
        }
        const input = createReadStream(file, {encoding:'utf8'});
        const lines = createInterface({input, crlfDelay:Infinity});
        try { return json(replay(await capture(claude, lines))); } finally { input.destroy(); }
      }
      send(404,'text/plain','Not found');
    } catch { send(500,'text/plain','Recording unavailable'); }
  });
  server.once('close', () => index?.close());
  return server;
}

async function main() {
  const indexDirectory = join(homedir(), '.agent-blackbox');
  if (process.argv.includes('--clear-index')) {
    if (existsSync(join(indexDirectory, 'index.sqlite'))) {
      const { SessionIndex } = await import('./storage/index.js');
      const index = new SessionIndex(indexDirectory);
      try { index.clear(); } finally { index.close(); }
    }
    console.log('Blackbox index cleared. Source recordings were not modified.');
    return;
  }
  const port = Number(process.env.PORT || 4317);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    console.error('Invalid PORT'); process.exitCode = 1; return;
  }
  const root = process.argv.includes('--demo') ? undefined : join(homedir(), '.claude', 'projects');
  const indexed = !!root && process.argv.includes('--index');
  const app = await blackbox(root, indexed ? indexDirectory : undefined);
  app.on('error', () => { console.error('Unable to listen. Try another PORT.'); process.exitCode = 1; });
  app.listen(port, '127.0.0.1', () => {
    console.log('Agent Blackbox → http://127.0.0.1:' + port);
    if (indexed) console.log('Local SQLite index enabled for opened recordings.');
  });
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main().catch(() => {
    console.error('Could not start Blackbox. Check local permissions and index compatibility.');
    process.exitCode = 1;
  });
}
