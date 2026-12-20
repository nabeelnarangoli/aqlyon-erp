// Everything that differs when the ERP runs inside the iPhone app (Capacitor) instead of a browser.
// On the website NATIVE is false and nothing here changes how the app behaves.
import { Capacitor, registerPlugin } from '@capacitor/core'

export const NATIVE = Capacitor.isNativePlatform()

// The website the app talks to for /api/* (Netlify functions) and uses in links it shares
// (client approval links, password reset). Set VITE_APP_URL when building the app,
// e.g. https://staging--aqlyon-erp.netlify.app while testing against staging.
const DEFAULT_SITE = 'https://aqlyon-erp.netlify.app'
const SITE = (import.meta.env.VITE_APP_URL || '').trim().replace(/\/+$/, '') || (NATIVE ? DEFAULT_SITE : '')

/** Absolute site address: the configured site in the app, this page's own address on the web. */
export const siteOrigin = () => SITE || window.location.origin
/** URL for a Netlify function: relative on the web, absolute in the app. */
export const apiUrl = (name) => `${SITE}/api/${name}`

/* ---------- staying signed in: the sign-in is kept in the app's own storage ---------- */
// Keep the module, never the plugin itself: a Capacitor plugin object answers every property,
// including "then", so returning it from an async function makes the await hang forever.
let prefsModule
const prefs = async () => (prefsModule ||= await import('@capacitor/preferences'))
export const nativeAuthStorage = {
  getItem: async (key) => (await (await prefs()).Preferences.get({ key })).value,
  setItem: async (key, value) => { await (await prefs()).Preferences.set({ key, value }) },
  removeItem: async (key) => { await (await prefs()).Preferences.remove({ key }) }
}

/* ---------- printing and saving files ---------- */
const AqlyonPrint = NATIVE ? registerPlugin('AqlyonPrint') : null

/** window.print() does nothing inside the app; this opens the iOS print sheet instead. */
export function printPage() {
  if (!NATIVE) return window.print()
  return AqlyonPrint.printPage({ name: document.title }).catch(() => {})
}

const toBase64 = (blob) => new Promise((resolve, reject) => {
  const r = new FileReader()
  r.onload = () => resolve(String(r.result).split(',')[1])
  r.onerror = reject
  r.readAsDataURL(blob)
})

/** Save a generated file (PDF, CSV…). In the app it opens the share sheet: Save to Files, WhatsApp, Mail… */
export async function saveFile(blob, filename) {
  if (!NATIVE) {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = filename
    document.body.appendChild(a); a.click(); a.remove()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
    return
  }
  const [{ Filesystem, Directory }, { Share }] = await Promise.all([import('@capacitor/filesystem'), import('@capacitor/share')])
  const { uri } = await Filesystem.writeFile({ path: filename, data: await toBase64(blob), directory: Directory.Cache })
  try { await Share.share({ title: filename, files: [uri] }) } catch { /* closed the share sheet */ }
}

/* ---------- app start: status bar, print button, push notifications ---------- */
export async function startNativeShell() {
  if (!NATIVE) return
  document.documentElement.classList.add('native-app')
  window.print = printPage   // every existing Print button keeps working
  try {
    const { StatusBar, Style } = await import('@capacitor/status-bar')
    await StatusBar.setStyle({ style: Style.Light })   // dark text on the light app background
  } catch { /* not important */ }
}
