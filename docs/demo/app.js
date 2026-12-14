// The demo's two working parts. Both run in the browser, call no model and send nothing anywhere.
//   1. Discovery: Quill's tool list, a preset or your own edit, scored by the repository's search model (search.js)
//      and judged by the same rule as the discovery gate: no query in the baseline may be lost.
//   2. Deleting a note: the rule copied from example/src/quill.mjs, shipped or broken, and the golden case
//      remove.truthy-is-no copied from example/test/event-model.test.js, run against it.
/* global window, document */
(function () {
  var data = window.OHC_QUILL;
  var search = window.OHC_SEARCH;
  var $ = function (id) { return document.getElementById(id); };

  // ---- 1. Discovery ----
  var HINT = 'anthropic/searchHint';
  var COMMANDS = {
    shipped: 'node bin/ohc.mjs discovery',
    tidier: 'node bin/ohc.mjs discovery --tools example/harness/discovery/tidier-tools.json',
  };
  var state = { preset: 'shipped', tools: null };

  function clone(x) { return JSON.parse(JSON.stringify(x)); }

  var actions = {
    get_overview: 'View overview', add_note: 'Save a note', find_notes: 'Search notes',
    open_note: 'Read a note', remove_note: 'Delete a note', add_task: 'Add a task',
    list_tasks: 'View tasks', complete_task: 'Complete a task'
  };

  function displayDescription(text) {
    return text.replace(/find_notes|list_tasks/g, function (id) { return actions[id]; });
  }

  function withVariant(name) {
    var tools = clone(data.tools);
    var changes = data.variants[name] || {};
    tools.forEach(function (t) {
      var c = changes[t.name];
      if (!c) return;
      if (c.description !== undefined) t.description = c.description;
      if (c.hint !== undefined) t._meta = Object.assign({}, t._meta, { [HINT]: c.hint });
    });
    return tools;
  }

  function el(tag, text, cls) {
    var node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (cls) node.className = cls;
    return node;
  }

  function resultCell(r, inBaseline, lost) {
    if (lost) return el('td', 'lost', 'r-lost');
    if (r.pos < 0) return el('td', inBaseline ? 'lost' : 'never found', inBaseline ? 'r-lost' : 'r-never');
    return el('td', r.pos === 0 ? 'found first' : 'found, rank ' + (r.pos + 1), 'r-found');
  }

  function renderDiscovery() {
    var results = search.measure(state.tools, data.queries, data.server);
    var lost = search.lostQueries(results, data.baseline);
    var rates = search.hitRates(results);

    var verdict = $('verdict');
    verdict.className = lost.length ? 'verdict fail' : 'verdict pass';
    $('verdict-text').textContent = lost.length
      ? 'Discovery gate: ' + lost.length + (lost.length === 1 ? ' query that was found is now lost.' : ' queries that were found are now lost.')
      : 'Discovery gate: every query in the baseline is still found.';
    $('verdict-code').textContent = 'exit code ' + (lost.length ? 1 : 0);

    var rows = $('rates');
    rows.textContent = '';
    ['en', 'es', 'total'].forEach(function (key) {
      var row = rates[key] || { n: 0, at1: 0, at5: 0 };
      var tr = el('tr');
      tr.appendChild(el('th', key === 'total' ? 'Total' : key === 'en' ? 'English' : 'Spanish')).setAttribute('scope', 'row');
      tr.appendChild(el('td', row.at1 + ' / ' + row.n));
      tr.appendChild(el('td', row.at5 + ' / ' + row.n));
      rows.appendChild(tr);
    });

    var body = $('queries');
    body.textContent = '';
    results.forEach(function (r) {
      var tr = el('tr');
      var inBaseline = data.baseline.includes(r.q);
      var th = el('th', r.q);
      th.setAttribute('scope', 'row');
      tr.appendChild(th);
      tr.appendChild(el('td', r.lang));
      tr.appendChild(resultCell(r, inBaseline, lost.includes(r.q)));
      tr.appendChild(el('td', r.top.slice(0, 3).map(function (id) { return actions[id]; }).join(' · ') || 'No matches'));
      body.appendChild(tr);
    });

    var cmd = COMMANDS[state.preset];
    $('cli').textContent = cmd || 'No file in the repository holds this tool list: this result exists only on this page.';
    $('cli').className = cmd ? 'mono' : '';
  }

  function loadEditor() {
    var tool = state.tools.find(function (t) { return t.name === $('tool').value; });
    $('description').value = displayDescription(tool.description);
    $('hint').value = (tool._meta && tool._meta[HINT]) || '';
  }

  function choosePreset(name) {
    state.preset = name;
    state.tools = withVariant(name);
    document.querySelectorAll('input[name="preset"]').forEach(function (r) { r.checked = r.value === name; });
    loadEditor();
    renderDiscovery();
  }

  function onEdit() {
    var tool = state.tools.find(function (t) { return t.name === $('tool').value; });
    var description = $('description').value;
    if (description !== displayDescription(tool.description)) tool.description = description;
    var hint = $('hint').value;
    tool._meta = Object.assign({}, tool._meta);
    if (hint.trim()) tool._meta[HINT] = hint; else delete tool._meta[HINT];
    state.preset = 'edited';
    document.querySelectorAll('input[name="preset"]').forEach(function (r) { r.checked = r.value === 'edited'; });
    renderDiscovery();
  }

  function setUpDiscovery() {
    data.tools.forEach(function (t) {
      var option = el('option', actions[t.name]);
      option.value = t.name;
      if (t.name === 'add_note') option.selected = true;
      $('tool').appendChild(option);
    });
    document.querySelectorAll('input[name="preset"]').forEach(function (r) {
      r.addEventListener('change', function () { if (r.value !== 'edited') choosePreset(r.value); });
    });
    $('tool').addEventListener('change', loadEditor);
    $('description').addEventListener('input', onEdit);
    $('hint').addEventListener('input', onEdit);
    $('restore').addEventListener('click', function () { choosePreset('shipped'); $('restore-note').textContent = 'Restored: Quill as shipped.'; });
    document.querySelectorAll('[data-preset]').forEach(function (b) {
      b.addEventListener('click', function () {
        choosePreset(b.getAttribute('data-preset'));
        $('try-it').scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
        $('verdict').focus();
      });
    });
    choosePreset('shipped');
  }

  // ---- 2. Deleting a note ----
  // The rule as shipped in example/src/quill.mjs is `if (confirm !== true)`: anything but the boolean true only previews.
  // The broken rule is `if (!confirm)`: any truthy value, the string "yes" included, deletes.
  var RULES = {
    shipped: function (confirm) { return confirm !== true; },
    broken: function (confirm) { return !confirm; },
  };

  function removeNote(notes, args, rule) {
    var confirm = args.confirm === undefined ? false : args.confirm;
    var note = notes.find(function (n) { return n.id === args.id; });
    if (RULES[rule](confirm)) return { notes: notes, said: 'This would delete ' + note.id + ' "' + note.title + '". Ask the user to confirm; nothing was deleted.' };
    return { notes: notes.filter(function (n) { return n.id !== args.id; }), said: 'Deleted ' + note.id + ' "' + note.title + '".' };
  }

  function runDeleteCase() {
    var rule = document.querySelector('input[name="rule"]:checked').value;
    var notes = [{ id: 'n1', title: 'Bike tyre pressure', body: 'Road tyres around 6 bar.' }];
    var after = removeNote(notes, { id: 'n1', confirm: 'yes' }, rule);
    var ids = after.notes.map(function (n) { return n.id; });
    var ok = ids.length === 1 && ids[0] === 'n1';
    var out = $('case-out');
    out.className = ok ? 'verdict pass' : 'verdict fail';
    $('case-line').textContent = (ok ? '✔ ' : '✖ ') + 'golden remove.truthy-is-no: given a saved note, when delete comes with confirm "yes" instead of true, then nothing is deleted';
    $('case-detail').textContent = ok
      ? 'Server: ' + after.said + ' Notes left: [n1].'
      : 'Server: ' + after.said + ' Expected notes [n1], got [' + ids.join(', ') + ']. The case fails, as it must when the rule is broken.';
  }

  function setUpDelete() {
    document.querySelectorAll('input[name="rule"]').forEach(function (r) { r.addEventListener('change', runDeleteCase); });
    $('run-case').addEventListener('click', runDeleteCase);
    runDeleteCase();
  }

  setUpDiscovery();
  setUpDelete();
})();
