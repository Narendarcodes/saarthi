/** `goal` namespace dictionaries. */

/** The goal namespace key union. */
export type GoalKey = keyof typeof en

/** English dictionary, the key-set source of truth. */
export const en = {
  'phase.active': 'Ongoing Goal',
  'phase.active.disarmed': 'Inactive Goal',
  'phase.paused': 'Paused Goal',
  'phase.blocked': 'Blocked Goal',
  'objective.aria': 'Goal objective',
  'commandInput.aria': 'Command input',
  'action.save': 'Save goal',
  'action.cancel': 'Cancel edit',
  'action.pause': 'Pause goal',
  'action.resume': 'Resume goal',
  'action.edit': 'Edit goal',
  'action.clear': 'Clear goal',
} satisfies Record<GoalKey, string>

/** Hindi dictionary (Saarthi; partial keys fall back to English). */
export const hi = {
  'phase.active': 'जारी लक्ष्य',
  'phase.active.disarmed': 'निष्क्रिय लक्ष्य',
  'phase.paused': 'रोका गया लक्ष्य',
  'phase.blocked': 'अवरुद्ध लक्ष्य',
  'objective.aria': 'लक्ष्य उद्देश्य',
  'commandInput.aria': 'आदेश इनपुट',
  'action.save': 'लक्ष्य सहेजें',
  'action.cancel': 'संपादन रद्द करें',
  'action.pause': 'लक्ष्य रोकें',
  'action.resume': 'लक्ष्य पुनः आरंभ करें',
  'action.edit': 'लक्ष्य संपादित करें',
  'action.clear': 'लक्ष्य साफ़ करें',
} satisfies Partial<Record<keyof typeof en, string>>

/** Telugu dictionary (Saarthi; partial keys fall back to English). */
export const te = {
  'phase.active': 'కొనసాగుతున్న లక్ష్యం',
  'phase.active.disarmed': 'నిష్క్రియ లక్ష్యం',
  'phase.paused': 'ఆపిన లక్ష్యం',
  'phase.blocked': 'నిరోధించబడిన లక్ష్యం',
  'objective.aria': 'లక్ష్య ఉద్దేశం',
  'commandInput.aria': 'ఆదేశ ఇన్‌పుట్',
  'action.save': 'లక్ష్యాన్ని సేవ్ చేయండి',
  'action.cancel': 'సవరణను రద్దు చేయండి',
  'action.pause': 'లక్ష్యాన్ని ఆపండి',
  'action.resume': 'లక్ష్యాన్ని పునఃప్రారంభించండి',
  'action.edit': 'లక్ష్యాన్ని సవరించండి',
  'action.clear': 'లక్ష్యాన్ని తొలగించండి',
} satisfies Partial<Record<keyof typeof en, string>>

/** Japanese copy, checked against the English keys. */
export const ja = {
  'phase.active': '進行中の目標',
  'phase.active.disarmed': '非アクティブな目標',
  'phase.paused': '一時停止中の目標',
  'phase.blocked': 'ブロックされた目標',
  'objective.aria': '目標の目的',
  'commandInput.aria': 'コマンド入力',
  'action.save': '目標を保存',
  'action.cancel': '編集をキャンセル',
  'action.pause': '目標を一時停止',
  'action.resume': '目標を再開',
  'action.edit': '目標を編集',
  'action.clear': '目標をクリア',
} satisfies Record<keyof typeof en, string>

/** Spanish dictionary, checked against the English keys. */
export const es = {
  'phase.active': 'Meta en curso',
  'phase.active.disarmed': 'Meta inactiva',
  'phase.paused': 'Objetivo en pausa',
  'phase.blocked': 'Meta bloqueada',
  'objective.aria': 'Objetivo de meta',
  'commandInput.aria': 'Entrada de comando',
  'action.save': 'Guardar gol',
  'action.cancel': 'Cancelar edición',
  'action.pause': 'Pausar objetivo',
  'action.resume': 'Reanudar objetivo',
  'action.edit': 'Editar objetivo',
  'action.clear': 'Objetivo claro',
} satisfies Record<keyof typeof en, string>

/** French dictionary, checked against the English keys. */
export const fr = {
  'phase.active': 'Objectif continu',
  'phase.active.disarmed': 'Objectif inactif',
  'phase.paused': 'Objectif suspendu',
  'phase.blocked': 'Objectif bloqué',
  'objective.aria': 'Objectif du but',
  'commandInput.aria': 'Entrée de commande',
  'action.save': "Sauvegarder l'objectif",
  'action.cancel': 'Annuler la modification',
  'action.pause': "Suspendre l'objectif",
  'action.resume': "Reprendre l'objectif",
  'action.edit': "Modifier l'objectif",
  'action.clear': 'Objectif clair',
} satisfies Record<keyof typeof en, string>

/** German dictionary, checked against the English keys. */
export const de = {
  'phase.active': 'Fortlaufendes Ziel',
  'phase.active.disarmed': 'Inaktives Ziel',
  'phase.paused': 'Pausiertes Ziel',
  'phase.blocked': 'Blockiertes Ziel',
  'objective.aria': 'Zielziel',
  'commandInput.aria': 'Befehlseingabe',
  'action.save': 'Ziel speichern',
  'action.cancel': 'Bearbeitung abbrechen',
  'action.pause': 'Ziel pausieren',
  'action.resume': 'Ziel fortsetzen',
  'action.edit': 'Ziel bearbeiten',
  'action.clear': 'Klares Ziel',
} satisfies Record<keyof typeof en, string>

/** Russian dictionary, checked against the English keys. */
export const ru = {
  'phase.active': 'Текущая цель',
  'phase.active.disarmed': 'Неактивная цель',
  'phase.paused': 'Приостановленная цель',
  'phase.blocked': 'Заблокированная цель',
  'objective.aria': 'Цель Цель',
  'commandInput.aria': 'Ввод команды',
  'action.save': 'Сохранить цель',
  'action.cancel': 'Отменить редактирование',
  'action.pause': 'Приостановить цель',
  'action.resume': 'Возобновить цель',
  'action.edit': 'Изменить цель',
  'action.clear': 'Четкая цель',
} satisfies Record<keyof typeof en, string>

/** Portuguese dictionary, checked against the English keys. */
export const pt = {
  'phase.active': 'Meta contínua',
  'phase.active.disarmed': 'Meta inativa',
  'phase.paused': 'Meta pausada',
  'phase.blocked': 'Meta bloqueada',
  'objective.aria': 'Objetivo da meta',
  'commandInput.aria': 'Entrada de comando',
  'action.save': 'Salvar meta',
  'action.cancel': 'Cancelar edição',
  'action.pause': 'Pausar meta',
  'action.resume': 'Retomar meta',
  'action.edit': 'Editar meta',
  'action.clear': 'Objetivo claro',
} satisfies Record<keyof typeof en, string>
