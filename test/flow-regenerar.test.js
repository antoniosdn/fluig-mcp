// regenerar: .process → ECM30 + SVG em .resources (src/flow/regenerar.js).
// Offline: o padrão (auto) usa o gerador TS da Fluiggers; o plano B, o gerador próprio. Sem Java.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { regenerar } from '../src/flow/regenerar.js';
import { lerProcess } from '../src/flow/process.js';
import { lerXmlProcesso } from '../src/flow/ler.js';
import { montarProcessoSintetico } from './_process-sintetico.js';

const sha = (b) => createHash('sha256').update(b).digest('hex');
const tmp = () => mkdtempSync(join(tmpdir(), 'regen-teste-'));
const rejeita = (p, codigo, re) => assert.rejects(p, (e) => e.codigo === codigo && (!re || re.test(e.message)), `esperava ${codigo}`);
const normSpec = (s) => ({ ...s, ligacoes: s.ligacoes.map((l) => JSON.stringify(l)).sort(), atividades: [...s.atividades].sort((a, b) => a.id.localeCompare(b.id)) });

/** Projeto temporário com workflow/diagrams/proc_x.process e um script de evento. */
function projeto(opcoesProcesso = {}, { texto } = {}) {
  const raiz = tmp();
  const dirD = join(raiz, 'workflow', 'diagrams');
  mkdirSync(dirD, { recursive: true });
  mkdirSync(join(raiz, 'workflow', 'scripts'), { recursive: true });
  const proc = texto || montarProcessoSintetico({ id: 'proc_x', ...opcoesProcesso }).texto;
  const caminho = join(dirD, 'proc_x.process');
  writeFileSync(caminho, proc);
  writeFileSync(join(raiz, 'workflow', 'scripts', 'proc_x.beforeTaskSave.js'), 'function beforeTaskSave(colleagueId, nextSequenceId, userList) {\n  // gravado & <testado>\n}\n');
  return { raiz, caminho, proc, res: join(raiz, 'workflow', '.resources') };
}

test('caminho fora de workflow/diagrams → E_CAMINHO; versão 3.0 → E_VERSAO; arquivo ausente → E_CAMINHO', async () => {
  const p = projeto();
  try {
    const fora = join(p.raiz, 'x.process');
    writeFileSync(fora, p.proc);
    await rejeita(regenerar(fora, { conversor: 'proprio' }), 'E_CAMINHO', /workflow\/diagrams/);
    await rejeita(regenerar(join(p.raiz, 'workflow', 'diagrams', 'outro.txt'), { conversor: 'proprio' }), 'E_CAMINHO');
    await rejeita(regenerar(join(p.raiz, 'workflow', 'diagrams', 'nao_existe.process'), { conversor: 'proprio' }), 'E_CAMINHO', /não encontrado/);
    await rejeita(regenerar(p.caminho, { conversor: 'proprio', versao: '3.0' }), 'E_VERSAO');
    assert.ok(!existsSync(p.res));
  } finally {
    rmSync(p.raiz, { recursive: true, force: true });
  }
});

test('plano B: grava ECM30 e SVG; ECM30 relido = lerProcess; I_SCRIPTS; idempotente; backup ao mudar; .process intacto', async () => {
  const p = projeto();
  try {
    const antes = sha(readFileSync(p.caminho));
    const r = await regenerar(p.caminho, { conversor: 'proprio' });
    assert.equal(r.conversor.tipo, 'proprio');
    assert.equal(r.ecm30.caminho, join(p.res, 'proc_x.ecm30.xml'));
    assert.equal(r.svg.caminho, join(p.res, 'proc_x.processimage.svg'));
    assert.equal(r.ecm30.alterado, true);
    assert.equal(r.svg.alterado, true);
    assert.equal(r.ecm30.backup, null);
    assert.ok(r.avisos.some((a) => a.codigo === 'W_ECM30_NAO_OFICIAL'));
    assert.ok(r.avisos.some((a) => a.codigo === 'W_PLANO_B_PERDA' && /I_ATIVIDADE_CAMPOS/.test(a.mensagem)));
    assert.equal(readFileSync(r.ecm30.caminho, 'utf8'), r.ecm30.conteudo);
    assert.match(readFileSync(r.svg.caminho, 'utf8'), /^\s*(<\?xml[^>]*\?>\s*)?<svg/);

    const lido = lerXmlProcesso(r.ecm30.conteudo);
    assert.deepEqual(normSpec(lido.spec), normSpec(lerProcess(p.proc).spec));
    const scripts = lido.ignorados.find((i) => i.codigo === 'I_SCRIPTS');
    assert.match(scripts.mensagem, /beforeTaskSave/);
    assert.ok(r.ecm30.conteudo.includes('gravado &amp; &lt;testado&gt;'), 'script escapado no eventDescription');

    // segunda execução: nada muda, sem backup
    const r2 = await regenerar(p.caminho, { conversor: 'proprio' });
    assert.equal(r2.ecm30.alterado, false);
    assert.equal(r2.svg.alterado, false);
    assert.equal(r2.ecm30.backup, null);
    assert.ok(!existsSync(join(p.res, '.backups')));

    // mudar o nome de uma atividade: ECM30 e SVG mudam, o anterior vai para .backups
    writeFileSync(p.caminho, p.proc.replace('name="Aprovar"', 'name="Aprovar v2"'));
    const r3 = await regenerar(p.caminho, { conversor: 'proprio', agora: () => new Date('2026-10-17T10:20:30.456Z') });
    assert.equal(r3.ecm30.alterado, true);
    assert.equal(r3.svg.alterado, true);
    assert.equal(r3.ecm30.backup, join(p.res, '.backups', 'proc_x.ecm30.xml.2026-10-17T10-20-30-456Z.bak'));
    assert.deepEqual(readdirSync(join(p.res, '.backups')), ['proc_x.ecm30.xml.2026-10-17T10-20-30-456Z.bak']);
    assert.equal(readFileSync(r3.ecm30.backup, 'utf8'), r.ecm30.conteudo);
    assert.ok(r3.ecm30.conteudo.includes('Aprovar v2'));

    // o .process só mudou porque o próprio teste o reescreveu; o regenerar nunca escreve nele
    assert.equal(sha(readFileSync(p.caminho)), sha(p.proc.replace('name="Aprovar"', 'name="Aprovar v2"')));
    assert.notEqual(antes, sha(readFileSync(p.caminho)));
    assert.deepEqual(readdirSync(p.res).filter((n) => n.includes('.tmp-')), []);
  } finally {
    rmSync(p.raiz, { recursive: true, force: true });
  }
});

test('plano B: o .process fica idêntico (hash antes = depois)', async () => {
  const p = projeto();
  try {
    const antes = sha(readFileSync(p.caminho));
    await regenerar(p.caminho, { conversor: 'proprio' });
    assert.equal(sha(readFileSync(p.caminho)), antes);
  } finally {
    rmSync(p.raiz, { recursive: true, force: true });
  }
});

test('plano B recusa atribuição fora da v1 (E_PLANO_B_RECUSADO) e não grava nada', async () => {
  const p = projeto({
    atribuicao: { mechanism: 'Executor Atividade', mechanismConfiguration: { idNode: 'startevent1', returns: '1' } },
    gateway: false,
  });
  try {
    await rejeita(regenerar(p.caminho, { conversor: 'proprio' }), 'E_PLANO_B_RECUSADO', /W_LEITOR_ATRIBUICAO_FORA_V1/);
    assert.ok(!existsSync(p.res));
  } finally {
    rmSync(p.raiz, { recursive: true, force: true });
  }
});

test('auto = gerador TS da Fluiggers: sem Java nem Studio, eventos embutidos, sem aviso de não oficial', async () => {
  const p = projeto();
  try {
    const r = await regenerar(p.caminho, {});
    assert.equal(r.conversor.tipo, 'fluiggers');
    assert.match(r.conversor.commit, /^[0-9a-f]{7}$/);
    assert.ok(!r.avisos.some((a) => a.codigo === 'W_ECM30_NAO_OFICIAL'));
    const ecm30 = readFileSync(join(p.res, 'proc_x.ecm30.xml'), 'utf8');
    assert.match(ecm30, /^<list>/);
    assert.match(ecm30, /<eventId>beforeTaskSave<\/eventId>/);
    assert.match(ecm30, /gravado &amp; &lt;testado&gt;/);
    assert.ok(existsSync(join(p.res, 'proc_x.processimage.svg')));
    // 2.0: campos da versão (managedScript nos eventos) entram; 1.8.2 não.
    const r20 = await regenerar(p.caminho, { versao: '2.0', conversor: 'fluiggers', gravar: false });
    assert.match(r20.ecm30.conteudo, /<managedScript>false<\/managedScript>/);
    assert.doesNotMatch(ecm30, /managedScript/);
    await rejeita(regenerar(p.caminho, { conversor: 'studio' }), 'E_VERSAO', /fluiggers/);
  } finally {
    rmSync(p.raiz, { recursive: true, force: true });
  }
});

test('gravar: false não cria .resources e indica onde gravaria', async () => {
  const p = projeto();
  try {
    const r = await regenerar(p.caminho, { conversor: 'proprio', gravar: false });
    assert.ok(!existsSync(p.res));
    assert.equal(r.ecm30.caminho, join(p.res, 'proc_x.ecm30.xml'));
    assert.equal(r.ecm30.alterado, false);
    assert.ok(r.ecm30.bytes > 0 && r.svg.bytes > 0);
  } finally {
    rmSync(p.raiz, { recursive: true, force: true });
  }
});

test('código com espaço e acento e atividade de serviço: ECM30 e SVG gerados (renderizador do fork), .process intacto', async () => {
  const raiz = tmp();
  try {
    const codigo = 'Solicitação de Teste - Área';
    const dirD = join(raiz, 'workflow', 'diagrams');
    mkdirSync(dirD, { recursive: true });
    const caminho = join(dirD, `${codigo}.process`);
    const proc = montarProcessoSintetico({ codigo, gateway: false, servico: 'tratado' }).texto;
    writeFileSync(caminho, proc);
    // sem svgOpcional: antes, o renderizador 3.0.1 recusava aqui com E_SVG_INVALIDO
    const r = await regenerar(caminho, { versao: '2.0' });
    assert.equal(r.conversor.tipo, 'fluiggers');
    assert.ok(!r.avisos.some((a) => a.codigo === 'W_SVG_FALHOU'));
    assert.match(r.ecm30.conteudo, new RegExp(`<processId>${codigo}</processId>`));
    const svg = readFileSync(join(raiz, 'workflow', '.resources', `${codigo}.processimage.svg`), 'utf8');
    assert.match(svg, /^(<\?xml[^>]*\?>\s*)?<svg/);
    assert.ok(svg.includes('Integrar'), 'a atividade de serviço está no desenho');
    assert.equal(readFileSync(caminho, 'utf8'), proc);
  } finally {
    rmSync(raiz, { recursive: true, force: true });
  }
});

test('SVG: falha do renderizador recusa com E_SVG_INVALIDO sem svgOpcional e vira W_SVG_FALHOU com ela', async () => {
  const p = projeto();
  const falhar = () => {
    throw new Error('renderizador indisponível');
  };
  try {
    await rejeita(regenerar(p.caminho, { versao: '2.0', _renderizarSvg: falhar }), 'E_SVG_INVALIDO', /renderizador indisponível/);
    await rejeita(regenerar(p.caminho, { versao: '2.0', _renderizarSvg: () => 'não é svg' }), 'E_SVG_INVALIDO', /não devolveu um SVG válido/);
    const r = await regenerar(p.caminho, { versao: '2.0', svgOpcional: true, _renderizarSvg: falhar });
    assert.equal(r.svg, null);
    assert.ok(r.avisos.some((a) => a.codigo === 'W_SVG_FALHOU'));
  } finally {
    rmSync(p.raiz, { recursive: true, force: true });
  }
});

test('conversor "oficial" (Studio, Java) saiu: recusado antes de ler o .process, sem gravar nada', async () => {
  const p = projeto();
  try {
    await rejeita(regenerar(p.caminho, { conversor: 'oficial' }), 'E_VERSAO', /Conversor "oficial" inválido; use auto, fluiggers, proprio/);
    assert.ok(!existsSync(p.res));
  } finally {
    rmSync(p.raiz, { recursive: true, force: true });
  }
});
