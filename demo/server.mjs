// A small tea shop with a real bug at checkout, for trying the recorder on.
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';

const PAGES = { '/': 'index.html', '/checkout': 'checkout.html', '/shop.css': 'shop.css', '/shop.js': 'shop.js', '/checkout.js': 'checkout.js' };
const TYPES = { html: 'text/html', css: 'text/css', js: 'text/javascript' };

const COUPONS = { MONSOON10: 10 };

async function readJson(request) {
  let body = '';
  for await (const chunk of request) body += chunk;
  return JSON.parse(body);
}

/** @param {{ fixed?: boolean }} options fixed: serve the shop with the coupon bug repaired */
export function createShop({ fixed = false } = {}) {
  return createServer(async (request, response) => {
    const { pathname } = new URL(request.url, 'http://shop');
    const json = (status, data, headers = {}) => {
      response.writeHead(status, { 'content-type': 'application/json', ...headers });
      response.end(JSON.stringify(data));
    };
    if (pathname === '/api/orders' && request.method === 'POST') {
      const order = await readJson(request);
      // The bug: coupons are looked up exactly as typed, so "monsoon10" finds nothing.
      const code = fixed ? order.coupon.toUpperCase() : order.coupon;
      if (code && !Object.hasOwn(COUPONS, code)) {
        return json(500, { title: 'Object reference not set to an instance of an object.', status: 500, detail: `Coupon lookup failed for '${order.coupon}'` },
          { 'x-correlation-id': '7f3c1e52-order-svc' });
      }
      return json(201, { id: 'ct-1042', discount: COUPONS[code] ?? 0 });
    }
    const file = PAGES[pathname];
    if (!file) return response.writeHead(404).end('Not found');
    response.writeHead(200, { 'content-type': TYPES[file.split('.').pop()] });
    return response.end(await readFile(fileURLToPath(new URL(file, import.meta.url))));
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT ?? 4173);
  createShop().listen(port, 'localhost', () => console.log(`Tea shop on http://localhost:${port}\nThe bug: use the coupon monsoon10, in small letters, at checkout.`));
}
