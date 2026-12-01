'use strict';
const dictionaries = Object.fromEntries(['ko', 'ja', 'en'].map(lang =>
  [lang, require(`../i18n/${lang}.json`)]));
function createTranslator(locale = 'en') {
  const lang = String(locale).toLowerCase().split('-')[0];
  const dictionary = dictionaries[lang] || dictionaries.en;
  return (key, values = {}) => {
    const text = dictionary[key];
    if (typeof text !== 'string') throw Object.assign(new Error(), { code: 'I18N_KEY_MISSING', key });
    return text.replace(/\{(\w+)\}/g, (_, name) => String(values[name] ?? `{${name}}`));
  };
}
module.exports = { createTranslator };
