// Starter app for the family hub: serves the page, its word files, and a home screen card.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const words = {
  en: JSON.parse(fs.readFileSync(path.join(__dirname, 'locales/en.json'), 'utf8')),
  gu: JSON.parse(fs.readFileSync(path.join(__dirname, 'locales/gu.json'), 'utf8')),
};
const both = (key) => ({ en: words.en[key], gu: words.gu[key] });
const page = fs.readFileSync(path.join(__dirname, 'public/index.html'));

const send = (res, code, type, body) => {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-cache' });
  res.end(body);
};

http.createServer((req, res) => {
  const { pathname } = new URL(req.url, 'http://app');
  if (pathname === '/') return send(res, 200, 'text/html; charset=utf-8', page);
  if (pathname === '/words') return send(res, 200, 'application/json', JSON.stringify(words));
  if (pathname === '/widget') {
    // Up to 5 lines. tone is optional: good, warn or bad.
    return send(res, 200, 'application/json', JSON.stringify({
      lines: [{ text: both('widget.text'), detail: both('widget.detail'), tone: 'good' }],
    }));
  }
  return send(res, 404, 'text/plain', 'not found');
}).listen(3000, () => console.log('Listening on 3000'));
