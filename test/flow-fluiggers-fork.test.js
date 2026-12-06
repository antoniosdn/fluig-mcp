// vendor/fluiggers-fork: gerador de ECM30 sem Java (src/flow/fluiggers-fork.js) e a CLI fluig-bpmn (fluig-mcp bpmn).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { carregarGeradorEcm30, caminhoCliBpmn, caminhoCliImportador, COMMIT_IMPORTADOR, DIR_VENDOR_FORK, HASHES_VENDOR_FORK, VERSAO_GERADOR } from '../src/flow/fluiggers-fork.js';
import { executarBpmn } from '../src/flow/cli-fluxo.js';
import { montarProcessoSintetico } from './_process-sintetico.js';

const SERVER = fileURLToPath(new URL('../server.js', import.meta.url));
const tmp = () => mkdtempSync(join(tmpdir(), 'fork-teste-'));

function projeto() {
  const raiz = tmp();
  const dir = join(raiz, 'workflow', 'diagrams');
  mkdirSync(dir, { recursive: true });
  mkdirSync(join(raiz, 'workflow', 'scripts'), { recursive: true });
  const caminho = join(dir, 'proc_x.process');
  writeFileSync(caminho, montarProcessoSintetico({ id: 'proc_x' }).texto);
  return { raiz, caminho };
}

test('gerador do fork: ECM30 nas duas versões-alvo, sem Java', () => {
  const p = projeto();
  try {
    const G = carregarGeradorEcm30();
    assert.match(G.commit, /^[0-9a-f]{7}$/);
    for (const v of Object.keys(VERSAO_GERADOR)) {
      const r = G.generateEcm30({ processText: montarProcessoSintetico({ id: 'proc_x' }).texto, baseName: 'proc_x', events: G.readEcm30Events(p.caminho) }, VERSAO_GERADOR[v]);
      assert.match(r.xml, /^<list>/);
      assert.match(r.xml, /<ProcessDefinitionVersion>/);
    }
  } finally {
    rmSync(p.raiz, { recursive: true, force: true });
  }
});

test('vendor adulterado é recusado antes de executar (ecm30.cjs, fluig-bpmn.cjs e fluig-bpmn-import.cjs)', () => {
  const dir = tmp();
  try {
    cpSync(DIR_VENDOR_FORK, dir, { recursive: true });
    appendFileSync(join(dir, 'ecm30.cjs'), '\n// adulterado\n');
    assert.throws(() => carregarGeradorEcm30({ dir }), /ecm30\.cjs não confere/);
    appendFileSync(join(dir, 'fluig-bpmn.cjs'), '\n// adulterado\n');
    assert.throws(() => caminhoCliBpmn({ dir }), /fluig-bpmn\.cjs não confere/);
    appendFileSync(join(dir, 'fluig-bpmn-import.cjs'), '\n// adulterado\n');
    assert.throws(() => caminhoCliImportador({ dir }), /fluig-bpmn-import\.cjs não confere/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('fluig-mcp bpmn: repassa argumentos e código de saída; describe sai em JSON válido sem cache de catálogos', () => {
  const p = projeto();
  try {
    const validar = spawnSync(process.execPath, [SERVER, 'bpmn', 'validate', p.caminho], { encoding: 'utf8' });
    assert.equal(validar.status, 0, validar.stderr);
    assert.equal(JSON.parse(validar.stdout).ok, true);
    const descrever = spawnSync(process.execPath, [SERVER, 'bpmn', 'describe', p.caminho], { encoding: 'utf8' });
    assert.equal(descrever.status, 0, descrever.stderr);
    assert.ok(Array.isArray(JSON.parse(descrever.stdout).elements));
    // --help depois de bpmn é da CLI, não do servidor MCP.
    const ajuda = spawnSync(process.execPath, [SERVER, 'bpmn', '--help'], { encoding: 'utf8' });
    assert.match(ajuda.stdout, /fluig-bpmn/);
    const erro = spawnSync(process.execPath, [SERVER, 'bpmn', 'validate', join(p.raiz, 'nao_existe.process')], { encoding: 'utf8' });
    assert.notEqual(erro.status, 0);
  } finally {
    rmSync(p.raiz, { recursive: true, force: true });
  }
});

test('executarBpmn: falha ao iniciar o processo vira código 1 com mensagem', () => {
  const mensagens = [];
  const codigo = executarBpmn(['help'], { executar: () => ({ error: new Error('sem node') }), erro: (m) => mensagens.push(m) });
  assert.equal(codigo, 1);
  assert.match(mensagens[0], /sem node/);
});

test('CLI do importador (fluig-bpmn-import.cjs): commit fixado, conferida e com o comando import', () => {
  assert.equal(COMMIT_IMPORTADOR, '1b2dd2e');
  assert.ok(HASHES_VENDOR_FORK['fluig-bpmn-import.cjs']);
  const cli = caminhoCliImportador();
  const r = spawnSync(process.execPath, [cli, 'import', fileURLToPath(new URL('./fixtures/flow/rpa.ecm30.xml', import.meta.url)), '--fluig-version', '1.8.2', '--server-id', 'x'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const j = JSON.parse(r.stdout);
  assert.equal(j.ok, true);
  assert.deepEqual(j.gates, { process: 'ok', ids: 'ok', roundTrip: 'ok' });
  // a CLI de edição continua a do COMMIT_FORK (com o fluxo automático paralelo), distinta da do importador
  assert.notEqual(caminhoCliBpmn(), cli);
});
