#!/usr/bin/env node
// Gera vendor/fluiggers-fork/ a partir do build de uma tag pública do fork antoniosdn/fluig-vscode-extension (MIT):
//   - ecm30.cjs: recorte de dist/extension.js com o gerador de ECM30 (generateEcm30) e o leitor de eventos
//     (readEcm30Events), em TypeScript compilado, sem Java nem Fluig Studio;
//   - fluig-bpmn.cjs: a CLI fluig-bpmn inteira (dist/fluig-bpmn.js; .cjs porque este pacote é ESM), com os comandos
//     de edição e o `import` (ECM30 do servidor → .process);
//   - runtime/bpmn/creation-template.process.gz.b64: o modelo visual que a CLI usa para criar elementos.
// Build reprodutível: clona a tag de REPO numa pasta FIXA (PASTA_BUILD), roda `npm ci` e `npm run package` e confere
// os SHA-256 de ORIGEM. A pasta é sempre a mesma porque os ids de módulo do webpack dependem do caminho.
// O script roda o build do fork (npm ci + webpack), mas nunca importa nem executa o código gerado: só lê o texto.
//   node scripts/vendor-fluiggers-fork.mjs --tag importador-v1 [--conferir] [--sem-build]
//     --sem-build: usa o build que já está em PASTA_BUILD (confere que o HEAD dela é o commit da tag).
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

export const REPO = 'https://github.com/antoniosdn/fluig-vscode-extension.git';
// Tag anotada pública e o commit para o qual aponta (merge da feat/fluxo-automatico-paralelo, f394d27, na
// feat/importador-ecm30, sobre o a866d44 do PR fluiggers/fluig-vscode-extension#103).
export const TAG = 'importador-v1';
export const COMMIT = 'd113201';
export const PASTA_BUILD = '/tmp/fluiggers-fork-build';
const DESTINO = join(dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'fluiggers-fork');
const ORIGEM = {
  'dist/extension.js': '4983318905b740fc53990c63b8b40eab4de106264b3126c8f0fda81c674c33c1',
  'dist/fluig-bpmn.js': '993f8f02a6db633a57b7de165557eaaa03e4abfdb6d71b8e52f48f0e8c2694d3',
  'runtime/bpmn/creation-template.process.gz.b64': '14ded7b88e745e70c877c6fab0ecc9c4076cb55aa80a4ae8e1ac4c025fe2e9c6',
  LICENSE: null, // conferido pelo texto (MIT, Bruno Gasparetto), não por hash
};
// Raízes do recorte, achadas pelo que o módulo exporta (o número do módulo muda a cada build).
const RAIZES = { generateEcm30: /\.generateEcm30=/, readEcm30Events: /\.readEcm30Events=/ };
// svg.cjs: o desenho do .processimage.svg. Depois da 3.0.1 aceita espaço e acento no código do processo (b425a5c).
const RAIZES_SVG = { renderProcessImageSvg: /exports=\{renderProcessImageSvg:function/ };
const EXTERNOS_PERMITIDOS = new Set(['node:path', 'node:fs']);
const CABECALHO =
  `/*! Recorte de fluig-vscode-extension (fork antoniosdn, tag ${TAG}, commit ${COMMIT}), dist/extension.js. MIT, Copyright (c) 2020 Bruno Gasparetto (ver LICENSE.txt). Gerado por scripts/vendor-fluiggers-fork.mjs; não editar. */\n`;

const sha = (b) => createHash('sha256').update(b).digest('hex');
const falhar = (msg) => {
  console.error(`ERRO: ${msg}`);
  process.exit(1);
};
const rodar = (cmd, argv, cwd) => execFileSync(cmd, argv, { cwd, stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8' });

const args = process.argv.slice(2);
const conferir = args.includes('--conferir');
const semBuild = args.includes('--sem-build');
const iTag = args.indexOf('--tag');
const tag = iTag >= 0 ? args[iTag + 1] : null;
if (!tag) falhar('uso: node scripts/vendor-fluiggers-fork.mjs --tag <tag do fork> [--conferir] [--sem-build]');
if (tag !== TAG) falhar(`a tag fixada é ${TAG}; para outra, atualize TAG, COMMIT e ORIGEM neste script`);

if (!semBuild) {
  rmSync(PASTA_BUILD, { recursive: true, force: true });
  rodar('git', ['clone', '--quiet', '--depth', '1', '--branch', tag, REPO, PASTA_BUILD]);
  rodar('npm', ['ci', '--no-audit', '--no-fund'], PASTA_BUILD);
  rodar('npm', ['run', 'package'], PASTA_BUILD);
}
const head = rodar('git', ['rev-parse', '--short=7', 'HEAD'], PASTA_BUILD).trim();
if (head !== COMMIT) falhar(`${PASTA_BUILD} está em ${head}, esperado ${COMMIT} (tag ${TAG})`);
const pasta = PASTA_BUILD;

const bytes = {};
for (const [rel, esperado] of Object.entries(ORIGEM)) {
  bytes[rel] = readFileSync(join(pasta, rel));
  if (esperado && sha(bytes[rel]) !== esperado) {
    falhar(`${rel}: SHA-256 ${sha(bytes[rel])}, esperado ${esperado}. O build da tag ${TAG} em ${PASTA_BUILD} não reproduziu.`);
  }
}
const cli = bytes['dist/fluig-bpmn.js'].toString('utf8');
if (!cli.includes('importCommand') || !cli.includes('E_IMPORTADOR_IDS')) falhar('a CLI do fork não tem o comando import');
for (const r of cli.matchAll(/require\("([^"]*)"\)/g)) {
  if (!r[1].startsWith('node:')) falhar(`fluig-bpmn: require("${r[1]}") fora dos módulos node:`);
}

const licenca = bytes.LICENSE.toString('utf8');
if (!/MIT License/.test(licenca) || !/Bruno Gasparetto/.test(licenca)) falhar('LICENSE do fork não é a MIT de Bruno Gasparetto');

const fonte = bytes['dist/extension.js'].toString('utf8');
if (Buffer.byteLength(fonte, 'utf8') !== bytes['dist/extension.js'].length) falhar('extension.js não é UTF-8 puro');

// Módulos webpack: `,<id>(e,t,i){` ou `{<id>(e,t,i){`, delimitados pelo início do seguinte.
const reInicio = /[,{](\d+)\((\w+)?(?:,(\w+))?(?:,(\w+))?\)\{/g;
const achados = [];
let m;
while ((m = reInicio.exec(fonte))) achados.push({ id: m[1], p3: m[4] || null, ini: m.index + 1 });
if (new Set(achados.map((a) => a.id)).size !== achados.length) falhar('ids de módulo repetidos');
const porId = new Map();
achados.forEach((a, i) => {
  const fim = i + 1 < achados.length ? achados[i + 1].ini - 1 : null;
  porId.set(a.id, { ...a, texto: fim === null ? null : fonte.slice(a.ini, fim) });
});

// Recorte por fechamento de `require` interno a partir das raízes (módulo que exporta `t.<nome>=`).
function recortar(raizesRe, arquivo) {
  const raizes = {};
  for (const [nome, re] of Object.entries(raizesRe)) {
    // A raiz é o módulo que exporta a função (`t.<nome>=`); quem só a usa não casa.
    const candidatos = [...porId.values()].filter((a) => a.texto && re.test(a.texto) && !a.texto.includes('require("vscode")'));
    if (candidatos.length !== 1) falhar(`raiz ${nome}: ${candidatos.length} módulos candidatos (${candidatos.map((a) => a.id).join(', ')})`);
    raizes[nome] = candidatos[0].id;
  }
  const fechamento = new Set();
  const fila = Object.values(raizes);
  while (fila.length) {
    const id = fila.pop();
    if (fechamento.has(id)) continue;
    const mod = porId.get(id);
    if (!mod) falhar(`módulo ${id} não encontrado`);
    if (mod.texto === null) falhar(`módulo ${id} sem fim determinável (último do bundle)`);
    fechamento.add(id);
    if (!mod.p3) continue;
    const re = new RegExp(`(?<![\\w$.])${mod.p3.replace(/\$/g, '\\$')}\\((\\d+)\\)`, 'g');
    let r;
    while ((r = re.exec(mod.texto))) fila.push(r[1]);
  }
  const ids = [...fechamento].sort((a, b) => Number(a) - Number(b));
  for (const id of ids) {
    const t = porId.get(id).texto;
    if (!t.endsWith('}')) falhar(`módulo ${id} não termina em }`);
    if (t.includes('require("vscode")')) falhar(`módulo ${id} usa vscode`);
    for (const r of t.matchAll(/require\("([^"]*)"\)/g)) {
      if (!EXTERNOS_PERMITIDOS.has(r[1])) falhar(`módulo ${id} faz require("${r[1]}"), fora de ${[...EXTERNOS_PERMITIDOS].join(', ')}`);
    }
  }
  const texto =
    `${CABECALHO}module.exports={raizes:${JSON.stringify(raizes)},modulos:{\n` +
    ids.map((id) => porId.get(id).texto).join(',\n') +
    '\n}};\n';
  try {
    new vm.Script(texto);
  } catch (e) {
    falhar(`${arquivo} não compila: ${e.message}`);
  }
  return { raizes, ids, texto };
}

const { raizes, ids, texto: ecm30Cjs } = recortar(RAIZES, 'ecm30.cjs');
const svg = recortar(RAIZES_SVG, 'svg.cjs');

const procedencia = `# Procedência do vendor \`fluiggers-fork\`

Recorte do build do fork **antoniosdn/fluig-vscode-extension** (${REPO}), tag anotada pública \`${TAG}\`,
commit \`${COMMIT}\`. É o merge da \`feat/fluxo-automatico-paralelo\` (\`f394d27\`: fluxo manual e automático por
prazo entre os mesmos elementos) na \`feat/importador-ecm30\` (importador ECM30 → \`.process\`), sobre o \`a866d44\`
do PR https://github.com/fluiggers/fluig-vscode-extension/pull/103. Licença MIT, © 2020 Bruno Gasparetto (ver
\`LICENSE.txt\`).

Todas as peças saem desse único commit. Usado para o ECM30 sem Java nem Fluig Studio, para o SVG do diagrama e para a CLI \`fluig-bpmn\`
(edição e importação). Quando as correções saírem numa versão oficial da extensão, troque este vendor pelo dela.

## Build reprodutível

Clone limpo da tag na pasta fixa \`${PASTA_BUILD}\`, \`npm ci\` e \`npm run package\` (webpack, modo produção). A
pasta é fixa porque os ids de módulo do webpack dependem do caminho: o mesmo commit compilado em outra pasta dá
outro hash. Dois builds seguidos nessa pasta dão os mesmos SHA-256. Para reproduzir e conferir:

\`\`\`
node scripts/vendor-fluiggers-fork.mjs --tag ${TAG} --conferir
\`\`\`

Sem \`--conferir\`, regrava o vendor. Com \`--sem-build\`, usa o build que já está na pasta.

## Arquivos de origem

| Arquivo | SHA-256 |
|---|---|
| \`dist/extension.js\` | \`${ORIGEM['dist/extension.js']}\` |
| \`dist/fluig-bpmn.js\` | \`${ORIGEM['dist/fluig-bpmn.js']}\` |
| \`runtime/bpmn/creation-template.process.gz.b64\` | \`${ORIGEM['runtime/bpmn/creation-template.process.gz.b64']}\` |

## Recorte \`ecm30.cjs\`

Raízes: \`${raizes.generateEcm30}\` (\`generateEcm30\`) e \`${raizes.readEcm30Events}\` (\`readEcm30Events\`).
Fechamento por \`require\` interno: ${ids.length} módulos (\`${ids.join(' ')}\`); externos só \`node:path\` e \`node:fs\`.
Nenhum usa \`vscode\`. Cada módulo é o texto exato do bundle.

## Recorte \`svg.cjs\`

Raiz: \`${svg.raizes.renderProcessImageSvg}\` (\`renderProcessImageSvg\`), o desenho do \`.processimage.svg\` usado pelo \`regenerar\` e pela
importação. Fechamento por \`require\` interno: ${svg.ids.length} módulos (\`${svg.ids.join(' ')}\`); externos só \`node:path\` e \`node:fs\`.
Nenhum usa \`vscode\`. Cada módulo é o texto exato do bundle. Substitui o renderizador do vendor 3.0.1, que recusava
código de processo com espaço ou acento em processo com atividade de serviço, negócio ou script (o nome do script
é \`<código>.<atividade>.js\`); a extensão aceita esse código desde o \`b425a5c\`.

## \`fluig-bpmn.cjs\`

Cópia byte a byte de \`dist/fluig-bpmn.js\`, com extensão .cjs (este pacote é ESM). Externos: só módulos \`node:\` do
próprio Node. Serve à edição (\`fluig-mcp bpmn\`) e ao \`importarEcm30\` (\`fluig-bpmn import\`, em
\`src/flow/importar.js\`): até o commit \`1b2dd2e\` o importador vinha de um \`fluig-bpmn-import.cjs\` à parte,
porque a branch dele ainda não tinha o \`f394d27\`.

## \`runtime/bpmn/creation-template.process.gz.b64\`

Cópia byte a byte do modelo visual do fork. A CLI procura \`runtime/bpmn/\` a partir do próprio diretório; sem ele,
toda operação que cria elemento ou fluxo falha com "O catálogo visual interno para criação de elementos não foi encontrado.".
`;

const saida = {
  'LICENSE.txt': bytes.LICENSE,
  'ecm30.cjs': Buffer.from(ecm30Cjs, 'utf8'),
  'svg.cjs': Buffer.from(svg.texto, 'utf8'),
  'fluig-bpmn.cjs': bytes['dist/fluig-bpmn.js'],
  'runtime/bpmn/creation-template.process.gz.b64': bytes['runtime/bpmn/creation-template.process.gz.b64'],
  'PROCEDENCIA.md': Buffer.from(procedencia, 'utf8'),
};

if (conferir) {
  let ok = true;
  for (const [nome, conteudo] of Object.entries(saida)) {
    let atual = null;
    try {
      atual = readFileSync(join(DESTINO, nome));
    } catch {
      /* ausente */
    }
    if (!atual || !atual.equals(conteudo)) {
      console.error(`DIFERE: ${nome}`);
      ok = false;
    }
  }
  if (!ok) process.exit(1);
  console.log(`vendor confere com o build da tag ${TAG} (${COMMIT})`);
} else {
  mkdirSync(DESTINO, { recursive: true });
  for (const [nome, conteudo] of Object.entries(saida)) {
    mkdirSync(dirname(join(DESTINO, nome)), { recursive: true });
    writeFileSync(join(DESTINO, nome), conteudo);
  }
  const hashes = Object.fromEntries(Object.entries(saida).filter(([n]) => n !== 'PROCEDENCIA.md').map(([n, c]) => [n, sha(c)]));
  console.log(JSON.stringify({ tag: TAG, commit: COMMIT, origem: Object.fromEntries(Object.keys(ORIGEM).filter((r) => r !== 'LICENSE').map((r) => [r, sha(bytes[r])])), raizes, modulos: ids, svg: { raizes: svg.raizes, modulos: svg.ids }, hashes }, null, 2));
}
