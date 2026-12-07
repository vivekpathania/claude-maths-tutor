# Hints — the thinking ladder

Read this when you are the `author` or `teacher` agent writing `hints[]` on any
question. It is the standard for every hint in the system, guided questions
included.

**A hint is a question the child answers, not an answer the child reads.** The
whole point of the help ladder is that the child arrives at it themselves one
notch later than they would have unaided. A hint that completes the thinking
has not helped them — it has finished the question for them and left the mark
looking like progress.

This matters mechanically, not just pedagogically. A hinted answer counts as
`helped`, never `clean` (CLAUDE.md, "Three numbers"), so a session full of
giveaway hints produces a high completion score and a low clean score, which
the grader correctly reads as a **hold**. Hints that hand it over make the
child's week longer, not shorter.

## The ladder has three rungs, and they are different in kind

The page surfaces hints automatically — first hint after the second wrong try,
next after the third — so the child meets them in order, already stuck, having
read the question at least twice. Write for that reader.

| Rung | What it does | Form |
|---|---|---|
| **1** | Points attention at the thing they skipped. Assumes they know the method and misread or rushed. | **A question.** Nearly always. |
| **2** | Names the method or rule — but not applied to these numbers. | A statement of the rule, then a question that applies it. |
| **3 (last)** | The method as a procedure to carry out, stopping before the result. | Imperative. "Write the columns out, move each digit one left, then read it off." |

Rung 1 being a question is the rule most often broken. "Which way do the digits
move?" makes the child decide. "The digits move left" does the deciding for
them, at the first sign of difficulty, which is the worst possible moment to
take over.

## The last hint is also the reveal's explanation

"Show me how" renders as `answer + the last hint`:

```js
var steer = (q.hints||[]).slice(-1)[0] || '';
// → "The answer is 26. <steer>"
```

So the last hint carries a double load: it is the final rung of the ladder
**and** the method a child reads once the answer is already on screen. That is
why the last hint must stand alone — and it is also why the old rule ("concrete
enough to stand alone as the explanation") kept producing giveaways. Both jobs
are satisfied by the same thing:

**State the method, never the result.** A hint that explains *how to get there*
works as a reveal explanation and still leaves the arithmetic to the child. A
hint that states an intermediate value from which the answer can only be read
off has given the answer away in two steps.

```jsonc
// 2.6 × 10, answer "26"

// WRONG — rung 1 states instead of asks; rung 2 leaves only reading-off
"hints": [
  "The digits move left.",
  "Left. The 2 becomes tens."
]

// RIGHT — decide, then rule, then procedure
"hints": [
  "Times 10 makes it bigger. So which way do the digits have to move?",
  "Left, one column each. The 2 is sitting in the ones — which column does it land in?",
  "Write out the columns: tens, ones, tenths. Shift the 2 and the 6 one column left each, then read the number off."
]
```

The third hint is a complete method. Nowhere does it say 26.

## Hard rules

- **Never state the answer**, and never state a value from which the answer is
  a single trivial read-off. `verify-session.js` cannot catch this — check it
  yourself by asking: *could a child who understood nothing copy the answer out
  of this hint?*
- **Never more than one new idea per hint.** A hint that names the rule and
  works an example is two hints.
- **Hints get shorter as they go, not longer.** By rung 3 the child has been
  stuck for a while; a paragraph is the last thing they will read.
- **A hint never scolds or references the wrong answer.** That is the `slips`
  map's job, and it has already fired by the time hint 1 appears — a hint that
  also says "you divided instead" says it twice.
- **At least `brief.uiMode.hintsMax` hints**, never fewer than 2 unless the
  brief explicitly sets `hintsMax` lower. `hints: []` on placement, check and
  retest — see the table in `author.md`.

## The words, not just the rungs

The ladder shape above is the easy half. Every hint in the first three practice
sessions on mental multiplication had the shape right — rung 1 asked, rung 2
gave the method, none gave the answer away — and the child mostly stopped
opening them, because the English did not survive contact with a ten-year-old.
These are the real lines and why they failed.

| Shipped | Why it fails |
|---|---|
| "Multiply each piece by 4, then add in two steps: the tens of the second piece, then the ones." | **A referent the child cannot see.** "The second piece" is a thing in your head, not on his screen. He has to reconstruct your sentence before he can use it. |
| "Which two easy pieces make 85?" | **Invented vocabulary.** The lesson said tens and ones. "Easy pieces" is a new name for a thing he already had a name for, introduced at the moment he is stuck. |
| "How many steps does this need? What do you find first, and what do you do with it next?" | **Three questions, so he answers none** — and all three restate the question. A hint that asks "what should you do?" has pointed at nothing. |
| "Which trick do you fancy: split 59, or double and double again?" | **A menu for someone who is stuck.** Choosing is work. Give one route; he can find the other himself when he is not stuck. |
| the same rung-1/rung-2 pair on five questions in one session | **He stops reading.** The third identical hint teaches him that hints are wallpaper, and then the ladder is gone for the rest of the session. |

So, on top of the rules above:

- **Every noun in a hint points at something in the question.** Write `80 × 4`,
  not "the first piece". If you cannot name it with the numbers on screen,
  the hint is one step too abstract.
- **One question per hint. One.** A comma followed by a second question mark
  means delete one of them.
- **Reuse the lesson's words.** Whatever the `teach` cycles called it — tens and
  ones, double and double again — is the phrase the hint uses. A synonym is a
  second thing to learn.
- **A hint that could be pasted onto any question on the page is not a hint.**
  "Pick a trick, then add the pieces" says nothing about these numbers. Write
  the ladder for *this* question, even where the method repeats; vary at least
  the numbers you name.
- **Never offer a choice.** One method per rung.
- **Read rung 1 aloud as the child.** If the honest answer is "I don't know
  what you're asking me", it is not rung 1 — it is the question again.

```jsonc
// 85 × 4, answer "340"

// SHIPPED — right shape, unusable words
"hints": [
  "Which two easy pieces make 85, and what are each of them times 4?",
  "Multiply each piece by 4, then add in two steps: the tens of the second piece, then the ones."
]

// RIGHT — one question, numbers he can see, the lesson's own words
"hints": [
  "80 × 4 you can do in your head. What's left over from the 85?",
  "Do 80 × 4, then 5 × 4, then add those two answers together."
]
```

```jsonc
// "A ribbon is 348 cm long. It is cut into 4 equal pieces. Then 19 cm is cut
//  off one piece. How long is that piece now?", answer "68"

// SHIPPED — two questions, both of them the question restated
"hints": [
  "How long is each piece before the 19 cm is cut off? How could you find it?",
  "Halve 348, then halve again to get one piece. Then take 19 away from it."
]

// RIGHT — rung 1 points at the step he skipped, and asks one thing
"hints": [
  "The ribbon gets cut into 4 before anything else happens. How long is one piece?",
  "Halve 348, then halve again — that's one piece. Then take the 19 cm off it."
]
```

## Pitch the rung to the age

The ladder shape is fixed; how much is left to the child is not. Read
`brief.ageStageContext.age` and see `docs/mascot.md` §6 for the full bands.

- **Younger (7-9)** — rung 1 can be a question with the choice named inside it
  ("left or right?"). A bare open question strands them.
- **Middle (10-11)** — the default the examples above are written at.
- **Older (12-14)** — rung 1 can be genuinely open ("What happens to each
  digit's column?"), and rung 2 can name the rule by its proper term and expect
  the child to apply it. Over-scaffolding reads as being talked down to, and
  they will stop reading hints at all.

## `hintVisuals` — a picture on a rung

A hint may carry a diagram, parallel-indexed to `hints[]` (`null` for a hint
with no picture). The same rule applies: a visual on rung 1 that shows the
completed working is a giveaway with extra steps. Show the empty columns, not
the filled ones.
