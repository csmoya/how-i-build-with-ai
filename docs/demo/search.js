// A browser copy of the repository's tool-search model (src/discovery/scorer.mjs) and of the discovery gate's scoring
// (src/discovery/evaluate.mjs), as a classic script so the page also works opened from disk. test/demo.test.js runs
// this file and the originals on the same tool lists and fails if they ever rank differently.
/* global window */
(function (root) {
  var HINT_LIMIT = 4096;
  var HINT_KEY = 'anthropic/searchHint';
  var ALWAYS_LOAD_KEY = 'anthropic/alwaysLoad';
  var TOP = 5;

  function escapeRegex(w) { return w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
  function isAlwaysLoaded(tool) { return Boolean(tool._meta && tool._meta[ALWAYS_LOAD_KEY]); }

  function toolDocument(tool, serverName) {
    var coarse = [serverName, tool.name].map(function (x) { return x.toLowerCase(); });
    var parts = coarse.flatMap(function (x) { return x.split(/[\s_.]+/); }).filter(Boolean);
    var hint = tool._meta && tool._meta[HINT_KEY] != null ? String(tool._meta[HINT_KEY]) : '';
    return { name: tool.name, parts: parts, coarse: coarse, joined: parts.join(' '),
      description: (tool.description || '').toLowerCase(), hint: hint.slice(0, HINT_LIMIT).toLowerCase() };
  }

  function partScore(list, word, whole, inside) {
    if (list.includes(word)) return whole;
    return list.some(function (p) { return p.includes(word); }) ? inside : 0;
  }

  function scoreWord(doc, word, soFar) {
    var asWord = new RegExp('\\b' + escapeRegex(word) + '\\b');
    var s = partScore(doc.parts, word, 12, 6) + partScore(doc.coarse, word, 12, 4);
    if (s + soFar === 0 && doc.joined.includes(word)) s += 3;
    if (doc.hint && asWord.test(doc.hint)) s += 4;
    if (asWord.test(doc.description)) s += 2;
    return s;
  }

  function createToolSearch(tools, serverName) {
    var docs = tools.filter(function (t) { return !isAlwaysLoaded(t); }).map(function (t) { return toolDocument(t, serverName); });
    return function (query) {
      var words = query.toLowerCase().split(/\s+/).filter(Boolean);
      return docs.map(function (doc) {
        return { name: doc.name, score: words.reduce(function (total, w) { return total + scoreWord(doc, w, total); }, 0) };
      }).filter(function (x) { return x.score > 0; }).sort(function (a, b) { return b.score - a.score; });
    };
  }

  function positionOf(query, top, alwaysLoaded) {
    if (query.expected.some(function (n) { return alwaysLoaded.has(n); })) return 0;
    return top.findIndex(function (n) { return query.expected.includes(n); });
  }

  function measure(tools, queries, serverName) {
    var search = createToolSearch(tools, serverName);
    var alwaysLoaded = new Set(tools.filter(isAlwaysLoaded).map(function (t) { return t.name; }));
    return queries.map(function (query) {
      var top = search(query.q).slice(0, TOP).map(function (x) { return x.name; });
      return Object.assign({}, query, { pos: positionOf(query, top, alwaysLoaded), top: top });
    });
  }

  function lostQueries(results, baselineQueries) {
    var found = new Set(results.filter(function (r) { return r.pos >= 0; }).map(function (r) { return r.q; }));
    return baselineQueries.filter(function (q) { return !found.has(q); });
  }

  function hitRates(results) {
    var byLang = {};
    results.forEach(function (r) {
      [r.lang || 'all', 'total'].forEach(function (key) {
        var row = byLang[key] || (byLang[key] = { n: 0, at1: 0, at5: 0 });
        row.n += 1;
        row.at1 += r.pos === 0 ? 1 : 0;
        row.at5 += r.pos >= 0 ? 1 : 0;
      });
    });
    return byLang;
  }

  root.OHC_SEARCH = { createToolSearch: createToolSearch, measure: measure, lostQueries: lostQueries, hitRates: hitRates, TOP: TOP };
})(window);
