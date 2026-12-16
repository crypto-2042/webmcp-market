import { readFileSync } from 'node:fs';
import { HEADER_RULES, renderHeadersFile } from '../packages/generator/src/headers.ts';

// The release artifact and server must use the same reviewed header policy.
if (readFileSync('dist/_headers', 'utf8') !== renderHeadersFile()) {
  throw new Error('The site header policy does not match this checkout.');
}

const locations = HEADER_RULES.map(({ pattern, headers }) => {
  const prefix = pattern.slice(0, -1);
  const directives = headers.map((header) => {
    const [name, value] = header.split(': ', 2);
    // Let Nginx set the MIME type once, and keep its HTML errors out of JSON responses.
    if (name === 'Content-Type') return 'charset utf-8; charset_types application/json;';
    // Never cache a missing asset for a year.
    const always = name === 'Cache-Control' && prefix === '/assets/' ? '' : ' always';
    return `add_header ${name} "${value}"${always};`;
  });
  return `location ${prefix} {
      ${directives.join('\n      ')}
      try_files $uri $uri/ =404;
    }`;
});

process.stdout.write(`worker_processes auto;
pid /tmp/nginx.pid;
events {}
http {
  include /etc/nginx/mime.types;
  access_log /dev/stdout;
  error_log /dev/stderr;
  client_body_temp_path /tmp/client;
  proxy_temp_path /tmp/proxy;
  fastcgi_temp_path /tmp/fastcgi;
  uwsgi_temp_path /tmp/uwsgi;
  scgi_temp_path /tmp/scgi;
  server {
    listen 8080;
    root /srv/market;
    absolute_redirect off;
    location = /_headers { return 404; }
    ${locations.join('\n    ')}
  }
}
`);
