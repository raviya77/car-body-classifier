// Installing AutoShape as an app. manifest.webmanifest has its name and icons, sw.js makes it work offline.

const buttons = document.querySelectorAll('.install-button')
const showButtons = (show) => buttons.forEach((button) => { button.hidden = !show })

let installPrompt // the browser's own install question, kept until someone presses Install App

// Chrome, Edge and Android browsers send this when the app can be installed and isn't yet.
addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault()
  installPrompt = event
  showButtons(true)
})
addEventListener('appinstalled', () => showButtons(false))

// iPhones and iPads have no install question. There, the button explains the steps instead.
const isAppleTouch = 'standalone' in navigator && navigator.maxTouchPoints > 1
if (isAppleTouch && !navigator.standalone) showButtons(true)

/** Asks to install the app. Returns the steps to show if the browser can't ask by itself. */
export function install() {
  if (!installPrompt) return 'Open the Share menu in your browser, then tap "Add to Home Screen".'
  installPrompt.prompt()
  installPrompt = null // it only works once. The browser sends a new one if the answer was no
  showButtons(false)
}

// Only exists on https and localhost.
navigator.serviceWorker?.register('sw.js').catch((error) => console.warn('No offline support', error))
