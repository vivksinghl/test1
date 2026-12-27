import { useEffect, useRef } from 'react';
import { api } from './api.js';
import { startClangd, openDocument } from './lsp.js';
import { languageOf, monaco } from './monaco.js';
import { attempt, get, set, useStore } from './store.js';

const uriOf = (path) => monaco.Uri.from({ scheme: 'file', path: `/${path}` });
const saved = new Map();                 // path -> version id of the saved text

async function modelFor(path) {
  const existing = monaco.editor.getModel(uriOf(path));
  if (existing) return existing;
  const { text } = await api('GET', `/file?path=${encodeURIComponent(path)}`);
  const again = monaco.editor.getModel(uriOf(path));
  if (again) return again;
  const model = monaco.editor.createModel(text, languageOf(path), uriOf(path));
  saved.set(path, model.getAlternativeVersionId());
  model.onDidChangeContent(() => {
    const dirty = model.getAlternativeVersionId() !== saved.get(path);
    if (!!get().unsaved[path] !== dirty) set((s) => ({ unsaved: { ...s.unsaved, [path]: dirty } }));
  });
  openDocument(model);
  return model;
}

export async function saveFile(path) {
  const model = monaco.editor.getModel(uriOf(path));
  if (!model) return;
  const version = model.getAlternativeVersionId();
  await api('PUT', '/file', { path, text: model.getValue() });
  saved.set(path, version);
  set((s) => ({ unsaved: { ...s.unsaved, [path]: model.getAlternativeVersionId() !== version } }));
}
export async function saveAll() { for (const [path, dirty] of Object.entries(get().unsaved)) if (dirty) await saveFile(path); }

/** Forgets editor copies, after files changed on disk. */
export function forget(path) {
  for (const m of monaco.editor.getModels()) if (!path || m.uri.path === `/${path}`) { saved.delete(m.uri.path.slice(1)); m.dispose(); }
  set((s) => ({ unsaved: path ? { ...s.unsaved, [path]: false } : {}, filesVersion: s.filesVersion + 1 }));
}

export default function Editor({ onBuild }) {
  const host = useRef(null);
  const editor = useRef(null);
  const views = useRef(new Map());
  const build = useRef(onBuild);
  build.current = onBuild;
  const tabs = useStore((s) => s.tabs);
  const active = useStore((s) => s.active);
  const unsaved = useStore((s) => s.unsaved);
  const reveal = useStore((s) => s.reveal);
  const version = useStore((s) => s.filesVersion);
  const diagnostics = useStore((s) => s.build.diagnostics);
  const clangd = useStore((s) => s.clangd && s.connected);

  useEffect(() => {
    const e = editor.current = monaco.editor.create(host.current, {
      theme: 'lab', automaticLayout: true, fontSize: 13, lineHeight: 20, minimap: { enabled: false }, scrollBeyondLastLine: false,
      model: null, bracketPairColorization: { enabled: true }, fixedOverflowWidgets: true, tabSize: 2, stickyScroll: { enabled: false }, ariaLabel: 'Source code',
    });
    window.labEditor = e;
    e.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => attempt(() => saveFile(get().active)));
    e.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => build.current());
    return () => e.dispose();
  }, []);
  useEffect(() => { if (clangd) startClangd(); }, [clangd]);

  useEffect(() => {
    let current = true;
    const e = editor.current;
    if (!active) { e.setModel(null); return undefined; }
    attempt(async () => {
      const model = await modelFor(active);
      if (!current) return;
      if (e.getModel() !== model) { e.setModel(model); const v = views.current.get(active); if (v) e.restoreViewState(v); }
      if (reveal?.path === active) { const p = { lineNumber: reveal.line, column: reveal.column }; e.setPosition(p); e.revealPositionInCenter(p); e.focus(); }
    });
    return () => { current = false; if (e.getModel()) views.current.set(active, e.saveViewState()); };
  }, [active, reveal, version]);

  useEffect(() => {
    for (const m of monaco.editor.getModels()) {
      monaco.editor.setModelMarkers(m, 'gcc', diagnostics.filter((d) => `/${d.file}` === m.uri.path).map((d) => {
        const word = m.getWordAtPosition({ lineNumber: Math.min(d.line, m.getLineCount()), column: d.column });
        return { startLineNumber: d.line, startColumn: d.column, endLineNumber: d.line, endColumn: word?.endColumn ?? d.column + 1, message: d.message, source: 'gcc', severity: d.severity === 'error' ? monaco.MarkerSeverity.Error : monaco.MarkerSeverity.Warning };
      }));
    }
  }, [diagnostics, active, version]);

  const close = (path) => {
    if (unsaved[path] && !window.confirm(`Close ${path} without saving your changes?`)) return;
    if (unsaved[path]) forget(path);
    set((s) => { const rest = s.tabs.filter((t) => t !== path); return { tabs: rest, active: s.active === path ? rest.at(-1) ?? null : s.active }; });
  };

  return (
    <section className="editor" aria-label="Code editor">
      <div className="file-tabs" role="tablist" aria-label="Open files">
        {tabs.map((path) => (
          <div key={path} className={`file-tab ${path === active ? 'active' : ''}`}>
            <button role="tab" aria-selected={path === active} title={path} onClick={() => set({ active: path, reveal: null })}>
              {path.split('/').at(-1)}{unsaved[path] && <span className="dot" title="Unsaved changes" />}
            </button>
            <button className="close" aria-label={`Close ${path}`} onClick={() => close(path)}>×</button>
          </div>
        ))}
      </div>
      <div className="monaco" ref={host} />
      {!active && <p className="empty">Pick a file on the left to edit it.</p>}
    </section>
  );
}
