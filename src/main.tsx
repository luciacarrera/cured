import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
// Fonts are bundled with the app (not loaded from Google) so they work offline.
import '@fontsource/fredoka/latin-400.css'
import '@fontsource/fredoka/latin-500.css'
import '@fontsource/fredoka/latin-600.css'
import '@fontsource/fredoka/latin-700.css'
import '@fontsource/nunito/latin-400.css'
import '@fontsource/nunito/latin-500.css'
import '@fontsource/nunito/latin-600.css'
import '@fontsource/nunito/latin-700.css'
import '@fontsource/vt323/latin-400.css'
import App from './App'
import { requestPersistentStorage } from './platform'
import { loadCustomCharms } from './store/customCharms'
import './index.css'

requestPersistentStorage()

// Uploaded charms load first, so saved sets that use them draw them from the start.
loadCustomCharms().then(() =>
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  ),
)
