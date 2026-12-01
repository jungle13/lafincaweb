import React from 'react';
import ReactDOM from 'react-dom/client';
import '../app/globals.css';
import ComanderoMobileApp from '@/components/comandero/ComanderoMobileApp';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ComanderoMobileApp />
  </React.StrictMode>
);
