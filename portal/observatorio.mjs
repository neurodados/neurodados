// As páginas do Observatório: a página geral, uma por indicador e uma por estado.
// Os números vêm da coleta (scripts/lib/observatorio.mjs), os textos das fichas
// (observatorio/indicadores/*.json) e os da moldura de textos.mjs (OBSERVATORIO).

import { OBSERVATORIO as O, REGISTRO } from './textos.mjs';
import { pagina, esc, fmt, porExtenso, abertura, faixaTexto, aviso, paginaWeb, semEsquema } from './modelo.mjs';
import { EXIBICAO, UFS, ehParcial, ehPreliminar, ehAgregado, partesDoRecorte } from '../scripts/lib/observatorio.mjs';

// ---- endereços ----
export const caminhoObservatorio = '/observatorio';
export const caminhoIndicador = (id) => `/observatorio/${id}`;
export const caminhoEstado = (sigla) => `/observatorio/estados/${sigla.toLowerCase()}`;
const urlDados = (ctx, arquivo) => `${ctx.urlBase}/dados/observatorio/${arquivo}`;

// ---- números ----
// Os números da página seguem o formato brasileiro, com as casas fixas de cada série
// (a coleta guarda as casas que a fonte publicou, que variam de linha para linha).
function milhar(inteiro) {
  return inteiro.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}
export function formatar(v, formato, casas) {
  if (v === '' || v == null) return '';
  const n = Number(v);
  if (!Number.isFinite(n)) return String(v);
  if (formato === 'int') return (n < 0 ? '-' : '') + milhar(String(Math.round(Math.abs(n))));
  const c = casas ?? 2;
  const [i, d] = Math.abs(n).toFixed(c).split('.');
  const s = (n < 0 ? '-' : '') + milhar(i) + (d ? ',' + d : '');
  return formato === 'pct' ? s + '%' : s;
}

// "2016-2020" vira "2016 a 2020".
export function rotuloPeriodo(p) {
  if (!ehAgregado(p)) return p;
  const [de, ate] = p.split('-');
  return fmt(O.periodoSomado, { de, ate });
}
const fimDoPeriodo = (p) => Number(p.split('-').pop());
// Mais recente primeiro; o período somado logo depois do ano em que termina.
const ordemPeriodo = (a, b) => fimDoPeriodo(b) - fimDoPeriodo(a) || Number(ehAgregado(a)) - Number(ehAgregado(b)) || a.localeCompare(b);

// "0-4" vira "0 a 4 anos", "100+" vira "100 anos ou mais", "total", "Todas as idades".
export function rotuloIdade(i) {
  if (i === 'total') return O.idadeTotal;
  if (i.endsWith('+')) return fmt(O.idadeMais, { de: i.slice(0, -1) });
  const [de, ate] = i.split('-');
  return fmt(O.idadeFaixa, { de, ate });
}
// A ordem das faixas: total primeiro; depois pelo começo e, no mesmo começo, a mais larga primeiro.
function chaveIdade(i) {
  if (i === 'total') return [-1, 0];
  if (i.endsWith('+')) return [Number(i.slice(0, -1)), -999];
  const [de, ate] = i.split('-').map(Number);
  return [de, -(ate - de)];
}
const ordemIdade = (a, b) => {
  const [x1, y1] = chaveIdade(a);
  const [x2, y2] = chaveIdade(b);
  return x1 - x2 || y1 - y2;
};

// ---- linhas ----
const casa = (l, spec) => l.idade === spec.idade && l.sexo === spec.sexo && l.recorte === spec.recorte;

// O índice das linhas de uma série (Brasil, regiões e UFs), por território.
function indice(linhas) {
  const porTerritorio = new Map();
  for (const l of linhas) {
    let lista = porTerritorio.get(l.territorio);
    if (!lista) porTerritorio.set(l.territorio, (lista = []));
    lista.push(l);
  }
  return porTerritorio;
}

// O último período completo de um território para uma coluna: nem parcial, nem somado
// (salvo quando a série só faz sentido somada).
function ultimoPeriodo(serieId, linhas, spec, { agregado = false } = {}) {
  const ps = linhas.filter((l) => casa(l, spec) && !ehParcial(serieId, l.periodo) && ehAgregado(l.periodo) === agregado).map((l) => l.periodo);
  return ps.sort(ordemPeriodo)[0] || '';
}

// A célula de um número: o valor formatado ou o texto de por que não há número.
function celula(serieId, linha, campo, formato, casas) {
  if (!linha) return { html: '', num: true };
  if (linha.suprimido === '1') {
    if (linha.motivo === 'faixa_1_a_4') return { html: esc(O.motivos.faixa_1_a_4), num: true };
    return { html: esc(O.motivos[linha.motivo] || ''), num: false };
  }
  const v = linha[campo];
  if (v === '' || v == null) {
    if (serieId === 'matriculas-tea-classe-comum' && campo === 'valor') return { html: esc(O.semMatriculasTea), num: false };
    return { html: '', num: true };
  }
  const imprecisa = linha.precisao === '15a30';
  return { html: esc(formatar(v, formato, casas)) + (imprecisa ? '<sup>*</sup>' : ''), num: true, imprecisa };
}
const td = (c, rotulo) => `<td class="${c.num ? 'num' : 'sem'}" data-rotulo="${esc(rotulo)}">${c.html}</td>`;

// As notas do ano: parcial ou preliminar.
function notasDoAno(serieId, periodo) {
  const n = [];
  if (ehParcial(serieId, periodo)) n.push(fmt(O.parcial, { periodo: O.parciais[serieId] || '' }));
  if (ehPreliminar(serieId, periodo)) n.push(O.preliminar);
  return n;
}
const anoHtml = (serieId, periodo) => esc(rotuloPeriodo(periodo)) + notasDoAno(serieId, periodo).map((t) => `<span class="obs-nota-ano">${esc(t)}</span>`).join('');

const legendaImprecisa = (houve) => (houve ? `<p class="obs-nota"><sup>*</sup> ${esc(O.imprecisa)}</p>` : '');

// ---- texto das fichas ----
// As fichas têm parágrafos, listas com "- ", **negrito**, endereços e a referência a outro
// indicador ("O5"), que vira link para a página dele.
const URL_NO_TEXTO = /https?:\/\/[^\s<]+?(?=[.,;)]{0,2}(?:\s|$))/g;
function inline(ctx, ob, t) {
  let saida = '';
  let pos = 0;
  const trecho = (s) => esc(s)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\bO(\d{1,2})\b/g, (m, n) => {
      const f = ob.porNumero.get(`O${n}`);
      return f ? `<a href="${ctx.prefixo}${caminhoIndicador(f.id)}">${m}</a>` : m;
    });
  for (const m of t.matchAll(URL_NO_TEXTO)) {
    saida += trecho(t.slice(pos, m.index)) + `<a href="${esc(m[0])}">${esc(m[0])}</a>`;
    pos = m.index + m[0].length;
  }
  return saida + trecho(t.slice(pos));
}
function blocoDeTexto(ctx, ob, valor) {
  if (Array.isArray(valor)) return `<ul>${valor.map((i) => `<li>${inline(ctx, ob, i)}</li>`).join('')}</ul>`;
  const html = [];
  let lista = [];
  const fechaLista = () => { if (lista.length) { html.push(`<ul>${lista.map((i) => `<li>${i}</li>`).join('')}</ul>`); lista = []; } };
  for (const linha of String(valor).split('\n')) {
    const l = linha.trim();
    if (!l) { fechaLista(); continue; }
    if (l.startsWith('- ')) { lista.push(inline(ctx, ob, l.slice(2))); continue; }
    fechaLista();
    html.push(`<p>${inline(ctx, ob, l)}</p>`);
  }
  fechaLista();
  return html.join('');
}
// O texto sem marcação, para a descrição dos dados estruturados e para o MCP.
export const semMarcacao = (t) => String(Array.isArray(t) ? t.join(' ') : t).replace(/\*\*(.+?)\*\*/g, '$1').replace(/\n- /g, ' ').replace(/\s*\n\s*/g, ' ').trim();

// ---- citação ----
// A ficha traz "NeuroDados Brasil. {nome}. In: Observatório, versão {versão}. {ano}. Disponível em: {endereço}.
// Licença CC BY 4.0. Fonte dos números: {fonte}"; a página usa o molde aprovado (D7), com a editora e o DOI.
function partesDaCitacao(texto) {
  const nome = (texto.match(/^NeuroDados Brasil\. (.+?)\. In: Observatório/) || [])[1] || '';
  const fonte = (texto.match(/Fonte dos números: (.+)$/s) || [])[1] || '';
  return { nome, fonte };
}
export function citacaoDoIndicador(ctx, ob, ficha, serieId = null) {
  const bruto = serieId && ficha.citacoes ? ficha.citacoes[serieId] : ficha.como_citar || Object.values(ficha.citacoes || {})[0] || '';
  const { nome, fonte } = partesDaCitacao(bruto);
  const vars = { nome, versao: ob.meta.versao, ano: ob.meta.atualizado_em.slice(0, 4), url: ctx.urlBase + caminhoIndicador(ficha.id), doi: ob.meta.doi || '', fonte };
  return fmt(ob.meta.doi ? O.citacaoIndicadorDoi : O.citacaoIndicador, vars);
}
export function citacaoDoObservatorio(ctx, ob) {
  const vars = { versao: ob.meta.versao, ano: ob.meta.atualizado_em.slice(0, 4), url: ctx.urlBase + caminhoObservatorio, doi: ob.meta.doi || '' };
  return fmt(ob.meta.doi ? O.citacaoDoi : O.citacao, vars);
}

// ---- o modelo que as páginas usam ----
// ob: { meta, fichas: [dados], linhas: série -> [linhas da coleta], territorios: Map, porNumero }
export function prepararObservatorio({ meta, fichas, linhas, territorios }) {
  const porNumero = new Map(fichas.map((f) => [f.numero, f]));
  const indices = Object.fromEntries(Object.entries(linhas).map(([s, l]) => [s, indice(l)]));
  const ufs = Object.entries(UFS)
    .map(([codigo, sigla]) => ({ codigo, sigla, nome: territorios.get(codigo)?.nome || sigla }))
    .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  const regioes = ['1', '2', '3', '4', '5'].map((c) => ({ codigo: c, nome: territorios.get(c)?.nome || c }));
  return { meta, fichas, linhas, indices, territorios, porNumero, ufs, regioes };
}

const colunasDe = (serieId) => (EXIBICAO[serieId].colunas || []).map((spec, i) => ({ ...spec, rotulo: (O.colunasSerie[serieId] || [])[i] || spec.campo }));
const nomeDaSerie = (ficha, serie) => (ficha.nomes_das_series || {})[serie.id] || ficha.nome;

// O destaque do Brasil (a 1ª coluna, no último ano completo).
export function destaqueBrasil(ob, serieId) {
  const col = colunasDe(serieId)[0];
  const linhas = ob.indices[serieId].get('BR') || [];
  const periodo = ultimoPeriodo(serieId, linhas, col);
  const linha = linhas.find((l) => casa(l, col) && l.periodo === periodo);
  if (!linha) return null;
  const c = celula(serieId, linha, col.campo, col.formato, col.casas);
  return { periodo, rotulo: col.rotulo, valor: c.html };
}

// ---- as tabelas de um indicador ----
function tabelaPorEstado(ctx, ob, serie) {
  const cols = colunasDe(serie.id);
  const idx = ob.indices[serie.id];
  const territorios = [
    ['BR', O.brasil, null],
    ...(serie.niveis.includes('regiao') ? ob.regioes.map((r) => [r.codigo, r.nome, null]) : []),
    ...ob.ufs.map((u) => [u.codigo, u.nome, u.sigla]),
  ];
  let imprecisa = false;
  const corpo = territorios.map(([codigo, nome, sigla]) => {
    const linhas = idx.get(codigo) || [];
    const periodo = ultimoPeriodo(serie.id, linhas, cols[0]);
    const celulas = cols.map((c) => {
      const cel = celula(serie.id, linhas.find((l) => casa(l, c) && l.periodo === periodo), c.campo, c.formato, c.casas);
      if (cel.imprecisa) imprecisa = true;
      return td(cel, c.rotulo);
    }).join('');
    const rotulo = sigla ? `<a href="${ctx.prefixo}${caminhoEstado(sigla)}">${esc(nome)}</a>` : esc(nome);
    const classe = codigo === 'BR' ? ' class="obs-brasil"' : sigla ? '' : ' class="obs-regiao"';
    return `<tr${classe}><th scope="row">${rotulo}</th><td data-rotulo="${esc(O.ano)}">${periodo ? anoHtml(serie.id, periodo) : ''}</td>${celulas}</tr>`;
  }).join('');
  const cabecalho = `<tr><th scope="col">${esc(O.territorio)}</th><th scope="col">${esc(O.ano)}</th>${cols.map((c) => `<th scope="col" class="num">${esc(c.rotulo)}</th>`).join('')}</tr>`;
  return `<div class="tabela tabela-obs"><table><thead>${cabecalho}</thead><tbody>${corpo}</tbody></table></div><p class="obs-nota">${esc(O.porEstadoNota)}</p>${legendaImprecisa(imprecisa)}`;
}

function valorDaDimensao(serieId, linha, dim) {
  if (dim === 'idade' || dim === 'sexo') return linha[dim];
  const v = partesDoRecorte(linha.recorte)[dim];
  if (v !== undefined) return v;
  return '' in rotulosDaDimensao(serieId, dim) ? '' : undefined;
}
function rotulosDaDimensao(serieId, dim) {
  if (dim === 'sexo') return O.sexo;
  const D = O.dimensoes[dim];
  if (!D) return {};
  return dim === 'condicao' ? D[serieId] || {} : D;
}
function rotuloDaDimensao(serieId, dim, valor) {
  if (dim === 'idade') return rotuloIdade(valor);
  return rotulosDaDimensao(serieId, dim)[valor] ?? valor;
}
function ordenarDimensao(serieId, dim, valores) {
  if (dim === 'idade') return valores.sort(ordemIdade);
  const ordem = Object.keys(rotulosDaDimensao(serieId, dim));
  return valores.sort((a, b) => (ordem.indexOf(a) + 1 || 999) - (ordem.indexOf(b) + 1 || 999) || a.localeCompare(b));
}

// A tabela do Brasil num ano, com as linhas e as colunas pelas dimensões da série.
function tabelaDetalhe(ob, serie) {
  const det = EXIBICAO[serie.id].detalhe;
  if (!det) return null;
  const todas = (ob.indices[serie.id].get('BR') || []).filter((l) => !det.filtro?.recorte || l.recorte === det.filtro.recorte);
  const agregado = det.periodo === 'agregado';
  const usadas = new Set([det.linhas, det.colunas].filter(Boolean));
  // Fora as dimensões da tabela, idade e sexo ficam no total.
  const candidatas = todas.filter((l) => (usadas.has('idade') || l.idade === 'total') && (usadas.has('sexo') || l.sexo === 'total')
    && valorDaDimensao(serie.id, l, det.linhas) !== undefined && (!det.colunas || valorDaDimensao(serie.id, l, det.colunas) !== undefined));
  const periodo = candidatas.filter((l) => !ehParcial(serie.id, l.periodo) && ehAgregado(l.periodo) === agregado).map((l) => l.periodo).sort(ordemPeriodo)[0];
  if (!periodo) return null;
  const doAno = candidatas.filter((l) => l.periodo === periodo);
  const valoresLinha = ordenarDimensao(serie.id, det.linhas, [...new Set(doAno.map((l) => valorDaDimensao(serie.id, l, det.linhas)))]);
  let colunas;
  if (det.campos) {
    const rotulos = O.dimensoes.campos[serie.id] || det.campos.map(([c]) => c);
    colunas = det.campos.map(([campo, formato], i) => ({ rotulo: rotulos[i], campo, formato, filtro: () => true }));
  } else {
    const valoresColuna = ordenarDimensao(serie.id, det.colunas, [...new Set(doAno.map((l) => valorDaDimensao(serie.id, l, det.colunas)))]);
    colunas = valoresColuna.map((v) => ({
      rotulo: rotuloDaDimensao(serie.id, det.colunas, v), campo: det.campo || 'valor',
      formato: det.formatoPorColuna ? det.formatoPorColuna[v] : det.formato, filtro: (l) => valorDaDimensao(serie.id, l, det.colunas) === v,
    }));
  }
  let imprecisa = false;
  const corpo = valoresLinha.map((v) => {
    const daLinha = doAno.filter((l) => valorDaDimensao(serie.id, l, det.linhas) === v);
    const celulas = colunas.map((c) => {
      const cel = celula(serie.id, daLinha.find(c.filtro), c.campo, c.formato, det.casas);
      if (cel.imprecisa) imprecisa = true;
      return td(cel, c.rotulo);
    }).join('');
    return `<tr><th scope="row">${esc(rotuloDaDimensao(serie.id, det.linhas, v))}</th>${celulas}</tr>`;
  }).join('');
  const cabecalho = `<tr><th scope="col"></th>${colunas.map((c) => `<th scope="col" class="num">${esc(c.rotulo)}</th>`).join('')}</tr>`;
  return {
    periodo,
    html: `<div class="tabela tabela-obs"><table><thead>${cabecalho}</thead><tbody>${corpo}</tbody></table></div>${notasDoAno(serie.id, periodo).map((t) => `<p class="obs-nota">${esc(t)}</p>`).join('')}${legendaImprecisa(imprecisa)}`,
  };
}

function tabelaHistorico(ob, serie) {
  const cols = colunasDe(serie.id);
  const linhas = ob.indices[serie.id].get('BR') || [];
  // Os anos primeiro, do mais recente; os períodos somados (O16) no fim, para não cortar a sequência dos anos.
  const periodos = [...new Set(linhas.filter((l) => cols.some((c) => casa(l, c))).map((l) => l.periodo))]
    .sort((x, y) => Number(ehAgregado(x)) - Number(ehAgregado(y)) || ordemPeriodo(x, y));
  if (periodos.length < 2) return '';
  let imprecisa = false;
  const corpo = periodos.map((p) => {
    const celulas = cols.map((c) => {
      const cel = celula(serie.id, linhas.find((l) => casa(l, c) && l.periodo === p), c.campo, c.formato, c.casas);
      if (cel.imprecisa) imprecisa = true;
      return td(cel, c.rotulo);
    }).join('');
    return `<tr><th scope="row">${anoHtml(serie.id, p)}</th>${celulas}</tr>`;
  }).join('');
  const cabecalho = `<tr><th scope="col">${esc(O.ano)}</th>${cols.map((c) => `<th scope="col" class="num">${esc(c.rotulo)}</th>`).join('')}</tr>`;
  return `<div class="tabela tabela-obs"><table><thead>${cabecalho}</thead><tbody>${corpo}</tbody></table></div>${legendaImprecisa(imprecisa)}`;
}

// Os arquivos de uma série: o do Brasil (com as regiões e as UFs) e, quando desce a município
// ou a região de saúde, um por UF.
const chaveDosNiveis = (niveis, possiveis) => niveis.filter((n) => possiveis.includes(n)).join(',');
export function arquivosDaSerie(serie) {
  const local = chaveDosNiveis(serie.niveis, ['municipio', 'regiao_saude']);
  return { brasil: `${serie.id}/brasil.csv`, local: local ? Object.values(UFS).map((s) => [s, `${serie.id}/${s.toLowerCase()}.csv`]) : [], chaveLocal: local };
}

function linhasDeDownload(ctx, serie) {
  const a = arquivosDaSerie(serie);
  const rotuloBrasil = O.arquivoBrasil[chaveDosNiveis(serie.niveis, ['brasil', 'regiao', 'uf'])] || O.arquivoBrasil.brasil;
  const linhas = [`<tr><th>${esc(rotuloBrasil)}</th><td>CSV</td><td><a href="${urlDados(ctx, a.brasil)}">${esc(semEsquema(urlDados(ctx, a.brasil)))}</a></td></tr>`];
  if (a.local.length) {
    const ufs = a.local.slice().sort((x, y) => x[0].localeCompare(y[0])).map(([s, arq]) => `<a href="${urlDados(ctx, arq)}">${s}</a>`).join(' ');
    linhas.push(`<tr><th>${esc(O.arquivoLocal[a.chaveLocal])}</th><td>CSV</td><td class="obs-ufs">${ufs}</td></tr>`);
  }
  return linhas.join('');
}

// ---- páginas ----
const PALAVRAS_CHAVE = ['neurodesenvolvimento', 'autismo', 'TEA', 'deficiência', 'indicadores', 'dados abertos', 'Brasil'];
const licencaLd = 'https://creativecommons.org/licenses/by/4.0/';
const idObservatorio = (ctx) => ctx.urlBase + caminhoObservatorio + '#dataset';

export function paginaObservatorio(ctx, ob) {
  const meta = ob.meta;
  const linhaMeta = [fmt(O.coleta, { data: porExtenso(ob.fichas[0].coleta_em) }), fmt(O.versao, { versao: meta.versao })].join(' ');
  const cartao = (f) => {
    const d = destaqueBrasil(ob, f.series[0].id);
    const destaque = d ? `<p class="meta">${esc(d.rotulo)}</p><p class="obs-destaque">${fmt(esc(O.destaque), { periodo: esc(rotuloPeriodo(d.periodo)), valor: d.valor })}</p>` : '';
    return `<article class="cartao cartao--registro"><p class="obs-numero">${esc(f.numero)}</p><h3><a href="${ctx.prefixo}${caminhoIndicador(f.id)}">${esc(f.nome)}</a></h3><p><span class="etiqueta">${esc(f.aviso)}</span></p>${destaque}<p class="cartao__acao"><a class="btn btn-pequeno" href="${ctx.prefixo}${caminhoIndicador(f.id)}">${esc(O.verIndicador)}</a></p></article>`;
  };
  const porTema = Object.entries(O.temas).map(([tema, rotulo]) => {
    const lista = ob.fichas.filter((f) => f.tema === tema);
    return lista.length ? `<div class="categoria"><h3>${esc(rotulo)}</h3><div class="grade grade-3">${lista.map(cartao).join('')}</div></div>` : '';
  }).join('');
  const estados = `<ul class="obs-estados">${ob.ufs.map((u) => `<li><a href="${ctx.prefixo}${caminhoEstado(u.sigla)}">${esc(u.nome)}</a></li>`).join('')}</ul>`;
  const enderecos = [
    `${ctx.urlBase}/dados/observatorio/indicadores.json`,
    `${ctx.urlBase}/dados/observatorio/territorios.csv`,
    `${ctx.urlBase}/api/v1/indicadores`,
    `${ctx.urlBase}/schemas/observatorio-indicador.schema.json`,
  ];
  const linhasArquivos = O.arquivos.map(([r, f], i) => `<tr><th>${esc(r)}</th><td>${esc(f)}</td><td><a href="${enderecos[i]}">${esc(semEsquema(enderecos[i]))}</a></td></tr>`).join('')
    + (meta.doi ? `<tr><th>${esc(O.zenodo[0])}</th><td>${esc(O.zenodo[1])}</td><td><a href="https://doi.org/${meta.doi}">${esc('doi.org/' + meta.doi)}</a></td></tr>` : '');
  const colunas = `<div class="tabela tabela-codigo"><table><tbody>${O.colunas.map(([c, d]) => `<tr><td><code>${esc(c)}</code></td><td>${esc(d)}</td></tr>`).join('')}</tbody></table></div>`;
  const corpo = abertura({
    olho: O.subtitulo, h1: O.h1, chamada: O.chamada, compacta: false,
    extra: `<p class="hero__meta">${esc(linhaMeta)}</p><div class="grupo-btn hero__acoes"><a class="btn btn-primario" href="#indicadores">${esc(O.indicadores)}</a><a class="btn" href="#baixar">${esc(O.baixar)}</a></div>`,
  })
    + faixaTexto(`<h2>${esc(O.antes)}</h2><p>${esc(O.regraTipos)}</p>`, 'secao--junta')
    + `<section class="secao secao-alt" id="indicadores"><div class="container"><div class="cabecalho-secao"><h2>${esc(O.indicadores)}</h2></div>${porTema}</div></section>
<section class="secao" id="estados"><div class="container"><div class="cabecalho-secao"><h2>${esc(O.estados)}</h2><p>${esc(O.estadosTexto)}</p></div>${estados}</div></section>
<section class="secao secao-alt" id="baixar"><div class="container"><div class="cabecalho-secao"><h2>${esc(O.baixar)}</h2></div><div class="tabela"><table><tbody>${linhasArquivos}</tbody></table></div>
<h3 class="obs-subtitulo">${esc(O.colunasTitulo)}</h3>${colunas}</div></section>
<section class="secao" id="citar"><div class="container"><div class="prosa obs-ficha">
<h2>${esc(O.licencaTitulo)}</h2><p>${esc(O.licenca)}</p>
<h2>${esc(O.citarTitulo)}</h2><p class="citacao">${esc(citacaoDoObservatorio(ctx, ob))}</p>
${aviso()}</div></div></section>`;
  const url = ctx.urlBase + caminhoObservatorio;
  const grafo = [
    {
      '@type': 'Dataset', '@id': idObservatorio(ctx), name: `${O.h1}: ${O.subtitulo}`, description: O.chamada, url, version: meta.versao,
      datePublished: meta.criado_em, dateModified: meta.atualizado_em, inLanguage: 'pt-BR', isAccessibleForFree: true, license: licencaLd,
      keywords: PALAVRAS_CHAVE, creator: { '@id': ctx.mantenedorId }, publisher: { '@id': ctx.mantenedorId },
      includedInDataCatalog: { '@id': ctx.urlBase + '#catalogo' }, spatialCoverage: { '@type': 'Country', name: 'Brasil' },
      ...(meta.doi ? { identifier: `https://doi.org/${meta.doi}` } : {}),
      hasPart: ob.fichas.map((f) => ({ '@id': ctx.urlBase + caminhoIndicador(f.id) + '#dataset' })),
      distribution: [
        { '@type': 'DataDownload', encodingFormat: 'application/json', contentUrl: enderecos[0] },
        { '@type': 'DataDownload', encodingFormat: 'text/csv', contentUrl: enderecos[1] },
      ],
    },
    paginaWeb(ctx, caminhoObservatorio, O.titulo),
  ];
  const trilha = [[REGISTRO.migalha[0], ''], [O.menu, null]];
  return pagina(ctx, { caminho: caminhoObservatorio, titulo: O.titulo, descricao: O.descricao, corpo, grafo, trilha });
}

export function paginaIndicador(ctx, ob, f) {
  const multi = f.series.length > 1;
  const h2 = multi ? 'h3' : 'h2';
  const blocos = f.series.map((s) => {
    let h = multi ? `<h2>${esc(nomeDaSerie(f, s))}</h2>` : '';
    if (s.niveis.includes('uf')) h += `<${h2}>${esc(O.porEstado)}</${h2}>${tabelaPorEstado(ctx, ob, s)}`;
    const det = tabelaDetalhe(ob, s);
    if (det) h += `<${h2}>${esc(fmt(O.detalhe, { periodo: rotuloPeriodo(det.periodo) }))}</${h2}>${det.html}`;
    const hist = tabelaHistorico(ob, s);
    if (hist) h += `<${h2}>${esc(O.historico)}</${h2}>${hist}`;
    const local = arquivosDaSerie(s).chaveLocal;
    if (local) h += `<p class="obs-nota">${esc(O.notaLocal[local])}</p>`;
    return h;
  }).join('');
  const nota = O.notas[f.id] ? `<p class="obs-nota">${esc(O.notas[f.id])}</p>` : '';
  const downloads = f.series.map((s) => (multi ? `<tr><th colspan="3" class="obs-grupo">${esc(nomeDaSerie(f, s))}</th></tr>` : '') + linhasDeDownload(ctx, s)).join('')
    + `<tr><th>${esc(O.api)}</th><td>JSON</td><td><a href="${ctx.urlBase}/api/v1/indicadores/${f.id}">${esc(semEsquema(`${ctx.urlBase}/api/v1/indicadores/${f.id}`))}</a></td></tr>`
    + (ob.meta.doi ? `<tr><th>${esc(O.zenodo[0])}</th><td>${esc(O.zenodo[1])}</td><td><a href="https://doi.org/${ob.meta.doi}">${esc('doi.org/' + ob.meta.doi)}</a></td></tr>` : '');
  const ficha = Object.entries(O.rotulosFicha).filter(([k]) => f[k]).map(([k, r]) => `<h3>${esc(r)}</h3>${blocoDeTexto(ctx, ob, f[k])}`).join('');
  const citacoes = multi && f.citacoes
    ? f.series.map((s) => `<p class="citacao">${esc(citacaoDoIndicador(ctx, ob, f, s.id))}</p>`).join('')
    : `<p class="citacao">${esc(citacaoDoIndicador(ctx, ob, f))}</p>`;
  const linhaMeta = fmt(O.coleta, { data: porExtenso(f.coleta_em) });
  const temEstado = f.series.some((s) => s.niveis.includes('uf'));
  const corpo = abertura({
    olho: `${f.numero} · ${O.temas[f.tema]}`, h1: f.nome, compacta: false,
    extra: `<p class="selos obs-selos"><span class="etiqueta">${esc(f.aviso)}</span></p><p class="hero__meta">${esc(linhaMeta)}</p><div class="grupo-btn hero__acoes"><a class="btn btn-primario" href="#baixar">${esc(O.baixarIndicador)}</a><a class="btn" href="#ficha">${esc(O.ficha)}</a></div>`,
  })
    + `<section class="secao secao--junta"><div class="container obs-numeros">${nota}${blocos}</div></section>
<section class="secao secao-alt" id="baixar"><div class="container"><div class="cabecalho-secao"><h2>${esc(O.baixarIndicador)}</h2></div><div class="tabela"><table><tbody>${downloads}</tbody></table></div></div></section>
<section class="secao" id="ficha"><div class="container-estreito"><div class="prosa obs-ficha">
<h2>${esc(O.ficha)}</h2>${ficha}
<h2 id="citar">${esc(O.citar)}</h2>${citacoes}
<h2>${esc(O.licencaTitulo)}</h2><p>${esc(O.licenca)}</p>
<p class="links-seta"><a href="${ctx.prefixo}${caminhoObservatorio}">${esc(O.menu)}</a></p>
${aviso()}</div></div></section>`;
  const url = ctx.urlBase + caminhoIndicador(f.id);
  const titulo = fmt(O.tituloIndicador, { nome: f.nome });
  const descricao = fmt(temEstado ? O.descricaoIndicador : O.descricaoIndicadorBrasil, { nome: f.nome });
  const distribuicao = f.series.map((s) => ({ '@type': 'DataDownload', encodingFormat: 'text/csv', contentUrl: urlDados(ctx, arquivosDaSerie(s).brasil) }));
  distribuicao.push({ '@type': 'DataDownload', encodingFormat: 'application/json', contentUrl: `${ctx.urlBase}/api/v1/indicadores/${f.id}` });
  const grafo = [
    {
      '@type': 'Dataset', '@id': url + '#dataset', name: f.nome, alternateName: f.numero, description: semMarcacao(f.o_que_mede), url,
      version: f.versao, datePublished: f.criado_em, dateModified: f.atualizado_em, inLanguage: 'pt-BR', isAccessibleForFree: true, license: licencaLd,
      creator: { '@id': ctx.mantenedorId }, publisher: { '@id': ctx.mantenedorId }, isPartOf: { '@id': idObservatorio(ctx) },
      spatialCoverage: { '@type': 'Country', name: 'Brasil' },
      variableMeasured: f.series.flatMap((s) => colunasDe(s.id).map((c) => c.rotulo)),
      ...(ob.meta.doi ? { identifier: `https://doi.org/${ob.meta.doi}` } : {}),
      distribution: distribuicao,
    },
    paginaWeb(ctx, caminhoIndicador(f.id), titulo),
  ];
  const trilha = [[REGISTRO.migalha[0], ''], [O.menu, caminhoObservatorio], [f.nome, null]];
  return pagina(ctx, { caminho: caminhoIndicador(f.id), titulo, descricao, corpo, grafo, trilha });
}

export function paginaEstado(ctx, ob, uf) {
  let imprecisa = false;
  const grupos = ob.fichas.map((f) => {
    const linhas = f.series.filter((s) => s.niveis.includes('uf')).flatMap((s) => {
      const idx = ob.indices[s.id];
      const daUf = idx.get(uf.codigo) || [];
      const doBr = idx.get('BR') || [];
      return colunasDe(s.id).map((c) => {
        const periodo = ultimoPeriodo(s.id, daUf, c);
        const cu = celula(s.id, daUf.find((l) => casa(l, c) && l.periodo === periodo), c.campo, c.formato, c.casas);
        const cb = celula(s.id, doBr.find((l) => casa(l, c) && l.periodo === periodo), c.campo, c.formato, c.casas);
        if (cu.imprecisa || cb.imprecisa) imprecisa = true;
        const medida = f.series.length > 1 ? `${nomeDaSerie(f, s)}: ${c.rotulo}` : c.rotulo;
        return `<tr><th scope="row">${esc(medida)}</th><td data-rotulo="${esc(O.ano)}">${periodo ? anoHtml(s.id, periodo) : ''}</td>${td(cu, uf.nome)}${td(cb, O.brasil)}</tr>`;
      });
    });
    if (!linhas.length) return '';
    return `<tr class="obs-grupo"><th colspan="4" scope="rowgroup"><a href="${ctx.prefixo}${caminhoIndicador(f.id)}">${esc(`${f.numero}. ${f.nome}`)}</a> <span class="etiqueta">${esc(f.aviso)}</span></th></tr>${linhas.join('')}`;
  }).join('');
  const cabecalho = `<tr><th scope="col">${esc(O.medida)}</th><th scope="col">${esc(O.ano)}</th><th scope="col" class="num">${esc(uf.nome)}</th><th scope="col" class="num">${esc(O.brasil)}</th></tr>`;
  const locais = ob.fichas.flatMap((f) => f.series.filter((s) => arquivosDaSerie(s).chaveLocal).map((s) => {
    const arq = `${s.id}/${uf.sigla.toLowerCase()}.csv`;
    return `<li><a href="${urlDados(ctx, arq)}">${esc(`${f.numero}. ${nomeDaSerie(f, s)}`)}</a></li>`;
  })).join('');
  const outros = `<ul class="obs-estados">${ob.ufs.filter((u) => u.sigla !== uf.sigla).map((u) => `<li><a href="${ctx.prefixo}${caminhoEstado(u.sigla)}">${esc(u.nome)}</a></li>`).join('')}</ul>`;
  const linhaMeta = fmt(O.coleta, { data: porExtenso(ob.fichas[0].coleta_em) });
  const corpo = abertura({ olho: O.menu, h1: uf.nome, chamada: fmt(O.chamadaEstado, { nome: uf.nome }), extra: `<p class="hero__meta">${esc(linhaMeta)}</p>` })
    + faixaTexto(`<p>${esc(O.regraTipos)}</p>`, 'secao--junta')
    + `<section class="secao"><div class="container"><div class="tabela tabela-obs tabela-obs-uf"><table><thead>${cabecalho}</thead><tbody>${grupos}</tbody></table></div><p class="obs-nota">${esc(O.porEstadoNota)}</p>${legendaImprecisa(imprecisa)}</div></section>
<section class="secao secao-alt"><div class="container"><div class="prosa"><p>${esc(fmt(O.notaEstado, { nome: uf.nome }))}</p><ul>${locais}</ul></div></div></section>
<section class="secao"><div class="container"><div class="cabecalho-secao"><h2>${esc(O.outrosEstados)}</h2></div>${outros}<div class="prosa obs-fecho">${aviso()}</div></div></section>`;
  const caminho = caminhoEstado(uf.sigla);
  const titulo = fmt(O.tituloEstado, { nome: uf.nome });
  const web = paginaWeb(ctx, caminho, titulo);
  web.about = { '@id': idObservatorio(ctx) };
  web.spatialCoverage = { '@type': 'State', name: uf.nome, containedInPlace: { '@type': 'Country', name: 'Brasil' } };
  const trilha = [[REGISTRO.migalha[0], ''], [O.menu, caminhoObservatorio], [uf.nome, null]];
  return pagina(ctx, { caminho, titulo, descricao: fmt(O.descricaoEstado, { nome: uf.nome }), corpo, grafo: [web], trilha });
}
