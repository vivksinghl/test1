// A small language-server client for clangd: diagnostics, completion, hover and go to definition.
import { monaco } from './monaco.js';
import { openFile } from './store.js';

const KIND = monaco.languages.CompletionItemKind;
const KINDS = { 2: KIND.Method, 3: KIND.Function, 4: KIND.Constructor, 5: KIND.Field, 6: KIND.Variable, 7: KIND.Class, 8: KIND.Interface, 9: KIND.Module, 10: KIND.Property, 13: KIND.Enum, 14: KIND.Keyword, 15: KIND.Snippet, 20: KIND.EnumMember, 21: KIND.Constant, 22: KIND.Struct };

let socket = null;
let ready = false;
let root = '';
let nextId = 1;
const waiting = new Map();
const opened = new Map();

const uri = (path) => `file://${root}/${path}`.replaceAll(' ', '%20');
const send = (m) => { if (socket?.readyState === 1) socket.send(JSON.stringify({ jsonrpc: '2.0', ...m })); };
const request = (method, params) => new Promise((resolve) => {
  if (socket?.readyState !== 1) { resolve(null); return; }
  const id = nextId++;
  waiting.set(id, resolve);
  setTimeout(() => { if (waiting.delete(id)) resolve(null); }, 5000);
  send({ id, method, params });
});
const position = (p) => ({ line: p.lineNumber - 1, character: p.column - 1 });
const range = (r) => new monaco.Range(r.start.line + 1, r.start.character + 1, r.end.line + 1, r.end.character + 1);
const pathOf = (model) => model.uri.path.slice(1);
const text = (d) => (typeof d === 'string' ? d : d?.value ?? '');

export function startClangd() {
  if (socket) return;
  socket = new WebSocket(`ws://${location.host}/lsp`);
  socket.onmessage = async (e) => {
    const m = JSON.parse(e.data);
    if (m.method === 'lab/root') {
      root = m.params.root;
      await request('initialize', { processId: null, rootUri: `file://${root}`, capabilities: { textDocument: { completion: { completionItem: { snippetSupport: true } }, hover: { contentFormat: ['markdown'] }, publishDiagnostics: {} } } });
      send({ method: 'initialized', params: {} });
      ready = true;
      for (const model of monaco.editor.getModels()) openDocument(model);
      return;
    }
    if (m.id !== undefined && waiting.has(m.id)) { waiting.get(m.id)(m.result ?? null); waiting.delete(m.id); return; }
    if (m.method === 'textDocument/publishDiagnostics') {
      const model = monaco.editor.getModels().find((x) => uri(pathOf(x)) === m.params.uri);
      if (!model) return;
      monaco.editor.setModelMarkers(model, 'clangd', m.params.diagnostics.filter((d) => d.severity <= 2).map((d) => {
        const r = range(d.range);
        return { startLineNumber: r.startLineNumber, startColumn: r.startColumn, endLineNumber: r.endLineNumber, endColumn: r.endColumn, message: d.message, severity: d.severity === 1 ? monaco.MarkerSeverity.Error : monaco.MarkerSeverity.Warning, source: 'clangd' };
      }));
    }
  };
  socket.onclose = () => { socket = null; ready = false; waiting.clear(); opened.clear(); };
}

export function openDocument(model) {
  if (!ready || opened.has(model) || model.getLanguageId() !== 'cpp') return;
  opened.set(model, 1);
  send({ method: 'textDocument/didOpen', params: { textDocument: { uri: uri(pathOf(model)), languageId: 'cpp', version: 1, text: model.getValue() } } });
  model.onDidChangeContent(() => {
    if (!opened.has(model)) return;
    const version = opened.get(model) + 1;
    opened.set(model, version);
    send({ method: 'textDocument/didChange', params: { textDocument: { uri: uri(pathOf(model)), version }, contentChanges: [{ text: model.getValue() }] } });
  });
  model.onWillDispose(() => { if (opened.delete(model)) send({ method: 'textDocument/didClose', params: { textDocument: { uri: uri(pathOf(model)) } } }); });
}

const at = (model, p) => ({ textDocument: { uri: uri(pathOf(model)) }, position: position(p) });

monaco.languages.registerCompletionItemProvider('cpp', {
  triggerCharacters: ['.', '>', ':'],
  async provideCompletionItems(model, p) {
    if (!ready) return { suggestions: [] };
    const r = await request('textDocument/completion', at(model, p));
    const word = model.getWordUntilPosition(p);
    const fallback = new monaco.Range(p.lineNumber, word.startColumn, p.lineNumber, word.endColumn);
    return {
      incomplete: !!r?.isIncomplete,
      suggestions: (r?.items ?? r ?? []).slice(0, 200).map((i) => ({
        label: i.label.trim(), kind: KINDS[i.kind] ?? KIND.Text, detail: i.detail, documentation: text(i.documentation), sortText: i.sortText, filterText: i.filterText,
        insertText: i.textEdit?.newText ?? i.insertText ?? i.label.trim(), range: i.textEdit ? range(i.textEdit.range) : fallback,
        insertTextRules: i.insertTextFormat === 2 ? monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet : 0,
      })),
    };
  },
});
monaco.languages.registerHoverProvider('cpp', {
  async provideHover(model, p) {
    const r = ready ? await request('textDocument/hover', at(model, p)) : null;
    return r ? { contents: [{ value: text(r.contents) }], range: r.range && range(r.range) } : null;
  },
});
monaco.languages.registerDefinitionProvider('cpp', {
  async provideDefinition(model, p) {
    const r = ready ? await request('textDocument/definition', at(model, p)) : null;
    const target = Array.isArray(r) ? r[0] : r;
    const prefix = uri('');
    if (!target?.uri.startsWith(prefix)) return null;
    const path = decodeURIComponent(target.uri.slice(prefix.length));
    if (path === pathOf(model)) return { uri: model.uri, range: range(target.range) };
    openFile(path, target.range.start.line + 1, target.range.start.character + 1);
    return null;
  },
});
