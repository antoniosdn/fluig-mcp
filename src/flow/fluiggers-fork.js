// Carregador do vendor/fluiggers-fork/ (build do fork antoniosdn/fluig-vscode-extension, MIT):
//   - gerador de ECM30 em TypeScript compilado (generateEcm30 + readEcm30Events), sem Java nem Fluig Studio;
//   - renderizador do .processimage.svg (renderProcessImageSvg, svg.cjs), que aceita espaço e acento no código do processo;
//   - caminho da CLI fluig-bpmn (fluig-bpmn.cjs: o pacote é ESM e a CLI é CommonJS), para agentes editarem .process
//     e para o importador ECM30 → .process (`fluig-bpmn import`). Tudo do mesmo commit (tag TAG_FORK).
// Confere o SHA-256 dos arquivos e executa os mesmos bytes conferidos, com require restrito a node:path e node:fs.
// Origem, hashes e módulos: PROCEDENCIA.md da pasta; regenerar com scripts/vendor-fluiggers-fork.mjs.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import * as nodePath from 'node:path';
import * as nodeFs from 'node:fs';

/** Tag pública do fork e o commit dela: todas as peças do vendor saem daí (ver PROCEDENCIA.md). */
export const TAG_FORK = 'importador-v1';
export const COMMIT_FORK = 'd113201';
export const DIR_VENDOR_FORK = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'vendor', 'fluiggers-fork');
export const HASHES_VENDOR_FORK = Object.freeze({
  'LICENSE.txt': 'b005b4fd5dd5ac763957273c72b04efc4e7eb6d657893d7f99309c8ae0a0102d',
  'ecm30.cjs': '72c20525124132c1ec8b340d60e0fac205fc6e4d5794b8e64ab3ef7565b7d459',
  'svg.cjs': '953113fe4c00054c4c3ab263b3dbefc56c7536edf7538f624a1b55fc6d0e01cd',
  'fluig-bpmn.cjs': '993f8f02a6db633a57b7de165557eaaa03e4abfdb6d71b8e52f48f0e8c2694d3',
  'runtime/bpmn/creation-template.process.gz.b64': '14ded7b88e745e70c877c6fab0ecc9c4076cb55aa80a4ae8e1ac4c025fe2e9c6',
});
export const MODULOS_ECM30 = Object.freeze('13538 45010 46377 50396 67836 69129 73024 76760'.split(' '));
/** Recorte do renderProcessImageSvg (o .processimage.svg): aceita espaço e acento no código do processo. */
export const MODULOS_SVG = Object.freeze(
  '496 15201 21427 23776 33180 33496 40452 41558 42278 46013 46377 47337 51077 53531 54683 57862 60314 60919 67353 69129 71939 73083 75092 76760 85565 87688 93356 96396'.split(' ')
);

/** Versões-alvo do mcp-fluig → versão x.y.z que o gerador entende (campos e listas por versão do Fluig). */
export const VERSAO_GERADOR = Object.freeze({ '1.8.2': '1.8.2', '2.0': '2.0.0' });

let cache = null;
let cacheSvg = null;

function lerConferido(dir, nome) {
  let bytes;
  try {
    bytes = readFileSync(join(dir, nome));
  } catch {
    bytes = null;
  }
  const esperado = HASHES_VENDOR_FORK[nome];
  const obtido = bytes ? createHash('sha256').update(bytes).digest('hex') : 'ausente';
  if (obtido !== esperado) {
    throw new Error(
      `Fluiggers (fork ${COMMIT_FORK}): ${nome} não confere (SHA-256 esperado ${esperado}, obtido ${obtido}). ` +
        `Regenere com \`node scripts/vendor-fluiggers-fork.mjs --tag ${TAG_FORK}\` ou restaure o arquivo do Git.`
    );
  }
  return bytes;
}

function requireRestrito(nome) {
  if (nome === 'node:path') return nodePath;
  if (nome === 'node:fs') return nodeFs;
  throw new Error(`Fluiggers (fork ${COMMIT_FORK}): require("${nome}") não permitido no recorte`);
}

/** @returns {{commit: string, generateEcm30: Function, readEcm30Events: Function}} */
export function carregarGeradorEcm30({ dir = DIR_VENDOR_FORK } = {}) {
  if (cache && cache.dir === dir) return cache.resultado;

  lerConferido(dir, 'LICENSE.txt');
  const texto = lerConferido(dir, 'ecm30.cjs').toString('utf8');
  const modulo = { exports: {} };
  const fn = vm.compileFunction(texto, ['module', 'exports', 'require'], { filename: join(dir, 'ecm30.cjs') });
  // Os módulos de externos (`e.exports=require("node:fs")`) enxergam este require pelo escopo léxico.
  fn.call(modulo.exports, modulo, modulo.exports, requireRestrito);
  const { raizes, modulos } = modulo.exports;
  if (Object.keys(modulos).sort().join(' ') !== [...MODULOS_ECM30].sort().join(' ')) {
    throw new Error(`Fluiggers (fork ${COMMIT_FORK}): módulos de ecm30.cjs diferem de MODULOS_ECM30`);
  }

  const prontos = {};
  function exigir(id) {
    const chave = String(id);
    if (!MODULOS_ECM30.includes(chave)) throw new Error(`Fluiggers (fork ${COMMIT_FORK}): módulo ${chave} fora do recorte`);
    if (prontos[chave]) return prontos[chave].exports;
    const m = (prontos[chave] = { exports: {} });
    // O módulo webpack recebe (module, exports, __webpack_require__); os externos (node:*) chamam require.
    modulos[chave].call(m.exports, m, m.exports, exigir);
    return m.exports;
  }
  const generateEcm30 = exigir(raizes.generateEcm30).generateEcm30;
  const readEcm30Events = exigir(raizes.readEcm30Events).readEcm30Events;
  if (typeof generateEcm30 !== 'function' || typeof readEcm30Events !== 'function') {
    throw new Error(`Fluiggers (fork ${COMMIT_FORK}): generateEcm30/readEcm30Events ausentes no recorte`);
  }
  const resultado = Object.freeze({ commit: COMMIT_FORK, generateEcm30, readEcm30Events });
  cache = { dir, resultado };
  return resultado;
}

/**
 * Renderizador do .processimage.svg do fork (svg.cjs). Troca o do vendor 3.0.1, que recusava código de processo com
 * espaço ou acento quando o processo tem atividade de serviço, negócio ou script.
 * @returns {{commit: string, renderProcessImageSvg: Function}}
 */
export function carregarRenderizadorSvg({ dir = DIR_VENDOR_FORK } = {}) {
  if (cacheSvg && cacheSvg.dir === dir) return cacheSvg.resultado;

  lerConferido(dir, 'LICENSE.txt');
  const texto = lerConferido(dir, 'svg.cjs').toString('utf8');
  const modulo = { exports: {} };
  const fn = vm.compileFunction(texto, ['module', 'exports', 'require'], { filename: join(dir, 'svg.cjs') });
  fn.call(modulo.exports, modulo, modulo.exports, requireRestrito);
  const { raizes, modulos } = modulo.exports;
  if (Object.keys(modulos).sort().join(' ') !== [...MODULOS_SVG].sort().join(' ')) {
    throw new Error(`Fluiggers (fork ${COMMIT_FORK}): módulos de svg.cjs diferem de MODULOS_SVG`);
  }
  const prontos = {};
  function exigir(id) {
    const chave = String(id);
    if (!MODULOS_SVG.includes(chave)) throw new Error(`Fluiggers (fork ${COMMIT_FORK}): módulo ${chave} fora do recorte svg.cjs`);
    if (prontos[chave]) return prontos[chave].exports;
    const m = (prontos[chave] = { exports: {} });
    modulos[chave].call(m.exports, m, m.exports, exigir);
    return m.exports;
  }
  const renderProcessImageSvg = exigir(raizes.renderProcessImageSvg).renderProcessImageSvg;
  if (typeof renderProcessImageSvg !== 'function') {
    throw new Error(`Fluiggers (fork ${COMMIT_FORK}): renderProcessImageSvg ausente no recorte`);
  }
  const resultado = Object.freeze({ commit: COMMIT_FORK, renderProcessImageSvg });
  cacheSvg = { dir, resultado };
  return resultado;
}

/** Caminho absoluto da CLI fluig-bpmn conferida (rodar com `node <caminho> ...`). */
export function caminhoCliBpmn({ dir = DIR_VENDOR_FORK } = {}) {
  lerConferido(dir, 'LICENSE.txt');
  lerConferido(dir, 'fluig-bpmn.cjs');
  lerConferido(dir, 'runtime/bpmn/creation-template.process.gz.b64');
  return join(dir, 'fluig-bpmn.cjs');
}

/** Caminho da CLI para `node <caminho> import ...`: a mesma fluig-bpmn da edição, conferida. */
export function caminhoCliImportador({ dir = DIR_VENDOR_FORK } = {}) {
  lerConferido(dir, 'LICENSE.txt');
  lerConferido(dir, 'fluig-bpmn.cjs');
  return join(dir, 'fluig-bpmn.cjs');
}
