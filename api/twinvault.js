import app from '../server/src/app.js';

const routeParam = '__twinvault_route';

export default function handler(req, res) {
  const incoming = new URL(req.url, 'http://localhost');
  if (incoming.pathname === '/api/twinvault') {
    const route = incoming.searchParams.get(routeParam) ?? req.query?.[routeParam];
    // Accept only the paths routed by vercel.json; do not use the input as a URL.
    if (route !== '/health' && !(typeof route === 'string' && /^\/api\/v1(?:\/[\w-]+)*\/?$/.test(route))) {
      res.statusCode = 404;
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify({ error: 'Route not found.' }));
    }
    incoming.pathname = route;
  }
  incoming.searchParams.delete(routeParam);
  req.url = `${incoming.pathname}${incoming.search}`;
  return app(req, res);
}
