// Most descriptions are the opening of a Wikipedia article: "X is a 2014 film directed by …, starring …". The film page
// says all of that just above, so a description opens with the first sentence that tells what happens.

const TELLS = /\b(follows|centers|centres|revolves|focuses|chronicles|depicts|narrates|recounts|concerns)\b|\b(tells|telling) (the|a|of|an)\b|\b(plot|storyline|[Tt]he story)\b|\b[Ss]et (in|on|during|against|within|at)\b|\b[Ii]n (the|this) film,|\bstars?\b.{3,80}? as (a|an|the|two|three|one)\b|\bstars?\b.{3,120}? as .{3,60}?(\b(who|whose)\b|, (a|an|the)\b)|\bis about\b/;
/** A last word that ends in a full stop without ending the sentence: "J. K. Simmons", "Martin Luther King Jr. leads". */
const SHORT = /(^|[\s("“.])([A-Z]|Mr|Mrs|Ms|Dr|St|Jr|Sr|Lt|Col|Gen|Capt|Sgt|Prof|Rev|Mt|vs|No|Vol)\.$/;

function sentences(text) {
  const out = [];
  let from = 0;
  for (const m of text.matchAll(/[.!?]["”’)]*\s+(?=["“‘(]?[\p{Lu}\d])/gu)) {
    const end = m.index + m[0].length;
    if (SHORT.test(text.slice(from, m.index + 1))) continue;
    out.push(text.slice(from, end));
    from = end;
  }
  return [...out, text.slice(from)];
}

/** The description from where the story starts, or all of it when no sentence clearly tells one. */
export function storyOf(text) {
  const all = sentences(text);
  let at = all.findIndex((s) => TELLS.test(s));
  if (at > 0 && /^(He|She|They|His|Her|Their)\b/.test(all[at])) at--; // whoever that is was named just before
  const story = at > 0 ? all.slice(at).join('') : '';
  return story.length > 60 ? story : text; // the bundled descriptions are cut short, sometimes just as it begins
}
