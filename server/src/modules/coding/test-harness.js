/**
 * Lets candidates write only a function (LeetCode style) in JavaScript, TypeScript, Python, Java or C++.
 * The test input is parsed here, sent to the program as a JSON array of arguments, and the returned
 * value is printed after RESULT_MARKER so it can be told apart from the candidate's own prints.
 * Code that reads the input itself (or has its own main) is run unchanged.
 */
const RESULT_MARKER = '__INTERVAI_RESULT__';

const LANG = { 50: 'c', 54: 'cpp', 62: 'java', 63: 'js', 71: 'py', 74: 'ts', 92: 'py', 93: 'js', 102: 'js', 103: 'c' };

const stripComments = (source, lang) =>
  lang === 'py'
    ? source.replace(/(^|\s)#.*$/gm, '$1')
    : source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:"'])\/\/.*$/gm, '$1');

// ---------- Test input -> argument list ----------

const splitTopLevel = (text, separator) => {
  const parts = [];
  let depth = 0;
  let quote = '';
  let current = '';
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      current += ch;
      if (ch === quote && text[i - 1] !== '\\') quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if ('[{('.includes(ch)) depth += 1;
    else if (']})'.includes(ch)) depth = Math.max(0, depth - 1);
    if (ch === separator && depth === 0) {
      parts.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  parts.push(current.trim());
  return parts.filter((part) => part !== '');
};

const NUMBER = '-?\\d+(?:\\.\\d+)?';
const NUMBER_LIST = new RegExp(`^${NUMBER}(?:\\s+${NUMBER})+$`);
const COMMA_NUMBERS = new RegExp(`^${NUMBER}(?:\\s*,\\s*${NUMBER})+$`);

const parseValue = (token) => {
  const value = token.replace(/^[A-Za-z_]\w*\s*=\s*(?!=)/, '').trim();
  try {
    return JSON.parse(value);
  } catch (_) { /* not plain JSON */ }
  if (NUMBER_LIST.test(value)) return value.split(/\s+/).map(Number);
  if (/^'.*'$/s.test(value)) return value.slice(1, -1);
  if (/^[[{]/.test(value)) {
    try {
      return JSON.parse(value.replace(/'/g, '"').replace(/\bTrue\b/g, 'true').replace(/\bFalse\b/g, 'false').replace(/\bNone\b/g, 'null'));
    } catch (_) { /* keep as text */ }
  }
  if (value === 'True') return true;
  if (value === 'False') return false;
  return value;
};

const parseTestInput = (raw) => {
  const text = String(raw ?? '').replace(/\r/g, '').trim();
  if (!text) return [];
  const lines = splitTopLevel(text, '\n');
  return lines.flatMap((line) => {
    if (lines.length > 1 && COMMA_NUMBERS.test(line)) return [line.split(',').map(Number)];
    return splitTopLevel(line, ',').map(parseValue);
  });
};

// ---------- Choosing the function to call ----------

const NOT_FUNCTIONS = new Set(['if', 'for', 'while', 'switch', 'catch', 'synchronized', 'main', 'return', 'sizeof', 'constructor', '__init__']);
const NOT_TYPES = new Set(['new', 'return', 'else', 'throw', 'case', 'goto']);

const pickFunction = (names, code, question) => {
  const unique = [...new Set(names)].filter((name) => !NOT_FUNCTIONS.has(name));
  if (unique.length <= 1) return unique[0] || null;
  const starterName = String(question?.starterCode || '').match(/function\s+([A-Za-z_$][\w$]*)/)?.[1];
  const preferred = [starterName, 'solve', 'solution', 'twoSum', 'two_sum'].find((name) => name && unique.includes(name));
  if (preferred) return preferred;
  // A helper is used by another function; the answer itself is not
  const uses = (name) => code.split(new RegExp(`(?<![\\w$])${name.replace(/\$/g, '\\$')}(?![\\w$])`)).length - 1;
  return unique.find((name) => uses(name) === 1) || unique[0];
};

const typedFunctionNames = (code, className) =>
  [...code.matchAll(/([A-Za-z_][\w:]*(?:\s*<[^;(){}]*>)?[\s*&[\]]+)([A-Za-z_]\w*)\s*\(([^()]*)\)\s*(?:const\s*)?(?:noexcept\s*)?(?:throws[\w\s,.]+)?\{/g)]
    .filter((m) => !NOT_TYPES.has(m[1].trim()) && m[2] !== className)
    .map((m) => ({ name: m[2], params: m[3] }));

// ---------- Harnesses ----------

const jsHarness = (call, isTs) => {
  const any = isTs ? ': any' : '';
  return `
;(function () {
  var raw${any} = require('fs').readFileSync(0, 'utf8').trim();
  if (!raw) return;
  var args${any} = JSON.parse(raw);
  var target${any} = ${call};
  var n = target.fn.length;
  if (args.length === n + 1 && Array.isArray(args[1]) && args[1].length === args[0]) args = args.slice(1);
  else if (args.length === 1 && n > 1 && Array.isArray(args[0]) && args[0].length === n) args = args[0];
  var result${any} = target.fn.apply(target.self, args);
  if (result === undefined) result = args[0] !== null && typeof args[0] === 'object' ? args[0] : null;
  console.log('\\n${RESULT_MARKER}' + (typeof result === 'string' ? result : JSON.stringify(result)));
})();
`;
};

const pyHarness = (call) => `

def __intervai_run():
    import sys, json, inspect
    raw = sys.stdin.read().strip()
    if not raw:
        return
    args = json.loads(raw)
    fn = ${call}
    try:
        n = len([p for p in inspect.signature(fn).parameters.values() if p.default is p.empty])
    except (TypeError, ValueError):
        n = len(args)
    if len(args) == n + 1 and isinstance(args[1], list) and len(args[1]) == args[0]:
        args = args[1:]
    elif len(args) == 1 and n > 1 and isinstance(args[0], list) and len(args[0]) == n:
        args = args[0]
    result = fn(*args)
    if result is None and args and isinstance(args[0], (list, dict)):
        result = args[0]
    print("\\n${RESULT_MARKER}" + (result if isinstance(result, str) else json.dumps(result, default=list)))

__intervai_run()
`;

const JAVA_HARNESS = `
class IntervaiHarness {
  static String s; static int p;
  static void ws() { while (p < s.length() && Character.isWhitespace(s.charAt(p))) p++; }
  static Object val() {
    ws(); char c = s.charAt(p);
    if (c == '[') {
      p++; java.util.List<Object> list = new java.util.ArrayList<>(); ws();
      if (s.charAt(p) == ']') { p++; return list; }
      while (true) { list.add(val()); ws(); if (s.charAt(p++) == ']') return list; }
    }
    if (c == '"') {
      p++; StringBuilder b = new StringBuilder();
      while (s.charAt(p) != '"') {
        char d = s.charAt(p++);
        if (d == '\\\\') {
          d = s.charAt(p++);
          if (d == 'n') d = '\\n'; else if (d == 't') d = '\\t'; else if (d == 'r') d = '\\r';
          else if (d == 'u') { d = (char) Integer.parseInt(s.substring(p, p + 4), 16); p += 4; }
        }
        b.append(d);
      }
      p++; return b.toString();
    }
    int start = p;
    while (p < s.length() && ",]} \\n".indexOf(s.charAt(p)) < 0) p++;
    String t = s.substring(start, p);
    if (t.equals("true")) return true;
    if (t.equals("false")) return false;
    if (t.equals("null")) return null;
    return new java.math.BigDecimal(t);
  }
  static java.util.List<?> items(Object o) {
    if (o instanceof java.util.List) return (java.util.List<?>) o;
    return java.util.Collections.singletonList(o);
  }
  static Object conv(Object o, java.lang.reflect.Type t) {
    if (t instanceof java.lang.reflect.ParameterizedType) {
      java.lang.reflect.ParameterizedType pt = (java.lang.reflect.ParameterizedType) t;
      Class<?> raw = (Class<?>) pt.getRawType();
      java.util.Collection<Object> out = java.util.Set.class.isAssignableFrom(raw) ? new java.util.LinkedHashSet<>() : new java.util.ArrayList<>();
      if (raw.isInstance(out)) { for (Object x : items(o)) out.add(conv(x, pt.getActualTypeArguments()[0])); return out; }
    }
    if (t instanceof Class) {
      Class<?> c = (Class<?>) t;
      if (c.isArray()) {
        Class<?> k = c.getComponentType();
        if (k == char.class && o instanceof String) return ((String) o).toCharArray();
        java.util.List<?> l = items(o);
        Object arr = java.lang.reflect.Array.newInstance(k, l.size());
        for (int i = 0; i < l.size(); i++) java.lang.reflect.Array.set(arr, i, conv(l.get(i), k));
        return arr;
      }
      if (c == String.class) return o == null ? null : str(o, false);
      if (c == Object.class || o == null) return o;
      if (c == char.class || c == Character.class) return String.valueOf(o).charAt(0);
      if (c == boolean.class || c == Boolean.class) return Boolean.valueOf(String.valueOf(o));
      if (o instanceof java.math.BigDecimal) {
        java.math.BigDecimal n = (java.math.BigDecimal) o;
        if (c == int.class || c == Integer.class) return n.intValue();
        if (c == long.class || c == Long.class) return n.longValue();
        if (c == double.class || c == Double.class) return n.doubleValue();
        if (c == float.class || c == Float.class) return n.floatValue();
      }
    }
    throw new IllegalArgumentException("The test input does not match the parameter type " + t.getTypeName());
  }
  static String str(Object o, boolean nested) {
    if (o == null) return "null";
    if (o instanceof String || o instanceof Character) return nested ? "\\"" + o + "\\"" : String.valueOf(o);
    if (o instanceof java.math.BigDecimal) return ((java.math.BigDecimal) o).toPlainString();
    StringBuilder b = new StringBuilder("[");
    if (o.getClass().isArray()) {
      for (int i = 0; i < java.lang.reflect.Array.getLength(o); i++) b.append(i > 0 ? "," : "").append(str(java.lang.reflect.Array.get(o, i), true));
      return b.append("]").toString();
    }
    if (o instanceof Iterable) {
      for (Object x : (Iterable<?>) o) b.append(b.length() > 1 ? "," : "").append(str(x, true));
      return b.append("]").toString();
    }
    return String.valueOf(o);
  }
  static void run(Object obj, String name) throws Throwable {
    s = new String(System.in.readAllBytes(), "UTF-8").trim();
    if (s.isEmpty()) return;
    java.util.List<?> args = (java.util.List<?>) val();
    java.lang.reflect.Method m = null;
    for (java.lang.reflect.Method c : obj.getClass().getDeclaredMethods())
      if (c.getName().equals(name) && !c.isSynthetic() && (m == null || c.getParameterCount() == args.size())) m = c;
    m.setAccessible(true);
    java.lang.reflect.Type[] t = m.getGenericParameterTypes();
    int n = t.length;
    if (args.size() == n + 1 && args.get(1) instanceof java.util.List && String.valueOf(args.get(0)).equals(String.valueOf(((java.util.List<?>) args.get(1)).size()))) args = args.subList(1, n + 1);
    else if (args.size() == 1 && n > 1 && args.get(0) instanceof java.util.List && ((java.util.List<?>) args.get(0)).size() == n) args = (java.util.List<?>) args.get(0);
    if (args.size() != n) throw new IllegalArgumentException("This question gives " + args.size() + " input(s), but " + name + " takes " + n + ".");
    Object[] v = new Object[n];
    for (int i = 0; i < n; i++) v[i] = conv(args.get(i), t[i]);
    Object r;
    try { r = m.invoke(obj, v); } catch (java.lang.reflect.InvocationTargetException e) { throw e.getCause(); }
    if (m.getReturnType() == void.class) r = n > 0 ? v[0] : null;
    System.out.println("\\n${RESULT_MARKER}" + str(r, false));
  }
}
`;

const cppHarness = (target, instance) => `
namespace intervai_h {
struct J { int kind = 0; std::string text; std::vector<J> items; };
inline void ws(const std::string& s, size_t& p) { while (p < s.size() && isspace((unsigned char)s[p])) p++; }
inline J parse(const std::string& s, size_t& p) {
  J j; ws(s, p);
  if (s[p] == '[') {
    j.kind = 2; p++; ws(s, p);
    if (s[p] == ']') { p++; return j; }
    while (p < s.size()) { j.items.push_back(parse(s, p)); ws(s, p); if (s[p++] == ']') break; }
    return j;
  }
  if (s[p] == '"') {
    j.kind = 1; p++;
    while (p < s.size() && s[p] != '"') {
      char c = s[p++];
      if (c == '\\\\') { c = s[p++]; if (c == 'n') c = '\\n'; else if (c == 't') c = '\\t'; }
      j.text += c;
    }
    p++; return j;
  }
  while (p < s.size() && s[p] != ',' && s[p] != ']' && !isspace((unsigned char)s[p])) j.text += s[p++];
  return j;
}
inline void conv(const J& j, bool& v) { v = j.text == "true" || j.text == "1"; }
inline void conv(const J& j, char& v) { v = j.text.empty() ? '\\0' : j.text[0]; }
inline void conv(const J& j, std::string& v) { v = j.text; }
template <class T> typename std::enable_if<std::is_floating_point<T>::value>::type conv(const J& j, T& v) { v = (T)std::stold(j.text); }
template <class T> typename std::enable_if<std::is_integral<T>::value>::type conv(const J& j, T& v) { v = (T)std::stoll(j.text); }
template <class T> void conv(const J& j, std::vector<T>& v) {
  if (j.kind == 1) { for (char c : j.text) { J one; one.text = std::string(1, c); T x; conv(one, x); v.push_back(x); } return; }
  if (j.kind == 0) { T x{}; conv(j, x); v.push_back(x); return; }
  for (const J& i : j.items) { T x{}; conv(i, x); v.push_back(x); }
}
inline std::string str(bool v, bool) { return v ? "true" : "false"; }
inline std::string str(char v, bool q) { return q ? std::string("\\"") + v + "\\"" : std::string(1, v); }
inline std::string str(const std::string& v, bool q) { return q ? "\\"" + v + "\\"" : v; }
template <class T> typename std::enable_if<std::is_arithmetic<T>::value, std::string>::type str(T v, bool) { std::ostringstream o; o << std::setprecision(12) << v; return o.str(); }
template <class T> std::string str(const std::vector<T>& v, bool) {
  std::string o = "["; bool first = true;
  for (T x : v) { if (!first) o += ","; first = false; o += str(x, true); }
  return o + "]";
}
template <class T> using D = typename std::remove_cv<typename std::remove_reference<T>::type>::type;
template <class R> struct Call {
  template <class F, class T, size_t... I> static std::string go(F f, T& v, std::index_sequence<I...>) { return str(f(std::get<I>(v)...), false); }
};
template <> struct Call<void> {
  template <class F, class T, size_t... I> static std::string go(F f, T& v, std::index_sequence<I...>) { f(std::get<I>(v)...); return str(std::get<0>(v), false); }
};
template <class T, size_t... I> void fill(std::vector<J>& a, T& v, std::index_sequence<I...>) { int x[] = {0, (conv(a[I], std::get<I>(v)), 0)...}; (void)x; }
template <class R, class... A, class F> int exec(F f) {
  std::string s((std::istreambuf_iterator<char>(std::cin)), std::istreambuf_iterator<char>());
  size_t p = 0; ws(s, p); if (p >= s.size()) return 0;
  std::vector<J> a = parse(s, p).items; const size_t n = sizeof...(A);
  if (a.size() == n + 1 && a[1].kind == 2 && a[0].text == std::to_string(a[1].items.size())) a.erase(a.begin());
  else if (a.size() == 1 && n > 1 && a[0].items.size() == n) { std::vector<J> t = a[0].items; a = t; }
  if (a.size() != n) { std::cerr << "This question gives " << a.size() << " input(s), but your function takes " << n << "."; return 1; }
  std::tuple<D<A>...> v; fill(a, v, std::make_index_sequence<n>{});
  std::string r = Call<R>::go(f, v, std::make_index_sequence<n>{});
  std::cout << "\\n${RESULT_MARKER}" << r << std::endl; return 0;
}
template <class R, class... A> int run(R (*f)(A...)) { return exec<R, A...>(f); }
template <class C, class R, class... A> int run(R (C::*f)(A...)) { C c; return exec<R, A...>([&](D<A>&... x) -> R { return (c.*f)(x...); }); }
template <class C, class R, class... A> int run(R (C::*f)(A...) const) { C c; return exec<R, A...>([&](D<A>&... x) -> R { return (c.*f)(x...); }); }
}
int main() { return intervai_h::run(&${instance}${target}); }
`;

// ---------- Public API ----------

const unchanged = (sourceCode) => ({ sourceCode, wrapped: false });

const buildJs = (sourceCode, code, question, isTs) => {
  if (/readFileSync\s*\(|process\.stdin|\breadline\b|Deno\.|Bun\./.test(code)) return unchanged(sourceCode);
  const prefix = isTs && !/declare\s+(?:var|const|let|function)\s+require/.test(code) ? 'declare const require: any; ' : '';
  if (/\bclass\s+Solution\b/.test(code)) {
    const body = code.slice(code.search(/\bclass\s+Solution\b/));
    const name = pickFunction([...body.matchAll(/^\s*(?:public\s+)?(?:async\s+)?([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*(?::[^{]+)?\{/gm)].map((m) => m[1]), body, question);
    if (name) return { sourceCode: `${prefix}${sourceCode}\n${jsHarness(`(function (o${isTs ? ': any' : ''}) { return { fn: o.${name}, self: o }; })(new Solution())`, isTs)}`, wrapped: true };
  }
  const name = pickFunction(
    [...code.matchAll(/^(?:export\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)|^(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)[^=\n]*=\s*(?:async\s*)?(?:function\b|\([^)]*\)[^=\n]*=>|[A-Za-z_$][\w$]*\s*=>)/gm)].map((m) => m[1] || m[2]),
    code,
    question
  );
  if (!name) return unchanged(sourceCode);
  return { sourceCode: `${prefix}${sourceCode}\n${jsHarness(`{ fn: ${name}, self: null }`, isTs)}`, wrapped: true };
};

const buildPy = (sourceCode, code, question) => {
  if (/\binput\s*\(|\bstdin\b|open\s*\(\s*0/.test(code)) return unchanged(sourceCode);
  const classAt = code.search(/^class\s+Solution\b/m);
  const names = [...(classAt >= 0 ? code.slice(classAt) : code).matchAll(classAt >= 0 ? /^[ \t]+def\s+(\w+)\s*\(/gm : /^def\s+(\w+)\s*\(/gm)].map((m) => m[1]);
  const name = pickFunction(names, code, question);
  if (!name) return unchanged(sourceCode);
  const needsTyping = /\b(?:List|Optional|Dict|Tuple|Set)\s*\[/.test(code) && !/\btyping\b/.test(code);
  return {
    sourceCode: `${needsTyping ? 'from typing import *\n' : ''}${sourceCode}${pyHarness(classAt >= 0 ? `Solution().${name}` : name)}`,
    wrapped: true
  };
};

const buildJava = (sourceCode, code, question) => {
  let source = sourceCode;
  let body = code;
  if (!/\b(?:class|interface|enum|record)\s+\w+/.test(body)) {
    source = `class Solution { ${source}\n}`;
    body = `class Solution { ${body}\n}`;
  }
  // The file is compiled as Main.java, so only Main may be public
  source = source.replace(/\bpublic\s+((?:final\s+|abstract\s+)*class\s+(?!Main\b)\w+)/g, '$1');
  const imports = 'import java.util.*; import java.util.function.*; import java.util.stream.*; ';
  const withImports = (text) => (/^\s*package\s/m.test(text) ? text : imports + text);

  const mainAt = body.search(/\bstatic\s+(?:final\s+)?void\s+main\s*\(/);
  if (mainAt >= 0) {
    const owners = [...body.slice(0, mainAt).matchAll(/\bclass\s+(\w+)/g)].map((m) => m[1]);
    const owner = owners[owners.length - 1];
    if (!owner || owner === 'Main' || /\bclass\s+Main\b/.test(body)) return unchanged(withImports(source));
    return unchanged(`${withImports(source)}\nclass Main { public static void main(String[] args) throws Throwable { ${owner}.main(args); } }\n`);
  }

  const classes = [...body.matchAll(/\bclass\s+(\w+)/g)].map((m) => m[1]);
  const owner = ['Solution', 'Main'].find((name) => classes.includes(name)) || classes[0];
  const ownerBody = body.slice(body.search(new RegExp(`\\bclass\\s+${owner}\\b`)));
  const name = pickFunction(typedFunctionNames(ownerBody, owner).map((fn) => fn.name), ownerBody, question);
  if (!name) return unchanged(source);
  const main = `public static void main(String[] args) throws Throwable { IntervaiHarness.run(new ${owner}(), "${name}"); }`;
  source = withImports(source);
  source = classes.includes('Main')
    ? source.replace(/\bclass\s+Main\b[^{]*\{/, (head) => `${head} ${main} `)
    : `${source}\nclass Main { ${main} }\n`;
  return { sourceCode: source + JAVA_HARNESS, wrapped: true };
};

const buildCpp = (sourceCode, code, question) => {
  const prelude = '#include <bits/stdc++.h>\nusing namespace std;\n#line 1\n';
  if (/\bmain\s*\(/.test(code)) return unchanged(sourceCode);
  const inClass = /\bclass\s+Solution\b|\bstruct\s+Solution\b/.test(code);
  const body = inClass ? code.slice(code.search(/\b(?:class|struct)\s+Solution\b/)) : code;
  const functions = typedFunctionNames(body, 'Solution');
  const name = pickFunction(functions.map((fn) => fn.name), body, question);
  const params = functions.find((fn) => fn.name === name)?.params || '';
  if (!name || params.includes('*')) {
    return { ...unchanged(sourceCode), problem: 'Add a main() function that reads the input and prints the answer, or write a function that uses vector, string and number parameters.' };
  }
  return { sourceCode: `${prelude}${sourceCode}\n${cppHarness(name, inClass ? 'Solution::' : '')}`, wrapped: true };
};

/** Returns { sourceCode, wrapped, problem? } ready to send to the code runner. */
const buildExecution = ({ sourceCode, languageId, question = null }) => {
  const source = String(sourceCode || '');
  const lang = LANG[Number(languageId)];
  const code = stripComments(source, lang);
  if (lang === 'js' || lang === 'ts') return buildJs(source, code, question, lang === 'ts');
  if (lang === 'py') return buildPy(source, code, question);
  if (lang === 'java') return buildJava(source, code, question);
  if (lang === 'cpp') return buildCpp(source, code, question);
  if (lang === 'c' && !/\bmain\s*\(/.test(code)) {
    return { ...unchanged(source), problem: 'C code needs a main() function that reads the input and prints the answer.' };
  }
  return unchanged(source);
};

const buildStdin = (execution, rawInput) => {
  if (!execution.wrapped) return String(rawInput ?? '');
  const args = parseTestInput(rawInput);
  return args.length ? JSON.stringify(args) : '';
};

/** Splits program output into what the candidate printed and what the function returned. */
const readOutput = (execution, stdout) => {
  const text = String(stdout || '');
  const at = execution.wrapped ? text.lastIndexOf(RESULT_MARKER) : -1;
  if (at < 0) return { printed: text.trim(), answer: text.trim(), returned: false };
  return { printed: text.slice(0, at).trim(), answer: text.slice(at + RESULT_MARKER.length).trim(), returned: true };
};

module.exports = { RESULT_MARKER, parseTestInput, buildExecution, buildStdin, readOutput };
