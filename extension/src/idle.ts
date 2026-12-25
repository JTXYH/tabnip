import { strings } from './words.js'
import { lang, random } from './protocol.js'
if (!location.search && !location.hash)
  location.replace(chrome.runtime.getURL('idle.html') + '?slot=' + random(12))
const stored = await chrome.storage.local.get('language')
const language =
  stored.language === 'en' || stored.language === 'zh'
    ? stored.language
    : lang(chrome.i18n.getUILanguage())
document.documentElement.lang = language
const w = strings(language)
document.querySelector('p')!.textContent = w.idle
const button = document.querySelector('button')!
button.textContent = w.minimize
button.addEventListener('click', async (event) => {
  if (!event.isTrusted || button.disabled) return
  const feedback = document.getElementById('feedback')!
  button.disabled = true
  feedback.textContent = ''
  try {
    const result = await chrome.runtime.sendMessage({ op: 'park' })
    if (!result?.ok) feedback.textContent = result?.offline ? w.offline : w.ownWindow
  } catch {
    feedback.textContent = w.refreshIdle
  } finally {
    button.disabled = false
  }
})
