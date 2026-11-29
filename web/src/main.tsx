import React from 'react';
import ReactDOM from 'react-dom/client';
import './styles.css';
import App from './App';
import './theme.css'; // theme tokens and overrides
import './workspace.css'; // chat, analytics and settings; uses the theme tokens

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
