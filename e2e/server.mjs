/**
 * Static file server for the browser tests: the test page and the production bundle, nothing else.
 *
 *   node e2e/server.mjs [port]
 */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const FILES = {
    '/': { path: './page.html', type: 'text/html; charset=utf-8' },
    '/dist/DianaWidget.bundle.js': { path: '../dist/DianaWidget.bundle.js', type: 'text/javascript; charset=utf-8' },
};

const resolve = (path) => fileURLToPath(new URL(path, import.meta.url));
const port = Number(process.argv[2] ?? 41739);

if (!existsSync(resolve(FILES['/dist/DianaWidget.bundle.js'].path))) {
    console.error('dist/DianaWidget.bundle.js is missing. Run "npm run build" first.');
    process.exit(1);
}

createServer(async (request, response) => {
    const file = FILES[new URL(request.url, 'http://localhost').pathname];
    if (!file) {
        response.writeHead(404).end();
        return;
    }
    try {
        const body = await readFile(resolve(file.path));
        response.writeHead(200, { 'Content-Type': file.type, 'Cache-Control': 'no-store' }).end(body);
    } catch (error) {
        response.writeHead(500).end(String(error));
    }
}).listen(port, '127.0.0.1', () => console.log(`Test page on http://127.0.0.1:${port}/`));
