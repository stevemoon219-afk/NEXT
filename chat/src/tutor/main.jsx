import { createRoot } from 'react-dom/client';
import 'katex/dist/katex.min.css';
import Tutor from './Tutor.jsx';
import './tutor.css';

// In a browser or on the phone the page works without the app's window controls.
const none = {
  ready: async () => ({}), onOpen: () => () => {}, onQuiet: () => () => {}, onVoiceOwner: () => () => {},
  mic: async on => ({ owner: on ? 'tutor' : 'notch' }),
};
createRoot(document.getElementById('root')).render(<Tutor bridge={window.nextTutor || none} app={!!window.nextTutor} />);
