// O Observatório: as fichas aprovadas (observatorio/indicadores/*.json) e os números da coleta,
// que ficam fora do repositório (NEURODADOS_COLETA), porque passam de 245 MB.
// Daqui saem:
//   - dados/observatorio/t/{território}.json: todos os números de um território, para a API e o MCP
//     (um arquivo pequeno por território, porque o Worker tem pouco tempo de CPU por pedido);
//   - dados/observatorio/{série}/brasil.csv e {série}/{uf}.csv: os arquivos para baixar
//     (o Brasil, as regiões e as UFs num arquivo; os municípios e as regiões de saúde de cada UF em outro);
//   - dados/observatorio/territorios.json e .csv: os códigos e os nomes dos territórios;
//   - as linhas do Brasil, das regiões e das UFs, que as páginas usam.

import { readFileSync, readdirSync, existsSync, createReadStream, mkdirSync, writeFileSync, createWriteStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { join, dirname } from 'node:path';
import { homedir } from 'node:os';
import { once } from 'node:events';
import { RAIZ } from './dados.mjs';

export const PASTA_OBSERVATORIO = join(RAIZ, 'observatorio');
export const COLETA = process.env.NEURODADOS_COLETA || join(homedir(), 'dev', 'neurodados', 'observatorio', 'saida');

// Código do IBGE da UF -> sigla.
export const UFS = {
  11: 'RO', 12: 'AC', 13: 'AM', 14: 'RR', 15: 'PA', 16: 'AP', 17: 'TO',
  21: 'MA', 22: 'PI', 23: 'CE', 24: 'RN', 25: 'PB', 26: 'PE', 27: 'AL', 28: 'SE', 29: 'BA',
  31: 'MG', 32: 'ES', 33: 'RJ', 35: 'SP',
  41: 'PR', 42: 'SC', 43: 'RS',
  50: 'MS', 51: 'MT', 52: 'GO', 53: 'DF',
};
export const CODIGO_DA_SIGLA = Object.fromEntries(Object.entries(UFS).map(([c, s]) => [s, c]));

// As colunas da coleta, na ordem em que os números vão para os arquivos do território.
export const COLUNAS_VALOR = ['periodo', 'idade', 'sexo', 'recorte', 'numerador', 'denominador', 'valor', 'cv', 'precisao', 'suprimido', 'motivo', 'conjunto'];
const NUMERICAS = new Set(['numerador', 'denominador', 'valor', 'cv', 'suprimido']);
// As colunas dos CSV para baixar: as da coleta, com o nome do território e a UF.
const COLUNAS_CSV = ['indicador', 'nivel', 'territorio', 'nome', 'uf', ...COLUNAS_VALOR];

// Como cada série aparece nas páginas (campos técnicos; os rótulos ficam em portal/textos.mjs, OBSERVATORIO).
//   colunas: os números da tabela por UF e da série histórica do Brasil (filtro e campo);
//   detalhe: a tabela do Brasil no último ano completo, com as linhas e as colunas por dimensão
//            (idade, sexo ou a chave do recorte, como condicao);
//   casas:   casas decimais na página, quando a fonte publica menos do que a coleta guarda.
const T = { idade: 'total', sexo: 'total', recorte: 'total' };
export const EXIBICAO = {
  'autismo-declarado-percentual': { colunas: [{ ...T, campo: 'valor', formato: 'pct' }], detalhe: { linhas: 'idade', colunas: 'sexo', campo: 'valor', formato: 'pct' } },
  'autismo-declarado-pessoas': { colunas: [{ ...T, campo: 'valor', formato: 'int' }], detalhe: { linhas: 'idade', colunas: 'sexo', campo: 'valor', formato: 'int' } },
  'deficiencia-2a14': {
    colunas: [{ idade: '2-14', sexo: 'total', recorte: 'tipo=qualquer', campo: 'valor', formato: 'pct' }, { idade: '2+', sexo: 'total', recorte: 'tipo=funcoes_mentais', campo: 'valor', formato: 'pct' }],
    detalhe: { filtro: { recorte: 'tipo=qualquer' }, linhas: 'idade', colunas: 'sexo', campo: 'valor', formato: 'pct' },
  },
  'matriculas-tea': { colunas: [{ ...T, campo: 'valor', formato: 'int' }] },
  'matriculas-tea-classe-comum': { colunas: [{ ...T, campo: 'valor', formato: 'pct' }, { ...T, campo: 'numerador', formato: 'int' }] },
  'matriculas-tea-por-100': { colunas: [{ ...T, campo: 'valor', formato: 'dec' }] },
  'inclusao-4a17': { colunas: [{ ...T, campo: 'valor', formato: 'pct', casas: 1 }] },
  'aee-4a17': { colunas: [{ ...T, campo: 'valor', formato: 'pct', casas: 1 }] },
  'matriculas-transtornos-aprendizagem': {
    colunas: [{ idade: 'total', sexo: 'total', recorte: 'condicao=algum', campo: 'valor', formato: 'dec' }, { idade: 'total', sexo: 'total', recorte: 'condicao=algum', campo: 'numerador', formato: 'int' }],
    detalhe: { linhas: 'condicao', campos: [['valor', 'dec'], ['numerador', 'int']] },
  },
  'capsi-por-100mil': { colunas: [{ idade: '0-17', sexo: 'total', recorte: 'total', campo: 'valor', formato: 'dec' }, { idade: '0-17', sexo: 'total', recorte: 'total', campo: 'numerador', formato: 'int' }] },
  'cer-intelectual-por-100mil': { colunas: [{ idade: '0-17', sexo: 'total', recorte: 'total', campo: 'valor', formato: 'dec' }, { idade: '0-17', sexo: 'total', recorte: 'total', campo: 'numerador', formato: 'int' }] },
  'regioes-saude-sem-capsi-cer': {
    colunas: [{ ...T, campo: 'valor', formato: 'pct' }, { ...T, campo: 'numerador', formato: 'int' }, { ...T, campo: 'denominador', formato: 'int' }],
    detalhe: { linhas: 'ausencia', campos: [['valor', 'pct'], ['numerador', 'int']] },
  },
  'down-nascidos-vivos': { colunas: [{ ...T, campo: 'valor', formato: 'dec' }, { ...T, campo: 'numerador', formato: 'int' }] },
  'bpc-pcd-por-mil': { colunas: [{ ...T, recorte: 'medida=por_mil_habitantes', campo: 'valor', formato: 'dec' }, { ...T, recorte: 'medida=contagem', campo: 'valor', formato: 'int' }] },
  'bpc-concessoes-condicao': {
    colunas: [
      { ...T, recorte: 'condicao=total', campo: 'valor', formato: 'int' },
      { ...T, recorte: 'medida=participacao_F84_com_cid', campo: 'valor', formato: 'pct' },
      { ...T, recorte: 'medida=parte_sem_cid', campo: 'valor', formato: 'pct' },
    ],
    detalhe: { linhas: 'condicao', colunas: 'idade', campo: 'valor', formato: 'int' },
  },
  'disque100-deficiencia-autismo': { colunas: [{ ...T, recorte: 'condicao=deficiencia', campo: 'valor', formato: 'int' }, { ...T, recorte: 'condicao=autismo', campo: 'valor', formato: 'int' }] },
  'producao-cientifica-condicao': {
    colunas: [{ ...T, recorte: 'condicao=todas', campo: 'valor', formato: 'int' }, { ...T, recorte: 'condicao=tea', campo: 'valor', formato: 'int' }, { ...T, recorte: 'condicao=tea;base=mundo', campo: 'valor', formato: 'pct' }],
    detalhe: { periodo: 'agregado', linhas: 'condicao', colunas: 'base', campo: 'valor', formatoPorColuna: { '': 'int', mundo: 'pct', tea: 'dec' } },
  },
};

// Anos que não estão completos na fonte (o texto do "Ano parcial" fica em portal/textos.mjs).
export const PERIODOS_PARCIAIS = {
  'capsi-por-100mil': ['2026'], 'cer-intelectual-por-100mil': ['2026'], 'regioes-saude-sem-capsi-cer': ['2026'],
  'bpc-concessoes-condicao': ['2026'], 'disque100-deficiencia-autismo': ['2026'],
};
export const PERIODOS_PRELIMINARES = { 'down-nascidos-vivos': ['2025'] };
export const ehParcial = (serie, periodo) => (PERIODOS_PARCIAIS[serie] || []).includes(periodo);
export const ehPreliminar = (serie, periodo) => (PERIODOS_PRELIMINARES[serie] || []).includes(periodo);
// Período agregado (2010-2014, 2016-2020) só aparece na série histórica.
export const ehAgregado = (periodo) => periodo.includes('-');

// "condicao=tea;base=mundo" -> { condicao: 'tea', base: 'mundo' }; "total" -> {}.
export function partesDoRecorte(recorte) {
  const o = {};
  if (!recorte || recorte === 'total') return o;
  for (const p of recorte.split(';')) {
    const [k, v] = p.split('=');
    if (v !== undefined) o[k] = v;
  }
  return o;
}

export function carregarObservatorio() {
  const meta = JSON.parse(readFileSync(join(PASTA_OBSERVATORIO, 'observatorio.json'), 'utf8'));
  const pasta = join(PASTA_OBSERVATORIO, 'indicadores');
  const fichas = readdirSync(pasta).filter((f) => f.endsWith('.json'))
    .map((f) => ({ arquivo: join(pasta, f), dados: JSON.parse(readFileSync(join(pasta, f), 'utf8')) }))
    .sort((a, b) => Number(a.dados.numero.slice(1)) - Number(b.dados.numero.slice(1)));
  return { meta, fichas };
}

// Os territórios da coleta: o Brasil, as regiões, as UFs, as regiões de saúde e os municípios.
export function lerTerritorios(coleta = COLETA) {
  const base = join(coleta, '_base');
  const lista = new Map();
  const linhas = readFileSync(join(base, 'territorios.csv'), 'utf8').replace(/\r/g, '').split('\n').filter(Boolean).slice(1);
  for (const l of linhas) {
    const [nivel, codigo, nome, uf, regiao] = l.split(',');
    const sigla = nivel === 'uf' ? UFS[codigo] : nivel === 'municipio' ? UFS[codigo.slice(0, 2)] : '';
    lista.set(codigo, { codigo, nivel, nome, uf: sigla || '', regiao: regiao || '' });
  }
  const rs = readFileSync(join(base, 'regioes-saude.csv'), 'utf8').replace(/\r/g, '').split('\n').filter(Boolean).slice(1);
  for (const l of rs) {
    const [, codigo, nome, uf] = l.split(',');
    if (!lista.has(codigo)) lista.set(codigo, { codigo, nivel: 'regiao_saude', nome, uf: UFS[uf] || '', regiao: '' });
  }
  return lista;
}

const csvCampo = (v) => {
  const s = v == null ? '' : String(v);
  return /[",\n\r;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const valorJson = (k, v) => (v === '' ? null : NUMERICAS.has(k) ? Number(v) : v);

// Lê a coleta inteira e grava os arquivos em `destino` (a pasta dados/observatorio do site).
// Devolve as linhas do Brasil, das regiões e das UFs de cada série (texto, como na coleta),
// os períodos de cada série e as contas para o relatório da montagem.
export async function montarDadosObservatorio({ fichas, destino, coleta = COLETA }) {
  if (!existsSync(coleta)) throw new Error(`Falta a coleta do Observatório em ${coleta} (variável NEURODADOS_COLETA).`);
  const territorios = lerTerritorios(coleta);
  const porTerritorio = new Map(); // código -> { série -> [linhas JSON em texto] }
  const linhasDasPaginas = {};      // série -> [objetos], só brasil, regiao e uf
  const arquivos = [];
  const avisos = [];
  // Os conjuntos de cada série: no arquivo do território, a linha guarda só a posição na lista,
  // que vai no catálogo (o texto se repetia em toda linha e dobrava o tamanho dos arquivos).
  const conjuntos = {};
  let total = 0;

  const series = fichas.flatMap((f) => f.dados.series.map((s) => ({ ficha: f.dados, serie: s })));
  for (const { serie } of series) {
    const arquivo = join(coleta, serie.id, 'valores.csv');
    if (!existsSync(arquivo)) throw new Error(`Falta ${arquivo}.`);
    linhasDasPaginas[serie.id] = [];
    // O arquivo de cada UF só existe quando a série desce a município ou a região de saúde.
    const temLocal = serie.niveis.some((n) => n === 'municipio' || n === 'regiao_saude');
    const indiceConjunto = new Map();
    conjuntos[serie.id] = [];
    const saidas = new Map(); // nome do arquivo -> stream
    const escrever = async (nome, linha) => {
      let s = saidas.get(nome);
      if (!s) {
        const caminho = join(destino, serie.id, nome);
        mkdirSync(dirname(caminho), { recursive: true });
        s = createWriteStream(caminho);
        s.write('\ufeff' + COLUNAS_CSV.join(',') + '\r\n');
        saidas.set(nome, s);
        arquivos.push(`${serie.id}/${nome}`);
      }
      if (!s.write(linha)) await once(s, 'drain');
    };
    const rl = createInterface({ input: createReadStream(arquivo) });
    let cab = null;
    for await (const bruta of rl) {
      if (!cab) { cab = bruta.replace(/^\ufeff/, '').split(','); continue; }
      if (!bruta) continue;
      const c = bruta.split(',');
      const o = Object.fromEntries(cab.map((k, i) => [k, c[i] ?? '']));
      if (o.indicador !== serie.id) { avisos.push(`${serie.id}: linha de outro indicador (${o.indicador})`); continue; }
      const t = territorios.get(o.territorio);
      if (!t) { avisos.push(`${serie.id}: território sem nome (${o.territorio})`); continue; }
      total++;
      // O arquivo do território.
      let pt = porTerritorio.get(o.territorio);
      if (!pt) porTerritorio.set(o.territorio, (pt = {}));
      let ic = indiceConjunto.get(o.conjunto);
      if (ic === undefined) { ic = conjuntos[serie.id].length; conjuntos[serie.id].push(o.conjunto); indiceConjunto.set(o.conjunto, ic); }
      (pt[serie.id] ||= []).push(JSON.stringify(COLUNAS_VALOR.map((k) => (k === 'conjunto' ? ic : valorJson(k, o[k])))));
      // O CSV para baixar.
      const linhaCsv = [o.indicador, o.nivel, o.territorio, t.nome, t.uf, ...COLUNAS_VALOR.map((k) => o[k])].map(csvCampo).join(',') + '\r\n';
      if (o.nivel === 'brasil' || o.nivel === 'regiao' || o.nivel === 'uf') {
        linhasDasPaginas[serie.id].push(o);
        await escrever('brasil.csv', linhaCsv);
        if (o.nivel === 'uf' && temLocal) await escrever(`${t.uf.toLowerCase()}.csv`, linhaCsv);
      } else {
        const sigla = UFS[o.territorio.slice(0, 2)];
        if (!sigla) { avisos.push(`${serie.id}: UF desconhecida para ${o.territorio}`); continue; }
        await escrever(`${sigla.toLowerCase()}.csv`, linhaCsv);
      }
    }
    for (const s of saidas.values()) { s.end(); await once(s, 'finish'); }
  }

  // Um arquivo por território, com todas as séries.
  const coletaEm = fichas[0]?.dados.coleta_em || '';
  let nTerritorios = 0;
  let maior = { codigo: '', bytes: 0 };
  mkdirSync(join(destino, 't'), { recursive: true });
  for (const [codigo, pt] of porTerritorio) {
    const t = territorios.get(codigo);
    const corpo = Object.entries(pt).map(([s, linhas]) => `${JSON.stringify(s)}:[${linhas.join(',')}]`).join(',');
    const json = `{"codigo":${JSON.stringify(codigo)},"nivel":${JSON.stringify(t.nivel)},"nome":${JSON.stringify(t.nome)},"uf":${JSON.stringify(t.uf)},"coleta_em":${JSON.stringify(coletaEm)},"colunas":${JSON.stringify(COLUNAS_VALOR)},"series":{${corpo}}}\n`;
    writeFileSync(join(destino, 't', `${codigo}.json`), json);
    nTerritorios++;
    if (json.length > maior.bytes) maior = { codigo, bytes: json.length };
  }

  // Os territórios com número, para a busca pelo nome (Worker) e para quem baixa.
  const comNumero = [...territorios.values()].filter((t) => porTerritorio.has(t.codigo));
  writeFileSync(join(destino, 'territorios.json'), JSON.stringify(comNumero.map((t) => [t.codigo, t.nivel, t.nome, t.uf])) + '\n');
  writeFileSync(join(destino, 'territorios.csv'), '\ufeff' + ['codigo,nivel,nome,uf', ...comNumero.map((t) => [t.codigo, t.nivel, t.nome, t.uf].map(csvCampo).join(','))].join('\r\n') + '\r\n');

  return { linhasDasPaginas, conjuntos, arquivos, territorios, total, nTerritorios, maior, avisos };
}
