// Importar processo do servidor como o Studio (src/flow/importar.js), pelo importador TS (fork da Fluiggers,
// sem Java). Offline: o TS roda de verdade; as fixtures são exportações reais de servidor.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { conferirImportado, importarEcm30, ligacoesDeLink, numerosDoXml, processIdDoXml } from '../src/flow/importar.js';
import { flowImport } from '../src/flow/ferramentas.js';
import { lerProcess } from '../src/flow/process.js';
import { gerarXmlProcesso } from '../src/flow/gerar.js';
import { montarProcessoSintetico } from './_process-sintetico.js';
import { carregarFluiggers } from '../src/flow/fluiggers.js';


const tmp = () => mkdtempSync(join(tmpdir(), 'importar-teste-'));
const limpar = (...d) => d.forEach((x) => rmSync(x, { recursive: true, force: true }));
const rejeita = (p, codigo, re) => assert.rejects(p, (e) => e.codigo === codigo && (!re || re.test(e.message)), `esperava ${codigo}`);
const fixture = (nome) => readFileSync(new URL(`./fixtures/flow/${nome}.ecm30.xml`, import.meta.url), 'utf8');
const SCRIPT = 'medicao_contrato.servicetask9.js';

/** Par coerente: .process sintético (ids = números) e o ECM30 gerado dele com a mesma origem. */
async function par(id = 'proc_x') {
  const { texto } = montarProcessoSintetico({ id });
  const l = lerProcess(texto);
  const g = await gerarXmlProcesso(l.spec, { versaoAlvo: '1.8.2', origem: l.origem });
  assert.ok(g.ok);
  return { texto, xml: g.xml };
}

test('processIdDoXml, numerosDoXml e conferirImportado com o par sintético', async () => {
  const { texto, xml } = await par();
  assert.equal(processIdDoXml(xml), 'proc_x');
  const n = numerosDoXml(xml);
  assert.ok(n.estados.length >= 4 && n.ligacoes.length >= 3);
  const ids = conferirImportado(texto, xml);
  for (const s of n.estados) assert.match(ids.atividades[s], new RegExp(`${s}$`));
  for (const s of n.ligacoes) assert.match(ids.ligacoes[s], new RegExp(`${s}$`));
  // ECM30 com um número de atividade que o .process não tem → E_IMPORTADOR_IDS
  assert.throws(() => conferirImportado(texto, xml.replace(/<sequence>(\d+)<\/sequence>/, '<sequence>99</sequence>')), (e) => e.codigo === 'E_IMPORTADOR_IDS' && /99/.test(e.message));
  assert.throws(() => conferirImportado('<nada/>', xml), (e) => e.codigo === 'E_IMPORTADOR_PROCESS_INVALIDO');
});

test('com projeto: grava .process, scripts e .resources; segunda vez = sem mudança', async () => {
  const projeto = tmp();
  try {
    const xml = fixture('medicao_contrato');
    const r = await importarEcm30(xml, { projeto, versaoAlvo: '1.8.2', servidor: 'teste', agora: () => new Date(0) });
    assert.equal(r.ok, true);
    assert.equal(r.importador, 'fluiggers');
    assert.equal(r.conversor.tipo, 'fluiggers');
    for (const k of ['gravado', 'versaoStudio', 'java', 'comparacao']) assert.ok(!(k in r), `sem ${k}`);
    assert.equal(r.formId, 31);
    assert.equal(r.process.caminho, join(projeto, 'workflow', 'diagrams', 'medicao_contrato.process'));
    assert.equal(readFileSync(r.process.caminho, 'utf8'), r.process.conteudo);
    assert.match(r.process.conteudo, /serverId="teste"/);
    assert.equal(r.process.alterado, true);
    assert.deepEqual(r.scripts.map((s) => [s.arquivo, s.acao]), [[join(projeto, 'workflow', 'scripts', SCRIPT), 'criado']]);
    assert.ok(existsSync(join(projeto, 'workflow', 'scripts', SCRIPT)));
    assert.deepEqual(numerosDoXml(readFileSync(join(projeto, 'workflow', '.resources', 'medicao_contrato.ecm30.xml'), 'utf8')), numerosDoXml(xml));
    assert.ok(existsSync(join(projeto, 'workflow', '.resources', 'medicao_contrato.processimage.svg')));
    assert.ok(Object.keys(r.ids.atividades).length >= 4);

    const r2 = await importarEcm30(xml, { projeto, servidor: 'teste', agora: () => new Date(0) });
    assert.equal(r2.process.alterado, false);
    assert.deepEqual(r2.scripts.map((s) => s.acao), ['igual']);
    assert.equal(r2.ecm30.alterado, false);
  } finally {
    limpar(projeto);
  }
});

test('script local diferente: mantido com aviso; com sobrescrever, backup e troca; .process diferente → E_PROCESS_EXISTE', async () => {
  const projeto = tmp();
  try {
    const xml = fixture('medicao_contrato');
    const dirScripts = join(projeto, 'workflow', 'scripts');
    mkdirSync(dirScripts, { recursive: true });
    writeFileSync(join(dirScripts, SCRIPT), '// versão local\n');
    const r = await importarEcm30(xml, { projeto });
    assert.equal(r.scripts[0].acao, 'mantido');
    assert.ok(r.avisos.some((a) => a.codigo === 'W_SCRIPT_LOCAL_DIFERENTE'));
    assert.equal(readFileSync(join(dirScripts, SCRIPT), 'utf8'), '// versão local\n');
    assert.ok(r.ecm30 && r.ecm30.caminho, 'script local mantido: o ECM30 é refeito com ele no projeto');

    // .process local diferente: recusa sem tocar em nada
    const caminho = join(projeto, 'workflow', 'diagrams', 'medicao_contrato.process');
    const original = readFileSync(caminho, 'utf8');
    writeFileSync(caminho, original.replace('serverId="fluig-mcp"', 'serverId="outro"'));
    await rejeita(importarEcm30(xml, { projeto }), 'E_PROCESS_EXISTE');

    const r2 = await importarEcm30(xml, { projeto, sobrescrever: true });
    assert.ok(r2.process.backup && existsSync(r2.process.backup));
    assert.equal(readFileSync(r2.process.caminho, 'utf8'), original);
    assert.equal(r2.scripts[0].acao, 'substituido');
    assert.ok(existsSync(r2.scripts[0].backup));
    assert.equal(readFileSync(r2.scripts[0].backup, 'utf8'), '// versão local\n');
  } finally {
    limpar(projeto);
  }
});

test('sem projeto: devolve conteúdo e não grava (1.8.2 e 2.0)', async () => {
  const { xml } = await par();
  for (const versaoAlvo of ['1.8.2', '2.0']) {
    const r = await importarEcm30(xml, { versaoAlvo });
    assert.equal(r.process.caminho, null);
    assert.match(r.process.conteudo, /<bpmn2:BpmnProcess id="proc_x"/);
    assert.equal(r.ecm30.caminho, null);
    assert.deepEqual(numerosDoXml(r.ecm30.conteudo), numerosDoXml(xml));
    assert.match(r.svg.conteudo, /<svg/);
  }
  const r = await importarEcm30(fixture('rpa'), {});
  assert.deepEqual(r.scripts.map((s) => s.nome), ['rpa.afterTaskComplete.js', 'rpa.servicetask32.js', 'rpa.servicetask38.js', 'rpa.uteis.js']);
  assert.ok(r.scripts.every((s) => typeof s.conteudo === 'string'));
});

test('entrada ruim: ECM30 inválido, processId divergente ou perigoso, projeto relativo, versão inválida; nada gravado', async () => {
  const projeto = tmp();
  try {
    const { xml } = await par();
    await rejeita(importarEcm30('<html/>', { projeto }), 'E_ECM30_INVALIDO');
    await rejeita(importarEcm30(xml, { projeto, processId: 'outro' }), 'E_PROCESS_ID', /proc_x/);
    for (const ruim of ['../fora', 'a/b', 'a\\b', 'x:y', 'a|b', '..']) {
      const x2 = xml.replace(/<processId>proc_x<\/processId>/g, `<processId>${ruim}</processId>`);
      await rejeita(importarEcm30(x2, { projeto }), 'E_PROCESS_ID');
    }
    await rejeita(importarEcm30(xml, { projeto: 'relativo/x' }), 'E_PROJETO');
    await rejeita(importarEcm30(xml, { projeto: join(projeto, 'nao-existe') }), 'E_PROJETO');
    await rejeita(importarEcm30(xml, { projeto, versaoAlvo: '3.0' }), 'E_VERSAO');
    assert.ok(!existsSync(join(projeto, 'workflow')), 'nada gravado no projeto');
  } finally {
    limpar(projeto);
  }
});

test('flowImport: exporta pela versão pedida, passa o env como servidor, ganchos só por internos; sem projeto devolve conteúdo', async () => {
  const projeto = tmp();
  try {
    const xml = fixture('medicao_contrato');
    const chamadas = [];
    const cliente = {
      async exportProcessXml(processId, version) {
        chamadas.push([processId, version]);
        return xml;
      },
    };
    const r = await flowImport(cliente, { env: 'teste', processId: 'medicao_contrato', version: 3, versaoAlvo: '1.8.2', projeto });
    assert.deepEqual(chamadas, [['medicao_contrato', 3]]);
    assert.equal(r.ok, true);
    assert.equal(r.version, 3);
    assert.equal(r.importador, 'fluiggers');
    assert.equal(r.process.caminho, join(projeto, 'workflow', 'diagrams', 'medicao_contrato.process'));
    assert.match(readFileSync(r.process.caminho, 'utf8'), /serverId="teste"/, 'o env vira o serverId');
    assert.equal(r.process.conteudo, undefined, 'com projeto, sem conteúdo por padrão');
    assert.equal(r.scripts[0].acao, 'criado');
    assert.equal(r.scripts[0].conteudo, undefined);
    const comConteudo = await flowImport(cliente, { env: 'teste', processId: 'medicao_contrato', versaoAlvo: '1.8.2', projeto, incluirConteudo: true });
    assert.match(comConteudo.process.conteudo, /<bpmn2:BpmnProcess id="medicao_contrato"/);
    assert.ok(comConteudo.scripts[0].conteudo);

    const sem = await flowImport(cliente, { env: 'teste', processId: 'medicao_contrato', versaoAlvo: '1.8.2' });
    assert.equal(sem.version, 'corrente');
    assert.ok(sem.process.conteudo);
    assert.ok(sem.scripts[0].conteudo);

    // gancho do TS só por internos; em args (o que a MCP repassa) é ignorado
    let usado = 0;
    const espia = async () => {
      usado++;
      return { stdout: '{"ok":false,"error":"x","code":"E_IMPORTADOR_VAZIO"}' };
    };
    await flowImport(cliente, { env: 'teste', processId: 'medicao_contrato', versaoAlvo: '1.8.2', _executarTs: espia });
    assert.equal(usado, 0);
    await assert.rejects(flowImport(cliente, { env: 'teste', processId: 'medicao_contrato', versaoAlvo: '1.8.2' }, { _executarTs: espia }), (e) => e.codigo === 'E_IMPORTADOR_VAZIO');
    assert.equal(usado, 1);
    await assert.rejects(flowImport(cliente, { env: 'teste', versaoAlvo: '1.8.2' }), /processId/);
  } finally {
    limpar(projeto);
  }
});

test('processId com espaço (o Fluig aceita): importa para "<id>.process"', async () => {
  const projeto = tmp();
  try {
    const xml = fixture('medicao_contrato').replaceAll('<processId>medicao_contrato</processId>', '<processId>Emissao cracha</processId>');
    const r = await importarEcm30(xml, { projeto });
    assert.equal(r.processId, 'Emissao cracha');
    assert.equal(r.process.caminho, join(projeto, 'workflow', 'diagrams', 'Emissao cracha.process'));
    assert.ok(existsSync(join(projeto, 'workflow', '.resources', 'Emissao cracha.ecm30.xml')));
  } finally {
    limpar(projeto);
  }
});

test('par de eventos de link (36 → 42): a ligação não precisa de fluxo no .process', async () => {
  const xml = `<list>
  <list>
    <ProcessState><processStatePK><companyId>1</companyId><processId>p</processId><version>1</version><sequence>41</sequence></processStatePK><bpmnType>36</bpmnType></ProcessState>
    <ProcessState><processStatePK><companyId>1</companyId><processId>p</processId><version>1</version><sequence>43</sequence></processStatePK><bpmnType>42</bpmnType></ProcessState>
    <ProcessState><processStatePK><companyId>1</companyId><processId>p</processId><version>1</version><sequence>44</sequence></processStatePK><bpmnType>80</bpmnType></ProcessState>
  </list>
  <list>
    <ProcessLink><processLinkPK><companyId>1</companyId><processId>p</processId><version>1</version><linkSequence>45</linkSequence></processLinkPK><initialStateSequence>41</initialStateSequence><finalStateSequence>43</finalStateSequence></ProcessLink>
    <ProcessLink><processLinkPK><companyId>1</companyId><processId>p</processId><version>1</version><linkSequence>46</linkSequence></processLinkPK><initialStateSequence>43</initialStateSequence><finalStateSequence>44</finalStateSequence></ProcessLink>
  </list>
</list>`;
  assert.deepEqual([...ligacoesDeLink(xml)], [45]);
});

test('raia com o mesmo número de uma atividade: o mapa de ids aponta para a atividade, e a raia não cobre atividade renumerada', async () => {
  const F = carregarFluiggers();
  const { texto: base, xml } = await par();
  const pool = F.editor.createPool(base, { x: 10, y: 10, templateText: F.templateCriacao });
  const lane = F.editor.createSwimLane(pool.text, { poolId: pool.elementId, templateText: F.templateCriacao });
  const comRaia = lane.text.split(lane.elementId).join('bpmnswimlane2');
  assert.equal(conferirImportado(comRaia, xml).atividades[2], 'task2');
  assert.throws(() => conferirImportado(comRaia.replace(/\btask2\b/g, 'task22'), xml), (e) => e.codigo === 'E_IMPORTADOR_IDS' && /Atividades sem id com o número: 2/.test(e.message));
});
