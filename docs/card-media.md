# Music notation, sound and slides in Cards

Status: being designed, 2026-12-23. Nothing here is built. "Agreed" lists what is
decided, except for lines marked *Proposal*: the owner of the site was not asked about those. "Proposed" is a recommendation that is still open. When a part is built,
its contract moves to `docs/api-v1.md` and the guide, where agents read it.

## Purpose

A Card holds text today. Some ideas need more: a chord on a staff and the sound of it, or
two waves that line up. This design adds two kinds of media to a Card. Both are data that
any AI can write and the server can check. The browser draws and plays them, offline too.

| Name | What it is | What the lesson stores |
| --- | --- | --- |
| **Score** | Music notation that can be read and heard | A few lines of ABC text |
| **Slides** | A small drawing that changes from one still picture to the next | A restricted SVG drawing and what changes on each slide |

## Agreed

### A Score is read and heard

The learner sees the notation and can play it.

- No audio file is stored. The browser makes the sound from the notes.
- The application limits what sound a lesson can make.
- The rules for sound are in the API documentation, for agents to read.

### Sound comes first in some Questions, and only after a press

A Question can play a sound while its notation stays hidden until the learner
answers.

- Nothing ever plays by itself, on a page load or on a new Card. The learner presses
  an audio button first.
- Before the answer, the page holds no notation and no text that names the notes. This
  includes the text for screen readers, which says only that there is a sound to play.

### A Card can show Scores and Slides, and no video

This changes the rule "no scripts, links or images" from `docs/agent-api.md`. Scripts, links
and outside images stay out.

Video clips were considered and ruled out. They need a connection, their owner can remove
them, and the provider decides how the player looks.

### Slides are still pictures that swap in place

- An arrow button stands at the bottom left and one at the bottom right. Between them is a
  dot for each slide, which also shows that there is more to swipe to. A screen reader hears
  "2 of 5".
- A swipe anywhere in the box of the Slides moves too: on the picture, the sentence or the
  buttons. A drag up or down on it still scrolls the page. After the last slide comes the
  first, in both directions.
- Nothing moves: not the parts of a drawing, not the picture under a finger, and not one slide
  into the next. The new picture stands where the old one stood, at the same size.

The reason is learning. It is easier to follow how a drawing changes when each stage stands
still. It is also less for an AI to get wrong. A peek at the next slide and a picture that
follows the finger were considered and left out for the same reason.

### Several can stand on one Card, between its paragraphs

The author puts a Score or Slides where the text needs them.

- At most three on one Card. With 200 words and three sets of Slides, a Card is about two and
  a half phone screens by calculation. The guide says that one is usually enough. *Proposal.*
- Only one sound plays at a time. Pressing play on another stops the first, and so does
  leaving the Card. *Proposal.*
- Each set of Slides has its own dots and arrows. A swipe moves only the set under the
  finger. *Proposal.*
- The sentences on Slides count toward the 80 to 200 words of a Card. *Proposal.*

They are stored beside the text and not in it:

```json
{
  "heading": "...",
  "body": ["First paragraph.", "Second paragraph."],
  "media": [{ "after": 1, "score": { "abc": "...", "say": "E flat major, one octave." } }]
}
```

`after` is the number of paragraphs above it, so `0` is the top of the Card. `body` stays a list
of text. An installed copy of the application from before this then shows the text and leaves
the media out. A list that mixes both would break that copy. *Proposal.*

### Continue shows only at the bottom of a Card that scrolls

Media makes Cards longer, so a learner could tap **Continue** without seeing the rest.

- **Continue** and **Back** stay where they are today: in the page, under the last paragraph,
  and never pinned to the screen. On a Card that fits, they show at once. On a longer one, the
  learner meets them at the bottom.
- No script hides the button. So a Card that grows when a Score draws, or a phone that turns,
  only moves it, and it can always be reached. A keyboard and a screen reader find it after the
  text.
- While part of a Card is below the screen, the bottom edge fades to show that there is more.
  The fade takes no taps, and it goes when the buttons come into view. *Proposal.*
- This holds for every Card, with media or without.

### Sound plays with the iPhone on silent

After the learner taps, the sound plays even when the phone's ringer is off. The application
computes the notes as samples in memory and plays them through an audio element. Nothing is
stored or downloaded.

## Proposed

These are for the owner of the site to change. The choice of ABC and the tests were shown in the
feasibility report.

### A Score is ABC text, and one text gives the staff and the sound

```text
M:4/4
L:1/4
K:Eb
E F G A | B c d e |]
```

The abcjs library (MIT) draws it and gives the pitch, start and length of each note.
The application's own player turns these into sound. A lesson never holds audio code,
because code from a lesson would run on the learner's page.

- abcjs has a player that downloads recorded sounds from another site. The application
  does not use it.
- The whole library is 148 KB compressed. All browser code of the application is about
  120 KB today, so it loads only for a lesson that has a Score, and it is then kept for
  offline use.
- The server runs the same parser without a browser. The parser accepts a bar with the
  wrong number of beats and skips letters it does not know, so the resolver checks both.
- The reply to an agent names every note and chord it found. A Score can be correct
  notation of the wrong chord, and only the author knows what was meant.
- The parser's warnings contain HTML. They are shown as text.

### Slides are one drawing and up to ten sets of changes

```json
{
  "box": [320, 180],
  "alt": "A dot stands left, then right.",
  "svg": "<circle id=\"dot\" cx=\"40\" cy=\"90\" r=\"8\" fill=\"blue\"/>",
  "slides": [
    { "say": "The dot starts on the left." },
    { "say": "Now it is on the right.", "do": [{ "id": "dot", "move": [200, 0] }] }
  ]
}
```

- The drawing takes ten SVG elements: `g`, `path`, `line`, `polyline`, `polygon`,
  `rect`, `circle`, `ellipse`, `text` and `tspan`. Every attribute and value passes an
  allow list. There is no `style`, `class`, `href`, `url()`, script or outside file.
- Colors are names, as in Card markup. The application picks the shade for light and dark.
  `black` and `white` stay the same in both, for things such as piano keys.
- A slide changes named parts: show, hide, move, turn, scale, fill or stroke. `move` says where
  a part stands on that slide. Each slide is computed from the drawing and the changes up to
  it, so any slide opens directly.
- Each slide has a sentence. It is real text: a screen reader reads it, and the learner can
  highlight it for a comment.
- A swipe is generous and a scroll is strict, because a thumb drifts. The first 6 pixels decide:
  up to 55 degrees away from level is a swipe, and steeper is a scroll. That holds until the
  finger lifts. The slide changes after 28 pixels sideways, or 12 when the finger is fast. The
  numbers are named in one place, to tune on a real phone.
- The browser keeps a touch that starts within 24 pixels of the screen's side (its own back
  swipe), a long press to select text, a pinch, and any touch while the page is zoomed. A swipe
  that starts on a button does not press it.
- The arrow keys work while the Slides have the focus.
- The arrows stay inside the frame of the Slides, because **Back** and **Continue** of the
  Card stand below it.

### More on the sound

- On silent, an iPhone mutes Web Audio but not an audio element. A page can also ask for its
  sound to count as playback with `navigator.audioSession.type = "playback"`, but Safari limits
  that in a framed page. The audio element needs no such request.
- Music from another application probably stops when this plays.

- There is one tone, the plain one from the sample. A lesson cannot choose instruments,
  volume or effects.
- A Score lasts at most 30 seconds, at 40 to 200 quarter notes a minute, with at most eight
  notes at once, between A0 and C8.

### A Score has a sentence, and comments go there

`say` stands under the staff, as under a slide. A comment quotes text, so the learner
highlights this sentence to comment on a Score. The agent gets the notes with it. In a
sound-first Question the sentence stays hidden with the staff until the answer.

### What the checker does

- It refuses what cannot be shown or played as written: a tag, attribute or color outside the
  lists, a part that does not exist, a bar with the wrong number of beats, an unknown letter,
  and anything over a limit. Each error names the place and what to write.
- It never judges the music. It lists the notes and chords it read, and the guide tells the
  author to compare them with what was meant.

### A Content-Security-Policy comes along

The application sends none today. It is a second guard behind the allow lists, and it has to
permit sound from memory (`media-src blob:`).

### Corrections

An AI corrects a Score or Slides as it corrects a Card: it sends the whole lesson again. In a
Question, the Score is part of its wording, so changing the notes of an answered Question
brings its Concept back (`docs/learning-with-your-ai.md`).

## Still open

1. Whether Questions and options can show a Score or Slides, besides the sound-first Question.
2. The build order.

## Research

Tested on 2026-12-23 with throwaway prototypes. No code was added to the application.

### Notation

36 theory tasks: chords, scales, intervals, and accidentals that differ from the key. One
fresh AI for each format wrote all of them without checking its work.

| Format | Right pitches | To draw it in a browser |
| --- | --- | --- |
| ABC | 36 of 36 | abcjs, 148 KB compressed |
| LilyPond | 36 of 36 | A desktop program, no browser version |
| Note names in JSON | 36 of 36 | Everything would be ours to build |
| VexFlow EasyScore | 36 as drawn, 23 as sound | VexFlow, 483 KB with its default font |

- EasyScore names what is drawn, not what sounds: in E flat major its `B3` sounds as
  B flat. The text alone would play wrong notes.
- Verovio, for MEI and MusicXML, is 3.4 MB compressed.
- All four writers were the same AI model. Another may do worse. Published tests find weak
  music reasoning in many models.
- Hostile text in every ABC field put no script, image or event handler on the page. This
  was tested in a simulated browser.
- One ABC line gave correct note times for a scale, a triplet, a grace note and a tie.

### Sound

- Seen on an iPhone: a sample page on claude.ai set `navigator.audioSession.type` and stayed
  silent until the ringer was on. That page runs in a frame, and Safari limits the setting for
  framed pages. The application is not framed.
- A second sample on the same page played its sound through an audio element. It was heard on
  that iPhone with the ringer off.
- The computed scale has the eight right pitches, checked by measuring the samples.

### Slides

- A fresh AI wrote five sets from a one-page description. All five passed the checker on
  the first try, at 2.6 to 4.2 KB each, and showed what was asked.
- One drawing of two waves is 1.2 KB. The same as an animation is 78 KB as an MP4
  video and 199 KB as a GIF.
- HyperFrames, HeyGen's open source tool, describes a video as a web page with a scripted
  timeline and records it on a server. The timeline is a good idea. The script is why the
  format cannot be used here.
- Lottie files come from animation software. Its player is 46 KB compressed.
- Valid Slides can still be wrong. An early one lined up two waves at the wrong place.
