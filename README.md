# 14-Day Descriptive Writing Coach

A no-login, offline coach for running a two-week descriptive-writing program with
two kids at once — a 6th grader and a college-bound student — off the same daily
routine at two levels.

All the content ships inside the app: the word bank, the 14 daily challenges at
both levels, the speaking questions, the objects for guess-the-object, the flat
paragraphs to revise, and the coach notes. Nothing is fetched, nothing is
uploaded, and there is no account. Work is saved in the browser's local storage.

## Run it

Open `static/index.html` in any browser — double-click is enough, no server
needed. Or serve it:

```
pip install flask   # or: poetry install
python app.py       # http://localhost:5000
```

## What's in it

**Today** — the day's session, as four timed blocks:

| Block | Time | What happens |
| --- | --- | --- |
| Don't say the boring word | 5 min | One ordinary word (*good, big, went, nice*) replaced with something exact. Each word ships with a bland sentence and a sharper version at both levels. |
| Describe one real thing | 10 min | The day's challenge, plus the five questions to ask every single day. |
| Speak first, then write | 10 min | 60–90 seconds out loud → "now give me three details you left out" → one written paragraph. |
| Upgrade three sentences | 5 min | Three bland sentences made precise. Not a rewrite of the whole thing. |

Each block has its own countdown with an audible finish. Day 10 generates an
object for guess-the-object, Day 12 generates a flat paragraph to revise, Day 11
gives the college-level claim → explanation → specific example → significance
scaffold, and Day 14 puts the Day 1 paragraph side by side with the new one.

**14-day plan** — all fourteen challenges, with per-learner completion dots.

**Word bank** — every boring word with both-level examples, all the speaking
questions, and the object list. Useful if you'd rather just read the lists off
the screen and run the session yourself.

**Print packet** — a printable one-day-per-page packet with both levels on every
page, so you can hand it over in the morning and put the screen away.

**Progress** — days done, words written, everything the learner has written, and
a plain-text export.

## The one rule

Thesaurus vocabulary is not the goal. "The sunset was extraordinarily
magnificent" is not descriptive. "The bottom of the sky turned orange while the
clouds above it stayed dark gray" is.
