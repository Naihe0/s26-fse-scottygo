// How routes, stops and destinations read to a rider. PRT publishes them in
// capitals: "MCKNIGHT FLYER", "FORBES AVE + MURRAY AVE FS", "INBOUND-DOWNTOWN".

/** CMU shuttle stops are identified by UUID; PRT stops by a posted number. */
export function isShuttleStopId(stopId: string): boolean {
  return /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(stopId);
}

/** Initials and codes that stay in capitals. */
const INITIALS = new Set(
  (
    'AGH BP CCAC CVS HOV IKEA II III IV PA PAT PPG PRTX RIDC SHJ TGI UPMC US ' +
    'USPS VA VFD VFW YMCA YWCA'
  ).split(' ')
);

const SMALL_WORDS = new Set(
  'and at by for from in near of on opposite or the to via'.split(' ')
);

/** Abbreviations a rider is unlikely to recognize. */
const FULL_WORDS = new Map([
  ['DRVWY', 'Driveway'],
  ['DRWY', 'Driveway'],
  ['ENT', 'Entrance'],
  ['FS', 'far side'],
  ['NS', 'near side'],
  ['OPP', 'opposite'],
  ['PNR', 'Park & Ride']
]);

const mostlyCapitals = (text: string): boolean =>
  (text.match(/[A-Z]/g)?.length ?? 0) > (text.match(/[a-z]/g)?.length ?? 0);

const capitalize = (word: string): string =>
  word.charAt(0).toUpperCase() + word.slice(1);

/** One part of a word: "MCKNIGHT", "K" and "MART", "CHILDREN'S", "5TH". */
function readablePart(part: string): string {
  const letters = part.replace(/[^A-Z]/g, '');
  if (letters.length < 2 && !/^\d/.test(part)) return part;
  if (INITIALS.has(letters) && letters === part) return part;
  const lower = part.toLowerCase();
  if (/^\d/.test(part)) return lower;
  if (/^MC[A-Z]{3}/i.test(part)) return `Mc${capitalize(lower.slice(2))}`;
  return capitalize(lower).replace(
    /^([OD]')([a-z])/,
    (_match, start, letter) => start + letter.toUpperCase()
  );
}

function readableWord(word: string, index: number): string {
  if (/[a-z]/.test(word) && !mostlyCapitals(word)) return word;
  const [, open, core, close] = /^(\W*)(.*?)(\W*)$/.exec(word)!;
  const lower = core.toLowerCase();
  const text =
    index > 0 && SMALL_WORDS.has(lower)
      ? lower
      : (FULL_WORDS.get(core) ?? core.replace(/[^/-]+/g, readablePart));
  return open + text + close;
}

/**
 * Capitalize a name that was published in capitals. Other names, such as a
 * shuttle's or one already formatted here, are only trimmed.
 */
export function readableName(text: string): string {
  const trimmed = text.replace(/\s+/g, ' ').trim();
  return mostlyCapitals(trimmed)
    ? trimmed.split(' ').map(readableWord).join(' ')
    : trimmed;
}

/** "FORBES AVE + MURRAY AVE FS" → "Forbes Ave at Murray Ave, far side". */
export function readableStopName(name: string): string {
  const spaced = name
    .replace(/\s*\+\s*/g, ' AT ')
    .replace(/\s*\(\s*/g, ' (')
    .replace(/# (?=\d)/g, '#')
    .replace(/\b([FN])\.S\./g, '$1S');
  return readableName(spaced).replace(/([^,]) ((?:far|near) side\b)/, '$1, $2');
}

/** "OUTBOUND-BRADDOCK HILLS" → "Braddock Hills". */
export function readableDestination(headsign: string): string {
  return readableName(headsign.replace(/^\s*(?:inbound|outbound)\s*-\s*/i, ''));
}
