# Sound and Slides in lessons

Status: agreed and built on 2026-12-23. Lines marked *Proposal* are details the owner of the site was shown and did not
object to. Everything else is decided or follows from a decision. The contract that agents read is in
`docs/api-v1.md`, "Pictures and sounds".

## Purpose

A lesson held text alone. Some ideas need more: the sound of a chord, a staff with its notes,
or a picture that changes in stages. This design adds two components.

| Component | What the learner gets | What the lesson stores |
| --- | --- | --- |
| **Sound** | A button that plays notes | The notes, as a few lines of ABC text |
| **Slides** | One still picture, or several to go through | A drawing or a staff for each slide, as text |

- **They are independent.** A Sound needs no picture beside it, and Slides need no sound.
- **Each can go anywhere in a lesson:** between the paragraphs of a Card, in a Question, in its
  options and in its feedback.
- **Both are data.** Any AI can write them and the server can check them. The browser draws and
  plays them, offline too. A lesson never holds code, sound files or image files.

This changes "A Card holds text, simple formatting and named colors" in `docs/agent-api.md`.
Scripts, links and outside images stay out. Video clips were considered and ruled out: they need a
connection, and their owner can remove them.

## Sound

```json
{ "sound": { "abc": "M:4/4\nL:1/4\nK:Eb\nE F G A | B c d e |]", "say": "E flat major, one octave." } }
```

- **Nothing plays by itself**, on a page load, on a new Card or after an answer. The learner
  presses the button first.
- **It plays with an iPhone on silent.** The application computes the notes as samples in memory
  and plays them through an audio element. Nothing is stored or downloaded.
- **The application limits what can sound.** There is one plain tone, and a lesson cannot choose
  instruments, volume or effects. `Q:1/4=80` in the ABC sets the tempo, and without it there are 100
  quarter notes a minute. A Sound lasts at most 30
  seconds, at 40 to 200 quarter notes a minute, with at most eight notes at once, between A0 and
  C8. *Proposal.*
- **One at a time.** Playing another Sound stops the first, and so does leaving the screen.
  *Proposal.*
- **Only a small part of ABC is accepted**, by an allow list like the one for drawings. What would be
  drawn and not heard is out, such as staccato, trills and changes of tempo. `docs/api-v1.md` has the
  list. *Proposal.*
- **It can show its own staff.** `"staff": "shown"` puts the staff above the button, and the notes
  light up as they play. `"staff": "after"`, in a Question, shows it once the learner has
  answered. Without `staff` there is only the button. One text then gives the staff and the
  sound, so they cannot disagree. *Proposal.*
- `say` is an optional sentence under the button.

### Sound comes first in some Questions

A Question can play a Sound and show its staff only after the answer. Before that, the page holds
no staff and no text that names the notes. The button says "Play the sound", to a screen reader
too, and `say` waits with the staff.

## Slides

```json
{
  "slides": {
    "box": [320, 180],
    "svg": "<circle id=\"dot\" cx=\"40\" cy=\"90\" r=\"8\" fill=\"blue\"/>",
    "steps": [
      { "say": "The dot starts on the left." },
      { "say": "Now it is on the right.", "do": [{ "id": "dot", "move": [200, 0] }] }
    ]
  }
}
```

### One picture or several

- **One step is one picture.** It has no arrows, no dots and no swipe.
- **With more, an arrow button stands at the bottom left and one at the bottom right.** Between
  them is a dot for each slide, which also shows that there is more to swipe to. A screen reader
  hears "2 of 5".
- **A tap between the arrows goes to the nearest dot.** The whole strip is one target, at least 44
  pixels tall. It need not be exact, because a swipe corrects a tap that is off by one.
- **A swipe anywhere in the box moves too:** on the picture, the sentence or the buttons. A drag
  up or down on it still scrolls the page. After the last slide comes the first, in both
  directions.
- **Each set has its own dots and arrows.** A swipe moves only the set under the finger.
- **Nothing moves:** not the parts of a drawing, not the picture under a finger, and not one slide
  into the next. The new picture stands where the old one stood, at the same size.

The reason is learning. It is easier to follow how a picture changes when each stage stands
still. It is also less for an AI to get wrong.

### A swipe is generous and a scroll is strict

A thumb drifts. The first 6 pixels decide: up to 55 degrees away from level is a swipe, and
steeper is a scroll. That holds until the finger lifts. The slide changes after 28 pixels
sideways, or 12 when the finger is fast. The numbers are named in one place, to tune on a real
phone. *Proposal.*

A swipe has to work right after a scroll, without a tap first. A phone can still own the touch
then, and the page can no longer hold its scroll back. The slide changes all the same when the
finger goes sideways.

The browser keeps a touch that starts within 24 pixels of the screen's side (its own back swipe),
a long press on the sentence to select text, a pinch, and any touch while the page is zoomed. Text
selected somewhere else on the page does not matter. A swipe that starts on a button does not
press it. The arrow keys work while the Slides have the focus.

### What a slide shows

Slides show a drawing or staves, not both in one set.

- **A drawing** is one SVG and what changes on each step. It takes ten elements: `g`, `path`,
  `line`, `polyline`, `polygon`, `rect`, `circle`, `ellipse`, `text` and `tspan`. Every
  attribute and value passes an allow list. There is no `style`, `class`, `href`, `url()`, script
  or outside file. It has at most 8,000 characters, 200 elements and 10 steps. It is 240 to 400
  wide, about its size on a phone, so its text stays readable.
- **A step changes named parts:** show, hide, move, turn, scale, fill or stroke. `move` says where
  a part stands on that slide, and `turn` and `scale` name the point that stays in place. Each slide is computed from the drawing and the changes up to it,
  so any slide opens directly.
- **A part whose first change is `show` starts hidden.** Changes are measured from the drawing as it
  is written and not from the slide before. IDs belong to one set of Slides.
- **Colors are names**, as in Card markup. The application picks the shade for light and dark.
  `black` and `white` stay the same in both, for things such as piano keys. `yellow` is pale, for a
  fill such as a lit key.
- **A staff** is ABC text on each step, in place of `box`, `svg` and `do`. A chord can then grow
  note by note, and nobody has to draw a clef by hand. *Proposal.*

```json
{ "slides": { "steps": [
  { "say": "C and E.", "abc": "L:1/1\nK:C\n[CE]" },
  { "say": "Add G for C major.", "abc": "L:1/1\nK:C\n[CEG]" }
] } }
```

- **Each step has a sentence**, `say`. It is real text under the picture: a screen reader reads
  it, and the learner can highlight it for a comment. In a Question or an option, `alt` can stand
  in its place. It is read by a screen reader and not shown.

## Quotes of a source

Added on 2026-12-24. A Card is short because it is the author's own words. The owner of the site also wants to
read a source itself, such as a section of a paper, with comments and Slides between its parts. So a
third component holds the literal words of a source, at any length. The contract is in `docs/api-v1.md`,
"Quotes".

- **Only on a Card**, in the same `media` list. An installed copy from before this shows the Card
  without the quote until it updates.
- **The 200 words stay for the author's own words.** The server can tell the two apart, because a quote is
  a part of its own. It cannot check that the words are literal.
- **Each quote carries its credit:** the title of the source, its authors, the place in it and how to find
  it. All are required, so the learner always knows whose words these are. It also has other letters
  and other ground than the rest of the Card, from edge to edge.
- **Formulas are rows of pieces** that stand under each other, with `<sub>`, `<sup>` and the Unicode letters.
  A library for LaTeX would be larger than the whole application. Fractions, matrices and
  diagrams are not covered: they are drawn as Slides.
- **Comments, corrections, the offline copy and the folded Card** work as for a paragraph. A comment
  keeps at most 500 characters of what the learner highlighted, as everywhere.

## Where they go

Every Sound and every set of Slides is in one list at the top of the lesson, and `at` says where
it shows:

```json
"media": [
  { "at": { "card": "CARD_ID", "after": 1 }, "slides": { } },
  { "at": { "question": "QUESTION_ID" }, "sound": { } },
  { "at": { "question": "QUESTION_ID", "feedback": "sixth" }, "slides": { } },
  { "at": { "concept": "CONCEPT_ID", "option": "sixth" }, "sound": { } }
]
```

| Place | `at` | At most |
| --- | --- | --- |
| A Card | `card`, and `after`: the number of paragraphs above it, `0` for the top | 3 |
| A Question, under its text | `question` | 2 |
| Feedback | `question` and `feedback`: the option's ID, or `true` for a numeric or short answer | 1 |
| An option | `concept` and `option` | 1, and Slides of one step |

The list and the limits are a *Proposal*. This shape was chosen because:

- **There is one shape for each component**, whatever the place. Text, options and feedback are
  plain strings in `lesson/v1`, each in its own structure, and none of them has to change.
- **An installed copy of the application from before this goes on working.** It does not know the
  list and shows the text alone. Objects between the paragraphs would break it.
- **No migration.** The list is part of the lesson's stored content, its fingerprint and its size
  limit.

Two sets on one Card with the same `after` show in the order of the list. The sentences on Slides
count toward the 80 to 200 words of a Card. With 200 words and three sets, a Card is about two and
a half phone screens by calculation, so the guide says that one is usually enough. *Proposal.*

An installed copy without the list can meet a Question that makes no sense without its Sound or
picture. The learner gets the new version of the application with **Update ready**.

A Card also shows beside the feedback of a wrong answer, as its heading and first paragraph with
the rest folded away. Its Sounds and Slides fold with the rest, wherever they stand. *Proposal.*

### Options

The three options belong to the whole Concept, so a Sound or a picture on an option shows in every
multiple-choice Question of it.

- For a Sound, a play button stands beside the option and not inside it. Playing an option does not choose it.
- `text` often names the answer, such as "Minor sixth". So an option with a Sound or a picture shows
  "Option 1", "Option 2" and "Option 3" in the order on the screen, and `text` appears after the
  answer. *Proposal.*
- After the answer, the feedback shows the picture of the option the learner chose, with its text.
  After **I don't know** it shows the right one. A wrong answer does not show the right one,
  because the learner gets another try. *Proposal.*
- All three options have one or none does. *Proposal.*

### Continue shows only at the bottom of a Card that scrolls

Media makes Cards longer, so a learner could tap **Continue** without seeing the rest.

- **Continue** and **Back** stay where they are today: in the page, under the last paragraph, and
  never pinned to the screen. On a Card that fits, they show at once. On a longer one, the learner
  meets them at the bottom.
- No script hides the button. So a Card that grows when a staff draws, or a phone that turns, only
  moves it, and it can always be reached.
- While part of a Card is below the screen, the bottom edge fades to show that there is more. The
  fade takes no taps, and it goes when the buttons come into view. *Proposal.*
- This holds for every Card.

## What the checker does

It refuses what cannot be shown or played as written, and names the place and what to write:

- a tag, attribute, color or change outside the lists, or a part that does not exist;
- a bar with the wrong number of beats, or a letter ABC does not have;
- a place that does not exist, and anything over a limit.

### It reads the notes back

The reply lists the notes and chords it found in every Sound and staff. The notation can be
correct and still be the wrong chord, and only the author knows what was meant. The guide tells
the author to compare the two.

### Giving the answer away

The guide tells agents not to show or name the answer before the learner has
answered.

The server can see words that show before the answer: the right option or an accepted answer in
`say`, in `alt`, in the text of a drawing or in words on a staff. It can also see that a Question
and its right option have the same notes. These are warnings and not errors, because
a word can be there for a good reason, such as the letter C. *Proposal.*

It cannot see what a picture means. A drawing that shows the answer without words, or a staff that
gives away what the learner should hear, passes. The learner's comments and a correction are the
way to fix those.

The answer is in the lesson on the device, as it is today. This keeps it off the screen, not from
someone who looks at the page's data.

## Comments and corrections

- **A comment** quotes text. The learner highlights the sentence under a picture, a staff or a play
  button. On a Card, `say` is therefore required. *Proposal.*
- **A correction** sends the whole lesson again, as today. A Sound or Slides on a Question or on
  an option are part of its wording, so changing them brings the Concept of an answered Question
  back (`docs/learning-with-your-ai.md`). Changing them on a Card or in feedback changes no
  progress, and the Card shows **Corrected**. Behind that mark, the old Card shows its old pictures
  and Sounds. *Proposal.*
- The rule is one shared function, `src/shared/learning/corrections.js`. An installed copy from
  before this does not see a changed picture, so it keeps an answer that the server no longer
  counts. That ends when the copy updates.

## How it is made

- **Notes** are ABC, a plain text notation for music. The abcjs library (MIT) reads it, draws the
  staff and gives the pitch, start and length of each note. The application has its own player,
  because the one in abcjs downloads recorded sounds from another site.
- **abcjs is 148 KB compressed.** All browser code of the application is about 120 KB today. So it
  loads only with a lesson that has notes, and the device keeps it with that lesson for offline
  use. A lesson with drawings alone never loads it.
- **The server reads ABC with the same library**, without a browser. The validator that agents
  download checks everything else and says that the notes are checked by the server.
- **Text from abcjs is never used as HTML.** Its warnings contain HTML, and they are shown as text.
- **A Content-Security-Policy comes first.** The application sends none today. It is a second guard
  behind the allow lists. The pages have a few small scripts of their own in the HTML, which it has
  to name, and later it has to permit sound from memory (`media-src blob:`).

## What to build

Small pull requests in this order. Each ships alone. There is no migration, and nothing in a lesson
that exists today changes.

1. **Built.** **The security header.** A Content-Security-Policy on every page. Nothing changes on screen.
2. **Built.** **Slides on a Card.** The `media` list and its checker, drawings, one picture or several, arrows,
   dots, swipes, comments on the sentence, **Corrected**, and the fade at the bottom edge. The
   guide, `docs/api-v1.md` and the validator that agents download say how to write them. After this
   an AI can put drawings on a Card.
3. **Built.** **Slides in Questions and feedback.** A single picture in a Question is the first use. The rule
   for corrections reads pictures from here on, and so do the warnings about giving the answer away.
4. **Built.** **Slides in options.** "Option 1" to "Option 3" until the answer.
5. **Built.** **Sound on a Card, with or without its staff.** The checker for notes with its reading back,
   abcjs kept on the device with the lesson, and the player.
6. **Built.** **Sound in Questions, feedback and options.** With it, the Question that plays first and shows its
   staff after the answer.
7. **Built.** **Staves on Slides.** It joins the two.

Slides come first because they are wanted most. They also need no library, so every part of the
list and the checker is proven before the notes arrive.

Swiping right after a scroll was confirmed on an iPhone, on the sample. The installed application has
no frame around it, unlike the sample. Not tried on a phone yet: Sounds, staves, and pictures or
Sounds on options, in the application itself.

The server refuses an entry that the application cannot show.
Everywhere else in a lesson it drops what it does not know without a word, and here an agent would
think that the learner sees it.

Each step also corrects the older documents where they say otherwise: `docs/agent-api.md` and
`docs/api-v1.md` on what a Card holds, and `docs/domain-model.md` where it says that a Card is text.

## Not in this design

- Video clips, sound files, image files and anything that loads from another site.
- Movement of any kind in a picture.
- Recording the learner, or marking what they sing, play or write on a staff.
- Instruments and effects, and Sounds made of anything but notes.
- An editor for pictures or notes in the application. AIs write them.

## Research

Tested on 2026-12-23 with throwaway prototypes, before the application had any of this.

### Notation

36 theory tasks: chords, scales, intervals, and accidentals that differ from the key. One fresh
AI for each format wrote all of them without checking its work.

| Format | Right pitches | To draw it in a browser |
| --- | --- | --- |
| ABC | 36 of 36 | abcjs, 148 KB compressed |
| LilyPond | 36 of 36 | A desktop program, no browser version |
| Note names in JSON | 36 of 36 | Everything would be ours to build |
| VexFlow EasyScore | 36 as drawn, 23 as sound | VexFlow, 483 KB with its default font |

- EasyScore names what is drawn, not what sounds: in E flat major its `B3` sounds as B flat. The
  text alone would play wrong notes.
- Verovio, for MEI and MusicXML, is 3.4 MB compressed.
- All four writers were the same AI model. Another may do worse. Published tests find weak music
  reasoning in many models.
- The ABC reader accepts a bar with the wrong number of beats and skips letters it does not know.
- Hostile text in every ABC field put no script, image or event handler on the page. This was
  tested in a simulated browser.
- One ABC line gave correct note times for a scale, a triplet, a grace note and a tie.

### Sound

- On an iPhone, a sample page on claude.ai stayed silent until the ringer was on. It used Web Audio
  and set `navigator.audioSession.type = "playback"`. That page runs in a frame, and Safari limits
  the setting for framed pages.
- A second sample on the same page played its sound through an audio element. It was heard on that
  iPhone with the ringer off. Music from another application probably stops.
- The computed scale has the eight right pitches, checked by measuring the samples.

### Slides

- A fresh AI wrote five sets of drawings from a one-page description. All five passed the checker on
  the first try, at 2.6 to 4.2 KB each, and showed what was asked.
- One drawing of two waves is 1.2 KB. The same as an animation is 78 KB as an MP4 video and 199 KB
  as a GIF.
- A valid drawing can still be wrong. An early one lined up two waves at the wrong place.
- HyperFrames, HeyGen's open source tool, describes a video as a web page with a scripted timeline.
  Lottie files come from animation software. Both are made for movement, and the first runs the
  author's script.
- The angle for a swipe was tried on an iPhone and felt right. Swiping right after a scroll failed
  there at times, and worked after the change above.

### The whole format

A fresh AI read this description and wrote the `media` list for one Concept: a drawn keyboard in five
steps on a Card, a Sound with its staff, a Sound that comes before its staff, a staff in a Question
and a drawing in feedback. All five were valid and showed the right notes.
