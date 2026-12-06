# fluig-mcp

[![CI](https://github.com/alucardigo/fluig-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/alucardigo/fluig-mcp/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![npm](https://img.shields.io/npm/v/fluig-mcp)](https://www.npmjs.com/package/fluig-mcp)
[![Node](https://img.shields.io/badge/node-%3E%3D20-informational)](package.json)
[![Ferramentas](https://img.shields.io/badge/ferramentas-105-success)](#as-ferramentas)

Servidor [MCP](https://modelcontextprotocol.io) para o **TOTVS Fluig**. Dá a um agente de IA —
Claude Code, Claude Desktop, Cursor, ou qualquer cliente MCP — acesso às APIs REST e SOAP do
Fluig: datasets, formulários, fichas, GED, eventos, agendador, processos BPM e a ponte para o
TOTVS RM (Corpore).

**105 ferramentas**, homologação e produção no mesmo servidor, sem abrir o Fluig Studio.

```
┌──────────────┐      stdio/MCP      ┌───────────┐   REST v1/v2   ┌──────────────┐
│ Claude Code  │ ◄─────────────────► │ fluig-mcp │ ◄────────────► │ TOTVS Fluig  │
│  (ou outro)  │                     │ 105 tools │   SOAP/WSDL    │   + RM       │
└──────────────┘                     └───────────┘                └──────────────┘
```

## Por que isto existe

Desenvolver e operar no Fluig normalmente exige o Fluig Studio (Eclipse) na sua máquina e muito
clique no Painel de Controle. Coisas simples — ler o `beforeTaskSave` de um processo, descobrir
por que uma solicitação travou, conferir as linhas de uma tabela pai-filho, publicar uma versão
que ficou em edição — viram sessões inteiras de navegação manual.

Este servidor expõe tudo isso como ferramentas que um agente chama direto. E, mais importante:
ele **embute as armadilhas do produto** que custaram tempo para descobrir (veja
[Armadilhas conhecidas](#armadilhas-conhecidas-do-fluig)), para que você não precise redescobrir
cada uma na marra.

## Instalação

Requer **Node.js 20+**. Direto do [npm](https://www.npmjs.com/package/fluig-mcp), sem clonar nada:

```bash
npx -y fluig-mcp@1.3.0 --list
```

**Fixe a versão.** Sem ela, o `npx` busca a última publicada a cada subida, num processo que recebe a
sua senha de produção; com ela, você atualiza quando decidir. Cada versão sai do CI deste repositório
com [provenance](https://docs.npmjs.com/generating-provenance-statements) e só fica pública depois de
aprovada com 2FA — confira com `npm view fluig-mcp@1.3.0 dist.attestations`. Também dá para instalar
pelo tarball anexado a cada [Release](https://github.com/alucardigo/fluig-mcp/releases) ou direto do
GitHub (ver [docs/clientes.md](docs/clientes.md#de-onde-vem-o-pacote)).

Ou clonando, para ler o código antes:

Este repositório é um fork de [alucardigo/fluig-mcp](https://github.com/alucardigo/fluig-mcp). O
gerador de fluxo (`fluig_flow_*`) e o log (`fluig_log_search`) existem só aqui: para usá-los, clone o fork.

```bash
git clone https://github.com/antoniosdn/fluig-mcp.git
cd fluig-mcp
npm install
node server.js --list
```

Inspecione o que ele faz **antes** de dar credencial a ele: o `--list` acima já faz isso.

`--list` não carrega configuração nenhuma, de propósito: você consegue auditar a superfície
inteira antes de confiar uma senha ao processo.

O `npm install` não baixa nenhum JAR da TOTVS nem cria o cache `~/.fluig-mcp`. Gerar, regenerar e publicar
processo não precisam de Java, Fluig Studio nem VS Code: o ECM30 sai do gerador TypeScript da extensão
Fluiggers embutido em `vendor/fluiggers-fork/`. A **importação** de processo do servidor também tem um
importador TypeScript sem Java; durante o período de comparação ela roda junto o importador do Studio, cujos
JARs entram na máquina quando você roda `fluig-mcp instalar-conversor` (veja
[Importar processo do servidor](#importar-processo-do-servidor-como-o-studio)). Nenhuma ferramenta MCP baixa
nada sozinha: sem o cache, `fluig_flow_import` importa só pelo TS e avisa `W_IMPORTADOR_SEM_GABARITO`.

## Configuração

Nenhuma variável tem default. Host ou senha embutidos no código seriam um vazamento esperando
acontecer, então variável faltando é **erro explícito**, nunca fallback silencioso para o
servidor de outra pessoa.

| Variável | Ambiente | Obrigatória |
|---|---|---|
| `FLUIG_HOST` · `FLUIG_USER` · `FLUIG_PASS` (ou `FLUIG_PASS_CMD`) | homologação (`env: "teste"`) | para usar homologação |
| `FLUIG_HOST_PROD` · `FLUIG_USER_PROD` · `FLUIG_PASS_PROD` (ou `FLUIG_PASS_CMD_PROD`) | produção (`env: "prod"`) | para usar produção |
| `FLUIG_PASS_CMD` · `FLUIG_PASS_CMD_PROD` | no lugar da senha: comando que a imprime (cofre do sistema) | não |
| `FLUIG_COOKIE_CMD` · `FLUIG_COOKIE_CMD_PROD` | no lugar da senha, para tenant com MFA ou SSO: comando que imprime o cookie de sessão (sem `login.do`) | não |
| `FLUIG_COOKIE_TIMEOUT_MS` | espera máxima do comando de cookie, em milissegundos (padrão `120000`, o tempo para aprovar o MFA); vale para os dois ambientes | não |
| `FLUIG_USERCODE` · `FLUIG_USERCODE_PROD` | código do colaborador; sem ele, é descoberto pela sessão | não |
| `FLUIG_SAIDA_DIR` | pasta onde `destino` grava e de onde sai o arquivo que sobe ao Fluig (`caminhoLocal`, `zipPath`, `xmlPath`, `svgPath`); padrão `~/fluig-mcp-saida`, fora dela é recusado | não |
| `FLUIG_READONLY=1` | ambos | não — mas leia [Segurança](#segurança) |

Configure um dos pares, ou os dois. Veja [`.env.example`](.env.example) para as opcionais
(tenant, datasources JNDI, IPs semente, prefixo dos datasets descartáveis).

### Senha fora do arquivo de configuração

`FLUIG_PASS_CMD` (e `FLUIG_PASS_CMD_PROD`) recebe um comando que imprime a senha; vale só a **primeira
linha** da saída, como no `pass`. Ele roda sem shell, só quando o ambiente é usado, e falha **antes** de
qualquer login se o comando falhar, se a primeira linha vier vazia ou se a saída não for UTF-8. Aspas
simples ou duplas agrupam um argumento; a barra invertida é literal e o fluig-mcp não expande `~` nem
`$VAR` (use caminho absoluto, ou deixe o PowerShell expandir, como no exemplo do Windows). Exemplos
para produção (para homologação, troque `fluig-prod` por `fluig-teste`):

| Sistema | Guardar uma vez | `FLUIG_PASS_CMD_PROD` |
|---|---|---|
| Linux (GNOME Keyring/KWallet) | `secret-tool store --label=fluig-prod service fluig-prod user seu.usuario` | `secret-tool lookup service fluig-prod user seu.usuario` |
| macOS (Keychain) | `security add-generic-password -s fluig-prod -a seu.usuario -w` | `security find-generic-password -s fluig-prod -w` |
| [pass](https://www.passwordstore.org/) | `pass insert fluig-prod` | `pass show fluig-prod` |
| 1Password CLI | (no app) | `op read op://Pessoal/Fluig/password` |
| Windows (PowerShell) | `Get-Credential seu.usuario \| Export-Clixml $env:USERPROFILE/.fluig-prod.xml` | `powershell.exe -NoProfile -NonInteractive -Command '[Console]::OutputEncoding = [Text.Encoding]::UTF8; [Console]::Out.Write((Import-Clixml $env:USERPROFILE/.fluig-prod.xml).GetNetworkCredential().Password)'` |

No Windows, `.cmd`/`.bat` não rodam sem shell; o porquê e as alternativas estão em
[docs/clientes.md](docs/clientes.md#windows).

⚠️ No macOS, `security find-generic-password -w` devolve a senha **em hexadecimal** quando ela tem
caractere fora do ASCII (acento, `ç`) — e o login iria com a senha errada, gastando uma tentativa no
AD. Com senha assim, use outro cofre da tabela (`pass`, `op`).

O comando roda uma vez por processo, na primeira chamada daquele ambiente, que espera o cofre (até 15 s;
se ele pedir desbloqueio, é a hora). Trocou a senha no cofre? Reinicie o cliente MCP.

No GitHub Copilot (VS Code) não precisa disso: o próprio VS Code pede a senha e a guarda (exemplo em
[docs/clientes.md](docs/clientes.md#github-copilot-vs-code)).

Se o tenant exige MFA ou SSO, a senha do cofre não entra no login: nesse caso, use o
[cookie de sessão](#tenant-com-mfa-ou-sso-cookie-de-sessão), que dispensa a senha.

### Tenant com MFA ou SSO: cookie de sessão

Quando o login com usuário e senha não serve (MFA ou SSO), `FLUIG_COOKIE_CMD` (e `FLUIG_COOKIE_CMD_PROD`)
recebe um comando que imprime o cookie de sessão já aberto: `JSESSIONIDSSO=…` ou `jwt.token=…`. Roda sem
shell, com as mesmas regras de aspas do `FLUIG_PASS_CMD`, e a saída inteira é lida. Nesse modo:

- não há senha, e o cliente **nunca** chama `login.do` nem tenta a senha, nem quando o cookie falha. Cada
  tentativa de senha recusada pelo servidor conta contra o bloqueio da conta;
- cookie recusado dá erro com a instrução de gerar outro e rodar `fluig_session_reset`. O comando não roda
  de novo sozinho: o reset é o que libera a próxima execução. Vale também quando o próprio comando falha
  (cofre bloqueado, MFA recusado, saída sem cookie), porque cada execução pode disparar outro desafio;
- o comando não trava o servidor: enquanto ele espera o cofre ou a aprovação do MFA, as outras ferramentas
  continuam. A espera máxima é `FLUIG_COOKIE_TIMEOUT_MS` (padrão 120 s), e o estouro aparece na mensagem;
- `fluig_version` mostra só os nomes dos cookies, nunca o valor;
- as operações que falam com os serviços SOAP do Fluig (`ECMDatasetService`, `ECMCardIndexService`,
  `WorkflowEngineService` e `TokenService`) ficam indisponíveis e são recusadas antes de qualquer chamada,
  porque levam usuário e senha no corpo da requisição. As que usam a API REST funcionam com o cookie.

Não combine com `FLUIG_PASS` nem com `FLUIG_PASS_CMD` no mesmo ambiente: a configuração recusa a combinação.

Configuração de cada cliente (Claude Code, Codex, GitHub Copilot, Cursor, Claude Desktop):
[docs/clientes.md](docs/clientes.md).

### Registrando no cliente MCP

Claude Code / Claude Desktop (`~/.claude.json` ou `claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "fluig": {
      "command": "node",
      "args": ["/caminho/para/fluig-mcp/server.js"],
      "env": {
        "FLUIG_HOST": "http://fluig-homolog.suaempresa.com.br:8080",
        "FLUIG_USER": "seu.usuario",
        "FLUIG_PASS_CMD": "secret-tool lookup service fluig-teste user seu.usuario",
        "FLUIG_HOST_PROD": "https://fluig.suaempresa.com.br:8443",
        "FLUIG_USER_PROD": "seu.usuario",
        "FLUIG_PASS_CMD_PROD": "secret-tool lookup service fluig-prod user seu.usuario"
      }
    }
  }
}
```

> Se o seu cliente MCP demora a subir servidores pesados, aumente o timeout de inicialização
> (no Claude Code: `MCP_TIMEOUT`, em milissegundos). O default de 30 s estoura quando vários
> servidores sobem em paralelo — e o sintoma, `connection timed out`, parece bug deste servidor
> sem ser.

## `env` é obrigatório em toda chamada

Não existe ambiente default. Toda ferramenta exige `env: "teste"` ou `env: "prod"`, e omitir ou
errar o valor é recusado **antes de qualquer acesso à rede**.

Isso é deliberado e vem de dor real: com um default silencioso, quem pedia produção lia
homologação e reportava o número errado como se fosse de produção. Forçar a escolha explícita em
toda chamada custa nada e elimina os dois erros — ler o ambiente errado e escrever no ambiente
errado.

## Segurança

Este servidor pode alterar dados de produção. Ele foi construído assumindo isso.

**Modo somente leitura.** `FLUIG_READONLY=1` remove as 38 ferramentas de escrita da listagem e
passa a recusá-las. Recomendado para agente rodando sem supervisão.

```bash
FLUIG_READONLY=1 node server.js --list   # 66 ferramentas, nenhuma de escrita no servidor
```

**Gerador de fluxo.** `fluig_flow_deploy` recusa `env:"prod"` nesta versão, exige `confirm: true`,
confere a versão do servidor (recusa `versaoAlvo` maior) e publica o ECM30 com o SVG do desenho.
`FLUIG_READONLY` trata só do **servidor**: `fluig_flow_generate` e `fluig_flow_regenerate` continuam
visíveis nesse modo e só gravam em disco com caminho explícito (`projeto`/`processo`).

**Confirmação explícita.** Toda ferramenta de escrita declara `confirm`. As estruturais e
destrutivas o exigem em qualquer ambiente, e as destrutivas (`fluig_process_convert_instances`,
`fluig_rm_save_record`, `fluig_globalevent_delete`) devolvem um **dry-run** com o plano antes de executar qualquer coisa. Neste
fork, as do ciclo de desenvolvimento (`fluig_dataset_save`, `fluig_form_save`, `fluig_process_move`,
`fluig_rest_post`, `fluig_job_*` e afins) não exigem `confirm` em nenhum ambiente, como antes da 1.2.0
do original. `confirm` precisa ser booleano — `"false"` em texto é recusado, não tomado por confirmação. E
`confirm` é uma declaração do modelo, não um portão humano: o portão humano é a aprovação de
ferramenta do seu cliente MCP. Para agente sem supervisão, use `FLUIG_READONLY=1`.

**Arquivos locais em qualquer pasta.** Neste fork, `destino` (XML de processo, fonte de dataset,
anexo, documento do GED, diagrama, dossiê) e o arquivo que sobe ao Fluig (`caminhoLocal`, `zipPath`,
`xmlPath`, `svgPath`) aceitam qualquer caminho absoluto; caminho relativo é relativo a
`FLUIG_SAIDA_DIR` (padrão `~/fluig-mcp-saida`). O original prende os dois à pasta de saída, contra
instrução plantada no conteúdo do servidor; aqui esse portão é a aprovação de ferramenta do seu
cliente MCP.

**Texto cortado não volta.** Leituras grandes voltam cortadas em 20 000 caracteres por padrão
(`maxChars`), com um aviso; as ferramentas de escrita recusam conteúdo que traga esse aviso, para
um get → editar → save não gravar um dataset pela metade.

**Proteção da conta no AD.** O login aborta na primeira recusa em vez de repetir, e falha **sem
tocar a rede** quando não há senha configurada. Depois de uma recusa, nenhum novo login é tentado
naquele ambiente até `fluig_session_reset` ou reiniciar o servidor. Três falhas bloqueiam a conta
em domínios com `lockoutThreshold=3` — repetir login é o jeito mais fácil de deixar alguém sem
acesso. Sessão expirada (401, a página de login ou o desvio SAML do Fluig Identity) é refeita
sozinha, **uma vez** por chamada.

**Nem toda ferramenta "de leitura" é read-only.** Executar SQL arbitrário no Fluig exige que o
SQL viva dentro de um dataset, então `fluig_db_query`, `fluig_rm_db_query`, `fluig_service_list`,
`fluig_process_error_log` e `fluig_rm_dataserver_schema` **gravam** um dataset descartável para
rodar — e o SQL fica no histórico imutável (`FDN_DATASETHISTORY`). Elas estão marcadas como
escrita, exigem `confirm` em produção (pelo próprio cliente), e a descrição diz isso. Para ler o RM sem escrever nada,
use `fluig_rm_query` (sentença `WS.###`), que roda pelo `dataset-handle/search`.

Um dataset passthrough permanente eliminaria essa escrita, mas criaria coisa pior: um dataset
publicado que executa SQL de qualquer chamador com permissão de rodar dataset. Trocar rastro de
escrita por elevação de privilégio é mau negócio — por isso não foi feito.

Para reportar vulnerabilidade, veja [SECURITY.md](SECURITY.md).

## As ferramentas

`!` marca as que alteram o servidor.

**BPM e processos** (48)
`fluig_task_list` · `fluig_task_count` · `fluig_request_list` · `fluig_request_get` ·
`fluig_process_def_states` · `fluig_process_states` · `fluig_process_active_states` ·
`fluig_process_states_detail` · `fluig_process_actual_thread` · `fluig_process_history` ·
`fluig_process_attachments` · `fluig_process_attachment_download` · `fluig_process_available` ·
`fluig_process_available_users` · `fluig_process_available_users_start` · `fluig_process_search` ·
`fluig_process_version` · `fluig_process_versions` · `fluig_process_image` ·
`fluig_process_diagram_get` · `fluig_process_export_xml` · `fluig_process_events_xml` ·
`fluig_process_event_get` · `fluig_process_possible_assignees` · `fluig_process_formid` ·
`fluig_process_activities_resume` · `fluig_deadline_calc` · `fluig_workflow_exporter` ·
`fluig_workflow_check` · `fluig_workflow_events_get` · `fluig_deploy_list` ·
**!** `fluig_process_start` · **!** `fluig_process_move` · **!** `fluig_process_move_rest` ·
**!** `fluig_process_take` · **!** `fluig_process_cancel` · **!** `fluig_process_import_xml` ·
**!** `fluig_process_event_set` · **!** `fluig_process_event_set_xml` ·
**!** `fluig_process_version_release` · **!** `fluig_process_version_withdraw` ·
**!** `fluig_process_version_delete` · **!** `fluig_process_diagram_set` ·
**!** `fluig_process_create` · **!** `fluig_process_convert_instances` ·
**!** `fluig_process_error_log` · **!** `fluig_deploy_process` · **!** `fluig_workflow_events_update`

**Formulários e fichas** (14)
`fluig_form_list` · `fluig_form_events` · `fluig_form_files` · `fluig_form_file` ·
`fluig_form_full` · `fluig_form_fields` · `fluig_card_list` · `fluig_card_children_get` ·
`fluig_card_html_url` · `fluig_process_card_get` · `fluig_process_card_value` ·
**!** `fluig_form_save` · **!** `fluig_form_create` · **!** `fluig_card_save`

**Datasets** (12)
`fluig_dataset_list` · `fluig_dataset_get` · `fluig_dataset_run` · `fluig_dataset_structure` ·
`fluig_dataset_admin` · `fluig_dataset_history` · `fluig_dataset_draft_check` ·
**!** `fluig_dataset_save` · **!** `fluig_dataset_delete` · **!** `fluig_dataset_enable` ·
**!** `fluig_dataset_restore` · **!** `fluig_dataset_state_set`

**GED** (4)
`fluig_ged_list` · `fluig_ged_path` · `fluig_ged_download` · **!** `fluig_ged_upload`

**TOTVS RM e integração** (6)
`fluig_rm_query` · **!** `fluig_rm_db_query` · **!** `fluig_rm_db_exec` ·
**!** `fluig_rm_dataserver_schema` · **!** `fluig_rm_save_record` · **!** `fluig_service_list`

**Agendador** (4) · **Eventos globais** (3) · **Diagnóstico** (8)
`fluig_jobs_list` · **!** `fluig_job_add` · **!** `fluig_job_delete` · **!** `fluig_job_run` ·
`fluig_globalevent_list` · **!** `fluig_globalevent_save` · **!** `fluig_globalevent_delete` ·
`fluig_ping` · `fluig_version` ·
`fluig_session_reset` · `fluig_user_replacements` · `fluig_rest_get` · **!** `fluig_rest_post` ·
**!** `fluig_db_query` · `fluig_log_search`

`fluig_log_search` lê o log do servidor pela widget de leitura de log instalada no Fluig
(padrão `/ascendra_log_viewer/api/logs`; outra base em `FLUIG_LOG_API`) e devolve o resultado
resumido: linhas cortadas, repetidas agrupadas e total limitado a cerca de 30 mil caracteres.

**Gerador de fluxo** (6)
`fluig_flow_validate` · `fluig_flow_generate` · `fluig_flow_regenerate` · `fluig_flow_read` · `fluig_flow_import` · **!** `fluig_flow_deploy`

Geram o processo a partir de uma spec JSON (v1; formato no comentário de `src/flow/spec.js`), para
as versões alvo `1.8.2` e `2.0`. `validate` confere a spec e, no servidor (só leitura), papéis,
campos do formulário e versão do Fluig; `generate` devolve `.process` + ECM30 + SVG (veja abaixo);
`regenerate` refaz ECM30 e SVG de um `.process` editado; `read` exporta um processo existente como
spec, com `origem` para gerar de novo sem renumerar; `import` monta o `.process` de um processo do
servidor como o Studio, sem renumerar (veja abaixo); `deploy` publica uma versão com o SVG, a partir
de uma `spec` (só processo novo) ou de um `.process` (`processo`).

**Spec é só para processo novo.** Ela monta o `.process` do zero, com as atividades numeradas 1, 2, 3…;
numa versão nova de um processo existente isso quebraria scripts (`WKNumState`), formulário e
solicitações em andamento. Por isso `fluig_flow_deploy` recusa `spec` com `novo=false`, e
`fluig_flow_generate` avisa `W_PROCESSO_EXISTENTE` quando o processo já existe no servidor. Para nova
versão: `fluig_flow_import` → editar o `.process` → `fluig_flow_deploy` com `processo` e `novo=false`. Fora da v1: subprocesso, eventos de mensagem e sinal,
timer e atribuição fora de papel.

Descrição completa de cada uma: `node server.js --list`.

## Regenerar ECM30 e SVG de um `.process`

Dado `<projeto>/workflow/diagrams/<nome>.process`, o comando grava `workflow/.resources/<nome>.ecm30.xml`
e `<nome>.processimage.svg`, como a extensão Fluiggers faz ao salvar, sem VS Code, Eclipse nem Java. Não
precisa de credencial do Fluig.

```
fluig-mcp regenerar <arquivo.process> [1.8.2|2.0] [--oficial | --proprio] [--nao-gravar] [--cache <pasta>] [--java <caminho>]
```

- **Padrão (`auto` = `fluiggers`):** o ECM30 sai de `generateEcm30`, o gerador TypeScript da extensão Fluiggers,
  recortado do build do fork [antoniosdn/fluig-vscode-extension](https://github.com/antoniosdn/fluig-vscode-extension)
  (tag, commit e hashes em `vendor/fluiggers-fork/PROCEDENCIA.md`; regenerar ou conferir com
  `node scripts/vendor-fluiggers-fork.mjs --tag importador-v1 [--conferir]`, que clona e compila a tag numa pasta fixa).
  O fork traz as correções de [fluiggers/fluig-vscode-extension#103](https://github.com/fluiggers/fluig-vscode-extension/pull/103)
  (`accessLevel` `NaN`, `bpmnVersion` e `selectColleague` divergentes do Studio); quando elas saírem numa versão
  oficial, o vendor passa a vir dela. Os scripts de `workflow/scripts` entram como eventos. Avisos do gerador
  saem como `W_GERADOR`.
- **SVG:** sai de `renderProcessImageSvg`, recortado do mesmo build do fork (`vendor/fluiggers-fork/svg.cjs`), em
  qualquer conversor. Aceita código de processo com espaço e acento, como o Fluig e o Studio, inclusive com
  atividade de serviço, negócio ou script (o script é `<código>.<atividade>.js`). O renderizador do vendor 3.0.1
  recusava esse código; nos processos sem acento, os dois dão o mesmo SVG, byte a byte.
- **Comparado com o Studio:** numa amostra de processos reais, o resultado é igual ao do conversor oficial, salvo
  a ordem de eventos e de regras de anexo, `managedScript` (alvo 2.0; o Studio 2.0.0.2 não emite) e
  `engineAllocationConfiguration` vazio. O gerador também lê `.process` salvo pelo Studio 2.0, que o
  conversor 1.8.2 recusa.
- **`--oficial`:** usa o conversor do próprio Studio pela ponte Java, como antes. Fica para comparar e para a
  conferência final da importação. Exige Java 8 ou superior (`FLUIG_MCP_JAVA`, `JAVA_HOME` ou `java` no PATH) e o
  conversor instalado no cache (`~/.fluig-mcp`, ou `FLUIG_MCP_CACHE`), conferido por SHA-256 a cada execução.
- **Instalar o conversor** (uma vez por máquina, só para `--oficial` e para importar), de uma destas formas:
  - `fluig-mcp instalar-conversor --de <pasta plugins do Studio>` (aceita a raiz do Eclipse);
  - `fluig-mcp instalar-conversor --de <studio.zip>`;
  - `fluig-mcp instalar-conversor --baixar 1.8.2.0` (baixa os 13 JARs; só aceita arquivo cujo tamanho e SHA-256 batam com a tabela).

  O mesmo comando instala junto o importador do Studio (veja "Importar processo do servidor");
  `--sem-importador` pula essa parte.
  Só esse comando grava no cache: `npm install` e as ferramentas MCP nunca baixam JAR. Sem o cache,
  `--oficial` falha com `E_CONVERSOR_AUSENTE`, e a mensagem traz o comando para instalar.
- **Licença:** os JARs são da TOTVS e da Eclipse Foundation (EPL) e ficam só na sua máquina; este
  repositório não os redistribui. O download com `--baixar` é feito por quem roda o comando, sob esses termos.
- **`--proprio` (plano B):** o gerador antigo, a partir da leitura do `.process` para a spec v1, com o aviso
  `W_ECM30_NAO_OFICIAL`. Recusa processo cuja leitura perderia comportamento. Mantido só por compatibilidade.
- O `.process` nunca é alterado; o ECM30 anterior vai para `.resources/.backups/` antes de ser trocado.

## Editar um `.process` pela linha de comando (`fluig-mcp bpmn`)

A CLI `fluig-bpmn` da extensão Fluiggers vem embutida (`vendor/fluiggers-fork/fluig-bpmn.cjs`, hash conferido)
e roda com o Node, sem VS Code. Toda saída é JSON; o código de saída é repassado.

```
fluig-mcp bpmn describe <arquivo.process> [--element id[,id]]
fluig-mcp bpmn catalog <arquivo.process> [users|roles|groups|mechanisms|...] [--search texto]
fluig-mcp bpmn ops [tipo]
fluig-mcp bpmn apply <arquivo.process> --ops <json | @arquivo.json | -> [--dry-run] [--render]
fluig-mcp bpmn render <arquivo.process> [--out imagem.png]
fluig-mcp bpmn validate <arquivo.process>
fluig-mcp bpmn new <codigo> --project <raiz do projeto>
```

- `apply` aplica as operações em ordem e só grava se todas passarem, com backup em `.fluig-bpmn/backups`.
  As mesmas regras do editor visual (âncoras, `pictogramLinks`, scripts vinculados) valem aqui.
- Os catálogos de usuários, papéis e grupos vêm do cache que o editor visual grava ao abrir o processo
  (`.fluig-bpmn/catalogs`); sem ele, `catalog` só lista o que é local ao projeto.
- Depois de editar, `fluig-mcp regenerar` (ou `fluig_flow_regenerate`) refaz ECM30 e SVG, e `fluig_flow_deploy`
  publica.

## Gerar `.process` + ECM30 + SVG a partir de uma spec

```
fluig-mcp gerar <spec.json> --projeto <pasta> [1.8.2|2.0] [--sobrescrever] [--oficial | --proprio] [--cache <pasta>] [--java <caminho>]
```

Ou a ferramenta `fluig_flow_generate` (com `projeto` grava; sem ele só devolve o conteúdo). O `.process`
é montado só pelas funções da extensão Fluiggers 3.0.1 (a mesma edição do VS Code), conferido pelo
validador dela e relido contra a spec antes de gravar; ECM30 e SVG saem de `regenerar`.

- O ECM30 vem do gerador da Fluiggers (sem Java); `--oficial` usa o conversor do Studio, e `--proprio` o plano B.
- Um `.process` existente e diferente nunca é sobrescrito sem `--sobrescrever` (o atual vai para
  `workflow/.resources/.backups/`). Escrita atômica.
- Depois de criado, o `.process` é a fonte da verdade: edite com `fluig-mcp bpmn apply` (ou no VS Code) e use `fluig_flow_regenerate`
  (ou `fluig-mcp regenerar`) e `fluig_flow_deploy` com `processo`.
- A spec com `condicao.nome` é recusada (o `.process` não guarda o nome da condição).
- Todo serviço automatizado exige `tratamentoErro`: o id de uma atividade **humana** que trata o erro. O
  gerador cria a captura de erro do serviço e a liga a essa atividade (a ligação não entra em `ligacoes`);
  sem saída na captura, o editor da extensão acusa "Elemento sem fluxo de saída".

## Importar processo do servidor (como o Studio)

Para fazer uma nova versão de um processo que já existe, o `.process` precisa manter o número de cada
atividade e ligação do servidor: scripts (`WKNumState`), formulário e solicitações em andamento dependem
dele. O "importar processo" do Studio mantém, porque monta o id com o número do servidor (`task30`,
`flow31`). A extensão Fluiggers publicada não tem importador. Quem renumerava (1, 2, 3…) era o caminho antigo
do próprio mcp-fluig, ECM30 → spec v1 → `.process` montado pelo vendor, porque o vendor só cria elemento com o
próximo número livre. `fluig_flow_import` tem dois importadores que mantêm os números:

- **`fluiggers`:** o importador em TypeScript do fork da extensão (comando `import` da mesma CLI
  `vendor/fluiggers-fork/fluig-bpmn.cjs` da edição, tag `importador-v1` do fork). Não usa Java, Studio nem Eclipse e roda em qualquer sistema,
  inclusive Linux. O modelo, os scripts e os literais saem iguais aos do Studio. O desenho também, a 0 px, nos
  corpus locais de validação, nas versões 1.8.2 e 2.0;
- **`oficial`:** o importador do próprio Studio, pela ponte Java de `src/flow/ponte-importador/`;
- **`comparar` (padrão durante o período de comparação):** roda os dois sobre o mesmo ECM30 e compara.
  Grava o resultado do **Studio**, para a importação nunca ficar pior do que antes. Sem o Studio no cache ou
  sem Java x64, grava o do TS com o aviso `W_IMPORTADOR_SEM_GABARITO`. Se o Studio cair sem julgar o ECM30
  (timeout de 120 s, erro da JVM ou de classe, saída sem resultado), grava o do TS com
  `W_IMPORTADOR_STUDIO_FALHOU`, que não conta como divergência. Ao fim do período, o padrão passa a ser
  `fluiggers`.

```
fluig-mcp importar <arquivo.ecm30.xml> --projeto <pasta> [1.8.2|2.0] [--importador comparar|fluiggers|oficial | --oficial | --fluiggers] [--sobrescrever] [--servidor <nome>] [--cache <pasta>] [--java-importador <caminho>]
```

Ou a ferramenta `fluig_flow_import` (`processId`, `version` opcional, `versaoAlvo`, `importador`, `projeto`),
que exporta o ECM30 do servidor (só leitura). O fluxo para nova versão fica: `fluig_flow_import` → editar o
`.process` → `fluig_flow_deploy` com `processo` e `novo=false`.

- **Comparação** (`comparacao: { igual, bytesIguais, diferencas[], tempoMs }` no resultado), por categoria:
  - `modelo`: cada elemento de negócio do `.process`, por id, com os mesmos atributos e filhos;
  - `desenho`: cada forma e ligação, pelo elemento que desenha, com a mesma geometria (0 px) e as referências
    resolvidas. Raias, pools e grupos do nível de cima contam como conjunto, porque o Studio os grava na ordem
    de um `HashMap`, que muda a cada execução;
  - `scripts`, `literais` e `formId`: iguais byte a byte;
  - `ecm30`: o gerador TS regenera o mesmo ECM30 dos dois `.process`;
  - `erro`: um dos dois recusou o ECM30. Se o Studio recusar e o TS importar, grava o do TS. Recusa do Studio é
    uma exceção do importador ao ler o ECM30 (`E_IMPORTADOR_FALHOU`); queda do Studio é
    `E_IMPORTADOR_STUDIO_FALHOU` e não entra aqui.

  `bytesIguais` só é relatado: o `.process` do Studio muda de ordem entre execuções. Havendo diferença, o
  aviso `W_IMPORTADOR_DIVERGE` resume, e os dois `.process` e o `diferencas.json` ficam em
  `workflow/.resources/.comparacao/<processId>.<carimbo>/`. A pasta traz um `.gitignore` próprio e fica fora do
  git. Cada comparação acrescenta uma linha em `~/.fluig-mcp/importador-comparacoes.jsonl` (ou no
  `FLUIG_MCP_CACHE`), com data, versão, SHA-256 do ECM30, resultado, categorias e tempos, sem nome de processo.
  O TS leva cerca de 0,1 s; o Studio, de 3 a 5 s sob Rosetta, e é ele que dá o tempo do `comparar`.
- **Códigos de erro do importador TS:** a CLI do fork é chamada sempre com `--fluig-version` e
  `--server-id` (os padrões dela, 2.0 e `fluig-bpmn`, não são os do mcp-fluig). `E_IMPORTADOR_ECM30` vira
  `E_ECM30_INVALIDO`. `E_IMPORTADOR_VAZIO`, `E_IMPORTADOR_PROCESS_INVALIDO`, `E_IMPORTADOR_IDS`,
  `E_IMPORTADOR_NOME_INVALIDO`, `E_PROCESS_ID` e `E_VERSAO` continuam iguais. `E_IMPORTADOR_IDA_E_VOLTA` é
  novo: o gerador TS não regenera o ECM30 do `.process` importado. Qualquer outro código vira
  `E_IMPORTADOR_FALHOU`.
- **processId com espaço e acento** (ex.: `reembolso - Solicitação de Reembolso`): importa com SVG, e `regenerar` e
  `fluig_flow_deploy` aceitam. Se o renderizador falhar, a importação grava o `.process`, os scripts e o ECM30
  com o aviso `W_SVG_FALHOU`, sem SVG; `regenerar` e `fluig_flow_deploy` recusam com `E_SVG_INVALIDO`.
- **ECM30 e SVG nunca de outro `.process`:** sem SVG novo, o SVG anterior do projeto vai para
  `workflow/.resources/.backups/` (`W_SVG_ANTERIOR_REMOVIDO`). Processo sem evento final no TS não tem ECM30 nem
  SVG: com o `.process` trocado, os anteriores vão para `.backups` (`W_RECURSOS_ANTERIORES_REMOVIDOS`); com o
  `.process` igual ao do projeto, ficam, com `W_RECURSOS_ANTERIORES_MANTIDOS`.
- **Nome de evento perigoso:** um `eventId` do ECM30 com `/`, `\`, `..`, caractere de controle ou proibido no
  Windows vira nome de arquivo de script. Por isso ele recusa a importação antes de qualquer importador rodar,
  nos três modos (`E_IMPORTADOR_NOME_INVALIDO`).
- **O que sai:** `workflow/diagrams/<id>.process` (com raias, atribuições e fluxos que a spec v1 não cobre),
  os scripts de evento em `workflow/scripts`, os literais e o ECM30 + SVG em `.resources` (pelo `regenerar`).
- **Portões antes de gravar:** a Fluiggers valida o `.process` sem erro; todo número de atividade e de
  ligação do ECM30 aparece num id (menos o par de eventos de link "envia" → "recebe", que o Studio guarda
  no evento e não como fluxo); e o ECM30 regenerado desse `.process` tem exatamente os números do servidor.
  No Studio, essa conferência é feita com o conversor oficial; no TS, com o gerador TS, dentro da CLI do fork.
  Qualquer diferença dá `E_IMPORTADOR_IDS`, sem gravar nada. Processo sem nenhuma atividade no servidor dá
  `E_IMPORTADOR_VAZIO`.
- **O que o TS aceita com aviso, e o Studio recusa ou erra:** os tipos com que o importador do Studio falha
  (`bpmnType` 11, 15, 31, 33, 34, 38, 61, 62, 67 e 83), a tarefa sem nome e a ligação para o "recebe link" que
  não vem de um intermediário (`W_IMPORTADOR`); a ligação com ponta inexistente, descartada como no Studio
  (`W_IMPORTADOR_LIGACAO_DESCARTADA`); e o banco de dados (`W_IMPORTADOR_BANCO_DE_DADOS`). Processo sem evento
  final também sai com aviso (`W_IMPORTADOR_SEM_EVENTO_FINAL`), mas sem ECM30 nem SVG: o gerador TS recusa
  gerá-los até haver um evento final.
- **Conferido em 195 processos reais** (projeto de um cliente, só localmente): 183 importam com todos os
  números iguais aos do servidor; os 12 restantes não têm atividade.
- **Sem sobrescrever:** `.process`, scripts e literais locais diferentes do servidor são mantidos (o
  `.process` diferente recusa com `E_PROCESS_EXISTE`; script diferente avisa com `W_SCRIPT_LOCAL_DIFERENTE`).
  Com `sobrescrever`, o atual vai para `workflow/.resources/.backups/`.
- **Requisitos do `oficial`** (e do Studio no `comparar`):
  - conversor **e** importador da mesma versão do Studio no cache (`fluig-mcp instalar-conversor`): mais 17
    JARs (13,4 MB) em `~/.fluig-mcp/importador/<versão>/`, conferidos por SHA-256 a cada execução. O 1.8.2.0
    baixa; o 2.0.0.2 só por `--de`, e o que faltar na fonte (o SWT do Mac num Studio 2.0 de Windows, por
    exemplo) vem do importador 1.8.2.0 já instalado, que tem os mesmos JARs do Eclipse;
  - **Java 8 ou superior x64** (`FLUIG_MCP_JAVA_IMPORTADOR`; no macOS o comando procura sozinho com
    `/usr/libexec/java_home -a x86_64`). O desenho do Studio mede o texto pelo SWT, que no Eclipse Neon só
    existe para x86_64: no Mac com chip Apple esse Java roda sob Rosetta;
  - macOS ou Windows. No Linux, o Studio não roda (`E_IMPORTADOR_PLATAFORMA`): use `fluiggers`. O `comparar`
    grava o do TS, com `W_IMPORTADOR_SEM_GABARITO`.
- **O que ainda difere do servidor** (comparando o ECM30 regenerado com o publicado):
  - o Studio 1.8.2.0 não conhece `icon`, `processCategoryId`, `formIdV2` e `managedScript`; o 2.0.0.2 só não
    conhece `managedScript`. O aviso `W_IMPORTADOR_ITENS_DESCONHECIDOS` lista o que ficou de fora. Na
    publicação com `versaoAlvo` 2.0, ícone e categoria voltam do servidor;
  - o `.process` só guarda a ordem dos campos descritores, e o conversor os numera por ela (1, 2, 3…): o
    `fluig_flow_deploy` com `novo=false` reaplica o `slotId` do servidor quando os campos e a ordem são os
    mesmos (`W_SLOTS_DO_SERVIDOR`); se você reordenou no editor, vale a numeração nova (`W_SLOTS_REORDENADOS`).
- **Teste com o Studio de verdade:** `FLUIG_DEMO_IMPORTADOR=1 node --test test/flow-importar-demo.test.js`,
  que também roda o `comparar` nas fixtures públicas. Fora disso, o `npm test` não roda Java: testa o TS de
  verdade e o Studio por um Java falso.
- **Ponte:** fonte e `.class` versionados, com SHA-256 conferido antes de cada execução. Para recompilar:
  `node scripts/compilar-ponte-importador.mjs [--javac <caminho>]` (exige JDK e o importador 1.8.2.0 no cache)
  e copie os hashes impressos para `HASHES_PONTE_IMPORTADOR` em `src/flow/importar.js`.

## Armadilhas conhecidas do Fluig

Cada item abaixo foi medido contra um servidor real e está embutido no código — a ferramenta
valida, converte ou explica em vez de deixar você tropeçar.

| Armadilha | O que acontece |
|---|---|
| `date-calculator` usa `seconds`, não `duration` | Mandar `duration` devolve `NullPointerException` — parece bug do produto e é parâmetro faltando. A API trabalha em **segundos**, mas o `deadlineTime` do modelo é gravado em **minutos**: trocar um pelo outro erra o prazo por 60×. |
| `childrens` lê, `children` escreve | A rota de leitura das linhas pai-filho é plural; a de escrita é singular. Trocar dá 404. |
| `folders/{id}/documents` devolve grid antigo | A lista vem em `invdata`, não em `items`, e `totalrecords` não é o total. Pasta cheia parece vazia para quem procura `items`. |
| `order` é obrigatório no GED | Sem ele, a rota devolve **500**, não 400. |
| `cardindex/html` não aceita `cardId` | Combinação inválida de parâmetros devolve **500**. Use `documentId`+`documentVersionId` ou `processId`+`processInstanceId`. |
| `tasks/count` sem filtro | Varre a base inteira e passa de 120 s. A ferramenta exige `processId`. |
| `states/activities/resume` falha em alguns processos | `javax.ejb.EJBException` independente dos parâmetros. Bug do produto — caia para `fluig_task_list`/`fluig_request_list`. |
| `dataset-handle/search` nunca devolve 404 | Dataset inexistente responde **200** com `columns`/`values` nulos. "Não existe" se disfarça de "zero linhas". |
| `constraintsField` sem valor inicial | Devolve **500**, não 400. Validado antes de sair da máquina. |
| Booleanos do BPM v2 são string | `?active=1` devolve 400; o enum é `["true","false"]`. |
| `pageSize` muda por rota | 1000 no BPM, **100** em `cards`/`childrens` e no GED. |
| `dataset-history` ignora `fields`/`expand` | Cada item traz o fonte inteiro (~8 KB). O histórico é **imutável pela API**: senha que já esteve num dataset continua legível lá. |
| Falar por IP quebra de dois jeitos | Dispara bloqueio de IPS ("Web Filter Violation") e quebra o TLS/SNI em HTTPS. O cliente sonda IP para saber se há caminho vivo, mas **chama pelo hostname**. |
| `cardData` do move SOAP substitui o registro | Todo campo não enviado **some**. Leia o card antes (`fluig_process_card_get`). |
| `convert_instances` é irreversível | Converter **finaliza** as tarefas pendentes e cria novas no destino. Mapeamento errado = trabalho em curso perdido. Dry-run obrigatório. |
| Anexo: bug de `@QueryParam` duplicado | Na rota plural, `user` e `replacedUser` têm a mesma anotação. A ferramenta usa só a singular. |
| `workflow-exporter` anonimiza por default | `anonymizeForms` é `true` no servidor. A ferramenta **exige** a escolha explícita. |
| `/documents/{id}/stream` mente o Content-Type | A implementação reusa o helper dos thumbnails. Confie no `Content-Disposition`. |
| 2xx sem corpo é normal | `release`, `withdraw`, `delete` devolvem 204; `dataset-history/restore` devolve 201 onde a spec diz 202. Nunca faça `JSON.parse` cego. |

## Desenvolvimento

```bash
npm run check   # checagem de sintaxe
npm test        # testes unitários (node --test)
npm run list    # superfície de ferramentas, sem credencial
```

Contribuições são bem-vindas — veja [CONTRIBUTING.md](CONTRIBUTING.md).

## Créditos

**[Gian (@kyso1)](https://github.com/kyso1)** — [issue #3](https://github.com/alucardigo/fluig-mcp/issues/3),
[PR #4](https://github.com/alucardigo/fluig-mcp/pull/4), [#5](https://github.com/alucardigo/fluig-mcp/pull/5),
[#6](https://github.com/alucardigo/fluig-mcp/pull/6) e [#7](https://github.com/alucardigo/fluig-mcp/pull/7)

Mediu num Fluig 1.7.1 de produção que, quando o código do colaborador é a matrícula e não o login,
`fluig_form_list` voltava vazio **sem erro** — e trouxe a correção, que descobre o código pela
sessão e tirou a senha da URL do `resolveTenant`. Também são dele os filtros no servidor do
`fluig_dataset_run`, a senha vinda de um cofre (`FLUIG_PASS_CMD`), o guia de instalação por
cliente ([docs/clientes.md](docs/clientes.md)) e o limite de saída inline com a **pasta de saída
restrita**. Foi ele quem apontou que o `destino` dos downloads gravava em qualquer caminho — o que
levou a pasta de saída a valer para todo arquivo que este servidor grava. A proposta veio antes
dos PRs, com o plano e as medições, e cada PR chegou pequeno, empilhado e testado.

**[Antonio (@antoniosdn)](https://github.com/antoniosdn)** — [PR #2](https://github.com/alucardigo/fluig-mcp/pull/2)

Achou em produção, num Fluig atrás do Fluig Identity, que a sessão expirada não volta como 401, e
sim como **HTTP 200 com o formulário SAML** — e o servidor passava horas devolvendo a página de SSO
até ser reiniciado. A correção refaz o login uma única vez por chamada, agrupa logins simultâneos
num só e amarra o cache SOAP ao cookie, sem abrir mão da proteção contra bloqueio no AD.

**[Antonio (@antoniosdn)](https://github.com/antoniosdn)** — [PR #1](https://github.com/alucardigo/fluig-mcp/pull/1)

Diagnosticou que o `fetch` do Node deriva o SNI e a verificação do certificado **da URL**, não do
header `Host` — então chamar pelo IP fixado quebrava toda requisição HTTPS. O sintoma parecia
instabilidade de rede, e foi tratado como tal por bastante tempo antes de ele apontar a causa.
A correção foi estendida no merge para o cliente SOAP, onde o mesmo defeito existia.

Do fork dele vieram também três decisões de projeto que este repositório adotou:
**configuração sem defaults** (endpoint ou senha embutidos são vazamento esperando acontecer),
**modo somente leitura** e **`--list` auditável sem credencial** — a ideia de que a superfície de
ferramentas precisa ser inspecionável antes de o servidor receber uma senha, hoje verificada no CI.

**[Fluiggers](https://github.com/fluiggers/fluig-vscode-extension)** (MIT, © Bruno Gasparetto e
colaboradores) — a extensão VS Code da comunidade. Daqui vem o comportamento que
[`src/datasetFiltros.js`](src/datasetFiltros.js) reproduz: a tradução de condições de consulta de
dataset para as constraints do Fluig. As rotas de eventos de processo em [`src/client.js`](src/client.js)
usam o FluiggersWidget, publicado pelo projeto deles ([fluig-widget-helper](https://github.com/fluiggers/fluig-widget-helper)).

## Licença

[MIT](LICENSE).

Código de terceiros: `vendor/fluiggers-3.0.1/` contém um recorte da extensão Fluiggers para VS Code
3.0.1 (MIT, © 2020 Bruno Gasparetto), e `vendor/fluiggers-fork/` um recorte e a CLI do build do fork
antoniosdn/fluig-vscode-extension (mesma licença); ver `LICENSE.txt` e `PROCEDENCIA.md` de cada pasta.

TOTVS, Fluig e RM/Corpore são marcas da TOTVS S.A. Este projeto é independente e não é afiliado,
patrocinado nem endossado pela TOTVS.
