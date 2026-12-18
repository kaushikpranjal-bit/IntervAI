import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './styles/refine.css'
import './utils/chartSetup'
import {loader} from '@monaco-editor/react'
loader.config({paths:{vs:'/vs'}})
import App from './App.jsx'

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
