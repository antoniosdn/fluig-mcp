# Procedência do vendor `fluiggers-fork`

Recorte do build do fork **antoniosdn/fluig-vscode-extension** (https://github.com/antoniosdn/fluig-vscode-extension.git), tag anotada pública `importador-v1`,
commit `d113201`. É o merge da `feat/fluxo-automatico-paralelo` (`f394d27`: fluxo manual e automático por
prazo entre os mesmos elementos) na `feat/importador-ecm30` (importador ECM30 → `.process`), sobre o `a866d44`
do PR https://github.com/fluiggers/fluig-vscode-extension/pull/103. Licença MIT, © 2020 Bruno Gasparetto (ver
`LICENSE.txt`).

Todas as peças saem desse único commit. Usado para o ECM30 sem Java nem Fluig Studio, para o SVG do diagrama e para a CLI `fluig-bpmn`
(edição e importação). Quando as correções saírem numa versão oficial da extensão, troque este vendor pelo dela.

## Build reprodutível

Clone limpo da tag na pasta fixa `/tmp/fluiggers-fork-build`, `npm ci` e `npm run package` (webpack, modo produção). A
pasta é fixa porque os ids de módulo do webpack dependem do caminho: o mesmo commit compilado em outra pasta dá
outro hash. Dois builds seguidos nessa pasta dão os mesmos SHA-256. Para reproduzir e conferir:

```
node scripts/vendor-fluiggers-fork.mjs --tag importador-v1 --conferir
```

Sem `--conferir`, regrava o vendor. Com `--sem-build`, usa o build que já está na pasta.

## Arquivos de origem

| Arquivo | SHA-256 |
|---|---|
| `dist/extension.js` | `4983318905b740fc53990c63b8b40eab4de106264b3126c8f0fda81c674c33c1` |
| `dist/fluig-bpmn.js` | `993f8f02a6db633a57b7de165557eaaa03e4abfdb6d71b8e52f48f0e8c2694d3` |
| `runtime/bpmn/creation-template.process.gz.b64` | `14ded7b88e745e70c877c6fab0ecc9c4076cb55aa80a4ae8e1ac4c025fe2e9c6` |

## Recorte `ecm30.cjs`

Raízes: `13538` (`generateEcm30`) e `67836` (`readEcm30Events`).
Fechamento por `require` interno: 8 módulos (`13538 45010 46377 50396 67836 69129 73024 76760`); externos só `node:path` e `node:fs`.
Nenhum usa `vscode`. Cada módulo é o texto exato do bundle.

## Recorte `svg.cjs`

Raiz: `15201` (`renderProcessImageSvg`), o desenho do `.processimage.svg` usado pelo `regenerar` e pela
importação. Fechamento por `require` interno: 28 módulos (`496 15201 21427 23776 33180 33496 40452 41558 42278 46013 46377 47337 51077 53531 54683 57862 60314 60919 67353 69129 71939 73083 75092 76760 85565 87688 93356 96396`); externos só `node:path` e `node:fs`.
Nenhum usa `vscode`. Cada módulo é o texto exato do bundle. Substitui o renderizador do vendor 3.0.1, que recusava
código de processo com espaço ou acento em processo com atividade de serviço, negócio ou script (o nome do script
é `<código>.<atividade>.js`); a extensão aceita esse código desde o `b425a5c`.

## `fluig-bpmn.cjs`

Cópia byte a byte de `dist/fluig-bpmn.js`, com extensão .cjs (este pacote é ESM). Externos: só módulos `node:` do
próprio Node. Serve à edição (`fluig-mcp bpmn`) e ao `importarEcm30` (`fluig-bpmn import`, em
`src/flow/importar.js`): até o commit `1b2dd2e` o importador vinha de um `fluig-bpmn-import.cjs` à parte,
porque a branch dele ainda não tinha o `f394d27`.

## `runtime/bpmn/creation-template.process.gz.b64`

Cópia byte a byte do modelo visual do fork. A CLI procura `runtime/bpmn/` a partir do próprio diretório; sem ele,
toda operação que cria elemento ou fluxo falha com "O catálogo visual interno para criação de elementos não foi encontrado.".
