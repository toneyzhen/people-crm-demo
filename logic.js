// ============================================================
// logic.js — plain helpers with no page or network access, so
// test/logic.test.mjs can run them directly.
// ============================================================

// ----------------------------------------------------------------
// Helpers
// ----------------------------------------------------------------
// Random v4 UUID (the Supabase `people.id` column is a uuid). Falls back to
// getRandomValues because randomUUID only exists on https/localhost pages.
export function id() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' +
    h.slice(16, 20) + '-' + h.slice(20);
}

function isUUID(s) {
  return typeof s === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
}

export function initials(name) {
  return escapeHTML(
    name
      .split(' ')
      .filter(Boolean)
      .slice(0, 2)
      .map((n) => [...n][0].toUpperCase()) // [...n] keeps an emoji whole
      .join('') || '?'
  );
}

// The letter a name is filed under in an A–Z list: accents dropped, so Émile
// sits with E. Names that don't start with a letter go under #.
export function nameLetter(name) {
  const first = [...String(name ?? '').trim()][0] || '';
  const letter = first.normalize('NFD')[0]?.toUpperCase()[0] || '';
  return /\p{L}/u.test(letter) ? letter : '#';
}

// ----------------------------------------------------------------
// Finding people by what's typed in the top box
// ----------------------------------------------------------------
// Names compared the way people type them: capitals, accents and extra spaces ignored.
const fold = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

// People whose name, or a word in it, starts with what's typed. Best first.
export function matchPeople(people, typed, limit = 5) {
  const q = fold(typed);
  if (!q) return [];
  return people
    .map((p) => {
      const name = fold(p.name);
      if (name.startsWith(q)) return [0, p];
      return name.split(/\s+/).some((w) => w.startsWith(q)) ? [1, p] : null;
    })
    .filter(Boolean)
    .sort((a, b) => a[0] - b[0] || fold(a[1].name).localeCompare(fold(b[1].name)))
    .slice(0, limit)
    .map(([, p]) => p);
}

// "Sam: had coffee" -> { name: 'Sam', note: 'had coffee' }. Null for anything
// else, so a plain name still just adds a person.
export function parseCapture(text) {
  const m = String(text).match(/^([^:]+):([^]+)$/);
  if (!m || !m[1].trim() || !m[2].trim()) return null;
  return { name: m[1].trim(), note: m[2].trim() };
}

// Who a name typed before ":" means. The closest kind of match wins: the whole
// name, then whole words from the start ("Sam" for Sam Ortiz, not Samantha),
// then any name that starts that way. More than one means ask; none, someone new.
export function findByName(people, name) {
  const q = fold(name);
  if (!q) return [];
  const tiers = [
    (n) => n === q,
    (n) => (n + ' ').startsWith(q + ' '),
    (n) => n.startsWith(q),
  ];
  for (const fits of tiers) {
    const found = people.filter((p) => fits(fold(p.name)));
    if (found.length) return found;
  }
  return [];
}

export function escapeHTML(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[c]));
}

// ----------------------------------------------------------------
// Date helpers (for the Home dashboard)
// ----------------------------------------------------------------
// Parse a date string as a LOCAL date (avoids timezone off-by-one).
// Accepts 'YYYY-MM-DD' and the yearless birthday form '--MM-DD'.
export function parseDate(str) {
  if (!str) return null;
  let m = str.match(/^--(\d{2})-(\d{2})$/);
  if (m) return new Date(2000, Number(m[1]) - 1, Number(m[2])); // placeholder year
  m = str.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return null;
}

// True if a birthday string carries a known year (not the --MM-DD form)
export function hasBirthYear(str) {
  return !!str && !str.startsWith('--');
}

// Break a stored birthday into { year, month, day } strings for the editor
export function splitBirthday(str) {
  if (!str) return { year: '', month: '', day: '' };
  let m = str.match(/^--(\d{2})-(\d{2})$/);
  if (m) return { year: '', month: m[1], day: m[2] };
  m = str.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return { year: m[1], month: m[2], day: m[3] };
  return { year: '', month: '', day: '' };
}

// Compose a birthday string from editor parts. Month+day required;
// year optional -> yearless '--MM-DD'.
export function composeBirthday(year, month, day) {
  if (!month || !day) return '';
  const mm = String(month).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  return /^\d{4}$/.test(year) ? year + '-' + mm + '-' + dd : '--' + mm + '-' + dd;
}

// Human-readable birthday for display, e.g. "April 18, 1992" or "April 18"
export function formatBirthday(str) {
  const b = splitBirthday(str);
  if (!b.month || !b.day) return '';
  const monthNames = ['January','February','March','April','May','June',
    'July','August','September','October','November','December'];
  const name = monthNames[parseInt(b.month, 10) - 1] || '';
  const day = parseInt(b.day, 10);
  return name + ' ' + day + (b.year ? ', ' + b.year : '');
}

// Does this date exist? With no year, February 29 counts as real.
export function isRealDate(year, month, day) {
  const d = new Date(Number(year) || 2000, Number(month) - 1, Number(day));
  return d.getMonth() === Number(month) - 1 && d.getDate() === Number(day);
}

export function startOfToday() {
  const t = new Date();
  t.setHours(0, 0, 0, 0);
  return t;
}

export function daysBetween(a, b) {
  return Math.round((b - a) / 86400000);
}

// Next time a month/day recurs on or after `from` (for birthdays & yearly reminders)
// Month and day come from the text, not the saved year, so February 29 saved
// in a year without one still lands on the 29th in leap years.
export function nextOccurrence(dateStr, from) {
  const m = String(dateStr ?? '').match(/^(?:\d{4}|-)-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const month = Number(m[1]) - 1;
  const day = Number(m[2]);
  let next = new Date(from.getFullYear(), month, day);
  if (next < from) next = new Date(from.getFullYear() + 1, month, day);
  return next;
}

// Next due date of a yearly reminder. A date already moved to a future
// year stays as saved, so ticking it off takes effect. One missed in the
// last 30 days is still due, so it shows as overdue instead of vanishing.
export function nextDue(dateStr, today) {
  const saved = parseDate(dateStr);
  const overdueFrom = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 30);
  return nextOccurrence(dateStr, saved > today ? saved : overdueFrom);
}

// Where a yearly reminder stands: its date this time round, whether that was
// ticked off (`doneFor` holds the date that was done), and when it comes up
// next. A done one stays done until 30 days after its date, then next year's
// comes up unticked. Null if it has no usable date.
export function yearlyStatus(reminder, today) {
  const due = nextDue(reminder.date, today);
  if (!due) return null;
  const done = reminder.doneFor === formatDate(due);
  const dayAfter = new Date(due.getFullYear(), due.getMonth(), due.getDate() + 1);
  return { due, done, next: done ? nextOccurrence(reminder.date, dayAfter) : due };
}

// Is there nothing left to do for this reminder right now?
export function reminderDone(reminder, today) {
  return reminder.recurring ? !!yearlyStatus(reminder, today)?.done : !!reminder.completed;
}

// Format a Date as local 'YYYY-MM-DD'
export function formatDate(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return y + '-' + m + '-' + day;
}

// Human-friendly "in N days" / "today" / "tomorrow" / "N days ago"
export function relativeDays(days) {
  if (days === 0) return 'today';
  if (days === 1) return 'tomorrow';
  if (days === -1) return 'yesterday';
  if (days > 0) return 'in ' + days + ' days';
  return Math.abs(days) + ' days ago';
}

// ----------------------------------------------------------------
// New people
// ----------------------------------------------------------------
export function blankPerson(name) {
  return {
    id: id(),
    name,
    nicknames: '',
    howWeMet: '',
    whereLive: '',
    contact: '',
    birthday: '',
    facts: '',
    notes: [],
    reminders: [],
    createdAt: new Date().toISOString(),
  };
}

// Shared normalizer (defaults + legacy migration), used by the local
// loader, the cloud loader and import. Fills in missing fields, gives
// every person a unique UUID (older data used short random ids), and
// makes nested ids safe to put in HTML attributes.
export function normalizeState(loaded) {
  loaded = loaded || {};
  const defaults = { birthdayWindow: 30, reminderWindow: 14 };
  const settings = Object.assign({}, defaults, loaded.settings || {});
  Object.keys(defaults).forEach((k) => {
    const n = parseInt(settings[k], 10);
    settings[k] = isNaN(n) || n < 1 ? defaults[k] : n;
  });
  // Islands are friend groups, and a person can be on one (`island` holds its
  // id). New accounts start with three to rename. Their ids are fixed, so two
  // devices setting them up at once still agree.
  const islands = Array.isArray(settings.islands)
    ? settings.islands.filter((i) => i && typeof i === 'object')
    : [1, 2, 3].map((n) => ({ id: 'island-' + n, name: 'Island ' + n }));
  settings.islands = islands.map((i) => ({
    id: typeof i.id === 'string' && /^[\w-]{1,64}$/.test(i.id) ? i.id : id(),
    name: i.name === null || i.name === undefined ? '' : String(i.name),
  }));
  // Pairs of people with the same name that were marked "not the same"
  settings.notDuplicates = Array.isArray(settings.notDuplicates)
    ? settings.notDuplicates.filter((k) => typeof k === 'string')
    : [];
  loaded.settings = settings;

  const seen = new Set();
  loaded.people = (Array.isArray(loaded.people) ? loaded.people : [])
    .filter((p) => p && typeof p === 'object')
    .map((p) => {
      const person = normalizePerson(p, seen);
      seen.add(person.id);
      return person;
    });
  return loaded;
}

function normalizePerson({ tags, attributes, ...p }, seen) {
  const OLD_CATEGORY_NAMES = { Preferences: 'Likes', Basics: 'Other' };
  const list = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);
  const safeId = (v) => (typeof v === 'string' && /^[\w-]{1,64}$/.test(v) ? v : id());
  const text = (v) => (v === null || v === undefined ? '' : String(v));
  // Facts are one box of text, like the Notes field in a phone's contacts. They
  // used to be a list, each with a key and later a category ("Likes: climbing"),
  // and there used to be tags; each of those becomes a line, nothing lost. It
  // comes out the same on every device, so two doing it at once don't clash.
  const oldLines = [
    ...list(attributes).map(({ key, category, value }) => {
      const kind = OLD_CATEGORY_NAMES[category] || text(category);
      return [kind === 'Other' ? '' : kind, text(key), text(value)].filter(Boolean).join(': ');
    }),
    ...(Array.isArray(tags) ? tags : []).map((t) => text(t).trim()),
  ].filter(Boolean);
  return {
    ...p,
    id: isUUID(p.id) && !seen.has(p.id) ? p.id : id(),
    name: text(p.name) || 'Unnamed',
    nicknames: text(p.nicknames),
    howWeMet: text(p.howWeMet),
    whereLive: text(p.whereLive),
    contact: text(p.contact),
    birthday: text(p.birthday),
    createdAt: text(p.createdAt),
    updatedAt: text(p.updatedAt),
    photo: text(p.photo),
    facts: [text(p.facts), ...oldLines].filter(Boolean).join('\n'),
    notes: list(p.notes).map((n) => ({ ...n, id: safeId(n.id), date: text(n.date), content: text(n.content) })),
    reminders: list(p.reminders).map((r) => ({ ...r, id: safeId(r.id), title: text(r.title), date: text(r.date) })),
  };
}

// A backup's island names and dashboard settings, cleaned up, or null if it has none
// (older backups, and bare lists of people).
export function settingsFromBackup(data) {
  const settings = !Array.isArray(data) && data?.settings;
  return settings && typeof settings === 'object' && !Array.isArray(settings)
    ? normalizeState({ settings }).settings
    : null;
}

// ----------------------------------------------------------------
// Duplicates. Like a phone's contacts, adding a name you already have is
// allowed; people who share a name are then offered for merging.
// ----------------------------------------------------------------
// How a pair marked "not the same" is remembered, whichever way round
export const pairKey = (a, b) => [a, b].sort().join('|');

// Groups of people with the same name (capitals and accents aside), first
// added first. A group whose pairs were all marked "not the same" is left out.
export function findDuplicates(people, notDuplicates = []) {
  const different = new Set(notDuplicates);
  const byName = new Map();
  people.forEach((p) => {
    const name = fold(p.name);
    if (!name || name === 'unnamed') return;
    if (!byName.has(name)) byName.set(name, []);
    byName.get(name).push(p);
  });
  return [...byName.values()]
    .filter((group) => group.some((a, i) => group.slice(i + 1).some((b) => !different.has(pairKey(a.id, b.id)))))
    .map((group) => group.slice().sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || '')));
}

// One person from several. The one with a photo, else the first added, keeps
// their details; the others fill in any empty fields and add their fact lines
// (but not ones it already has), notes and reminders. Returns a new copy.
export function mergePeople(group) {
  const keep = group.find((p) => p.photo) || group[0];
  const merged = JSON.parse(JSON.stringify(keep));
  const used = new Set([...merged.notes, ...merged.reminders].map((x) => x.id));
  // Items brought over keep their id unless it's already taken
  const bring = (x) => {
    const copy = { ...x, id: used.has(x.id) ? id() : x.id };
    used.add(copy.id);
    return copy;
  };
  for (const other of group) {
    if (other === keep) continue;
    ['contact', 'whereLive', 'birthday', 'island', 'nicknames', 'howWeMet'].forEach((field) => {
      if (!merged[field] && other[field]) merged[field] = other[field];
    });
    const lines = merged.facts ? merged.facts.split('\n') : [];
    const known = new Set(lines.map(fold));
    other.facts.split('\n').forEach((line) => {
      if (!line.trim() || known.has(fold(line))) return;
      known.add(fold(line));
      lines.push(line);
    });
    merged.facts = lines.join('\n');
    merged.notes.push(...other.notes.map(bring));
    merged.reminders.push(...other.reminders.map(bring));
    if (other.createdAt && (!merged.createdAt || other.createdAt < merged.createdAt)) merged.createdAt = other.createdAt;
  }
  return merged;
}

// ----------------------------------------------------------------
// Trash: deleting someone sets `deletedAt` on them. They're kept, out of
// sight, for TRASH_DAYS, so they can be restored, then they go for good.
// ----------------------------------------------------------------
export const TRASH_DAYS = 30;

// Whole days left before someone in the trash goes for good.
// An unreadable deletion date counts as just deleted, never as overdue.
export function trashDaysLeft(person, now) {
  const deleted = Date.parse(person.deletedAt);
  if (Number.isNaN(deleted)) return TRASH_DAYS;
  return Math.max(0, TRASH_DAYS - Math.floor((now - deleted) / 86400000));
}

// Everyone except people whose time in the trash is up.
export function purgeTrash(people, now) {
  return people.filter((p) => !p.deletedAt || trashDaysLeft(p, now) > 0);
}

// The people in a parsed backup file, cleaned up, or null if it doesn't
// look like a backup. Import replaces everyone, so it has to be strict.
export function peopleFromBackup(data) {
  const people = Array.isArray(data) ? data : data?.people;
  if (!Array.isArray(people) || !people.some((p) => p?.name)) return null;
  return normalizeState({ people }).people;
}

// The centered square to keep when turning a photo into an avatar.
export function squareCrop(width, height) {
  const size = Math.min(width, height);
  return { x: (width - size) / 2, y: (height - size) / 2, size };
}

// Copies of these people with their photos included, for a backup file.
// readPhoto(person) gives the photo as a data URL.
export async function backupWithPhotos(people, readPhoto) {
  let missed = 0;
  const copies = await Promise.all(people.map(async (p) => {
    if (!p.photo) return p;
    try {
      return { ...p, photoData: await readPhoto(p) };
    } catch (e) {
      console.warn('Could not read photo for backup:', e);
      missed++;
      return p;
    }
  }));
  return { copies, missed };
}

// Put a backup's photos back. savePhoto(personId, dataUrl) stores one.
// Returns how many couldn't be restored.
// Every person ends up without photoData, which must never reach their saved data.
export async function restoreBackupPhotos(people, savePhoto) {
  let missed = 0;
  for (const p of people) {
    const { photoData } = p;
    delete p.photoData;
    if (typeof photoData !== 'string' || !photoData.startsWith('data:image/')) continue;
    try {
      await savePhoto(p.id, photoData);
      p.photo = String(Date.now());
    } catch (e) {
      console.warn('Could not restore photo:', e);
      missed++;
      p.photo = '';
    }
  }
  return missed;
}
