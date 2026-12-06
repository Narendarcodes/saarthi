/** Locale bundles for the built-in plugins settings section. */

/** Locale keys the section renders. */
export type PluginsSettingsLocaleKey = 'nav' | 'title' | 'intro' | 'tabs' | 'empty'

/** English copy. */
export const en: Record<PluginsSettingsLocaleKey, string> = {
  nav: 'Built-in plugins',
  title: 'Built-in plugins',
  intro: 'Inspect the plugins this deployment ships.',
  tabs: 'Plugin views',
  empty: 'This deployment exposes no plugin views.',
}

/** Hindi dictionary (Saarthi; partial keys fall back to English). */
export const hi = {
  nav: 'प्लगिन',
  title: 'प्लगिन',
  intro: 'इस परिनियोजन में स्थापित प्लगिन कॉन्फ़िगर और निरीक्षित करें।',
  tabs: 'प्लगिन दृश्य',
  empty: 'यह परिनियोजन कोई प्लगिन सेटिंग्स उजागर नहीं करता।',
} satisfies Partial<Record<keyof typeof en, string>>

/** Telugu dictionary (Saarthi; partial keys fall back to English). */
export const te = {
  nav: 'ప్లగిన్లు',
  title: 'ప్లగిన్లు',
  intro: 'ఈ విస్తరణలో ఇన్‌స్టాల్ చేసిన ప్లగిన్లను కాన్ఫిగర్ చేయండి మరియు పరిశీలించండి.',
  tabs: 'ప్లగిన్ వీక్షణలు',
  empty: 'ఈ విస్తరణ ఏ ప్లగిన్ సెట్టింగ్‌లను బహిర్గతం చేయదు.',
} satisfies Partial<Record<keyof typeof en, string>>

/** Japanese copy, checked against the English keys. */
export const ja = {
  'nav': '組み込みプラグイン',
  'title': '組み込みプラグイン',
  'intro': 'このデプロイメントに含まれるプラグインを確認します。',
  'tabs': 'プラグインビュー',
  'empty': 'このデプロイメントにはプラグインビューがありません。',
} satisfies Record<keyof typeof en, string>

/** Spanish dictionary, checked against the English keys. */
export const es = {
  nav: 'Complementos integrados',
  title: 'Complementos integrados',
  intro: 'Inspeccione los complementos que incluye esta implementación.',
  tabs: 'Vistas de complementos',
  empty: 'Esta implementación no expone vistas de complementos.',
} satisfies Record<keyof typeof en, string>

/** French dictionary, checked against the English keys. */
export const fr = {
  nav: 'Plugins intégrés',
  title: 'Plugins intégrés',
  intro: 'Inspectez les plugins fournis par ce déploiement.',
  tabs: 'Vues des plugins',
  empty: "Ce déploiement n'expose aucune vue de plugin.",
} satisfies Record<keyof typeof en, string>

/** German dictionary, checked against the English keys. */
export const de = {
  nav: 'Integrierte Plugins',
  title: 'Integrierte Plugins',
  intro: 'Überprüfen Sie die Plugins, die mit dieser Bereitstellung geliefert werden.',
  tabs: 'Plugin-Ansichten',
  empty: 'Diese Bereitstellung stellt keine Plugin-Ansichten bereit.',
} satisfies Record<keyof typeof en, string>

/** Russian dictionary, checked against the English keys. */
export const ru = {
  nav: 'Встроенные плагины',
  title: 'Встроенные плагины',
  intro: 'Проверьте плагины, поставляемые в этом развертывании.',
  tabs: 'Просмотры плагинов',
  empty: 'Это развертывание не предоставляет никаких представлений плагинов.',
} satisfies Record<keyof typeof en, string>

/** Portuguese dictionary, checked against the English keys. */
export const pt = {
  nav: 'Plug-ins integrados',
  title: 'Plug-ins integrados',
  intro: 'Inspecione os plug-ins fornecidos por esta implantação.',
  tabs: 'Visualizações de plug-in',
  empty: 'Esta implantação não expõe visualizações de plug-ins.',
} satisfies Record<keyof typeof en, string>
