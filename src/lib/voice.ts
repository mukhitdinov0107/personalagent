// Things written about the user read in the second person ("You prefer 45 min sessions"), never
// the clinical "User prefers…" (docs/DESIGN.md §6). Isomorphic: the assistant's writes go through
// it, and a page can use it to show rows stored before the rule.
//
// It rewrites only what it reads with confidence and leaves the rest as written: "User" as the
// subject of a verb it knows ("User interviews showed…", "User feedback:" and "User-facing" are about
// users, not the user), "User's", and the user's own pronouns when nobody, and nothing plural, named
// before them could own them instead.

/**
 * Verbs a statement about someone starts with, in the base form. Words as often nouns after "User"
 * (interview, test, research, review, visit, call, sign, feedback) are left out on purpose.
 */
const VERBS = (
  "aim ask attend avoid believe build buy care check code come commit commute cook cram cycle decide depend dislike do " +
  "drink drive eat email enjoy exercise expect experience fall feel find finish focus forget freelance gain get give go " +
  "gravitate hate have help hope intend journal juggle keep know learn leave lift like listen live lose love make manage " +
  "meditate meet mention miss need own pay plan play practice practise prefer prepare prioritise prioritize procrastinate " +
  "put quiz read rely remember report run save say schedule seem sit skip sleep speak spend start stay stop struggle " +
  "study swim switch take teach tell tend think track train travel try understand use value wait wake walk want watch wear " +
  "wish work worry write"
).split(" ");

/** Third-person and past forms the spelling rules don't give. */
const IRREGULAR: Record<string, [third: string, past: string]> = {
  have: ["has", "had"], do: ["does", "did"], go: ["goes", "went"], quiz: ["quizzes", "quizzed"], build: ["builds", "built"],
  buy: ["buys", "bought"], come: ["comes", "came"], drink: ["drinks", "drank"], drive: ["drives", "drove"], eat: ["eats", "ate"],
  fall: ["falls", "fell"], feel: ["feels", "felt"], find: ["finds", "found"], forget: ["forgets", "forgot"], get: ["gets", "got"],
  give: ["gives", "gave"], keep: ["keeps", "kept"], know: ["knows", "knew"], leave: ["leaves", "left"], lose: ["loses", "lost"],
  make: ["makes", "made"], meet: ["meets", "met"], pay: ["pays", "paid"], put: ["puts", "put"], read: ["reads", "read"],
  run: ["runs", "ran"], say: ["says", "said"], sit: ["sits", "sat"], sleep: ["sleeps", "slept"], speak: ["speaks", "spoke"],
  spend: ["spends", "spent"], swim: ["swims", "swam"], take: ["takes", "took"], teach: ["teaches", "taught"],
  tell: ["tells", "told"], think: ["thinks", "thought"], understand: ["understands", "understood"], wake: ["wakes", "woke"],
  wear: ["wears", "wore"], write: ["writes", "wrote"],
};
/** Verbs that double their last letter before -ed ("planned"). */
const DOUBLED = new Set(["commit", "cram", "plan", "prefer", "skip", "stop"]);

const third = (v: string) =>
  IRREGULAR[v]?.[0] ?? (/(?:s|sh|ch|x|z|o)$/.test(v) ? `${v}es` : /[^aeiou]y$/.test(v) ? `${v.slice(0, -1)}ies` : `${v}s`);
const past = (v: string) =>
  IRREGULAR[v]?.[1] ??
  (v.endsWith("e") ? `${v}d` : /[^aeiou]y$/.test(v) ? `${v.slice(0, -1)}ied` : DOUBLED.has(v) ? `${v}${v.slice(-1)}ed` : `${v}ed`);

const MODALS = ["can", "could", "will", "would", "should", "shall", "may", "might", "must", "cannot", "can't", "couldn't", "won't", "wouldn't", "shouldn't", "didn't", "hadn't"];

/** A verb after a singular subject ("User", "he") -> the same verb after "you". */
const AFTER_ONE = new Map<string, string>([
  ["is", "are"], ["was", "were"], ["isn't", "aren't"], ["wasn't", "weren't"], ["hasn't", "haven't"], ["doesn't", "don't"],
  ...MODALS.map((m): [string, string] => [m, m]),
  ...VERBS.flatMap((v): [string, string][] => [[third(v), v], [past(v), past(v)]]),
]);
/** Verbs that already agree after "they", and so after "you". */
const AFTER_THEY = new Set(["are", "were", "aren't", "weren't", "haven't", "don't", ...MODALS, ...VERBS, ...VERBS.map(past)]);

/**
 * A verb after "he" or "she" (or a second verb of the user's, "…and reviews them") -> the form after
 * "you". Any verb there, so this goes by spelling; undefined when the word doesn't read as a verb.
 */
function afterYou(v: string): string | undefined {
  const known = AFTER_ONE.get(v);
  if (known) return known;
  if (!/^[a-z]{3,}$/.test(v)) return undefined;
  if (v === "focuses") return "focus";
  if (/[^aeiou]ies$/.test(v)) return `${v.slice(0, -3)}y`;
  if (/(?:ss|sh|ch|x|zz|o)es$/.test(v)) return v.slice(0, -2);
  if (/[^s]s$/.test(v) && !/(?:us|is)$/.test(v)) return v.slice(0, -1);
  if (/ed$/.test(v)) return v;
  return undefined;
}

/** After "User needs" or "User reports", these show the two words were a noun ("User needs are unclear"). */
const NOUN_NEXT = new Set(
  "are were is was have has show shows showed suggest suggests suggested indicate indicates indicated include includes say says said seem seems vary varies doubled dropped grew rose fell".split(" "),
);
/** Words that sit between a subject and its verb ("User often skips…"). */
const ADVERB = /^(?:always|often|usually|never|sometimes|rarely|seldom|still|also|typically|generally|mostly|mainly|regularly|currently|already|really|only|just|now|recently|frequently|consistently|then)$/;
/** Words after an object ("visits her monthly", "remind the user to…"). */
const OBJECT_NEXT = new Set(
  "to at in on for with about and or but when if every each monthly weekly daily often back up out again too more less that this the a an before after during because so as by from into over".split(" "),
);
/** Words after a verb that make it one ("…and reviews them daily"). */
const VERB_OBJECT = new Set("them it him her me us their his my your our its".split(" "));

const PRONOUN: Record<string, string> = {
  they: "you", them: "you", their: "your", theirs: "yours", themselves: "yourself", themself: "yourself",
  "they're": "you're", "they've": "you've", "they'll": "you'll", "they'd": "you'd",
  he: "you", him: "you", his: "your", himself: "yourself",
  she: "you", her: "your", hers: "yours", herself: "yourself",
};
const family = (p: string) => (/^(?:he|him|his|himself)$/.test(p) ? "he" : /^(?:she|her|hers|herself)$/.test(p) ? "she" : "they");

/** Someone other than the user, who could own a pronoun that follows. */
const PERSON =
  /^(?:prof|professor|instructor|teacher|tas?|manager|boss|friend|roommate|co-?founder|partner|coach|mentor|colleague|teammate|classmate|parent|doctor|dr|therapist|advisor|adviser|tutor|client|customer|recruiter|interviewer|landlord|people|team|group|family)s?$/;
const SHE = /^(?:girlfriend|wife|mother|mom|mum|sister|daughter|aunt|grandma|grandmother|niece|mrs|ms|woman|girl)s?$/;
const HE = /^(?:boyfriend|husband|father|dad|brother|son|uncle|grandpa|grandfather|nephew|mr|man|guy|boy)s?$/;
/** Words ending in -s that aren't plural nouns. */
const NOT_PLURAL =
  /^(?:always|sometimes|perhaps|towards|afterwards|besides|unless|whereas|across|plus|thus|yes|less|news|nowadays|hers|yours|ours|theirs|this|focus|campus|status|bonus|syllabus|thesis|basis|analysis|crisis|series|means)$/;
/** Capitalised words that aren't anyone: days and months. A name after "in", "at"… is a place. */
const NOT_A_NAME =
  /^(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|tues|wed|thu|thurs|fri|sat|sun|january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec|i)$/;
const PLACE_BEFORE = /^(?:in|at|near|around|across|outside|inside|within|on|using|via)$/;

const LEAD = /^[("'“‘]+/;
const TRAIL = /[)"'”’.,;:!?]+$/;
/** A word as looked up: no punctuation around it, lower case, straight apostrophes. */
const key = (w: string | undefined) => (w ?? "").replace(LEAD, "").replace(TRAIL, "").toLowerCase().replace(/’/g, "'");

/** `word` with its core replaced by `to`, keeping the punctuation around it, a capital and curly apostrophes. */
function swap(word: string, to: string): string {
  const head = LEAD.exec(word)?.[0] ?? "";
  const tail = TRAIL.exec(word.slice(head.length))?.[0] ?? "";
  const core = word.slice(head.length, word.length - tail.length);
  let out = /^[A-Z]/.test(core) ? to[0].toUpperCase() + to.slice(1) : to;
  if (core.includes("’")) out = out.replace(/'/g, "’");
  return head + out + tail;
}

/**
 * Rewrites what a text says about "User"/"the user" into the second person: the subject and its
 * verbs ("User prefers…" -> "You prefer…", "The user is…" -> "You are…"), "User's" -> "Your", and the
 * user's pronouns after that ("User does their best work…" -> "You do your best work…"). Text already
 * in the second person, or about users in general, comes back as written.
 */
export function secondPerson(text: string): string {
  if (!/\buser/i.test(text)) return text;
  const t = text.split(/(\s+)/); // words at even indexes, the whitespace between them at odd ones
  const next = (i: number) => {
    for (let j = i + 2; j < t.length; j += 2) if (t[j]) return j;
    return t.length;
  };
  const verbAt = (i: number) => {
    let v = next(i);
    while (v < t.length && ADVERB.test(key(t[v]))) v = next(v);
    return v;
  };
  const blocked = { they: false, he: false, she: false };
  let seen = false; // the user was named, so later pronouns may be theirs
  let subject = false; // "you" is the subject of this clause, so "…and finds" becomes "…and find"
  let start = true;
  let prev = "";
  let prevRaw = "";

  for (let i = 0; i < t.length; i += 2) {
    const w = t[i];
    if (!w) continue;
    const k = key(w);
    const before = prevRaw;
    prevRaw = w;
    const atStart = start;
    start = /[.!?;][)"'”’]*$/.test(w);
    const clauseEnds = /[.!?;:][)"'”’]*$/.test(w);
    const done = (to: number) => {
      prev = key(t[to]);
      prevRaw = t[to];
      if (/[.!?;:][)"'”’]*$/.test(t[to])) subject = false;
      start = /[.!?;][)"'”’]*$/.test(t[to]);
      return to;
    };

    // The user named: "User …", "The user …", "the user's …".
    const isThe = /^the$/i.test(w) && /^user(?:['’]s)?$/i.test(t[next(i)] ?? "");
    if (isThe || (atStart && /^user(?:['’]s)?$/i.test(w))) {
      const at = isThe ? next(i) : i;
      const name = (to: string) => {
        t[i] = /^[A-Z]/.test(w) ? to[0].toUpperCase() + to.slice(1) : to;
        if (at !== i) t[i + 1] = t[at] = "";
        seen = true;
      };
      if (key(t[at]) === "user's") {
        name("your");
        i = done(at);
        continue;
      }
      if (key(t[next(at)]) === "and") {
        name("you");
        i = done(at);
        continue;
      }
      const v = verbAt(at);
      const verb = key(t[v]);
      const to = t[v]?.endsWith(":") ? undefined : AFTER_ONE.get(verb);
      const nounish = /s$/.test(verb) && !/^(?:is|has|does|was)$/.test(verb) && NOUN_NEXT.has(key(t[next(v)]));
      if (to && !nounish) {
        name("you");
        t[v] = swap(t[v], to);
        subject = true;
        i = done(v);
        continue;
      }
      // "remind the user to…": the user as an object.
      if (isThe && (TRAIL.test(t[at]) || OBJECT_NEXT.has(key(t[next(at)])))) {
        name("you");
        i = done(at);
        continue;
      }
    }

    // A second verb of the same subject: "You have 5 courses and finds them…" -> "…and find them…".
    if (subject && before.endsWith(",") && /s$/.test(k) && AFTER_ONE.has(k)) {
      t[i] = swap(w, AFTER_ONE.get(k)!);
      prev = k;
      continue;
    }
    if (subject && /^(?:and|or|but)$/.test(k)) {
      const v = verbAt(i);
      const verb = key(t[v]);
      const to = AFTER_ONE.get(verb) ?? (/s$/.test(verb) && VERB_OBJECT.has(key(t[next(v)])) ? afterYou(verb) : undefined);
      if (to && to !== verb) {
        t[v] = swap(t[v], to);
        i = done(v);
        continue;
      }
    }

    // The user's pronouns, once nobody else could own them.
    if (seen && k in PRONOUN && !blocked[family(k)]) {
      const v = verbAt(i);
      if (k === "they") {
        if (AFTER_THEY.has(key(t[v]))) {
          t[i] = swap(w, "you");
          subject = true;
        }
      } else if (k === "he" || k === "she") {
        const to = afterYou(key(t[v]));
        if (to) {
          t[i] = swap(w, "you");
          t[v] = swap(t[v], to);
          subject = true;
          i = done(v);
          continue;
        }
      } else if (k === "her") {
        t[i] = swap(w, TRAIL.test(w) || next(i) >= t.length || OBJECT_NEXT.has(key(t[next(i)])) ? "you" : "your");
      } else t[i] = swap(w, PRONOUN[k]);
      prev = k;
      if (clauseEnds) subject = false;
      continue;
    }

    // Anyone, or anything plural, a later pronoun could mean instead.
    const core = w.replace(LEAD, "").replace(TRAIL, "");
    if (PERSON.test(k)) blocked.they = blocked.he = blocked.she = true;
    if (SHE.test(k)) blocked.she = blocked.they = true;
    if (HE.test(k)) blocked.he = blocked.they = true;
    if (/^[A-Z][a-z]+$/.test(core) && !atStart && !NOT_A_NAME.test(k) && !PLACE_BEFORE.test(prev)) blocked.they = blocked.he = blocked.she = true;
    if (/^[a-z]{3,}s$/.test(k) && !/(?:ss|us|is|ics)$/.test(k) && !NOT_PLURAL.test(k) && !AFTER_ONE.has(k)) blocked.they = true;
    prev = k;
    if (clauseEnds) subject = false;
  }
  return t.join("");
}

