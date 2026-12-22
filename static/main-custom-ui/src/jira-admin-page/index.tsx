import React from 'react';
import { createRoot } from 'react-dom/client';
import '@atlaskit/css-reset';
import App from './App';
import '../tokens.css';
import '../styles.css';

const root = document.getElementById('root');
if (!root) throw new Error('TeamGuard root element is missing.');
createRoot(root).render(<React.StrictMode><App /></React.StrictMode>);
