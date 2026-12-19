// Code in English: names and comments, in JavaScript and Python. What sits between quotes is content (the words a
// search looks for, the text a person reads) and may be in any language, so strings are never read.
//
// It is a word list, not a language model: a name is flagged when one of its words is a common Spanish word that is not
// also an English word, or carries an accented letter; a comment when it has two Spanish function words, or one and an
// accent. Spanish is the only list for now. A word you mean (a brand, a field from an outside API) goes in
// `english.allow`.

// Common Spanish words that are not English words. Words that are also English (error, decision, persona, canal, cargo, valor,
// patron, con, red, once…) are left out on purpose: a false alarm teaches people to ignore the gate.
const WORDS = `
nombre nombres cosa cosas choque choques resto frase frases fuente fuentes texto textos regla reglas
iniciativa iniciativas escritura guia guias metrica metricas cliente clientes fecha fechas campo campos
lista listas limpiar leer buscar contar propio propios propia nodo nodos saltos enlace enlaces tarjeta tarjetas
caducada caducadas caducidad ficha fichas cuerpo titulo titulos termino terminos palabra palabras tabla tablas fila
filas dato datos vetada vetadas origen destino pistas problema problemas debiles vecinos vecinas cruce
grafo contrato corrida umbral rojo verde ambar nota notas tarea tareas usuario usuarios cuenta cuentas mensaje
mensajes pregunta preguntas respuesta respuestas resumen busqueda resultado resultados tipo tipos
estado estados fuera dentro ahora luego antes despues siempre nunca nuevo nueva nuevos nuevas viejo vieja primero
primera ultimo ultima siguiente anterior largo larga corto corta vacio vacia lleno guardar borrar crear actualizar
comprobar revisar evaluar recopilar normalizar ordenar contar sumar mostrar enviar recibir abrir cerrar cargar
descargar subir bajar pasar fallar falla fallo fallos aviso avisos motivo motivos hallazgo hallazgos
seleccion etiqueta etiquetas hablante raiz cifra cifras escena escenas escala relativo pendiente
convencion criterio criterios evidencia estrategia segmento hipotesis objetivo objetivos prototipo riesgo riesgos
lanzamiento caso casos limite limites celda celdas enlace hilo hilos plantilla borrador entrevista seccion secciones
contenido propiedades guion limpia limpio voz huerfanas huerfana cierre ritmo abstracto ortografia
quien donde cuando cuanto como porque aunque tambien todavia mientras desde hasta hacia sobre entre segun
fichero ficheros carpeta carpetas ruta rutas linea lineas trozo trozos parte partes cambio cambios
mediana desfase desfases expuestas guardada humano aristas conflictos dias vencido declarados mencionados marca
unicas vistos grupo grupos camino salto contradichas falta faltan sueltos sigue igual unidad unidades
palabra modo duros blandos rachas raras previa nivel efecto consecuencia avance aprendizajes pantallas justificacion
enfoque desalineada vacio itera tiene pasa decir cuerpo
`.trim().split(/\s+/);
export const SPANISH = new Set(WORDS);

// Function words that give a Spanish sentence away and are not English words.
const STOP = new Set(['que', 'los', 'las', 'para', 'una', 'del', 'por', 'pero', 'como', 'cuando', 'esto', 'esta', 'este',
  'porque', 'tambien', 'solo', 'hay', 'muy', 'sus', 'donde', 'aunque', 'ningun', 'ninguna', 'nada', 'todo', 'todos',
  'cada', 'segun', 'entre', 'hasta', 'desde', 'sin', 'con', 'el', 'lo', 'se', 'es', 'y', 'o']);
// Of those, the ones that are also English or too short to count alone.
const WEAK = new Set(['sin', 'con', 'el', 'lo', 'se', 'es', 'y', 'o', 'solo', 'nada', 'todo']);

// English function words: a comment with more of these than Spanish ones is English that quotes Spanish.
const ENGLISH = new Set(['the', 'of', 'and', 'to', 'in', 'is', 'it', 'its', 'that', 'for', 'as', 'with', 'this', 'are',
  'be', 'by', 'on', 'not', 'from', 'an', 'a', 'has', 'have', 'so', 'when', 'what', 'which', 'only', 'if', 'than', 'then']);

const ACCENT = /[áéíóúñü]/i;
const fold = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// fooBar, foo_bar, FOO_BAR, fooBAR2 → words in lower case.
export const wordsOf = (name) => name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
  .split(/[^A-Za-zÀ-ÿ]+/).filter(Boolean).map((w) => w.toLowerCase());

export function spanishWordsInName(name, allow = new Set()) {
  if (allow.has(name)) return [];
  return wordsOf(name).filter((w) => !allow.has(w) && (ACCENT.test(w) || SPANISH.has(fold(w))));
}

export function isSpanishComment(raw) {
  // `code` and "quotes" inside a comment are examples of content, not the comment's own language.
  const text = raw.replace(/`[^`]*`|"[^"\n]*"/g, ' ');
  const words = text.toLowerCase().split(/[^a-záéíóúñü]+/).filter(Boolean);
  const strong = new Set(words.map(fold).filter((w) => STOP.has(w) && !WEAK.has(w)));
  const weak = words.map(fold).filter((w) => WEAK.has(w)).length;
  const english = words.filter((w) => ENGLISH.has(w)).length;
  if (english >= strong.size + weak) return false;
  return strong.size >= 2 || (strong.size >= 1 && (ACCENT.test(text) || weak >= 2));
}

const KEYWORDS = new Set(`break case catch class const continue debugger default delete do else export extends finally for
function if import in instanceof let new return super switch this throw try typeof var void while with yield async await
of static get set null true false undefined and as assert def del elif except from global is lambda nonlocal not or pass
raise None True False self cls print`.split(/\s+/));

// Line number of a position, from the positions of the newlines.
function lineCounter(source) {
  const breaks = [];
  for (let k = source.indexOf('\n'); k >= 0; k = source.indexOf('\n', k + 1)) breaks.push(k);
  return (pos) => {
    let lo = 0;
    let hi = breaks.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (breaks[mid] < pos) lo = mid + 1; else hi = mid; }
    return lo + 1;
  };
}

// Where a quoted string that starts at i ends, past its closing quote. In a template, ${…} is skipped whole.
function stringEnd(source, i, python) {
  const triple = python && /^("""|\'\'\')/.test(source.slice(i, i + 3));
  const quote = triple ? source.slice(i, i + 3) : source[i];
  let j = i + quote.length;
  while (j < source.length && !source.startsWith(quote, j)) {
    if (source[j] === '\\') j += 2;
    else if (quote === '`' && source.startsWith('${', j)) j = braceEnd(source, j + 2);
    else j += 1;
  }
  return j + quote.length;
}

function braceEnd(source, j) {
  let depth = 1;
  for (; j < source.length && depth; j += 1) {
    if (source[j] === '{') depth += 1;
    else if (source[j] === '}') depth -= 1;
  }
  return j;
}

// Where a JavaScript regular expression literal that starts at i ends, flags included.
function regexEnd(source, i) {
  let j = i + 1;
  let inClass = false;
  while (j < source.length && source[j] !== '\n' && (source[j] !== '/' || inClass)) {
    if (source[j] === '\\') j += 1;
    else if (source[j] === '[' || source[j] === ']') inClass = source[j] === '[';
    j += 1;
  }
  j += 1;
  while (/[a-z]/.test(source[j] ?? '')) j += 1;
  return j;
}

// A slash starts a regular expression where a value is expected: after an operator, an opening bracket or a keyword.
const VALUE_EXPECTED = /^(?:[(,=:[!&|?{};+\-*%<>~^]?|return|typeof|case|in|of)$/;
const NAME_START = /[A-Za-z_$À-ÿ]/;
const NAME_REST = /[\w$À-ÿ]/;

// Is the docstring at i the first thing on its line (a Python docstring is a comment in all but name).
const startsLine = (source, i) => /^\s*$/.test(source.slice(source.lastIndexOf('\n', i - 1) + 1, i));

function lineComment(source, i, python) {
  if (!(python ? source[i] === '#' : source.startsWith('//', i))) return null;
  const end = source.indexOf('\n', i);
  const stop = end < 0 ? source.length : end;
  return { end: stop, comment: source.slice(i, stop) };
}

function blockComment(source, i, python) {
  if (python || !source.startsWith('/*', i)) return null;
  const end = source.indexOf('*/', i + 2);
  const stop = end < 0 ? source.length : end + 2;
  return { end: stop, comment: source.slice(i, stop) };
}

function regexLiteral(source, i, python, last) {
  return !python && source[i] === '/' && VALUE_EXPECTED.test(last) ? { end: regexEnd(source, i), last: 'regex' } : null;
}

function quoted(source, i, python) {
  const c = source[i];
  if (!(c === '"' || c === "'" || (!python && c === '`'))) return null;
  const end = stringEnd(source, i, python);
  const text = source.slice(i, end);
  const doc = python && /^("""|\'\'\')/.test(text) && startsLine(source, i);
  return { end, comment: doc ? text.slice(3, -3) : undefined, last: 'string' };
}

function identifier(source, i) {
  if (!NAME_START.test(source[i])) return null;
  let end = i + 1;
  while (end < source.length && NAME_REST.test(source[end])) end += 1;
  const word = source.slice(i, end);
  return { end, name: KEYWORDS.has(word) ? undefined : word, last: word };
}

const READERS = [lineComment, blockComment, regexLiteral, quoted, identifier];

// One token at i: { end, name?, comment?, last }. `last` is what a following slash is judged by.
function token(source, i, python, last) {
  for (const read of READERS) {
    const t = read(source, i, python, last);
    if (t) return { last, ...t };
  }
  return { end: i + 1, last: /\s/.test(source[i]) ? last : source[i] };
}

// Splits source into names and comments, skipping strings. A name used only inside a template's ${…} is not read: it is
// a reference, and the name is checked where it is defined.
export function scan(source, python) {
  const lineOf = lineCounter(source);
  const names = [];
  const comments = [];
  let last = '';
  for (let i = 0; i < source.length;) {
    const t = /** @type {any} */ (token(source, i, python, last));
    if (t.name) names.push({ line: lineOf(i), name: t.name });
    if (t.comment !== undefined) comments.push({ line: lineOf(i), text: t.comment });
    last = t.last;
    i = Math.max(t.end, i + 1);
  }
  return { names, comments };
}

// Findings for one file: { line, kind: 'name' | 'comment', what, words }. Each name is reported once, where it first appears.
export function findings(source, { python = false, allow = [] } = {}) {
  const allowed = new Set(allow.map((a) => a.toLowerCase()).concat(allow));
  const { names, comments } = scan(source, python);
  const out = [];
  const seen = new Set();
  for (const { line, name } of names) {
    if (seen.has(name)) continue;
    seen.add(name);
    const words = spanishWordsInName(name, allowed);
    if (words.length) out.push({ line, kind: 'name', what: name, words });
  }
  for (const { line, text } of comments) {
    if (isSpanishComment(text)) out.push({ line, kind: 'comment', what: text.replace(/\s+/g, ' ').trim().slice(0, 80), words: [] });
  }
  return out.sort((a, b) => a.line - b.line);
}
