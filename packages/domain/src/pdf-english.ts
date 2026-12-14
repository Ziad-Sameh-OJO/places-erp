/**
 * client 14/12 «أي PDF يطلع فقط باللغة الإنجليزية»: what the files sent to clients show, in English. The areas and
 * finishings on the settings lists are Arabic: the known ones have their English name; anything else (a new area, an
 * Arabic name) is spelled in Latin letters, so no Arabic is ever printed.
 */
const KNOWN: Record<string, string> = {
  // areas
  "التجمع الخامس": "Fifth Settlement", "التجمع": "New Cairo", "القاهرة الجديدة": "New Cairo", "الشيخ زايد": "Sheikh Zayed", "زايد": "Sheikh Zayed", // ar-only: the Arabic values on the lists, matched to their English name
  "أكتوبر": "6th of October", "اكتوبر": "6th of October", "6 أكتوبر": "6th of October", "العاصمة الإدارية": "New Capital", "العاصمة الادارية": "New Capital", // ar-only: the Arabic values on the lists, matched to their English name
  "المعادي": "Maadi", "مدينة نصر": "Nasr City", "مصر الجديدة": "Heliopolis", "الشيراتون": "Sheraton", "شيراتون": "Sheraton", "وسط البلد": "Downtown", // ar-only: the Arabic values on the lists, matched to their English name
  "مستقبل سيتي": "Mostakbal City", "المقطم": "Mokattam", "الرحاب": "Rehab", "مدينتي": "Madinaty", "الشروق": "El Shorouk", "العبور": "El Obour", // ar-only: the Arabic values on the lists, matched to their English name
  "الزمالك": "Zamalek", "المهندسين": "Mohandessin", "الدقي": "Dokki", "جاردن سيتي": "Garden City", "المنيل": "Manial", "حدائق الأهرام": "Hadayek El Ahram", // ar-only: the Arabic values on the lists, matched to their English name
  "التجمع الأول": "First Settlement", "التجمع الثالث": "Third Settlement", "الساحل الشمالي": "North Coast", "العين السخنة": "Ain Sokhna", // ar-only: the Arabic values on the lists, matched to their English name
  // finishings
  "متشطب": "Finished", "نص تشطيب": "Semi finished", "نصف تشطيب": "Semi finished", "مفروش": "Furnished", "على الطوب": "Core & Shell", // ar-only: the Arabic values on the lists, matched to their English name
  "طوب أحمر": "Core & Shell", "سوبر لوكس": "Super Lux", "الترا سوبر لوكس": "Ultra Super Lux", "مخدوم": "Serviced", // ar-only: the Arabic values on the lists, matched to their English name
};

const LETTERS: Record<string, string> = {
  "ا": "a", "أ": "a", "إ": "e", "آ": "aa", "ب": "b", "ت": "t", "ث": "th", "ج": "g", "ح": "h", "خ": "kh", "د": "d", "ذ": "z", "ر": "r", "ز": "z", // ar-only: the Arabic values on the lists, matched to their English name
  "س": "s", "ش": "sh", "ص": "s", "ض": "d", "ط": "t", "ظ": "z", "ع": "a", "غ": "gh", "ف": "f", "ق": "k", "ك": "k", "ل": "l", "م": "m", "ن": "n", // ar-only: the Arabic values on the lists, matched to their English name
  "ه": "h", "ة": "a", "و": "w", "ي": "y", "ى": "a", "ئ": "e", "ؤ": "o", "ء": "", "،": ",", "؛": ";", "؟": "?", // ar-only: the Arabic values on the lists, matched to their English name
  "٠": "0", "١": "1", "٢": "2", "٣": "3", "٤": "4", "٥": "5", "٦": "6", "٧": "7", "٨": "8", "٩": "9", // ar-only: the Arabic values on the lists, matched to their English name
};
const ARABIC = /[؀-ۿ]/;

/** Latin letters for Arabic text, each word capitalised («منار أحمد» → «Manar Ahmd»); the diacritics are dropped. */
function spell(text: string): string {
  return text.replace(/[ً-ْـ]/g, "").split(/(\s+)/).map((w) => {
    if (!ARABIC.test(w)) return w;
    const latin = [...w].map((c) => LETTERS[c] ?? (ARABIC.test(c) ? "" : c)).join("");
    return latin.charAt(0).toUpperCase() + latin.slice(1);
  }).join("");
}

/** A value as the client's file prints it: its English name when known, else in Latin letters; English stays as is. */
export function pdfEnglish(text: string | null | undefined): string {
  const t = (text ?? "").trim();
  if (!ARABIC.test(t)) return t;
  const known = KNOWN[t] ?? KNOWN[t.replace(/^ال/, "")];
  return known ?? spell(t);
}
