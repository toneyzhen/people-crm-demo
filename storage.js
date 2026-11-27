// ============================================================
// storage.js — the demo's stand-in for People's Supabase storage
//
// Same interface as the real storage.js, so app.js runs unchanged.
// Everything stays in this browser's localStorage: there's no server,
// no account and nothing is sent anywhere. "Reset demo" (the real
// app's Sign out) wipes it, and the sample people come back.
// ============================================================

const STATE_KEY = 'people_demo_state_v1';
const PHOTO_KEY = 'people_demo_photo_v1:'; // + person id -> JPEG data URL

let handlers = {
  onStatus() {},
  onConflict: async () => true,
  onRemoteApplied() {},
  onReturn() {},
};

const store = {
  get(key) {
    try { return localStorage.getItem(key); } catch { return null; }
  },
  set(key, value) {
    try { localStorage.setItem(key, value); return true; } catch { return false; }
  },
  remove(key) {
    try { localStorage.removeItem(key); } catch { /* private window */ }
  },
};

const readDataUrl = (blob) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result);
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
});

// ---- Sample people --------------------------------------------------
// Fictional. Dates are set relative to today, so Home always has
// birthdays and reminders coming up.

function sampleState() {
  const today = new Date();
  const day = (offset) => {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + offset);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  };
  // A birthday `offset` days from now, born in `year` (or no year)
  const birthday = (offset, year) => {
    const md = day(offset).slice(5);
    return year ? year + '-' + md : '--' + md;
  };
  const stamp = (offset) => new Date(day(offset) + 'T12:00:00').toISOString();
  let n = 0;
  const nid = () => 'demo-' + (++n);

  const person = (fields) => ({
    id: crypto.randomUUID(),
    nicknames: '',
    howWeMet: '',
    whereLive: '',
    contact: '',
    birthday: '',
    facts: '',
    island: '',
    notes: [],
    reminders: [],
    ...fields,
    notes: (fields.notes || []).map(([offset, content]) => ({ id: nid(), date: day(offset), content })),
    reminders: (fields.reminders || []).map((r) => ({ id: nid(), ...r })),
  });

  const people = [
    person({
      name: 'Maya Okafor',
      nicknames: 'May',
      howWeMet: 'Roommates sophomore year',
      whereLive: 'Oakland',
      contact: 'maya@example.com',
      birthday: birthday(4, 1999),
      facts: 'Likes: bouldering, Ethiopian food, anything by Ted Chiang\nAllergic to cats\nDog: Biscuit (corgi)',
      island: 'island-1',
      notes: [[-3, 'Started a new job doing UX research at a climate startup. Nervous but excited.'],
        [-40, 'Helped her move into the new apartment. Owes me a dinner, insists on paying.']],
      reminders: [{ title: 'Ask how the first month went', date: day(9) }],
      createdAt: stamp(-200), updatedAt: stamp(-3),
    }),
    person({
      name: 'Daniel Reyes',
      howWeMet: 'Climbing gym, belayed each other one night',
      whereLive: 'San Jose',
      birthday: birthday(17),
      facts: 'Training for his first half marathon\nCoffee: oat cortado',
      island: 'island-2',
      notes: [[-10, 'Sent the 5.11 project he\'d been on for months!']],
      reminders: [{ title: 'Half marathon, send good luck', date: day(2) }],
      createdAt: stamp(-150), updatedAt: stamp(-10),
    }),
    person({
      name: 'Priya Natarajan',
      howWeMet: 'Lab partner in ML class',
      whereLive: 'Seattle',
      contact: '(555) 014-2290',
      birthday: birthday(60, 2000),
      facts: 'Works on recommender systems\nPlays the veena\nVegetarian',
      island: 'island-1',
      notes: [[-21, 'Visiting the Bay in spring, wants to do the Mission Peak hike.']],
      createdAt: stamp(-320), updatedAt: stamp(-21),
    }),
    person({
      name: 'Sam Whitfield',
      howWeMet: 'Sat next to each other at orientation',
      whereLive: 'Brooklyn',
      birthday: birthday(-30, 1998),
      facts: 'Writes a newsletter about subway history\nHates cilantro',
      island: 'island-1',
      reminders: [{ title: 'Anniversary of the road trip', date: day(25), recurring: true }],
      createdAt: stamp(-400), updatedAt: stamp(-60),
    }),
    person({
      name: 'Grace Liu',
      howWeMet: 'Team lead at my internship',
      whereLive: 'Mountain View',
      contact: 'grace.liu@example.com',
      facts: 'Mentor. Recommended "The Manager\'s Path"\nTwo kids: Theo and June',
      island: 'island-3',
      notes: [[-6, 'Coffee chat about full-time roles. Said to ping her when applications open.']],
      reminders: [{ title: 'Follow up about referrals', date: day(-1) }],
      createdAt: stamp(-90), updatedAt: stamp(-6),
    }),
    person({
      name: 'Marcus Bell',
      howWeMet: 'Climbing gym regular',
      whereLive: 'San Jose',
      birthday: birthday(33),
      facts: 'Route setter on weekends\nHas a 3D printer, offered to print hold organizers',
      island: 'island-2',
      createdAt: stamp(-120), updatedAt: stamp(-45),
    }),
    person({
      name: 'Ines Duarte',
      howWeMet: 'Hackathon teammate',
      whereLive: 'Lisbon',
      facts: 'Building a language-learning app\nTime zone: 8 hours ahead',
      island: 'island-3',
      notes: [[-14, 'Her app got into an accelerator. Video call to celebrate.']],
      createdAt: stamp(-250), updatedAt: stamp(-14),
    }),
    person({
      name: 'Aunt Lin',
      howWeMet: 'Family',
      whereLive: 'Sacramento',
      birthday: birthday(11, 1968),
      facts: 'Makes the best scallion pancakes\nGardening: tomatoes, bitter melon',
      reminders: [{ title: 'Call about the holiday plans', date: day(5) }],
      createdAt: stamp(-500), updatedAt: stamp(-2),
    }),
  ];

  return {
    people,
    settings: {
      islands: [
        { id: 'island-1', name: 'College' },
        { id: 'island-2', name: 'Climbing' },
        { id: 'island-3', name: 'Work' },
      ],
    },
  };
}

// ---- The interface app.js uses -----------------------------------------

function load() {
  try {
    const saved = JSON.parse(store.get(STATE_KEY));
    if (saved && Array.isArray(saved.people)) return Promise.resolve(saved);
  } catch { /* fall through to the samples */ }
  return Promise.resolve(sampleState());
}

function recordChange(state) {
  const ok = store.set(STATE_KEY, JSON.stringify({ people: state.people, settings: state.settings }));
  handlers.onStatus(ok ? 'synced' : 'error');
}

async function uploadPhoto(personId, blob) {
  if (!store.set(PHOTO_KEY + personId, await readDataUrl(blob))) {
    throw new Error('This browser has no room left for demo photos.');
  }
}

async function removePhoto(personId) {
  store.remove(PHOTO_KEY + personId);
}

async function photoUrls(personIds) {
  const urls = {};
  personIds.forEach((personId) => {
    const url = store.get(PHOTO_KEY + personId);
    if (url) urls[personId] = url;
  });
  return urls;
}

// The real app's Sign out. Here it wipes the demo, and the reload brings back the samples.
async function signOut() {
  const keys = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key === STATE_KEY || key.startsWith(PHOTO_KEY)) keys.push(key);
    }
  } catch { /* private window */ }
  keys.forEach((key) => store.remove(key));
}

const unavailable = async () => { throw new Error('There are no accounts in the demo.'); };

window.CRMStore = {
  getUser: async () => ({ id: 'demo' }),
  signIn: unavailable,
  signUp: unavailable,
  signOut,
  requestPasswordReset: unavailable,
  updatePassword: unavailable,
  signupsAllowed: async () => false,
  captchaSiteKey: '',
  deleteAccount: signOut,
  uploadPhoto,
  removePhoto,
  photoUrls,
  isPasswordRecovery: false,
  load,
  refresh: async () => null,
  recordChange,
  setHandlers: (h) => { handlers = { ...handlers, ...h }; },
  hasQueuedChanges: () => false,
  flushNow: async () => true,
};
