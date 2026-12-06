// Subcomandos do fluig-mcp: regenerar, gerar e importar (instalar-conversor saiu) (src/flow/cli-fluxo.js). Offline.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { executarCli } from '../src/flow/cli-fluxo.js';
import { montarProcessoSintetico } from './_process-sintetico.js';

const tmp = () => mkdtempSync(join(tmpdir(), 'cli-teste-'));
function captura() {
  const out = [];
  const err = [];
  return { out, err, opcoes: { saida: (l) => out.push(l), erro: (l) => err.push(l) } };
}

test('uso errado → 2', async () => {
  for (const argv of [
    ['regenerar'],
    ['regenerar', 'a.process', '1.8.2', 'sobra'],
    ['regenerar', 'a.process', '--proprio', '--oficial'],
    ['regenerar', 'a.process', '--desconhecida'],
    ['regenerar', 'a.process', '--cache'],
    ['gerar'],
    ['gerar', 'spec.json'],
    ['gerar', 'spec.json', '--projeto', '/tmp/x', '--proprio', '--oficial'],
    ['gerar', 'spec.json', '--projeto', '/tmp/x', '--cache', '/tmp/c'],
    ['regenerar', 'a.process', '--java', '/x/java'],
    ['importar'],
    ['importar', 'a.ecm30.xml'],
    ['importar', 'a.ecm30.xml', '1.8.2', 'sobra', '--projeto', '/tmp/x'],
    ['importar', 'a.ecm30.xml', '--projeto'],
    ['importar', 'a.ecm30.xml', '--projeto', '/tmp/x', '--desconhecida'],
    ['importar', 'a.ecm30.xml', '--projeto', '/tmp/x', '--oficial', '--fluiggers'],
    ['importar', 'a.ecm30.xml', '--projeto', '/tmp/x', '--importador', 'java'],
    ['importar', 'a.ecm30.xml', '--projeto', '/tmp/x', '--cache', '/tmp/c'],
    ['outro'],
  ]) {
    const c = captura();
    assert.equal(await executarCli(argv, c.opcoes), 2, argv.join(' '));
    assert.ok(c.err.some((l) => l.startsWith('erro de uso:')), argv.join(' '));
    assert.ok(c.err.some((l) => l.includes('fluig-mcp regenerar')), 'mostra o uso');
  }
});

test('regenerar --proprio no projeto temporário → 0 e linhas esperadas; --nao-gravar não cria nada', async () => {
  const raiz = tmp();
  try {
    mkdirSync(join(raiz, 'workflow', 'diagrams'), { recursive: true });
    const caminho = join(raiz, 'workflow', 'diagrams', 'proc_x.process');
    writeFileSync(caminho, montarProcessoSintetico({ id: 'proc_x' }).texto);

    const seco = captura();
    assert.equal(await executarCli(['regenerar', caminho, '--proprio', '--nao-gravar'], seco.opcoes), 0);
    assert.ok(!existsSync(join(raiz, 'workflow', '.resources')));
    assert.ok(seco.out.some((l) => /^ecm30: .*\(\d+ bytes, não gravado\)$/.test(l)));

    const c = captura();
    assert.equal(await executarCli(['regenerar', caminho, '1.8.2', '--proprio'], c.opcoes), 0);
    assert.equal(c.out[0], 'conversor: gerador próprio (plano B)');
    assert.ok(c.out.some((l) => /^ecm30: .*proc_x\.ecm30\.xml \(\d+ bytes, gravado\)$/.test(l)));
    assert.ok(c.out.some((l) => /^svg: .*proc_x\.processimage\.svg \(\d+ bytes, gravado\)$/.test(l)));
    assert.ok(c.out.some((l) => l.startsWith('aviso W_ECM30_NAO_OFICIAL: ')));
    assert.deepEqual(c.err, []);

    const de_novo = captura();
    assert.equal(await executarCli(['regenerar', caminho, '--proprio'], de_novo.opcoes), 0);
    assert.ok(de_novo.out.some((l) => l.includes('sem mudança')));
  } finally {
    rmSync(raiz, { recursive: true, force: true });
  }
});

test('erro de execução → 1 com "erro E_..."', async () => {
  const c = captura();
  assert.equal(await executarCli(['regenerar', '/tmp/fora/arquivo.process', '--proprio'], c.opcoes), 1);
  assert.ok(c.err[0].startsWith('erro E_CAMINHO: '));
});

test('instalar-conversor saiu: uso errado (2) com a mensagem, com ou sem opções', async () => {
  for (const argv of [['instalar-conversor'], ['instalar-conversor', '--de', 'x'], ['instalar-conversor', '--baixar', '1.8.2.0']]) {
    const c = captura();
    assert.equal(await executarCli(argv, c.opcoes), 2, argv.join(' '));
    assert.ok(c.err.some((l) => l.startsWith('erro de uso: instalar-conversor saiu') && /não usa mais Java nem o Fluig Studio/.test(l)), c.err.join('\n'));
    assert.deepEqual(c.out, []);
  }
});

test('gerar <spec> --projeto <tmp> --proprio → 0 e três caminhos; segunda vez sem mudança; spec ilegível → 1', async () => {
  const raiz = tmp();
  try {
    const spec = join(raiz, 'spec.json');
    copyFileSync(new URL('./fixtures/flow/spec-completa.json', import.meta.url), spec);
    const projeto = join(raiz, 'projeto');
    mkdirSync(projeto);
    const c = captura();
    assert.equal(await executarCli(['gerar', spec, '--projeto', projeto, '2.0', '--proprio'], c.opcoes), 0);
    assert.equal(c.out[0], 'conversor: gerador próprio (plano B)');
    assert.ok(c.out.some((l) => /^process: .*gerador_oraculo\.process \(\d+ bytes, gravado\)$/.test(l)));
    assert.ok(c.out.some((l) => /^ecm30: .*gerador_oraculo\.ecm30\.xml \(\d+ bytes, gravado\)$/.test(l)));
    assert.ok(c.out.some((l) => /^svg: .*gerador_oraculo\.processimage\.svg \(\d+ bytes, gravado\)$/.test(l)));
    assert.ok(c.out.some((l) => l.startsWith('aviso W_ECM30_NAO_OFICIAL: ')));
    assert.deepEqual(c.err, []);

    const d = captura();
    assert.equal(await executarCli(['gerar', spec, '--projeto', projeto, '2.0', '--proprio'], d.opcoes), 0);
    assert.ok(d.out.filter((l) => l.includes('sem mudança')).length === 3);

    const e = captura();
    assert.equal(await executarCli(['gerar', join(raiz, 'nao-existe.json'), '--projeto', projeto, '--proprio'], e.opcoes), 1);
    assert.ok(e.err[0].startsWith('erro E_SPEC: '));
  } finally {
    rmSync(raiz, { recursive: true, force: true });
  }
});

test('importar: ECM30 ilegível → 1; ECM30 sem atividades → 1 pelo TS; --oficial → uso errado; fixture real → 0', async () => {
  const raiz = tmp();
  try {
    const c = captura();
    assert.equal(await executarCli(['importar', join(raiz, 'nao-existe.xml'), '--projeto', raiz], c.opcoes), 1);
    assert.ok(c.err.some((l) => l.startsWith('erro E_ECM30_INVALIDO:')));
    const xml = join(raiz, 'p.ecm30.xml');
    writeFileSync(xml, '<list>\n  <ProcessDefinition>\n    <processDefinitionPK>\n      <processId>proc_x</processId>\n    </processDefinitionPK>\n  </ProcessDefinition>\n</list>\n');
    const e = captura();
    assert.equal(await executarCli(['importar', xml, '--projeto', raiz], e.opcoes), 1);
    assert.ok(e.err.some((l) => /^erro E_(IMPORTADOR_VAZIO|ECM30_INVALIDO):/.test(l)), e.err.join('\n'));
    assert.ok(!existsSync(join(raiz, 'workflow')));

    const o = captura();
    assert.equal(await executarCli(['importar', xml, '--projeto', raiz, '--oficial'], o.opcoes), 2);
    assert.ok(o.err.some((l) => l.startsWith('erro de uso:')));
    assert.ok(!existsSync(join(raiz, 'workflow')));

    const real = join(raiz, 'rpa.ecm30.xml');
    copyFileSync(new URL('./fixtures/flow/rpa.ecm30.xml', import.meta.url), real);
    const ok = captura();
    assert.equal(await executarCli(['importar', real, '--projeto', raiz, '2.0', '--servidor', 'teste'], ok.opcoes), 0, ok.err.join('\n'));
    assert.ok(existsSync(join(raiz, 'workflow', 'diagrams', 'rpa.process')));
    assert.ok(existsSync(join(raiz, 'workflow', '.resources', 'rpa.ecm30.xml')));
  } finally {
    rmSync(raiz, { recursive: true, force: true });
  }
});
