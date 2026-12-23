// The name of a role as people reading English expect it. Wikidata's labels fall back to any language, so some say
// "le juge" or "браконьер"; no name at all reads better than those.
const SELF = /^(self|him ?self|her ?self|themselves|themself|(him|her)self\s*[-–(,].*)$/i;
const FOREIGN = /^(l['’]|(le|la|les|un|une|des|du|der|die|das|ein|eine|el|los|las|il|lo|gli|père|mère|matka|pan|pani|fru|herr) )/;

export function characterName(text = '') {
  const s = text.trim();
  if (!/\p{Script=Latin}/u.test(s) || /^https?:|^(tbd|tba|unknown|uncredited)$|^Q\d+$/i.test(s)) return '';
  if (SELF.test(s)) return 'Self';
  if (!/^\p{Ll}/u.test(s)) return s;                    // a name, in whatever language
  if (FOREIGN.test(s) || /[^\x00-\x7f“”‘’–—]/.test(s)) return ''; // "le juge", "pielęgniarka"
  return /^(\S*\p{Lu}|al-|de |van |von )/u.test(s) ? s : s[0].toUpperCase() + s.slice(1); // "al'Lan Mandragoran", "von Trapp"
}
