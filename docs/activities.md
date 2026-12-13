# Activities — lesson steps he does, not reads

A lesson step may carry `do`. The page renders it from `public/activities.js`,
holds the Next button until he finishes it, and records every try.
`verify-session.js` checks it with the same module, so a spec that passes is
exactly what he gets.

**Why.** A card of text he reads is a textbook page. The parent compared the two
on the halving lesson and judged this clearly better: he **commits** to a view,
works it out with something **concrete**, **finds the mistake**, then does
**every step himself**, with a reply aimed at each likely wrong answer.

```jsonc
"steps": [
  { "big": "A size check", "note": "One-line definition.", "ollie": "..." },   // reading: definitions only
  { "ollie": "I halved 438 and got 214. Am I right?",
    "do": { "id": "a1", "type": "choose", ... } }                                // he acts
]
```

- `do.id` is a short lowercase id (`a1`, `share_438`), unique across the session,
  questions included.
- `big` is optional on an activity step, because the activity's prompt is the
  headline. `ollie` is still required.
- Not allowed in a `secondAngle`, since that panel has no Next to hold.
- **Nothing here is scored.** Activities are not question rows, so they never
  reach marks, score, clean, the question budget or the topic's error profile.
  Grading records them in `cycleOutcomes[].beats`, plus `brokeAt`: the first
  step he got wrong.

## The four types

### `choose` — commit, guess, or find the mistake

```jsonc
{ "id": "a1", "type": "choose", "commit": true,
  "prompt": "Is Ollie right?", "big": "438 ÷ 2 = 214",
  "options": [ { "label": "Yes", "reply": "Hmm, let's check by sharing it out." },
               { "label": "No",  "reply": "You don't trust me! Let's find out." },
               { "label": "Not sure", "reply": "Good — when you're not sure, check." } ] }
```

- **Is Ollie right?** Use `commit: true`. There's no right answer: he takes a
  position, every pick gets its own reply, and it's recorded as his view.
- **Guess first** ("more or less than 200?") and **find the mistake** ("where did
  Ollie go wrong?") have exactly one `right: true` option. A wrong pick gets its
  reply and that button greys out, so he can't guess blindly.
- 2–4 options, and every option needs a reply. A long label stacks the options
  vertically.

### `type` — one number he works out

```jsonc
{ "id": "a5", "type": "type", "prompt": "Half of 756?", "answer": 378,
  "nudge": "Split it: 700 + 50 + 6. Halve each one.",
  "wrong": { "323": "That's halving each digit and losing the leftovers." },
  "right": "378.", "show": "350 + 25 + 3 = 378." }
```

- First wrong try: the matching `wrong` reply, or the `nudge`. Second wrong try:
  `show` (the worked answer), and the step ends.
- Key `wrong` on **his** mistakes. They're in his record (the evidence in
  `problems`, and `errorProfile`). A key equal to the answer is refused.

### `split` — a number in its real parts, the same thing done to each

```jsonc
{ "id": "a4", "type": "split", "number": 574, "parts": [500, 70, 4], "op": "halve",
  "prompt": "Split 574 into its real parts and halve each one.",
  "replies": { "70": { "30": "30 + 30 is only 60 — there's still 10 to share!" } } }
```

- `op`: `halve`, `double`, `times` or `divide` (the last two need `"by": n`). He
  answers each part in turn, the result fills in under it, then he adds the
  results.
- The page already replies to **doing it to the digit instead of the part**
  (2 for half of 500: "That's the digit 5. This part is 500."). Add `replies`
  for anything else you expect.
- Parts must add to the number, and every result must be whole. Choose parts
  that halve exactly (500 + 70 + 4, not 574 as hundreds/tens/ones digits).

### `share` — deal money or blocks out fairly

```jsonc
{ "id": "a3", "type": "share", "amount": 438, "groups": ["Sam", "Ria"],
  "prompt": "Tap each note or coin to share £438 between Sam and Ria." }
```

- The amount appears as £1000/£100/£10/£1 notes and coins (`"unit": ""` gives
  plain place-value blocks). He taps each one and it goes to whoever has fewest.
- When what's left of a kind can't go round, it shakes. He's offered *throw it
  away* / *swap it for smaller ones* / *give it to the first child*, and only the
  swap works. **That swap is the carry, or the exchange in division.** His first
  pick is recorded.
- At the end he says how much one group got.
- `remainder: true` when the amount doesn't divide. The leftover £1s stay in the
  middle and the reply says so.
- At most 30 notes/coins to show (438 is 15).

## A worked part: halving with a carry

1. `choose` (commit): "I halved 438 and got 214. Am I right?"
2. `choose`: "Half of 438 is… less than 200 / more than 200"
3. `share`: £438 between two. The last tenner won't split → swap → £219 each.
4. `choose`: "Where did Ollie go wrong?" The right option is "Ollie threw away the £10".
   Its reply explains doubling as the check (214 + 214 = 428, so £10 went missing).
5. `split`: 574 → 500 + 70 + 4, halve each, add.
6. Guided question (the cycle's `q`), as now: a new number, on his own.

## Adding a type

New types arrive when the topic queue needs them (number line, array builder,
fraction bar, bar model, geometry). Each one is: a `render` case and a `validate`
case in `public/activities.js`, tests in `scripts/test-activities.js`, and a
section here. Don't invent a type in a session file: `validate` refuses it.
