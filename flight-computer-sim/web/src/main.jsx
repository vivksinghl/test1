import { createRoot } from 'react-dom/client';
import 'uplot/dist/uPlot.min.css';
import './styles.css';
import App from './App.jsx';
import { connect } from './store.js';

connect();
createRoot(document.getElementById('root')).render(<App />);
