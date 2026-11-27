# People · Demo

A try-it-yourself demo of **People**, a personal CRM for remembering the people in your life: how you met, birthdays, facts, dated notes, reminders and friend groups ("islands").

**Try it:** https://toneyzhen.github.io/people-crm-demo/

The sample people are made up. Anything you add or change is saved only in your browser's local storage, and **Settings → Reset demo** brings the samples back. There are no accounts and nothing is sent to a server.

## How it differs from the real app

The real People syncs across devices through Supabase, with sign-in, CAPTCHA and account deletion. Its source is private. This repo uses the same app code (`app.js`, `view.js`, `logic.js`, `morph.js`, `styles.css`) with one swap: `storage.js` here keeps everything in `localStorage` instead of talking to a server, behind the same interface. `demo.css` adds the banner.

## Run it locally

The app uses JavaScript modules, so serve it over HTTP:

```bash
python3 -m http.server 8000
```

Then open http://localhost:8000.
