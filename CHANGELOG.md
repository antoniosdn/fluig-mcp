# Changelog

Formato baseado em [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/);
versionamento [SemVer](https://semver.org/lang/pt-BR/).

## [Não lançado]

## [1.5.0-fork.1] — 2026-12-06

### Removido

- Java e Fluig Studio saem por completo do mcp-fluig. Nada do gerador nem do importador de processo precisa
  mais deles.
- `fluig_flow_import` e `fluig-mcp importar`: os modos `comparar` (que era o padrão) e `oficial`, o parâmetro
  `importador` e as opções `--importador`, `--oficial`, `--fluiggers`, `--cache`, `--java` e
  `--java-importador`; os avisos `W_IMPORTADOR_DIVERGE`, `W_IMPORTADOR_SEM_GABARITO`,
  `W_IMPORTADOR_STUDIO_FALHOU` e `W_IMPORTADOR_ITENS_DESCONHECIDOS`; os erros `E_IMPORTADOR_AUSENTE`,
  `E_IMPORTADOR_PLATAFORMA`, `E_IMPORTADOR_STUDIO_FALHOU`, `E_IMPORTADOR_MODO`, `E_PONTE` e `E_JAVA_*`; o
  registro `~/.fluig-mcp/importador-comparacoes.jsonl` e a pasta `workflow/.resources/.comparacao/`. O
  resultado não traz mais `gravado`, `versaoStudio`, `java` nem `comparacao`.
- `regenerar`, `gerar`, `fluig_flow_generate`, `fluig_flow_regenerate` e `fluig_flow_deploy`: `conversor`
  `oficial`, as opções `--oficial`, `--cache` e `--java`, os erros `E_PRECONDICAO`, `E_CONVERSOR_AUSENTE` e
  `E_CONVERSOR_FALHOU` e o aviso `W_CONVERSOR`.
- Comando `fluig-mcp instalar-conversor`: agora responde com uso errado (código 2) e informa que o cache em
  `~/.fluig-mcp/studio` e `~/.fluig-mcp/importador` pode ser apagado.
- Variáveis `FLUIG_MCP_JAVA` e `FLUIG_MCP_JAVA_IMPORTADOR` e o cache do conversor.
- Código: `src/flow/java.js`, `conversor.js`, `comparar-importador.js`, `zip.js`, a ponte Java do importador
  (`src/flow/ponte-importador/`), a do conversor (`vendor/fluiggers-3.0.1/ecm30-bridge/`) e
  `scripts/compilar-ponte-importador.mjs`.

### Alterado

- `fluig_flow_import` / `fluig-mcp importar` usam só o importador TypeScript do fork da Fluiggers
  (`fluig-bpmn import`, `vendor/fluiggers-fork`, tag `importador-v1`); o campo `importador` do resultado vale
  sempre `fluiggers`. No Linux a importação funciona igual a macOS e Windows.
- `conversor` em `regenerar`, `gerar` e nas ferramentas `fluig_flow_*` só aceita `auto` (padrão, igual a
  `fluiggers`, o gerador TypeScript) e `proprio` (plano B).

## [1.4.1-fork.1] — 2026-12-06

### Corrigido

- SVG de processo com código com espaço e acento (ex.: `reembolso - Solicitação de Reembolso`) e atividade de
  serviço, negócio ou script: o `regenerar`, o `fluig_flow_regenerate` e o `fluig_flow_deploy` recusavam com
  `E_SVG_INVALIDO`, e a importação saía com `W_SVG_FALHOU` e sem SVG. O SVG agora vem de
  `renderProcessImageSvg` do fork da extensão (tag `importador-v1`, novo recorte `vendor/fluiggers-fork/svg.cjs`,
  SHA-256 conferido), que aceita esse código desde o `b425a5c` da extensão. O do vendor 3.0.1 exigia
  `[A-Za-z0-9_.-]` no nome do script `<código>.<atividade>.js`. Nos 618 `.process` sem acento do corpus local,
  os dois renderizadores dão o mesmo SVG, byte a byte.
- O carregador do vendor 3.0.1 não expõe mais `renderProcessImageSvg`. O vendor fica: parse, validação, editor,
  esqueleto da spec, leitura de gateway e a ponte Java do conversor oficial ainda saem dele.
- `scripts/vendor-fluiggers-fork.mjs` gera os dois recortes (`ecm30.cjs`, sem mudança, e `svg.cjs`) com a mesma
  regra de fechamento.

## [1.4.0-fork.1] — 2026-12-06

### Adicionado

- Importador ECM30 → `.process` em TypeScript, sem Java nem Studio: `fluig_flow_import` e `fluig-mcp importar`
  ganham `importador` (`--importador comparar|fluiggers|oficial`, ou `--oficial` / `--fluiggers`). O
  `fluiggers` roda o comando `import` da CLI `fluig-bpmn` do fork da extensão (tag `importador-v1`), a mesma
  `vendor/fluiggers-fork/fluig-bpmn.cjs` da edição, conferida por SHA-256. Ela já descarta os campos que o
  decoder do Studio omite no export REST v2.
  Ela é chamada sempre com `--fluig-version` e `--server-id`. Os códigos da CLI viram os do mcp-fluig:
  `E_IMPORTADOR_ECM30` → `E_ECM30_INVALIDO`, o desconhecido → `E_IMPORTADOR_FALHOU`, e o resto igual. O mapa
  `ids` é derivado do `.process`. O `oficial` é o caminho de antes, pela ponte Java.
- Modo `comparar`, o padrão durante o período de comparação: roda o TS e o Studio no mesmo ECM30, compara
  (`src/flow/comparar-importador.js`) e grava o do **Studio**. Compara o modelo por id, o desenho a 0 px com as
  referências resolvidas, scripts, literais, `formId` e o ECM30 regenerado pelo gerador TS. Devolve
  `comparacao: { igual, bytesIguais, diferencas, tempoMs }`. Havendo diferença:
  - avisa `W_IMPORTADOR_DIVERGE`;
  - guarda os dois `.process` em `workflow/.resources/.comparacao/`, fora do git.

  Sem Studio ou Java x64, grava o do TS com `W_IMPORTADOR_SEM_GABARITO`. Studio que cai sem julgar o ECM30
  (timeout, JVM, classe, saída sem resultado) é `E_IMPORTADOR_STUDIO_FALHOU`: o `comparar` grava o TS com
  `W_IMPORTADOR_STUDIO_FALHOU`, sem contar divergência; a recusa por conteúdo continua `E_IMPORTADOR_FALHOU`.
  Cada comparação vai para `~/.fluig-mcp/importador-comparacoes.jsonl`, sem nome de processo.
- `E_IMPORTADOR_NOME_INVALIDO`: evento do ECM30 cujo id não serve como nome de arquivo (`/`, `\`, `..`,
  controle) recusa a importação antes de qualquer importador, nos três modos. `E_IMPORTADOR_IDA_E_VOLTA` e
  `E_IMPORTADOR_MODO` são novos.

### Corrigido

- Importar processo com acento no processId falhava no SVG: o renderizador do vendor 3.0.1 recusa esse
  processId. Na importação, o SVG deixa de ser portão (`regenerar` com `svgOpcional`). A falha vira o aviso
  `W_SVG_FALHOU`, e o `.process`, os scripts e o ECM30 são gravados. `regenerar` e `fluig_flow_deploy`
  continuam recusando esse processo. O SVG anterior do projeto, que não corresponde ao `.process` novo, vai
  para `.backups` (`W_SVG_ANTERIOR_REMOVIDO`); no processo sem evento final importado pelo TS, o ECM30 e o SVG
  anteriores também (`W_RECURSOS_ANTERIORES_REMOVIDOS`, ou `W_RECURSOS_ANTERIORES_MANTIDOS` se o `.process`
  não mudou).
- README: a frase "a importação pela extensão Fluiggers renumera" estava errada. A extensão publicada não tem
  importador; quem renumerava era o caminho antigo do próprio mcp-fluig (ECM30 → spec v1 → `.process`).

- `fluig-mcp bpmn`: toda operação que cria elemento ou fluxo falhava com "O catálogo visual interno para
  criação de elementos não foi encontrado.", porque o vendor não trazia o modelo visual da extensão. O
  `vendor/fluiggers-fork/runtime/bpmn/creation-template.process.gz.b64` passa a ser gerado pelo
  `scripts/vendor-fluiggers-fork.mjs` e conferido por SHA-256 junto com a CLI.

### Mudado

- Vendor `fluiggers-fork` refeito da tag pública `importador-v1` do fork (commit `d113201`, merge da
  `feat/fluxo-automatico-paralelo` na `feat/importador-ecm30`): o recorte do ECM30, a CLI `fluig-bpmn` e o modelo
  visual saem desse único commit, e a CLI única serve à edição e ao `import` (sai o `fluig-bpmn-import.cjs`).
  `scripts/vendor-fluiggers-fork.mjs --tag importador-v1 [--conferir]` clona a tag em `/tmp/fluiggers-fork-build`,
  compila e confere os SHA-256: o build é reprodutível nessa pasta fixa. O gerador de ECM30 não muda (mesmo
  `dist/extension.js`).
- Vendor `fluiggers-fork` no commit `f394d27` do fork (branch `feat/fluxo-automatico-paralelo`): a CLI
  aceita um fluxo manual e um automático por prazo entre os mesmos dois elementos (`createConnection` com
  `connection.automatic: true`), como a fila de vencimento com antecipação manual. O recorte do ECM30 não muda
  (só o cabeçalho com o commit).

## [1.3.0-fork.1] — 2026-12-02

Versão do fork antoniosdn/fluig-mcp, sobre a 1.3.0 do original.

### Mudado

- ECM30 sem Java nem Fluig Studio: `regenerar`/`fluig_flow_regenerate`, `fluig_flow_generate` e
  `fluig_flow_deploy` passam a gerar o ECM30 com o gerador TypeScript da extensão Fluiggers
  (conversor `auto` = `fluiggers`), recortado do build do fork antoniosdn/fluig-vscode-extension (commit
  `a866d44`, com as correções de fluiggers/fluig-vscode-extension#103) em `vendor/fluiggers-fork/`, conferido
  por SHA-256 e executado com `require` restrito. O conversor do Studio fica em `--oficial`
  (`conversor: "oficial"`), e o Java só é exigido para importar processo.
- Fork: tiradas duas travas da 1.2.0 do original. `destino` e o arquivo que sobe ao Fluig
  (`caminhoLocal`, `zipPath`, `xmlPath`, `svgPath`) voltam a aceitar qualquer caminho absoluto
  (relativo continua relativo a `FLUIG_SAIDA_DIR`), e as doze escritas do ciclo de desenvolvimento
  voltam a rodar em produção sem `confirm`. Ficam a gravação atômica, `confirm` booleano e a recusa
  de texto cortado.
- Spec é só para processo novo: `fluig_flow_deploy` recusa `spec` com `novo=false` (a spec renumera as
  atividades) e manda usar `fluig_flow_import`; `fluig_flow_generate` avisa `W_PROCESSO_EXISTENTE`
  quando o processo já existe no servidor. Sai a herança da definição do servidor no caminho por spec.

### Adicionado

- `fluig-mcp bpmn ...`: a CLI `fluig-bpmn` da extensão Fluiggers embutida (`describe`, `catalog`, `ops`,
  `apply`, `render`, `validate`, `new`), para agentes editarem `.process` por operações JSON sem VS Code.
- `scripts/vendor-fluiggers-fork.mjs`: recorta do build do fork os módulos do gerador e a CLI, grava
  `PROCEDENCIA.md` com commit e hashes; `--conferir` só confere.
- `fluig_flow_import` e `fluig-mcp importar`: importam um processo do servidor como o "importar processo"
  do Fluig Studio, pela ponte Java `src/flow/ponte-importador/` e o importador do próprio Studio. O
  `.process` sai com os ids iguais aos números do servidor (o caminho antigo do mcp-fluig, ECM30 → spec v1 →
  `.process`, renumerava), com
  raias, scripts de evento e literais. Antes de gravar, é conferido pela Fluiggers e o ECM30 que o
  conversor oficial gera dele precisa ter os mesmos números de atividades e ligações do servidor.
  Exige Java 8+ x64 (no Mac com chip Apple, sob Rosetta); macOS e Windows.
- `instalar-conversor` instala também o importador do Studio (17 JARs, `~/.fluig-mcp/importador/<versão>`,
  conferidos por SHA-256); `--sem-importador` pula.
- `fluig_flow_deploy` com `novo=false` reaplica o `slotId` dos campos descritores do servidor, que o
  conversor do Studio renumerava (`W_SLOTS_DO_SERVIDOR`).
- Gerador de fluxo: serviço automatizado exige `tratamentoErro` (id da atividade humana que trata o erro); a captura de erro sai ligada à atividade de tratamento no ECM30 e no `.process`, e os leitores reconhecem essa ligação em vez de tratá-la como fora da v1.
- Cópia fixa de parte da extensão Fluiggers 3.0.1 (MIT) em `vendor/fluiggers-3.0.1/` e carregador
  `src/flow/fluiggers.js`, base para gerar e regenerar `.process`/SVG sem VS Code.
- Gerador de fluxo: `fluig_flow_validate`, `fluig_flow_generate`, `fluig_flow_read` e
  `fluig_flow_deploy`. Geram o XML ECM30 de um processo a partir de uma spec JSON (versões alvo
  1.8.2 e 2.0), conferem papéis, campos e versão no servidor e publicam pelo SOAP oficial. O
  deploy recusa `prod` e exige `confirm`.
- Gerar `.process` + ECM30 + SVG a partir da spec v1 (`fluig-mcp gerar`, `fluig_flow_generate`, nova `fluig_flow_regenerate`): o `.process` sai das funções da Fluiggers 3.0.1, com conferência antes de gravar, escrita atômica e backup. `fluig_flow_deploy` passa a publicar o ECM30 com o SVG, a partir de uma spec ou de um `.process`.
- Regenerar ECM30 e SVG de um `.process` sem VS Code nem Eclipse: `fluig-mcp regenerar` (conversor
  oficial do Studio pela ponte Java da Fluiggers, ou gerador próprio como plano B) e
  `fluig-mcp instalar-conversor` (cache local em `~/.fluig-mcp`, conferido por SHA-256; nenhum JAR
  no repositório).
- `fluig_log_search`: busca resumida no log do servidor pela widget de leitura de log
  (`FLUIG_LOG_API`, padrão `/ascendra_log_viewer/api/logs`). Corta linhas longas, agrupa
  ocorrências que só mudam data, id ou número, limita o total e, com `contexto`, devolve as
  linhas vizinhas de cada ocorrência. Uma busca que voltava com 400 mil caracteres pelo
  `fluig_rest_get` passa a voltar com menos de 3 mil.

## [1.3.0] — 2026-10-28

### Adicionado

- `fluig_version` mostra a versão do servidor Fluig (`servidorVersao`). Se o servidor não responder,
  o diagnóstico continua e traz o motivo em `servidorVersaoErro`.
- `fluig_globalevent_delete` exclui **um** evento global por chamada, pelo id. Sem `confirm: true` é
  dry-run: mostra o código que seria apagado e não apaga nada. Com `confirm: true` apaga, e a resposta
  traz o código apagado (`eventoApagado`), para restaurar com `fluig_globalevent_save`. O DELETE não é
  repetido: se a resposta não confirmar ou a conexão cair, a ferramenta relê a lista. Evento que sumiu foi
  apagado (sucesso com `aviso`); evento que ficou dá erro com o código na mensagem.
- `FLUIG_COOKIE_CMD` e `FLUIG_COOKIE_CMD_PROD`: sessão só por cookie, sem senha, para tenant com MFA
  ou SSO. Um comando imprime o cookie de sessão (`JSESSIONIDSSO` ou `jwt.token`); o cliente nunca chama
  `login.do` e não cai para senha quando o cookie é recusado. As operações SOAP ficam indisponíveis
  nesse modo ([detalhes no README](README.md#tenant-com-mfa-ou-sso-cookie-de-sessão)).
- `FLUIG_COOKIE_TIMEOUT_MS`: espera máxima do comando de cookie, padrão de 120 s (tempo para aprovar o MFA).

### Corrigido

- Escritas de eventos globais (`fluig_globalevent_save` e `fluig_globalevent_delete`) rodam uma de cada vez.
  Dois saves simultâneos podiam perder um ao outro, e um save que lia a lista antes de um delete podia
  trazer de volta o evento apagado.

## [1.2.0] — 2026-10-27

Os dois pontos que a revisão da 1.1.0 ([issue #3](https://github.com/alucardigo/fluig-mcp/issues/3))
deixou de fora por mudarem o comportamento de ferramentas que já existiam.

### ⚠️ Mudanças de comportamento

- **As doze escritas que rodavam sem `confirm` exigem `confirm: true` em produção**:
  `fluig_dataset_save`, `fluig_dataset_enable`, `fluig_globalevent_save`,
  `fluig_workflow_events_update`, `fluig_form_save`, `fluig_process_start`, `fluig_process_move`,
  `fluig_process_take`, `fluig_rest_post`, `fluig_job_add`, `fluig_job_delete` e `fluig_job_run`.
  Em homologação continuam passando direto. Sem `confirm`, a chamada em `env: "prod"` é recusada
  antes de qualquer requisição. Agora toda ferramenta de escrita declara `confirm` no schema.
- **`confirm` precisa ser booleano**, em toda ferramenta de escrita. Os handlers liam `!!confirm`,
  então a string `"false"` contava como confirmação; `"true"` em texto também passa a ser recusado.
- **O arquivo local que sobe ao Fluig só é lido de dentro da pasta de saída** (`FLUIG_SAIDA_DIR`,
  padrão `~/fluig-mcp-saida`): `caminhoLocal` do `fluig_ged_upload`, `zipPath` do
  `fluig_form_create`, `xmlPath` e `svgPath` do `fluig_deploy_process`. Caminho relativo passa a ser
  relativo a ela. Antes, um texto plantado no Fluig podia induzir o agente a publicar
  `~/.ssh/id_rsa` no GED. Quem subia arquivo de outra pasta copia para lá antes; `xml` inline no
  `fluig_deploy_process` continua valendo.

## [1.1.0] — 2026-10-27

Contribuições da comunidade: a proposta e os PRs de
[Gian (@kyso1)](https://github.com/kyso1) — [issue #3](https://github.com/alucardigo/fluig-mcp/issues/3),
[#4](https://github.com/alucardigo/fluig-mcp/pull/4), [#5](https://github.com/alucardigo/fluig-mcp/pull/5),
[#6](https://github.com/alucardigo/fluig-mcp/pull/6), [#7](https://github.com/alucardigo/fluig-mcp/pull/7) —
e o de [Antonio (@antoniosdn)](https://github.com/antoniosdn) — [#2](https://github.com/alucardigo/fluig-mcp/pull/2).
Validado contra um Fluig 1.7.1 de produção (pelos autores) e um Fluig 1.8 de homologação.

### ⚠️ Mudanças de comportamento

- **Todo `destino` fica preso à pasta de saída** (`FLUIG_SAIDA_DIR`, padrão `~/fluig-mcp-saida`),
  inclusive nos downloads (`fluig_process_attachment_download`, `fluig_ged_download`,
  `fluig_process_diagram_get`, `fluig_workflow_exporter`). Caminho fora dela é recusado, e caminho
  relativo passa a ser relativo a ela, não à pasta do processo. Quem baixava direto no projeto
  aponta `FLUIG_SAIDA_DIR` para uma subpasta dedicada — nunca a raiz do repositório.
- **Leituras grandes voltam cortadas** em 20 000 caracteres (`fluig_dataset_get`,
  `fluig_process_export_xml`, `fluig_process_events_xml`), com aviso. Use `destino` para o texto
  inteiro ou `maxChars` para outro limite.
- `fluig_form_list` vazio devolve `{ total: 0, aviso }` em vez de `[]`.

### Adicionado

- `fluig_dataset_run` filtra **no servidor**: `filters` (`eq`, `ne`, `contains`, `starts`, `ends`,
  `between`), `match: "any"` para OU, `constraints` cruas, `serverLimit` (`sqlLimit`) e `order`
  ([#5](https://github.com/alucardigo/fluig-mcp/pull/5), @kyso1). Condição, `type`, `match` ou
  `serverLimit` inválidos são erro, nunca um filtro diferente em silêncio.
- `FLUIG_PASS_CMD` / `FLUIG_PASS_CMD_PROD`: a senha vem de um comando do cofre, sem shell, e um
  comando que falha para tudo **antes** do login ([#6](https://github.com/alucardigo/fluig-mcp/pull/6), @kyso1).
- [docs/clientes.md](docs/clientes.md): instalação no Claude Code, Codex, GitHub Copilot (VS Code),
  Cursor e Claude Desktop ([#6](https://github.com/alucardigo/fluig-mcp/pull/6), @kyso1).
- `destino` e `maxChars` nas ferramentas que devolvem texto grande
  ([#7](https://github.com/alucardigo/fluig-mcp/pull/7), @kyso1).
- `fluig_version` mostra o `colleagueId` em uso e de onde ele veio.
- Releases: publicar um Release no GitHub anexa o tarball do pacote (com SHA-256), publica
  `@alucardigo/fluig-mcp` no GitHub Packages e, com a publicação no npm ligada, `fluig-mcp` no
  npmjs.com com provenance.

### Corrigido

- **Sessão expirada é refeita sozinha**, uma vez por chamada: 401, página de login e o desvio
  SAML do Fluig Identity, que chega como HTTP 200 ([#2](https://github.com/alucardigo/fluig-mcp/pull/2),
  @antoniosdn). Também o 500 com `UT010031: Login failed` que as rotas antigas
  `/ecm/api/rest/ecm/*` devolvem sem sessão. Downloads binários e `_restRaw` não reportam a
  página de SSO como sucesso.
- **`colleagueId` pela sessão** quando `FLUIG_USERCODE` não está definido: onde o código do
  colaborador é a matrícula, `fluig_form_list` voltava vazio sem erro
  ([#4](https://github.com/alucardigo/fluig-mcp/pull/4), @kyso1).
- **Chamadas simultâneas com `env` diferentes trocavam de servidor no meio**: depois do primeiro
  `await`, uma chamada de homologação podia continuar no cliente de produção.
- `fluig_process_events_xml` corta por evento inteiro, em vez de devolver JSON partido.
- `fluig_globalevent_save` não apaga mais os outros eventos globais quando a leitura da lista
  falha (a rota grava a lista inteira e o código partia de uma lista vazia).
- Upload para o GED e criação de formulário não reportam a página de login/SSO como sucesso.
- `fluig_dataset_run` avisa (`limitadoPeloServidor`) quando o `serverLimit` cortou o resultado.
- CLI (`fluig-cli`): `--env prod`; ajuda e comando desconhecido sem rodar o `FLUIG_PASS_CMD`;
  arquivos gravados na pasta de saída, com nome vindo do servidor sem pasta; `form get` não
  corrompe mais arquivo binário; `dataset run --limit` filtra no servidor.
- A descrição de `env` dizia ao agente que produção era `fluig.exemplo.com.br`.
- `npm run check` cobre todos os arquivos, inclusive a CLI.

### Segurança

- **Depois de uma senha recusada, nenhum novo login** naquele ambiente até `fluig_session_reset`:
  antes, cada chamada de ferramenta seguinte tentava de novo, e três bastavam para bloquear a
  conta no AD.
- `resolveTenant` (`FLUIG_COMPANY=-1`) não manda mais a senha na URL
  ([#4](https://github.com/alucardigo/fluig-mcp/pull/4), @kyso1).
- Pasta de saída sem escape por link simbólico, junction ou **link físico** (gravação por
  temporário + `rename`), pasta 0700 e arquivos 0600. `FLUIG_SAIDA_DIR` aceita `~` e recusa
  caminho relativo; no Windows, nome reservado ou terminado em ponto/espaço é recusado.
- `FLUIG_PASS_CMD` usa só a primeira linha da saída, recusa saída fora de UTF-8 antes do login e
  nunca mostra o stdout no erro.
- Ferramentas de escrita recusam texto que saiu cortado de uma leitura.
- Dependências: `npm audit` zerado (eram 12 vulnerabilidades, 1 crítica e 8 altas).
  `@modelcontextprotocol/sdk` 1.32.1, `undici` 6.29.1 (ainda na linha 6, por causa do Node 20),
  `body-parser` 2.4.0 e `fast-uri` 3.1.9. `soap` 1.14.0, conferido contra um Fluig real: as
  chamadas SOAP de leitura devolvem exatamente o mesmo que na 1.10.
- CI e release: actions fixadas por SHA (`checkout` 7, `setup-node` 7, `gitleaks-action` 3 — a v2
  rodava em Node 20, que saiu dos runners do GitHub), Dependabot semanal com uma semana de espera,
  reporte privado de vulnerabilidade ligado.
- README, SECURITY e CONTRIBUTING não prometem mais `confirm` em toda escrita: 12 ferramentas
  operacionais ainda não o exigem, e a lista está no README.

## [1.0.0] — 2026-09-24

Primeira versão pública. 97 ferramentas, dois ambientes, e as armadilhas do produto embutidas
no código.

### Adicionado

- **33 ferramentas novas** cobrindo o que faltava para fechar ciclos que o servidor já abria:
  - *Runtime BPM*: `fluig_task_list`, `fluig_task_count`, `fluig_request_list`,
    `fluig_request_get`, `fluig_process_possible_assignees`, `fluig_process_activities_resume`.
  - *Formulários*: `fluig_card_list`, `fluig_card_children_get` (linhas pai-filho **com
    `rowId`**), `fluig_form_fields`, `fluig_card_save`, `fluig_form_create`,
    `fluig_card_html_url`.
  - *Dataset reversível*: `fluig_dataset_history`, `fluig_dataset_draft_check`,
    `fluig_dataset_restore`, `fluig_dataset_state_set`.
  - *Processo*: `fluig_process_version_release` (publica a versão que `import_xml` deixa em
    edição), `fluig_process_def_states`, `fluig_process_diagram_get`, `fluig_process_move_rest`,
    `fluig_process_create`, `fluig_process_convert_instances`, `fluig_process_error_log`,
    `fluig_workflow_exporter`, `fluig_deadline_calc`.
  - *GED*: `fluig_ged_list`, `fluig_ged_path`, `fluig_ged_download`, `fluig_ged_upload`,
    `fluig_process_attachment_download`.
  - *RM e integração*: `fluig_service_list`, `fluig_rm_dataserver_schema`,
    `fluig_rm_save_record` (escrita no ERP pela business layer, em vez de SQL cru).
  - *Diagnóstico*: `fluig_version`, `fluig_session_reset`.
- **Dois ambientes no mesmo servidor**, com `env` obrigatório em toda chamada.
- **`FLUIG_READONLY=1`**: expõe somente as 60 ferramentas que não alteram o servidor.
- **`--list`, `--help`, `--version`** funcionando sem credencial.

### Corrigido

- `fluig_rm_query` **parou de gravar no servidor**. Era anunciada como read-only e gravava um
  dataset a cada chamada; agora chama `ds_generic_rm_sql` direto pelo `dataset-handle/search`.
- `date-calculator` usa `seconds`, não `duration` — com o nome errado o servidor devolvia
  `NullPointerException`, que parecia bug do produto.
- `fluig_card_html_url` não aceita `cardId`; os parâmetros corretos são
  `documentId`+`documentVersionId` ou `processId`+`processInstanceId`.
- `fluig_ged_list` normaliza o grid antigo (`invdata`), que fazia pasta cheia parecer vazia.
- Requisições saem pelo **hostname**, não pelo IP sondado — corrige o mismatch de TLS/SNI em
  HTTPS e o bloqueio de IPS por acesso via IP. O `fetch` do Node deriva o SNI e a verificação do
  certificado da URL, não do header `Host`, então o IP na URL quebrava toda chamada HTTPS.
  Correção de [Antonio (@antoniosdn)](https://github.com/antoniosdn),
  [PR #1](https://github.com/alucardigo/fluig-mcp/pull/1).
- O mesmo defeito existia no **cliente SOAP**, que montava a URL do WSDL pelo IP — afetando
  `listDatasets`, `runDataset`, `startProcess`, `move` e todas as demais ferramentas SOAP.
  Corrigido junto, no merge do PR #1. Validado em produção HTTPS (627 datasets pelo hostname).
- `fluig_task_count` exige `processId`: sem filtro a rota varre a base e passa de 120 s.

### Segurança

- **Sem defaults de host e credencial.** Variável faltando é erro explícito.
- **A senha de produção não cai mais na de homologação** — o fallback queimava tentativas do
  Active Directory e chegou a bloquear a conta do usuário.
- **O login não repete** ao ser recusado, e falha sem tocar a rede quando não há senha.
- Ferramentas cuja consulta é read-only mas que **gravam um dataset para executar SQL**
  (`fluig_db_query`, `fluig_rm_db_query`, `fluig_service_list`, `fluig_process_error_log`,
  `fluig_rm_dataserver_schema`) passaram a ser tratadas como escrita e exigem `confirm` em
  produção. As descrições pararam de chamá-las de read-only.
- `.gitignore` bloqueia `out/`, dumps e material de análise — são dados do cliente e código
  proprietário de terceiro.

[1.3.0-fork.1]: https://github.com/antoniosdn/fluig-mcp/tree/v1.3.0-fork.1
[1.3.0]: https://github.com/alucardigo/fluig-mcp/compare/v1.2.0...v1.3.0
[1.2.0]: https://github.com/alucardigo/fluig-mcp/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/alucardigo/fluig-mcp/compare/e48538a...v1.1.0
[1.0.0]: https://github.com/alucardigo/fluig-mcp/commit/e48538a
