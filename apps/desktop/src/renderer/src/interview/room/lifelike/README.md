# The lifelike panel

The five people here do not exist. Their faces, clothes and the room were made for this app with an AI
picture model, **FLUX.2 [klein] 4B** by Black Forest Labs, run offline from its published weights
(huggingface.co/black-forest-labs/FLUX.2-klein-4B, Apache-2.0, read on 2026-12-26). No photo of a real person,
no name, no board and no emblem went in. If a face here ever turns out to look like someone, replace it.
The room says on screen that the people are invented and made by AI. Keep that line.

| File               | What it holds                                                  |
| ------------------ | -------------------------------------------------------------- |
| `plate.webp`       | the room and the bodies, without the heads                     |
| `<id>_head.webp`   | one head with its outline                                      |
| `<id>_shapes.webp` | the same face saying aa, ee and oo, and with its eyes closed   |
| `<id>.json`        | the shape of that head: points, depth and how each point moves |

How they were made: one picture of the whole board; a close-up of each head; four edits of each close-up; the
points of each face with MediaPipe Face Landmarker (Apache-2.0); the outline with MODNet (Apache-2.0). None of
these tools ships with the app. `../lifelike-stage.ts` draws the result with Three.js (MIT).

The first picture was asked for in these words: "Five invented Indian board members sit shoulder to shoulder in
one row behind a polished dark teak table …, soft daylight from a window on the left …, uneven natural skin with
visible pores and fine lines, no retouching, ordinary documentary photograph."
