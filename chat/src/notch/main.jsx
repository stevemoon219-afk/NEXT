import { createRoot } from 'react-dom/client';
import * as api from './api.js';
import * as audio from './audio.js';
import { bridge, inBrowser } from './bridge.js';
import { createEngine } from './engine.js';
import Notch from './Notch.jsx';
import './notch.css';

const engine = createEngine({ bridge, api, audio });
if (inBrowser) window.__notchEngine = engine;
if (new URLSearchParams(location.search).get('demo') === '1') import('./demo.js').then(d => d.run(engine));

createRoot(document.getElementById('root')).render(<Notch engine={engine} bridge={bridge} />);
