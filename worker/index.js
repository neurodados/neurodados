// Worker do NeuroDados Brasil, na rota clinicaneurobee.com.br/neurodados*.
// Entrega as páginas e os arquivos gerados em dist/site (Static Assets), a API
// (/neurodados/api/v1) e o servidor MCP (/neurodados/mcp). Fora do prefixo, a
// requisição segue para o site da clínica, sem mudança.

import { DADOS } from './gerado/dados.mjs';
import { responderApi } from './api.js';
import { responderMcp } from './mcp.js';

const P = DADOS.prefixo;

const CSP = [
  "default-src 'self'",
  "script-src 'self' https://static.cloudflareinsights.com https://www.googletagmanager.com https://www.clarity.ms https://scripts.clarity.ms",
  "style-src 'self' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  // www.google.com: o Google Analytics manda parte da medição para www.google.com/g/collect.
  "img-src 'self' data: https://*.google-analytics.com https://*.googletagmanager.com https://*.clarity.ms https://c.bing.com https://www.google.com",
  "connect-src 'self' https://cloudflareinsights.com https://*.google-analytics.com https://*.analytics.google.com https://*.googletagmanager.com https://*.clarity.ms https://c.bing.com https://www.google.com",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

const TIPOS = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.jsonl': 'application/x-ndjson; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
};

function extensao(caminho) {
  const m = caminho.match(/\.[a-z0-9]+$/i);
  return m ? m[0].toLowerCase() : '';
}

function cabecalhos(arquivo, url) {
  const ext = extensao(arquivo);
  const h = new Headers({
    'Content-Type': TIPOS[ext] || 'application/octet-stream',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
  });
  if (ext === '.html') {
    h.set('Content-Security-Policy', CSP);
    h.set('X-Frame-Options', 'DENY');
    h.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
    h.set('Cache-Control', 'public, max-age=300');
  } else if ((ext === '.css' || ext === '.js') && url.searchParams.has('v')) {
    h.set('Cache-Control', 'public, max-age=31536000, immutable');
  } else {
    h.set('Cache-Control', 'public, max-age=3600');
    h.set('Access-Control-Allow-Origin', '*');
  }
  // Arquivos de dados, schemas e a Skill não são páginas: ficam fora do índice dos buscadores.
  if (/\/(dados|schemas|skill)\//.test(arquivo)) h.set('X-Robots-Tag', 'noindex');
  if (ext === '.csv' || ext === '.jsonl') {
    h.set('Content-Disposition', `inline; filename="${arquivo.split('/').pop()}"`);
  }
  return h;
}

// Endereço que não existe, mas tem conserto: respostas de IA costumam colar a
// pontuação da frase no link ("/m-chat):", "/satepsi.") e, às vezes, tirar o
// "/bases/" do caminho. Só redireciona para uma página que existe.
const PONTUACAO_NO_FIM = /(?:[.,;:!?)\]}>'"*_`]|%2[29]|%22|%27|%5[dD]|%7[dD]|%3[bB]|%3[aA])+$/;
const BASES = new Set(DADOS.bases.map((b) => (typeof b === 'string' ? b : b.id)));

function candidatos(caminho) {
  const lista = [];
  const semPontuacao = caminho.replace(PONTUACAO_NO_FIM, '');
  for (const c of new Set([caminho, semPontuacao])) {
    if (c !== caminho) lista.push(c);
    const partes = c.slice(P.length + 1).split('/');
    if (partes.length >= 1 && partes.length <= 2 && BASES.has(partes[0])) lista.push(P + '/bases/' + partes.join('/'));
  }
  return [...new Set(lista)].filter((c) => c.length > P.length && c !== caminho);
}

async function existe(env, origem, caminho) {
  const arquivo = caminho === P ? P + '.html' : (extensao(caminho) ? caminho : caminho + '.html');
  const r = await env.ASSETS.fetch(new Request(origem + arquivo, { method: 'HEAD' }));
  return r.status === 200;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const caminho = url.pathname;

    if (caminho !== P && !caminho.startsWith(P + '/')) return fetch(request);
    if (caminho === P + '/api' || caminho === P + '/api/') return Response.redirect(url.origin + P + '/api/v1', 301);
    if (caminho.startsWith(P + '/api/')) return responderApi(request, url, DADOS, env);
    if (caminho === P + '/mcp' || caminho === P + '/mcp/') return responderMcp(request, DADOS, env);

    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response('Método não permitido.', { status: 405, headers: { Allow: 'GET, HEAD' } });
    }
    if (caminho.length > P.length + 1 && caminho.endsWith('/')) {
      return Response.redirect(url.origin + caminho.replace(/\/+$/, '') + url.search, 301);
    }
    if (caminho === P + '/') return Response.redirect(url.origin + P + url.search, 301);

    const arquivo = caminho === P ? P + '.html' : (extensao(caminho) ? caminho : caminho + '.html');
    let resposta = await env.ASSETS.fetch(new Request(url.origin + arquivo, { method: request.method }));
    let status = resposta.status;
    let servido = arquivo;
    if (status === 404) {
      for (const c of candidatos(caminho)) {
        if (await existe(env, url.origin, c)) return Response.redirect(url.origin + c + url.search, 301);
      }
      resposta = await env.ASSETS.fetch(new Request(url.origin + P + '/404.html', { method: request.method }));
      status = 404;
      servido = P + '/404.html';
    }
    return new Response(request.method === 'HEAD' ? null : resposta.body, { status, headers: cabecalhos(servido, url) });
  },
};
