// Carregador do vendor/fluiggers-fork/ (build do fork antoniosdn/fluig-vscode-extension, MIT):
//   - gerador de ECM30 em TypeScript compilado (generateEcm30 + readEcm30Events), sem Java nem Fluig Studio;
//   - caminho da CLI fluig-bpmn (fluig-bpmn.cjs: o pacote é ESM e a CLI é CommonJS), para agentes editarem .process;
//   - caminho da CLI do importador (fluig-bpmn-import.cjs, commit COMMIT_IMPORTADOR), só para `fluig-bpmn import`.
// Confere o SHA-256 dos arquivos e executa os mesmos bytes conferidos, com require restrito a node:path e node:fs.
// Origem, hashes e módulos: PROCEDENCIA.md da pasta; regenerar com scripts/vendor-fluiggers-fork.mjs.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import * as nodePath from 'node:path';
import * as nodeFs from 'node:fs';

export const COMMIT_FORK = 'f394d27';
/** Commit da CLI do importador ECM30 → .process (branch local feat/importador-ecm30 do fork; ver PROCEDENCIA.md). */
export const COMMIT_IMPORTADOR = '1b2dd2e';
export const DIR_VENDOR_FORK = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'vendor', 'fluiggers-fork');
export const HASHES_VENDOR_FORK = Object.freeze({
  'LICENSE.txt': 'b005b4fd5dd5ac763957273c72b04efc4e7eb6d657893d7f99309c8ae0a0102d',
  'ecm30.cjs': 'a3d9b55cd8631d307d894e301a2398cd4fa8a55aa88d96d08e7d6682877793eb',
  'fluig-bpmn.cjs': 'e2ab797298433c418f159363f22ed7262206aefb2c4c109b49284893ea826398',
  'fluig-bpmn-import.cjs': 'd7e805c1969dac74e0272e43fedf51ea0493572d73b5936eed551ae5a7d9de21',
  'runtime/bpmn/creation-template.process.gz.b64': '14ded7b88e745e70c877c6fab0ecc9c4076cb55aa80a4ae8e1ac4c025fe2e9c6',
});
export const MODULOS_ECM30 = Object.freeze('13538 45010 46377 50396 67836 69129 73024 76760'.split(' '));

/** Versões-alvo do mcp-fluig → versão x.y.z que o gerador entende (campos e listas por versão do Fluig). */
export const VERSAO_GERADOR = Object.freeze({ '1.8.2': '1.8.2', '2.0': '2.0.0' });

let cache = null;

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
        'Regenere com `node scripts/vendor-fluiggers-fork.mjs <pasta do fork compilada>` ou restaure o arquivo do Git.'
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

/** Caminho absoluto da CLI fluig-bpmn conferida (rodar com `node <caminho> ...`). */
export function caminhoCliBpmn({ dir = DIR_VENDOR_FORK } = {}) {
  lerConferido(dir, 'LICENSE.txt');
  lerConferido(dir, 'fluig-bpmn.cjs');
  lerConferido(dir, 'runtime/bpmn/creation-template.process.gz.b64');
  return join(dir, 'fluig-bpmn.cjs');
}

/** Caminho absoluto da CLI do importador conferida (`node <caminho> import ...`); a de edição é caminhoCliBpmn. */
export function caminhoCliImportador({ dir = DIR_VENDOR_FORK } = {}) {
  lerConferido(dir, 'LICENSE.txt');
  lerConferido(dir, 'fluig-bpmn-import.cjs');
  return join(dir, 'fluig-bpmn-import.cjs');
}
