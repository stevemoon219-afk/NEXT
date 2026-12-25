import { createRoot } from 'react-dom/client';
import Overlay from './Overlay.jsx';
import './overlay.css';

// Outside the app the page stays empty; tests set window.nextOverlay first.
const none = { ready() {}, onItems() {}, onFailed() {}, setInteractive() {}, act() {} };
createRoot(document.getElementById('root')).render(<Overlay bridge={window.nextOverlay || none} />);
