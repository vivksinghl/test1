import { useState } from 'react';
import { api } from './api.js';
import { forget, saveAll } from './Editor.jsx';
import { attempt, openFile, refreshFiles, set, useStore } from './store.js';

function tree(files) {
  const root = { folders: {}, files: [] };
  for (const f of files) {
    const parts = f.split('/');
    const name = parts.pop();
    let node = root;
    for (const p of parts) node = node.folders[p] ??= { folders: {}, files: [] };
    node.files.push({ name, path: f });
  }
  return root;
}

function Folder({ node, prefix, active, open, toggle }) {
  return (
    <ul>
      {Object.entries(node.folders).map(([name, child]) => {
        const path = `${prefix}${name}/`;
        return (
          <li key={path}>
            <button className="folder" aria-expanded={open.has(path)} onClick={() => toggle(path)}>{name}/</button>
            {open.has(path) && <Folder node={child} prefix={path} active={active} open={open} toggle={toggle} />}
          </li>
        );
      })}
      {node.files.map((f) => <li key={f.path}><button className={`file ${f.path === active ? 'active' : ''}`} aria-current={f.path === active || undefined} onClick={() => openFile(f.path)}>{f.name}</button></li>)}
    </ul>
  );
}

export default function Explorer() {
  const files = useStore((s) => s.files);
  const active = useStore((s) => s.active);
  const [open, setOpen] = useState(new Set(['src/', 'include/']));
  const toggle = (p) => setOpen((o) => { const n = new Set(o); if (!n.delete(p)) n.add(p); return n; });

  const create = () => {
    const path = window.prompt('Path of the new file:', 'src/new_file.cpp')?.trim();
    if (path) attempt(async () => { await api('PUT', '/file', { path, text: '', create: true }); await refreshFiles(); openFile(path); });
  };
  const rename = () => {
    const to = window.prompt(`New path for ${active}:`, active)?.trim();
    if (!to || to === active) return;
    attempt(async () => {
      await saveAll();
      await api('POST', '/file/rename', { from: active, to });
      await refreshFiles();
      set((s) => ({ tabs: s.tabs.map((t) => (t === active ? to : t)), active: to }));
      forget(active);
    });
  };
  const remove = () => {
    if (!window.confirm(`Delete ${active}? This cannot be undone.`)) return;
    attempt(async () => {
      await api('DELETE', `/file?path=${encodeURIComponent(active)}`);
      set((s) => { const rest = s.tabs.filter((t) => t !== active); return { tabs: rest, active: rest.at(-1) ?? null }; });
      forget(active);
      await refreshFiles();
    });
  };

  return (
    <nav className="explorer" aria-label="Project files">
      <h2>Files</h2>
      <div className="tree"><Folder node={tree(files)} prefix="" active={active} open={open} toggle={toggle} /></div>
      <div className="explorer-actions">
        <button className="quiet" onClick={create}>New</button>
        <button className="quiet" onClick={rename} disabled={!active}>Rename</button>
        <button className="quiet" onClick={remove} disabled={!active}>Delete</button>
      </div>
    </nav>
  );
}
