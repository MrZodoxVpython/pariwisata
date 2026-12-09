import { useEffect, useRef } from 'react';
import { useApp } from '../context/AppContext';
import { createDomTranslator } from '../lib/domTranslate';
import { setZhDictionary, hasZhDictionary } from '../lib/i18n';
import { setZhContent } from '../lib/content-dictionary';

const ATTRS = ['placeholder', 'title', 'aria-label', 'alt'];

// Chinese dictionaries (~50 KB of source) are split into their own chunk and
// fetched only when someone actually selects 中文.
async function loadChineseDictionaries() {
  if (hasZhDictionary()) return;
  const [i18nZh, contentZh] = await Promise.all([
    import('../lib/i18n.zh.js'),
    import('../lib/content-dictionary.zh.js'),
  ]);
  setZhDictionary(i18nZh.ZH_DICTIONARY);
  setZhContent(contentZh.ZH_CONTENT);
}

// Mounts once inside the public app and keeps the DOM in sync with the selected
// language. A MutationObserver re-applies translations when React renders new
// content (route changes, dialogs, data loading), so no component needs to know
// about the language at all.
export default function LanguageTranslator() {
  const { language, bumpI18n } = useApp();
  const translatorRef = useRef(null);

  useEffect(() => {
    const translator = createDomTranslator(document.body);
    translatorRef.current = translator;

    let scheduled = false;
    const observer = new MutationObserver(() => {
      if (scheduled) return;
      scheduled = true;
      requestAnimationFrame(() => {
        scheduled = false;
        translator.run();
      });
    });

    observer.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ATTRS,
    });

    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (language !== 'zh') return;
    loadChineseDictionaries()
      .then(() => {
        // Force one re-render so database content picks up the newly loaded
        // fallback dictionary (localize* runs during render, not in the DOM walk).
        bumpI18n();
      })
      .catch(() => {
        /* stay on English if the chunk fails to load */
      });
  }, [language, bumpI18n]);

  useEffect(() => {
    const translator = translatorRef.current;
    if (!translator) return;
    translator.setLanguage(language);
    translator.run();
  }, [language]);

  return null;
}
