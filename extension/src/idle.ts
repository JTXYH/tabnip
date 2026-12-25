import { strings } from './words.js'
import { lang } from './protocol.js'
const stored = await chrome.storage.local.get('language')
const language =
  stored.language === 'en' || stored.language === 'zh'
    ? stored.language
    : lang(chrome.i18n.getUILanguage())
document.documentElement.lang = language
document.querySelector('p')!.textContent = strings(language).idle
