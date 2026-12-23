# Music notation, sound, figures and video clips in Cards

Status: being designed, 2026-12-23. Nothing here is built. "Agreed" lists what is
decided. "Proposed" is a recommendation that is still open. When a part is built,
its contract moves to `docs/api-v1.md` and the guide, where agents read it.

## Purpose

A Card holds text today. Some ideas need more: a chord on a staff and the sound of
it, two waves that line up, or the few seconds of a video that show a hand position.
This design adds three kinds of media to a Card. All of them are data that any AI can
write and the server can check. The browser draws and plays them.

| Name | What it is | What the lesson stores |
| --- | --- | --- |
| **Score** | Music notation that can be read and heard | A few lines of ABC text |
| **Figure** | A small drawing that changes in steps | A restricted SVG drawing and a list of steps |
| **Clip** | The part of a video that matters | A provider, a video ID, a start and an end |

## Agreed

### A Score is read and heard

The learner sees the notation and can play it.

- No audio file is stored. The browser makes the sound with Web Audio.
- The application limits what sound a lesson can make.
- The rules for sound and video are in the API documentation, for agents to read.

### Sound comes first in some Questions, and only after a press

A Question can play a sound while its notation stays hidden until the learner
answers.

- Nothing ever plays by itself, on a page load or on a new Card. The learner presses
  an audio button first.
- Before the answer, the page holds no notation and no text that names the notes. This
  includes the text for screen readers, which says only that there is a sound to play.

## Proposed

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

### A Figure is a drawing and up to ten steps

```json
{
  "box": [320, 180],
  "alt": "A dot moves to the right.",
  "svg": "<circle id=\"dot\" cx=\"40\" cy=\"90\" r=\"8\" fill=\"blue\"/>",
  "steps": [
    { "say": "The dot moves right.", "ms": 900, "do": [{ "id": "dot", "move": [200, 0] }] }
  ]
}
```

- The drawing takes ten SVG elements: `g`, `path`, `line`, `polyline`, `polygon`,
  `rect`, `circle`, `ellipse`, `text` and `tspan`. Every attribute and value passes an
  allow list. There is no `style`, `class`, `href`, `url()`, script or outside file.
- Colors are names, as in Card markup. The application picks the shade for light and dark.
  `black` and `white` stay the same in both, for things such as piano keys.
- A step makes changes to named parts: show, hide, draw, move, turn, scale, fill or
  stroke. The state after any step is computed from the start, so a step can be opened
  directly.
- Each step has a sentence. It is the caption and the text for screen readers.
- With reduced motion the steps change without movement.

### A Clip is an ID and two times

- The Card shows a button that names the length and the provider. Nothing loads from the
  provider before the press.
- The application pauses at the end time itself. In YouTube's player an end time is lost
  after a jump through its API.
- The player shows as the provider made it. YouTube forbids covering or changing it, and
  requires at least 200 by 200 pixels.
- A Clip needs a connection, and its owner can remove it. So the Card's text has to teach
  the idea without it.

### A Content-Security-Policy comes first

The application sends none today. It has to name the video sites a page may show, and it
is a second guard behind the allow lists.

## Still open

1. Which kinds of media a Card may hold. This changes the rule "no scripts, links or
   images" from the agent API design. Scripts stay out.
2. Whether ABC and its download are the right choice for a Score.
3. How many media one Card can have, and where they stand in the text.
4. Whether Questions and options can hold media.
5. Which sounds a Score can use, and the limits on tempo, length and volume.
6. Whether playing overrides the silent switch on an iPhone.
7. Whether a Figure plays through by itself after a press or waits at each step.
8. What a Card shows when a Clip is offline or gone, and which providers count.
9. What the checker refuses, and what it only warns about.
10. How a learner comments on a Score, a Figure or a Clip, since a comment quotes text
    today, and how a correction changes one.
11. The build order.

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

- On an iPhone the silent switch mutes Web Audio. `navigator.audioSession.type = "playback"`
  in newer Safari avoids that and pauses other music. This is from documentation and has not
  been tried on a phone.

### Figures

- A fresh AI wrote five Figures from a one-page description. All five passed the checker on
  the first try, at 2.6 to 4.2 KB each, and showed what was asked.
- One Figure of two waves is 1.2 KB. The same steps are 78 KB as an MP4 video and 199 KB as
  a GIF.
- HyperFrames, HeyGen's open source tool, describes a video as a web page with a scripted
  timeline and records it on a server. The timeline is a good idea. The script is why the
  format cannot be used here.
- Lottie files come from animation software. Its player is 46 KB compressed.
- A valid Figure can still be wrong. An early one lined up two waves at the wrong place.

### Clips

- YouTube takes `start` and `end` in the embed address. A page has to send its address in the
  `Referer` header, or the player shows error 153.
- YouTube forbids offline copies. Videos with an age limit do not play on most other sites.
- Vimeo documents links to a part of a video. Its options for embedding were not read.
- Not seen working: YouTube refused to play in the cloud browser used for the test, so the
  stop at the end time is from its documentation.
