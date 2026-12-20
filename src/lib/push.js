// Native push notifications for the iPhone app. Anything that lands in the in-app bell
// (approvals, mentions, to-dos, SLA alerts…) is also sent to the person's phone by the
// push-send Netlify function. Nothing here runs on the website.
import { NATIVE } from './native'
import { supabase } from './supabase'

let token = null
let started = false
let openLink = () => {}

/** Ask for permission (first time only), register this phone, and open the right page when a notification is tapped. */
export async function startPush(navigate) {
  openLink = navigate
  if (!NATIVE || started) return
  started = true
  try {
    const [{ PushNotifications }, { App }] = await Promise.all([import('@capacitor/push-notifications'), import('@capacitor/app')])
    await PushNotifications.removeAllListeners()
    await PushNotifications.addListener('registration', async ({ value }) => {
      token = value
      const { error } = await supabase.rpc('register_push_device', { p_token: value, p_platform: 'ios' })
      if (error) console.warn('Push: could not save this phone', error.message)
    })
    await PushNotifications.addListener('registrationError', (e) => console.warn('Push: registration failed', e?.error))
    await PushNotifications.addListener('pushNotificationActionPerformed', (action) => {
      const link = action?.notification?.data?.link
      if (typeof link === 'string' && link.startsWith('/')) openLink(link)
    })
    // the bell already shows everything once the app is open, so clear the lock-screen copies
    App.addListener('appStateChange', ({ isActive }) => { if (isActive) PushNotifications.removeAllDeliveredNotifications().catch(() => {}) })

    let perm = await PushNotifications.checkPermissions()
    if (perm.receive.startsWith('prompt')) perm = await PushNotifications.requestPermissions()
    if (perm.receive !== 'granted') return
    await PushNotifications.register()   // fails quietly on a free Apple ID (no push capability)
  } catch (e) {
    console.warn('Push: not available', e?.message || e)
  }
}

/** On sign-out: stop sending this person's notifications to this phone. */
export async function stopPush() {
  if (!NATIVE) return
  try { if (token) await supabase.rpc('unregister_push_device', { p_token: token }) } catch { /* offline: the server drops dead tokens itself */ }
  try {
    const { PushNotifications } = await import('@capacitor/push-notifications')
    await PushNotifications.removeAllListeners()
    await PushNotifications.unregister()
  } catch { /* ignore */ }
  token = null
  started = false
}
