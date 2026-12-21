// Monta o portal, os downloads e os dados do Worker.
//   node scripts/construir.mjs              prévia: todos os registros, com o rascunho marcado, noindex e sem medição
//   node scripts/construir.mjs --publicar   o que vai ao ar: só registros no ar, depois do validador
//                                           e com todo texto igual ao último aprovado
// Saída: dist/site/ (os arquivos do Worker) e worker/gerado/dados.mjs.

import { mkdirSync, rmSync, writeFileSync, readFileSync, existsSync, readdirSync, copyFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { carregarBases, RAIZ, SITE, URL_BASE, PASTA_SCHEMAS, urlRegistro, urlApiRegistro } from './lib/dados.mjs';
import { coletarTextos, diferencas, CAMINHO_SKILL } from './lib/textos.mjs';
import * as T from '../portal/textos.mjs';
import * as M from '../portal/modelo.mjs';
import { DIST } from './lib/ambiente.mjs';
import { carregarObservatorio, montarDadosObservatorio, COLETA, COLUNAS_VALOR, PERIODOS_PARCIAIS, PERIODOS_PRELIMINARES, UFS } from './lib/observatorio.mjs';
import * as OB from '../portal/observatorio.mjs';

const PUBLICAR = process.argv.includes('--publicar');
const SITE_DIR = join(DIST, 'site');
const ND = join(SITE_DIR, SITE.prefixo.slice(1));

function gravar(caminho, conteudo) {
  mkdirSync(dirname(caminho), { recursive: true });
  writeFileSync(caminho, conteudo);
}
const hash = (b) => createHash('sha256').update(b).digest('hex').slice(0, 10);

// 1. Portão da publicação.
if (PUBLICAR) {
  const v = spawnSync(process.execPath, [join(RAIZ, 'scripts', 'validar.mjs')], { stdio: 'inherit' });
  if (v.status !== 0) { console.error('\nO validador achou erro: nada foi montado.'); process.exit(1); }
  const caminhoAprovados = join(RAIZ, '..', 'TEXTOS-APROVADOS.json');
  if (!existsSync(caminhoAprovados)) { console.error('Falta o TEXTOS-APROVADOS.json: os textos ainda não foram aprovados.'); process.exit(1); }
  const aprovados = JSON.parse(readFileSync(caminhoAprovados, 'utf8')).textos;
  const { novos, alterados } = diferencas(coletarTextos({ somenteNoAr: true }), aprovados);
  if (novos.length || alterados.length) {
    console.error('Texto diferente do último aprovado (rode node scripts/textos.mjs e leve à aprovação):');
    for (const k of [...alterados, ...novos].slice(0, 40)) console.error('  ' + k);
    process.exit(1);
  }
}

// 2. O que entra.
const naLista = (r) => (PUBLICAR ? ['publicado', 'desatualizado'].includes(r.estado) : r.estado !== 'arquivado');
const comPagina = (r) => (PUBLICAR ? ['publicado', 'desatualizado', 'arquivado'].includes(r.estado) : true);
// Uma base só aparece quando tem registro: na publicação, registro no ar.
const bases = carregarBases().filter((b) => b.registros.some((r) => comPagina(r.dados)));
// Relação só com registro que tem página nesta montagem: sem isso, o registro no ar
// apontaria para um rascunho que não foi publicado.
const idsComPagina = new Set(bases.flatMap((b) => b.registros.map((r) => r.dados).filter(comPagina).map((r) => r.id)));
const limpo = (base, r) => {
  const { $schema, id, slug, ...resto } = r;
  const saida = { id, slug, url: urlRegistro(base, slug), api_url: urlApiRegistro(base, slug), ...resto };
  if (saida.relacionados) saida.relacionados = saida.relacionados.filter((x) => idsComPagina.has(x.id));
  return saida;
};

rmSync(DIST, { recursive: true, force: true });
mkdirSync(ND, { recursive: true });

const css = readFileSync(join(RAIZ, 'portal', 'estilo.css'));
const medicao = readFileSync(join(RAIZ, 'portal', 'medicao.js'));
const tema = readFileSync(join(RAIZ, 'portal', 'tema.js'));
gravar(join(ND, 'estilo.css'), css);
gravar(join(ND, 'medicao.js'), medicao);
gravar(join(ND, 'tema.js'), tema);
copyFileSync(join(RAIZ, 'portal', 'marca.svg'), join(ND, 'marca.svg'));
copyFileSync(join(RAIZ, 'portal', 'fyven-marca.webp'), join(ND, 'fyven-marca.webp'));

const ctx = {
  prefixo: SITE.prefixo, urlBase: URL_BASE, origem: SITE.origem, cssV: hash(css), medicaoV: hash(medicao), temaV: hash(tema),
  previa: !PUBLICAR, gtm: PUBLICAR ? SITE.gtm : '',
  privacidade: SITE.privacidade, email: SITE.email, mantenedorUrl: SITE.mantenedorUrl, mantenedorId: SITE.mantenedorId,
  github: SITE.github, huggingface: SITE.huggingface, revisoresLd: SITE.revisoresLd,
};

const listaPorBase = new Map();
const paginasPorBase = new Map();
const indice = new Map();
const resumos = [];
for (const b of bases) {
  const lista = b.registros.map((r) => r.dados).filter(naLista);
  const paginas = b.registros.map((r) => r.dados).filter(comPagina);
  listaPorBase.set(b.id, lista);
  paginasPorBase.set(b.id, paginas);
  for (const r of paginas) indice.set(r.id, { nome: r.sigla ? `${r.nome} (${r.sigla})` : r.nome, url: urlRegistro(b.id, r.slug) });
  resumos.push(M.resumoBase(ctx, b, lista));
}
// As bases no ar, para a coluna do rodapé de todas as páginas.
ctx.bases = resumos.map((b) => ({ nome: b.nome, url: b.url }));

// O Observatório: as fichas no ar e os números da coleta, em dados/observatorio. Sem ficha no ar,
// ou na prévia sem a coleta nesta máquina, o portal sai sem ele (sem o item no menu).
const observatorio = carregarObservatorio();
const fichasObs = observatorio.fichas.map((f) => f.dados).filter((f) => (PUBLICAR ? ['publicado', 'desatualizado'].includes(f.estado) : f.estado !== 'arquivado'));
let ob = null;
let montagemObs = null;
if (fichasObs.length) {
  if (!existsSync(COLETA)) {
    if (PUBLICAR) { console.error(`Falta a coleta do Observatório em ${COLETA}: nada foi montado.`); process.exit(1); }
    console.warn(`Aviso: sem a coleta do Observatório em ${COLETA}; a prévia sai sem ele.`);
  } else {
    montagemObs = await montarDadosObservatorio({ fichas: fichasObs.map((dados) => ({ dados })), destino: join(ND, 'dados', 'observatorio') });
    if (montagemObs.avisos.length) {
      console.error(`O Observatório tem ${montagemObs.avisos.length} linha(s) com problema na coleta:`);
      for (const a of montagemObs.avisos.slice(0, 20)) console.error('  ' + a);
      if (PUBLICAR) process.exit(1);
    }
    ob = OB.prepararObservatorio({ meta: observatorio.meta, fichas: fichasObs, linhas: montagemObs.linhasDasPaginas, territorios: montagemObs.territorios });
    ctx.observatorio = true;
  }
}

// 3. Páginas.
const sitemap = [];
const pagina = (arquivo, html, caminho, lastmod) => {
  gravar(arquivo, html);
  if (caminho !== null) sitemap.push({ loc: URL_BASE + caminho, lastmod });
};
const maisRecente = bases.map((b) => b.dataset.atualizado_em).sort().at(-1);
pagina(join(SITE_DIR, 'neurodados.html'), M.paginaInicio(ctx, resumos), '', maisRecente);
pagina(join(ND, 'sobre.html'), M.paginaTexto(ctx, 'sobre', '/sobre'), '/sobre', maisRecente);
pagina(join(ND, 'governanca.html'), M.paginaTexto(ctx, 'governanca', '/governanca'), '/governanca', maisRecente);
pagina(join(ND, 'licencas.html'), M.paginaTexto(ctx, 'licencas', '/licencas'), '/licencas', maisRecente);
pagina(join(ND, 'contribuicoes.html'), M.paginaTexto(ctx, 'contribuicoes', '/contribuicoes'), '/contribuicoes', maisRecente);
pagina(join(ND, 'metodologia.html'), M.paginaMetodologia(ctx), '/metodologia', maisRecente);
pagina(join(ND, 'regulacao-de-neurodados.html'), M.paginaRegulacao(ctx), '/regulacao-de-neurodados', '2026-11-09');
pagina(join(ND, 'bases.html'), M.paginaBases(ctx, resumos), '/bases', maisRecente);
const temInstrumentos = (listaPorBase.get('avaliabase') || []).some((r) => r.categoria === 'instrumento');
pagina(join(ND, 'documentacao.html'), M.paginaDocumentacao(ctx, resumos, { temInstrumentos }), '/documentacao', maisRecente);
pagina(join(ND, 'atualizacoes.html'), M.paginaAtualizacoes(ctx, bases, listaPorBase), '/atualizacoes', maisRecente);
pagina(join(ND, '404.html'), M.pagina404(ctx), null);

for (const [i, b] of bases.entries()) {
  const resumo = resumos[i];
  pagina(join(ND, 'bases', `${b.id}.html`), M.paginaBase(ctx, b, listaPorBase.get(b.id), resumo), `/bases/${b.id}`, b.dataset.atualizado_em);
  for (const r of paginasPorBase.get(b.id)) {
    const html = M.paginaRegistro(ctx, b, r, indice, resumo);
    pagina(join(ND, 'bases', b.id, `${r.slug}.html`), html, r.estado === 'arquivado' ? null : `/bases/${b.id}/${r.slug}`, r.atualizado_em);
  }
}
// A página dos códigos CID-11 e CID-10, a partir dos registros da NeuroBase no ar.
const iNeurobase = bases.findIndex((b) => b.id === 'neurobase');
if (iNeurobase >= 0) {
  pagina(join(ND, 'codigos-cid.html'), M.paginaCodigosCid(ctx, listaPorBase.get('neurobase'), resumos[iNeurobase]), '/codigos-cid', bases[iNeurobase].dataset.atualizado_em);
}

// As páginas do Observatório: a geral, uma por indicador e uma por estado.
if (ob) {
  const lm = ob.meta.atualizado_em;
  pagina(join(ND, 'observatorio.html'), OB.paginaObservatorio(ctx, ob), OB.caminhoObservatorio, lm);
  for (const f of ob.fichas) pagina(join(ND, 'observatorio', `${f.id}.html`), OB.paginaIndicador(ctx, ob, f), OB.caminhoIndicador(f.id), f.atualizado_em);
  for (const uf of ob.ufs) pagina(join(ND, 'observatorio', 'estados', `${uf.sigla.toLowerCase()}.html`), OB.paginaEstado(ctx, ob, uf), OB.caminhoEstado(uf.sigla), lm);
}

// 4. Downloads.
const csvCampo = (v) => {
  const s = v == null ? '' : String(v);
  return /[",\n\r;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const COLUNAS = ['id', 'slug', 'nome', 'sigla', 'categoria', 'definicao', 'nomes_alternativos', 'classificacoes', 'fontes', 'situacao_revisao', 'conferido_em', 'estado', 'versao', 'atualizado_em', 'url'];
// Colunas próprias de cada base, depois das comuns (a NeuroBase não tem).
const lista_ = (v) => (v || []).join('; ');
const COLUNAS_DA_BASE = {
  avaliabase: [
    ['instrumento_nome_original', (r) => r.instrumento?.nome_original],
    ['instrumento_uso', (r) => r.instrumento?.uso],
    ['satepsi_situacao', (r) => r.instrumento?.satepsi?.situacao],
    ['satepsi_normas_validas_ate', (r) => r.instrumento?.satepsi?.normas_validas_ate],
    ['satepsi_consultado_em', (r) => r.instrumento?.satepsi?.consultado_em],
  ],
  intervenbase: [
    ['contextos', (r) => lista_(r.contextos)],
    ['profissionais', (r) => lista_(r.profissionais)],
  ],
  evidenciabase: [
    ['publicacao_titulo', (r) => r.publicacao?.titulo_original],
    ['publicacao_autores', (r) => lista_(r.publicacao?.autores)],
    ['publicacao_ano', (r) => r.publicacao?.ano],
    ['publicacao_veiculo', (r) => r.publicacao?.veiculo],
    ['publicacao_doi', (r) => r.publicacao?.doi],
    ['publicacao_url', (r) => r.publicacao?.url],
    ['temas', (r) => lista_(r.temas)],
  ],
  neurodireitos: [
    ['norma_tipo', (r) => r.norma?.tipo],
    ['norma_numero', (r) => r.norma?.numero],
    ['norma_data', (r) => r.norma?.data],
    ['norma_orgao', (r) => r.norma?.orgao],
    ['norma_ementa', (r) => r.norma?.ementa],
    ['norma_abrangencia', (r) => r.norma?.abrangencia],
    ['norma_uf', (r) => r.norma?.uf],
    ['norma_municipio', (r) => r.norma?.municipio],
    ['vigencia_situacao', (r) => r.norma?.vigencia?.situacao],
    ['vigencia_conferido_em', (r) => r.norma?.vigencia?.conferido_em],
    ['alteracoes', (r) => lista_(r.norma?.vigencia?.alteracoes)],
    ['regulamentada_por', (r) => lista_(r.norma?.regulamentada_por)],
    ['condicoes', (r) => lista_(r.condicoes)],
    ['areas', (r) => lista_(r.areas)],
    ['texto_oficial', (r) => (r.fontes || []).find((f) => f.id === r.norma?.fonte)?.url],
  ],
};
const catalogo = { nome: T.MARCA.nome, url: URL_BASE, mantenedor: { nome: SITE.mantenedor, url: SITE.mantenedorUrl }, bases: [] };
const registrosWorker = {};
for (const [i, b] of bases.entries()) {
  const lista = listaPorBase.get(b.id).map((r) => limpo(b.id, r));
  registrosWorker[b.id] = lista;
  gravar(join(ND, 'dados', `${b.id}.json`), JSON.stringify(lista, null, 2) + '\n');
  gravar(join(ND, 'dados', `${b.id}.jsonl`), lista.map((r) => JSON.stringify(r)).join('\n') + (lista.length ? '\n' : ''));
  const extras = COLUNAS_DA_BASE[b.id] || [];
  const linhas = [[...COLUNAS, ...extras.map(([nome]) => nome)].join(',')];
  for (const r of lista) {
    linhas.push([
      r.id, r.slug, r.nome, r.sigla, r.categoria, r.definicao,
      (r.nomes_alternativos || []).join('; '),
      (r.classificacoes || []).map((c) => `${c.sistema} ${c.codigo}`).join('; '),
      r.fontes.map((f) => f.url).join(' '),
      r.revisao.situacao, r.revisao.conferido_em, r.estado, r.versao, r.atualizado_em, r.url,
      ...extras.map(([, valor]) => valor(r)),
    ].map(csvCampo).join(','));
  }
  gravar(join(ND, 'dados', `${b.id}.csv`), '﻿' + linhas.join('\r\n') + '\r\n');
  const rs = resumos[i];
  catalogo.bases.push({
    id: b.id, nome: b.dataset.nome, titulo: b.dataset.titulo, descricao: b.dataset.descricao, versao: b.dataset.versao,
    atualizado_em: b.dataset.atualizado_em, registros: lista.length, licenca: b.dataset.licenca, url: rs.url, api_url: rs.api,
    downloads: { json: rs.json, jsonl: rs.jsonl, csv: rs.csv, schema: rs.schema },
    ...(b.dataset.doi ? { doi: b.dataset.doi } : {}),
    ...(b.dataset.huggingface ? { huggingface: b.dataset.huggingface } : {}),
  });
}
// As fichas do Observatório para baixar, com os endereços de cada série.
// O negrito das fichas (**...**) é marcação da página: nos dados sai sem ele.
const semNegrito = (o) => JSON.parse(JSON.stringify(o).replace(/\*\*(.+?)\*\*/g, '$1'));
const fichasPublicas = ob ? ob.fichas.map((f) => {
  const { $schema, ...resto } = semNegrito(f);
  return {
    ...resto,
    url: URL_BASE + OB.caminhoIndicador(f.id),
    api_url: `${URL_BASE}/api/v1/indicadores/${f.id}`,
    citar_como: f.citacoes ? Object.fromEntries(f.series.map((s) => [s.id, OB.citacaoDoIndicador(ctx, ob, f, s.id)])) : OB.citacaoDoIndicador(ctx, ob, f),
    series: f.series.map((s) => {
      const a = OB.arquivosDaSerie(s);
      return { ...s, downloads: { brasil: `${URL_BASE}/dados/observatorio/${a.brasil}`, ...(a.local.length ? { por_uf: Object.fromEntries(a.local.map(([uf, arq]) => [uf, `${URL_BASE}/dados/observatorio/${arq}`])) } : {}) } };
    }),
  };
}) : [];
if (ob) {
  gravar(join(ND, 'dados', 'observatorio', 'indicadores.json'), JSON.stringify(fichasPublicas, null, 2) + '\n');
  catalogo.observatorio = {
    nome: T.OBSERVATORIO.h1, versao: ob.meta.versao, atualizado_em: ob.meta.atualizado_em, coleta_em: fichasObs[0].coleta_em,
    indicadores: fichasPublicas.length, url: URL_BASE + OB.caminhoObservatorio, api_url: `${URL_BASE}/api/v1/indicadores`,
    downloads: { fichas: `${URL_BASE}/dados/observatorio/indicadores.json`, territorios: `${URL_BASE}/dados/observatorio/territorios.csv`, schema: `${URL_BASE}/schemas/observatorio-indicador.schema.json` },
    ...(ob.meta.doi ? { doi: ob.meta.doi } : {}),
  };
}
gravar(join(ND, 'dados', 'catalogo.json'), JSON.stringify(catalogo, null, 2) + '\n');
mkdirSync(join(ND, 'schemas'), { recursive: true });
for (const f of readdirSync(PASTA_SCHEMAS).filter((f) => f.endsWith('.json') && (ob || f !== 'observatorio-indicador.schema.json'))) copyFileSync(join(PASTA_SCHEMAS, f), join(ND, 'schemas', f));
if (existsSync(CAMINHO_SKILL)) gravar(join(ND, 'skill', 'SKILL.md'), readFileSync(CAMINHO_SKILL));

// 5. llms.txt e sitemap.
const L = T.LLMS;
const fmt = M.fmt;
const llms = [`# ${T.MARCA.nome}`, '', `> ${L.resumo}`, '', T.AVISO, '', `## ${L.quemFaz}`, ''];
for (const [r, v] of L.itensQuemFaz) llms.push(`- ${r}: ${v}`);
llms.push('', `## ${L.bases}`, '');
for (const rs of resumos) llms.push(`- [${rs.nome}](${rs.url}): ${fmt(L.linhaBase, rs)}`);
for (const [i, b] of bases.entries()) {
  llms.push('', `## ${fmt(L.registros, { nome: b.dataset.nome })}`, '');
  for (const r of listaPorBase.get(b.id).slice().sort((a, c) => a.nome.localeCompare(c.nome, 'pt-BR'))) {
    llms.push(`- [${r.sigla ? `${r.nome} (${r.sigla})` : r.nome}](${urlRegistro(b.id, r.slug)}): ${r.definicao}`);
  }
  if (b.id === 'neurobase') llms.push(`- [${T.CODIGOS_CID.h1}](${URL_BASE}/codigos-cid): ${T.CODIGOS_CID.descricao}`);
}
if (ob) {
  const O = T.OBSERVATORIO;
  llms.push('', `## ${O.llms}`, '', `> ${O.chamada}`, '', O.regraTipos, '');
  for (const f of ob.fichas) llms.push(`- [${f.numero}. ${f.nome}](${URL_BASE}${OB.caminhoIndicador(f.id)}): ${f.aviso}`);
  llms.push('', fmt(O.llmsConsultar, { api: `${URL_BASE}/api/v1` }));
}
const enderecos = {
  api: `${URL_BASE}/api/v1`, openapi: `${URL_BASE}/api/v1/openapi.json`, mcp: `${URL_BASE}/mcp`, skill: `${URL_BASE}/skill/SKILL.md`,
  governanca: `${URL_BASE}/governanca`, metodologia: `${URL_BASE}/metodologia`, licencas: `${URL_BASE}/licencas`, regulacao: `${URL_BASE}/regulacao-de-neurodados`,
  github: SITE.github, huggingface: SITE.huggingface,
};
llms.push('', `## ${L.consultar}`, '');
for (const [r, v] of L.itensConsultar) llms.push(`- ${r}: ${fmt(v, enderecos)}`);
llms.push('', `## ${L.regras}`, '');
for (const [r, v] of L.itensRegras) llms.push(`- ${r}: ${fmt(v, enderecos)}`);
llms.push('', `## ${L.citar}`, '', L.citacao, '');
gravar(join(ND, 'llms.txt'), llms.join('\n'));

const xmlEsc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
gravar(join(ND, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${sitemap.map((u) => `  <url><loc>${xmlEsc(u.loc)}</loc><lastmod>${u.lastmod}</lastmod></url>`).join('\n')}
</urlset>
`);

// 6. OpenAPI e os dados do Worker.
const E = Object.fromEntries(T.PAGINAS.documentacao.api.endpoints);
const MSG = T.MENSAGENS;
const resposta = { 200: { description: 'OK', content: { 'application/json': {} } } };
const openapi = {
  openapi: '3.1.0',
  info: { title: `${T.MARCA.nome} API`, version: '1', description: `${T.MARCA.lema} ${T.AVISO}`, license: { name: 'CC BY 4.0 (dados) e MIT (código)', url: `${URL_BASE}/licencas` } },
  servers: [{ url: `${URL_BASE}/api/v1` }],
  paths: {
    '/': { get: { summary: E['GET /api/v1'], responses: resposta } },
    '/bases': { get: { summary: E['GET /api/v1/bases'], responses: resposta } },
    '/openapi.json': { get: { summary: E['GET /api/v1/openapi.json'], responses: resposta } },
  },
};
for (const b of bases) {
  openapi.paths[`/${b.id}`] = {
    get: {
      summary: E['GET /api/v1/{base}'],
      parameters: [
        { name: 'q', in: 'query', schema: { type: 'string', maxLength: 100 }, description: MSG.parametroQ },
        { name: 'categoria', in: 'query', schema: { type: 'string', enum: Object.keys(T.CATEGORIAS[b.id] || {}) }, description: MSG.parametroCategoria },
        { name: 'pagina', in: 'query', schema: { type: 'integer', minimum: 1, default: 1 }, description: MSG.parametroPagina },
        { name: 'por_pagina', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 }, description: MSG.parametroPorPagina },
        ...(b.id === 'neurodireitos' ? [
          { name: 'condicao', in: 'query', schema: { type: 'string', enum: Object.keys(T.CONDICOES) }, description: MSG.parametroCondicao },
          { name: 'area', in: 'query', schema: { type: 'string', enum: Object.keys(T.AREAS) }, description: MSG.parametroArea },
          { name: 'abrangencia', in: 'query', schema: { type: 'string', enum: Object.keys(T.REGISTRO.norma.abrangencias) }, description: MSG.parametroAbrangencia },
          { name: 'uf', in: 'query', schema: { type: 'string', pattern: '^[A-Za-z]{2}$' }, description: MSG.parametroUf },
        ] : []),
      ],
      responses: { ...resposta, 400: { description: MSG.categoriaDesconhecida } },
    },
  };
  openapi.paths[`/${b.id}/{slug}`] = {
    get: {
      summary: E['GET /api/v1/{base}/{slug}'],
      parameters: [{ name: 'slug', in: 'path', required: true, schema: { type: 'string' }, description: MSG.parametroSlug }],
      responses: { ...resposta, 404: { description: MSG.registroNaoEncontrado } },
    },
  };
}

if (ob) {
  const O = T.OBSERVATORIO;
  const EO = Object.fromEntries(O.endpoints);
  const M_ = O.mensagens;
  openapi.paths['/indicadores'] = { get: { summary: EO['GET /api/v1/indicadores'], responses: resposta } };
  openapi.paths['/indicadores/{id}'] = {
    get: {
      summary: EO['GET /api/v1/indicadores/{id}'],
      parameters: [
        { name: 'id', in: 'path', required: true, schema: { type: 'string', enum: ob.fichas.map((f) => f.id) }, description: M_.parametroIndicador },
        { name: 'territorio', in: 'query', schema: { type: 'string', maxLength: 80 }, description: M_.parametroTerritorio },
        { name: 'periodo', in: 'query', schema: { type: 'string' }, description: M_.parametroPeriodo },
        { name: 'idade', in: 'query', schema: { type: 'string' }, description: M_.parametroIdade },
        { name: 'sexo', in: 'query', schema: { type: 'string', enum: ['total', 'masculino', 'feminino'] }, description: M_.parametroSexo },
        { name: 'recorte', in: 'query', schema: { type: 'string' }, description: M_.parametroRecorte },
      ],
      responses: { ...resposta, 400: { description: M_.territorioAmbiguo }, 404: { description: M_.naoEncontrado } },
    },
  };
}

const dadosWorker = {
  nome: T.MARCA.nome,
  prefixo: SITE.prefixo,
  urlBase: URL_BASE,
  versaoGerada: bases.map((b) => b.dataset.versao).sort().at(-1),
  aviso: T.AVISO,
  instrucoes: ob ? `${T.INSTRUCOES_MCP} ${T.OBSERVATORIO.instrucoesMcp}` : T.INSTRUCOES_MCP,
  ferramentas: T.FERRAMENTAS_MCP,
  mensagens: T.MENSAGENS,
  categorias: Object.keys(T.CATEGORIAS.neurobase),
  categoriasPorBase: Object.fromEntries(Object.entries(T.CATEGORIAS).map(([b, c]) => [b, Object.keys(c)])),
  temas: T.TEMAS,
  condicoes: T.CONDICOES,
  areas: T.AREAS,
  rotulos: T.REGISTRO,
  bases: catalogo.bases.map((c, i) => ({
    ...c, n: c.registros, api: c.api_url,
    citacao: M.fmt(c.doi ? T.PAGINAS.base.citacaoDoi : T.PAGINAS.base.citacao, { titulo: c.titulo, versao: c.versao, ano: c.atualizado_em.slice(0, 4), url: c.url, doi: c.doi || '' }),
  })),
  registros: registrosWorker,
  openapi,
  // O Observatório: as fichas e o que o Worker precisa para ler os arquivos de cada território.
  ...(ob ? {
    observatorio: {
      versao: ob.meta.versao, doi: ob.meta.doi || '', coleta_em: fichasObs[0].coleta_em, url: URL_BASE + OB.caminhoObservatorio,
      licenca: bases[0]?.dataset.licenca, colunas: COLUNAS_VALOR, siglas: UFS, conjuntos: montagemObs.conjuntos,
      parciais: Object.fromEntries(Object.entries(PERIODOS_PARCIAIS).map(([s, ps]) => [s, { periodos: ps, texto: M.fmt(T.OBSERVATORIO.parcial, { periodo: T.OBSERVATORIO.parciais[s] || '' }) }])),
      preliminares: Object.fromEntries(Object.entries(PERIODOS_PRELIMINARES).map(([s, ps]) => [s, { periodos: ps, texto: T.OBSERVATORIO.preliminar }])),
      motivos: T.OBSERVATORIO.motivos, mensagens: T.OBSERVATORIO.mensagens, rotulos: T.OBSERVATORIO.rotulosFicha,
      indicadores: fichasPublicas,
    },
  } : {}),
};
gravar(join(RAIZ, 'worker', 'gerado', 'dados.mjs'), `// Gerado por scripts/construir.mjs${PUBLICAR ? ' --publicar' : ' (prévia)'}. Não editar à mão.\nexport const DADOS = ${JSON.stringify(dadosWorker, null, 1)};\n`);

const total = [...listaPorBase.values()].reduce((s, l) => s + l.length, 0);
if (ob) console.log(`Observatório: ${ob.fichas.length} indicadores, ${montagemObs.total} linhas, ${montagemObs.nTerritorios} territórios, ${montagemObs.arquivos.length} CSV; o maior arquivo de território é ${montagemObs.maior.codigo} (${(montagemObs.maior.bytes / 1024).toFixed(0)} KB).`);
console.log(`${PUBLICAR ? 'Publicação' : 'Prévia'} montada: ${sitemap.length} páginas no mapa do site, ${total} registro(s) nas bases, em dist/site e worker/gerado/dados.mjs.`);
