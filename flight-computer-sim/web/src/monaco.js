import EditorWorker from 'monaco-editor/editor/editor.worker.js?worker';
import 'monaco-editor/features/register.all.js';
import 'monaco-editor/languages/definitions/cpp/register.js';
import 'monaco-editor/languages/definitions/yaml/register.js';
import * as monaco from 'monaco-editor/editor.js';

self.MonacoEnvironment = { getWorker: () => new EditorWorker() };

monaco.editor.defineTheme('lab', {
  base: 'vs-dark', inherit: true,
  rules: [
    { token: 'comment', foreground: '7f90a6' }, { token: 'keyword', foreground: 'b79cf2' }, { token: 'number', foreground: 'f0b67f' },
    { token: 'string', foreground: '8fd6a8' }, { token: 'keyword.directive', foreground: 'd3df8f' }, { token: 'type', foreground: '7fb8f0' },
  ],
  colors: { 'editor.background': '#141c27', 'editorGutter.background': '#141c27', 'editor.lineHighlightBackground': '#1b2635', 'editorLineNumber.foreground': '#566579', 'editorWidget.background': '#1f2b3b', 'editorHoverWidget.background': '#1f2b3b' },
});

export const languageOf = (path) => (/\.(c|cpp|cc|h|hpp)$/.test(path) ? 'cpp' : /\.ya?ml$/.test(path) ? 'yaml' : 'plaintext');
export { monaco };
