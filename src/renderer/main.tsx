import { createRoot } from 'react-dom/client';
import { APP_NAME } from '../shared/config';
import { App } from './App';
import './styles.css';

document.title = APP_NAME;
createRoot(document.getElementById('root')!).render(<App />);
