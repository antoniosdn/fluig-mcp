/**
 * Compara o resultado do importador TS (fork da Fluiggers) com o do importador do Fluig Studio, para o modo
 * `comparar` de importarEcm30 (plano-importador-ts.md, 6.1). Itens, como na seção 4 do plano:
 *   1. modelo: cada elemento de negócio do .process (por id) com os mesmos atributos e filhos;
 *   2. desenho: cada forma e cada ligação (pelo elemento de negócio que desenham) com a mesma geometria, os mesmos
 *      filhos e as referências resolvidas (cor, estilo e fonte pelo conteúdo; âncora pelo elemento dono). Tolerância
 *      0 px. Não depende da ordem dos containers do nível de cima, que no Studio é a de um HashMap e muda a cada
 *      execução;
 *   3. arquivos: scripts e literais iguais byte a byte, e o mesmo formId;
 *   4. ECM30: o gerador TS regenera o mesmo ECM30 a partir dos dois .process (raias do Studio na ordem do TS);
 *   5. bytes do .process: medido e relatado, sem contar como diferença.
 * Só funções puras: quem chama lê os arquivos e roda o gerador.
 */

const RE_TAG = /<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[\w:.-]+\s*=\s*"[^"]*")*)\s*(\/?)>|<\?[\s\S]*?\?>|<!--[\s\S]*?-->/g;
const RE_ATRIBUTO = /([\w:.-]+)\s*=\s*"([^"]*)"/g;

/** Árvore de um XMI (.process): { tag, attrs: Map, filhos: No[], pai }. Texto entre tags é ignorado (o XMI não tem). */
export function lerXmi(texto) {
  const raiz = { tag: '#raiz', attrs: new Map(), filhos: [], pai: null };
  let atual = raiz;
  for (const m of String(texto).matchAll(RE_TAG)) {
    if (!m[2]) continue; // declaração ou comentário
    if (m[1]) {
      if (atual.tag !== m[2]) throw new Error(`XMI mal formado: </${m[2]}> fecha <${atual.tag}>`);
      atual = atual.pai;
      continue;
    }
    const no = { tag: m[2], attrs: new Map([...m[3].matchAll(RE_ATRIBUTO)].map((a) => [a[1], a[2]])), filhos: [], pai: atual };
    atual.filhos.push(no);
    if (!m[4]) atual = no;
  }
  if (atual !== raiz) throw new Error(`XMI mal formado: <${atual.tag}> sem fechamento`);
  const xmi = raiz.filhos.find((n) => n.tag === 'xmi:XMI');
  if (!xmi) throw new Error('XMI sem <xmi:XMI>');
  return xmi;
}

const ordenar = (attrs) => [...attrs].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
const canonSimples = (no) => `<${no.tag}${ordenar(no.attrs).map(([k, v]) => ` ${k}="${v}"`).join('')}>${no.filhos.map(canonSimples).join('')}</${no.tag}>`;

/** Negócio: elementos fora do pi:Diagram, por id. */
function negocio(xmi) {
  const m = new Map();
  for (const no of xmi.filhos) {
    if (no.tag === 'pi:Diagram') continue;
    m.set(no.attrs.get('id') ?? `#sem-id:${m.size}`, no);
  }
  return m;
}

/** Elemento de negócio que um nó do desenho representa (`<link businessObjects="id"/>`). */
const negocioDe = (no) => {
  const l = no.filhos.find((f) => f.tag === 'link');
  return l ? l.attrs.get('businessObjects') ?? null : null;
};

/** Resolve `/0/@children.2/@anchors.1` a partir do pi:Diagram: devolve o nó, ou null. */
function seguir(diagrama, caminho) {
  const partes = caminho.split('/').slice(2); // '', '0', '@children.2', ...
  let no = diagrama;
  for (const p of partes) {
    const m = /^@([\w]+)(?:\.(\d+))?$/.exec(p);
    if (!m || !no) return null;
    no = no.filhos.filter((f) => f.tag === m[1])[Number(m[2] ?? 0)] ?? null;
  }
  return no;
}

/**
 * Forma canônica de um nó do desenho com as referências resolvidas: dentro de uma forma ou ligação ligada a um
 * elemento de negócio, a referência vira `@<id do elemento>/<caminho a partir dele>`; fora (estilos, cores, fontes),
 * vira o conteúdo canônico do nó apontado.
 */
function criarCanonDesenho(diagrama) {
  const memo = new Map();
  const ref = (valor) => {
    if (!/^\/0(\/@\w+(\.\d+)?)*$/.test(valor)) return valor;
    const alvo = seguir(diagrama, valor);
    if (!alvo) return `?${valor}`;
    const caminho = [];
    for (let n = alvo; n && n !== diagrama; n = n.pai) {
      const id = negocioDe(n);
      if (id !== null) return `@${id}${caminho.length ? `/${caminho.reverse().join('/')}` : ''}`;
      const irmaos = n.pai.filhos.filter((f) => f.tag === n.tag);
      caminho.push(`${n.tag}.${irmaos.indexOf(n)}`);
    }
    return canon(alvo);
  };
  const canon = (no) => {
    if (memo.has(no)) return memo.get(no);
    memo.set(no, '#ciclo');
    const attrs = ordenar(no.attrs).map(([k, v]) => ` ${k}="${v.split(' ').map(ref).join(' ')}"`).join('');
    const s = `<${no.tag}${attrs}>${no.filhos.map(canon).join('')}</${no.tag}>`;
    memo.set(no, s);
    return s;
  };
  return canon;
}

/** Desenho: forma ou ligação por elemento de negócio (com contador para repetidos), na forma canônica. */
function desenho(xmi) {
  const diagrama = xmi.filhos.find((n) => n.tag === 'pi:Diagram');
  const m = new Map();
  if (!diagrama) return m;
  const canon = criarCanonDesenho(diagrama);
  const visitar = (no) => {
    for (const f of no.filhos) {
      if (f.tag !== 'children' && f.tag !== 'connections') continue;
      const id = negocioDe(f);
      if (id !== null) {
        let chave = `${f.tag === 'connections' ? 'ligação' : 'forma'} ${id}`;
        for (let k = 2; m.has(chave); k++) chave = `${chave.replace(/ #\d+$/, '')} #${k}`;
        m.set(chave, canon(f));
      }
      visitar(f);
    }
  };
  visitar(diagrama);
  // atributos do próprio diagrama, com pictogramLinks como conjunto (a ordem segue a dos containers)
  const attrs = new Map(diagrama.attrs);
  if (attrs.has('pictogramLinks')) {
    attrs.set(
      'pictogramLinks',
      attrs
        .get('pictogramLinks')
        .split(' ')
        .map((r) => {
          const alvo = seguir(diagrama, r.replace(/\/@link$/, ''));
          return alvo ? `@${negocioDe(alvo) ?? '?'}` : `?${r}`;
        })
        .sort()
        .join(' ')
    );
  }
  m.set('diagrama', ordenar(attrs).map(([k, v]) => `${k}="${v}"`).join(' '));
  return m;
}

function diferencasMapa(a, b, rotulo, max = 20) {
  const saida = [];
  const p = rotulo ? `${rotulo} ` : '';
  for (const [k, va] of a) {
    if (!b.has(k)) saida.push(`${p}${k}: só no Studio`);
    else if (b.get(k) !== va) saida.push(`${p}${k}: difere`);
  }
  for (const k of b.keys()) if (!a.has(k)) saida.push(`${p}${k}: só no TS`);
  return saida.length > max ? [...saida.slice(0, max), `… e mais ${saida.length - max}`] : saida;
}

/** Atributos que diferem entre dois elementos de negócio (nomes, sem valores). */
function atributosDiferentes(a, b) {
  const nomes = new Set([...a.attrs.keys(), ...b.attrs.keys()]);
  return [...nomes].filter((k) => a.attrs.get(k) !== b.attrs.get(k)).sort();
}

/** Itens 1, 2 e 5 entre dois textos de .process: { bytesIguais, modelo: string[], desenho: string[] }. */
export function compararProcess(studio, ts) {
  if (studio === ts) return { bytesIguais: true, modelo: [], desenho: [] };
  let xa;
  let xb;
  try {
    xa = lerXmi(studio);
    xb = lerXmi(ts);
  } catch (e) {
    return { bytesIguais: false, modelo: [`não foi possível ler o .process: ${e.message}`], desenho: [] };
  }
  const na = negocio(xa);
  const nb = negocio(xb);
  const modelo = [];
  for (const [id, no] of na) {
    if (!nb.has(id)) modelo.push(`${no.tag} ${id}: só no Studio`);
    else if (canonSimples(no) !== canonSimples(nb.get(id))) {
      const outro = nb.get(id);
      const attrs = atributosDiferentes(no, outro);
      modelo.push(`${no.tag} ${id}: ${no.tag !== outro.tag ? `tipo ${outro.tag} no TS` : attrs.length ? `atributos ${attrs.join(', ')}` : 'filhos'}`);
    }
  }
  for (const [id, no] of nb) if (!na.has(id)) modelo.push(`${no.tag} ${id}: só no TS`);
  return {
    bytesIguais: false,
    modelo: modelo.length > 20 ? [...modelo.slice(0, 20), `… e mais ${modelo.length - 20}`] : modelo,
    desenho: diferencasMapa(desenho(xa), desenho(xb), ''),
  };
}

/** Arquivos ({nome, conteudo}) por nome: o que falta de um lado ou difere. */
export function compararArquivos(studio, ts, rotulo) {
  const a = new Map(studio.map((f) => [f.nome, f.conteudo]));
  const b = new Map(ts.map((f) => [f.nome, f.conteudo]));
  return diferencasMapa(a, b, rotulo);
}

/**
 * Põe as raias, pools e grupos de negócio do nível de cima do .process do Studio na ordem do TS. O gerador numera as
 * raias pela posição; a posição no Studio é a de um HashMap, então só o conjunto é comparável (igual ao portão de
 * desenho do fork).
 */
export function raiasNaOrdemDe(studio, ts) {
  const raia = /^ {2}<bpmn2:Bpmn(?:Pool|SwimLane|Group) id="([^"]*)"/;
  const ordem = ts.split('\n').map((l) => (raia.exec(l) ?? [])[1]).filter(Boolean);
  const linhas = studio.split('\n');
  const posicoes = linhas.map((l, i) => (raia.test(l) ? i : -1)).filter((i) => i >= 0);
  const pos = (l) => {
    const i = ordem.indexOf(raia.exec(l)[1]);
    return i < 0 ? Number.MAX_SAFE_INTEGER : i;
  };
  const ordenadas = posicoes.map((i) => linhas[i]).sort((x, y) => pos(x) - pos(y));
  posicoes.forEach((i, k) => {
    linhas[i] = ordenadas[k];
  });
  return linhas.join('\n');
}

// formId ausente (undefined, null ou vazio) conta como um só valor; o resto compara como número
const formIdNormal = (v) => (v === undefined || v === null || String(v).trim() === '' ? null : Number(v));

/**
 * Junta os itens: { igual, bytesIguais, diferencas: [{categoria, detalhe}] }. `ecm30` = { studio, ts } com os ECM30
 * regenerados pelo gerador TS (ou { erro }).
 */
export function compararImportacoes({ studio, ts, ecm30 }) {
  const diferencas = [];
  const p = compararProcess(studio.process, ts.process);
  for (const d of p.modelo) diferencas.push({ categoria: 'modelo', detalhe: d });
  for (const d of p.desenho) diferencas.push({ categoria: 'desenho', detalhe: d });
  for (const d of compararArquivos(studio.scripts, ts.scripts, 'script')) diferencas.push({ categoria: 'scripts', detalhe: d });
  for (const d of compararArquivos(studio.literais, ts.literais, 'literal')) diferencas.push({ categoria: 'literais', detalhe: d });
  if (formIdNormal(studio.formId) !== formIdNormal(ts.formId)) diferencas.push({ categoria: 'formId', detalhe: `formId ${studio.formId} no Studio, ${ts.formId} no TS` });
  if (ecm30) {
    if (ecm30.erro) diferencas.push({ categoria: 'ecm30', detalhe: ecm30.erro });
    else if (ecm30.studio !== ecm30.ts) diferencas.push({ categoria: 'ecm30', detalhe: 'o gerador TS regenera ECM30 diferentes a partir dos dois .process' });
  }
  return { igual: diferencas.length === 0, bytesIguais: p.bytesIguais, diferencas };
}

/** Categorias distintas, na ordem em que aparecem (para o registro e o aviso). */
export const categoriasDe = (diferencas) => [...new Set(diferencas.map((d) => d.categoria))];
