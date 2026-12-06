// Importador TS (fork da Fluiggers, `fluig-bpmn import` do vendor), o único de importarEcm30. Offline: o TS roda
// de verdade (Node, sem Java).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { codigoDaCli, conferirNomesEventos, importarEcm30, numerosDoXml } from '../src/flow/importar.js';
import { gravarRecursos } from '../src/flow/regenerar.js';
import { executarPadrao } from '../src/flow/executar.js';
import { flowImport } from '../src/flow/ferramentas.js';

const tmp = () => mkdtempSync(join(tmpdir(), 'importar-ts-teste-'));
const limpar = (...d) => d.forEach((x) => x && rmSync(x, { recursive: true, force: true }));
const rejeita = (p, codigo, re) => assert.rejects(p, (e) => e.codigo === codigo && (!re || re.test(e.message)), `esperava ${codigo}`);
const fixture = (nome) => readFileSync(new URL(`./fixtures/flow/${nome}.ecm30.xml`, import.meta.url), 'utf8');
/** Executor do TS que guarda os argumentos e roda a CLI de verdade. */
const espiaTs = () => {
  const chamadas = [];
  return { chamadas, executar: (arquivo, args, opcoes) => (chamadas.push(args), executarPadrao(arquivo, args, opcoes)) };
};

test('importa sem Java; passa sempre --fluig-version e --server-id; grava .process, scripts e .resources', async () => {
  const projeto = tmp();
  try {
    const xml = fixture('medicao_contrato');
    for (const versaoAlvo of ['1.8.2', '2.0']) {
      const espia = espiaTs();
      const r = await importarEcm30(xml, { versaoAlvo, servidor: 'teste', projeto, sobrescrever: true, _executarTs: espia.executar });
      const args = espia.chamadas[0];
      assert.equal(args[1], 'import');
      assert.equal(args[args.indexOf('--fluig-version') + 1], versaoAlvo);
      assert.equal(args[args.indexOf('--server-id') + 1], 'teste');
      assert.ok(!args.includes('--project'), 'a CLI não grava: quem grava é o importarEcm30');
      assert.equal(r.importador, 'fluiggers');
      for (const k of ['gravado', 'versaoStudio', 'java', 'comparacao']) assert.ok(!(k in r), `sem ${k}`);
      assert.equal(r.conversor.tipo, 'fluiggers');
      const texto = readFileSync(join(projeto, 'workflow', 'diagrams', 'medicao_contrato.process'), 'utf8');
      assert.match(texto, /<bpmn2:BpmnProcess id="medicao_contrato"[^>]* serverId="teste"/);
      const esperado = numerosDoXml(xml);
      assert.deepEqual(Object.keys(r.ids.atividades).map(Number), esperado.estados);
      for (const [n, id] of Object.entries(r.ids.atividades)) assert.ok(id && id.endsWith(n), `${id} termina em ${n}`);
      assert.ok(existsSync(join(projeto, 'workflow', 'scripts', 'medicao_contrato.servicetask9.js')));
      // o ECM30 regenerado pelo gerador TS tem os números do servidor
      assert.deepEqual(numerosDoXml(readFileSync(join(projeto, 'workflow', '.resources', 'medicao_contrato.ecm30.xml'), 'utf8')), esperado);
    }
  } finally {
    limpar(projeto);
  }
});

test('erros da CLI mapeados para os códigos do mcp-fluig (tabela 5.5)', async () => {
  assert.equal(codigoDaCli('E_IMPORTADOR_ECM30'), 'E_ECM30_INVALIDO');
  assert.equal(codigoDaCli('E_ECM30_INVALIDO'), 'E_ECM30_INVALIDO');
  for (const c of ['E_IMPORTADOR_VAZIO', 'E_IMPORTADOR_PROCESS_INVALIDO', 'E_IMPORTADOR_IDS', 'E_IMPORTADOR_IDA_E_VOLTA', 'E_IMPORTADOR_NOME_INVALIDO', 'E_PROCESS_ID', 'E_VERSAO']) {
    assert.equal(codigoDaCli(c), c);
  }
  for (const c of ['E_ARQUIVO', 'E_PROJETO', 'E_PROCESS_EXISTE', undefined]) assert.equal(codigoDaCli(c), 'E_IMPORTADOR_FALHOU');

  const xml = fixture('medicao_contrato');
  const o = (stdout, extra = {}) => ({ _executarTs: async () => ({ stdout }), ...extra });
  await rejeita(importarEcm30(xml, o('{"ok":false,"error":"sublista inesperada","code":"E_IMPORTADOR_ECM30"}')), 'E_ECM30_INVALIDO', /E_IMPORTADOR_ECM30.*sublista/);
  await rejeita(importarEcm30(xml, o('{"ok":false,"error":"x","code":"E_ARQUIVO"}')), 'E_IMPORTADOR_FALHOU');
  await rejeita(importarEcm30(xml, o('não é JSON')), 'E_IMPORTADOR_FALHOU', /não devolveu JSON/);
  await rejeita(importarEcm30(xml, o('{"ok":true,"processId":"outro","process":"","scripts":[],"literals":[]}')), 'E_PROCESS_ID', /outro/);
  await rejeita(importarEcm30(xml, o('{"ok":true,"processId":"medicao_contrato","process":"x","scripts":[{"name":"../fora.js","content":""}],"literals":[]}')), 'E_IMPORTADOR_NOME_INVALIDO');
  // a CLI sai com código 1 e o JSON no stdout
  const comErro = async () => {
    throw Object.assign(new Error('Command failed'), { stdout: '{"ok":false,"error":"nenhuma atividade","code":"E_IMPORTADOR_VAZIO"}' });
  };
  await rejeita(importarEcm30(xml, { ...o(''), _executarTs: comErro }), 'E_IMPORTADOR_VAZIO', /nenhuma atividade/);
  // de verdade: ECM30 sem atividades
  const vazio = '<list>\n  <ProcessDefinition>\n    <processDefinitionPK>\n      <processId>proc_v</processId>\n    </processDefinitionPK>\n  </ProcessDefinition>\n</list>\n';
  await assert.rejects(importarEcm30(vazio, {}), (e) => ['E_IMPORTADOR_VAZIO', 'E_ECM30_INVALIDO'].includes(e.codigo));
});

test('nome de evento perigoso no ECM30: recusa antes de o importador rodar', async () => {
  const xml = fixture('medicao_contrato').replace('<eventId>servicetask9</eventId>', '<eventId>../../fora</eventId>');
  assert.throws(() => conferirNomesEventos(xml), (e) => e.codigo === 'E_IMPORTADOR_NOME_INVALIDO');
  assert.throws(() => conferirNomesEventos(fixture('rpa').replace(/<eventId>[^<]*<\/eventId>/, '<eventId>a&#47;b</eventId>')), (e) => e.codigo === 'E_IMPORTADOR_NOME_INVALIDO');
  const nada = async () => {
    throw new Error('não devia rodar');
  };
  await rejeita(importarEcm30(xml, { _executarTs: nada }), 'E_IMPORTADOR_NOME_INVALIDO');
  conferirNomesEventos(fixture('medicao_contrato'));
  conferirNomesEventos(fixture('rpa'));
});

test('o padrão é o importador TS (fluiggers): sem Java, sem registro de comparação nem pasta .comparacao', async () => {
  const projeto = tmp();
  try {
    const xml = fixture('medicao_contrato');
    const r = await importarEcm30(xml, { projeto, agora: () => new Date(0) });
    assert.equal(r.importador, 'fluiggers', 'fluiggers é o padrão');
    assert.equal(r.conversor.tipo, 'fluiggers');
    assert.ok(!('comparacao' in r));
    assert.ok(!r.avisos.some((a) => /^W_IMPORTADOR_(SEM_GABARITO|DIVERGE|STUDIO_FALHOU)$/.test(a.codigo)));
    assert.ok(existsSync(join(projeto, 'workflow', 'diagrams', 'medicao_contrato.process')));
    assert.ok(!existsSync(join(projeto, 'workflow', '.resources', '.comparacao')));
    // opção antiga de modo é ignorada: continua o TS
    const r2 = await importarEcm30(xml, { importador: 'oficial' });
    assert.equal(r2.importador, 'fluiggers');
    // ECM30 sem atividades: vale o erro do TS
    const vazio = '<list>\n  <ProcessDefinition>\n    <processDefinitionPK>\n      <processId>proc_v</processId>\n    </processDefinitionPK>\n  </ProcessDefinition>\n</list>\n';
    await assert.rejects(importarEcm30(vazio, {}), (e) => ['E_IMPORTADOR_VAZIO', 'E_ECM30_INVALIDO'].includes(e.codigo));
  } finally {
    limpar(projeto);
  }
});

test('flowImport: roda o TS sem Java nem internos; sem comparacao', async () => {
  const projeto = tmp();
  try {
    const xml = fixture('rpa');
    const cliente = { exportProcessXml: async () => xml };
    const r = await flowImport(cliente, { env: 'teste', processId: 'rpa', versaoAlvo: '2.0', projeto });
    assert.equal(r.importador, 'fluiggers');
    for (const k of ['gravado', 'versaoStudio', 'comparacao']) assert.ok(!(k in r), `sem ${k}`);
    assert.equal(r.process.caminho, join(projeto, 'workflow', 'diagrams', 'rpa.process'));
    assert.match(readFileSync(r.process.caminho, 'utf8'), /serverId="teste"/);
    assert.ok(r.ecm30.caminho.endsWith('rpa.ecm30.xml'));
  } finally {
    limpar(projeto);
  }
});

test('processId com espaço e acento e atividade de serviço: a importação gera o SVG, sem W_SVG_FALHOU', async () => {
  const projeto = tmp();
  try {
    // medicao_contrato tem servicetask9: o renderizador 3.0.1 recusava o nome do script "<código>.servicetask9.js"
    const codigo = 'medição - Contrato de Serviço';
    const xml = fixture('medicao_contrato').replaceAll('<processId>medicao_contrato</processId>', `<processId>${codigo}</processId>`);
    assert.ok(xml.includes('<eventId>servicetask9</eventId>'));
    const r = await importarEcm30(xml, { projeto });
    assert.equal(r.processId, codigo);
    assert.ok(!r.avisos.some((a) => a.codigo === 'W_SVG_FALHOU'), r.avisos.map((a) => a.codigo).join(','));
    assert.ok(r.svg && r.svg.caminho, 'importação devolve o SVG');
    assert.ok(existsSync(join(projeto, 'workflow', 'diagrams', `${codigo}.process`)));
    assert.ok(existsSync(join(projeto, 'workflow', 'scripts', `${codigo}.servicetask9.js`)));
    assert.deepEqual(numerosDoXml(readFileSync(r.ecm30.caminho, 'utf8')), numerosDoXml(xml));
    const svg = readFileSync(join(projeto, 'workflow', '.resources', `${codigo}.processimage.svg`), 'utf8');
    assert.match(svg, /^(<\?xml[^>]*\?>\s*)?<svg/);
  } finally {
    limpar(projeto);
  }
});

test('SVG que não pôde ser gerado: o anterior do projeto vai para .backups (W_SVG_ANTERIOR_REMOVIDO)', async () => {
  const projeto = tmp();
  try {
    const xml = fixture('medicao_contrato').replaceAll('<processId>medicao_contrato</processId>', '<processId>medição_contrato</processId>');
    const dirRec = join(projeto, 'workflow', '.resources');
    const svgVelho = join(dirRec, 'medição_contrato.processimage.svg');
    mkdirSync(dirRec, { recursive: true });
    writeFileSync(svgVelho, '<svg>de outro .process</svg>');
    const falhar = () => {
      throw new Error('renderizador indisponível');
    };
    const r = await importarEcm30(xml, { projeto, agora: () => new Date(0), _renderizarSvg: falhar });
    assert.equal(r.svg, null);
    assert.ok(r.avisos.some((a) => a.codigo === 'W_SVG_FALHOU' && /renderizador indisponível/.test(a.mensagem)), r.avisos.map((a) => a.codigo).join(','));
    assert.ok(!existsSync(svgVelho), 'o SVG antigo não fica ao lado do ECM30 novo');
    const aviso = r.avisos.find((a) => a.codigo === 'W_SVG_ANTERIOR_REMOVIDO');
    assert.ok(aviso, r.avisos.map((a) => a.codigo).join(','));
    const backup = join(dirRec, '.backups', 'medição_contrato.processimage.svg.1970-01-01T00-00-00-000Z.bak');
    assert.equal(readFileSync(backup, 'utf8'), '<svg>de outro .process</svg>');
    assert.ok(aviso.mensagem.includes(backup));
    // direto no gravarRecursos: sem SVG anterior, nenhum aviso; com gravar=false, nada é movido
    const outro = tmp();
    const avisos = [];
    await gravarRecursos(outro, 'p', Buffer.from('<list/>'), null, { avisos });
    assert.deepEqual(avisos, []);
    writeFileSync(join(outro, 'p.processimage.svg'), '<svg/>');
    await gravarRecursos(outro, 'p', Buffer.from('<list/>'), null, { gravar: false, avisos });
    assert.ok(existsSync(join(outro, 'p.processimage.svg')));
    assert.deepEqual(avisos, []);
    limpar(outro);
  } finally {
    limpar(projeto);
  }
});

test('TS sem evento final (roundTrip "aviso"): ECM30 e SVG anteriores vão para .backups se o .process mudou; senão ficam com aviso', async () => {
  const projeto = tmp();
  try {
    const xml = fixture('medicao_contrato');
    const dirRec = join(projeto, 'workflow', '.resources');
    const ecm = join(dirRec, 'medicao_contrato.ecm30.xml');
    const svg = join(dirRec, 'medicao_contrato.processimage.svg');
    // primeira importação normal: grava ECM30 e SVG
    await importarEcm30(xml, { projeto });
    assert.ok(existsSync(ecm) && existsSync(svg));
    // a CLI de verdade, com o portão de ida e volta marcado como "aviso" (processo sem evento final)
    const comAviso = async (arquivo, args, opcoes) => {
      const r = await executarPadrao(arquivo, args, opcoes);
      const j = JSON.parse(r.stdout);
      j.gates.roundTrip = 'aviso';
      return { stdout: JSON.stringify(j), stderr: '' };
    };
    // mesmo ECM30: o .process não muda; ECM30 e SVG ficam, avisando que são de uma geração anterior
    const igual = await importarEcm30(xml, { projeto, _executarTs: comAviso });
    assert.equal(igual.process.alterado, false);
    assert.equal(igual.ecm30, null);
    assert.equal(igual.svg, null);
    assert.ok(existsSync(ecm) && existsSync(svg));
    assert.match(igual.avisos.find((a) => a.codigo === 'W_RECURSOS_ANTERIORES_MANTIDOS').mensagem, /medicao_contrato\.ecm30\.xml e medicao_contrato\.processimage\.svg/);
    // ECM30 com outro nome de atividade: o .process muda; os anteriores não correspondem e vão para .backups
    const mudado = xml.replace('<stateName>Solicitar Medição</stateName>', '<stateName>Solicitar Medição Nova</stateName>');
    const r = await importarEcm30(mudado, { projeto, sobrescrever: true, _executarTs: comAviso, agora: () => new Date(0) });
    assert.equal(r.process.alterado, true);
    assert.equal(r.ecm30, null);
    assert.ok(!existsSync(ecm) && !existsSync(svg), 'nenhum ECM30 ou SVG de outro .process fica no projeto');
    assert.ok(r.avisos.some((a) => a.codigo === 'W_RECURSOS_ANTERIORES_REMOVIDOS'), r.avisos.map((a) => a.codigo).join(','));
    for (const nome of ['medicao_contrato.ecm30.xml', 'medicao_contrato.processimage.svg']) {
      assert.ok(existsSync(join(dirRec, '.backups', `${nome}.1970-01-01T00-00-00-000Z.bak`)), nome);
    }
  } finally {
    limpar(projeto);
  }
});

