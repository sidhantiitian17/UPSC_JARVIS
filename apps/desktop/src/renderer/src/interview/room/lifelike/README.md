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
| `<id>_<act>.webm`  | a small act of one member, cut from the room                   |
| `<id>.json`        | the shape of that head: points, depth and how each point moves |

How they were made: one picture of the whole board; a close-up of each head; four edits of each close-up; the
points of each face with MediaPipe Face Landmarker (Apache-2.0); the outline with MODNet (Apache-2.0). None of
these tools ships with the app. `../lifelike-stage.ts` draws the result with Three.js (MIT).

The acts are clips of two to seven seconds. **Wan2.2-TI2V-5B** by the Wan team (weights Apache-2.0; its page claims
no rights in what it makes), in the few-step version FastWan2.2-TI2V-5B-FullAttn by FastVideo (Apache-2.0), was run
offline from this room's own picture. Then the tones were matched to the room, still parts were put back from the
picture, and the frames run there and back, so that each clip begins and ends with the room as it is. All read on
2026-12-26. The clips have no sound.

The first picture was asked for in these words: "Five invented Indian board members sit shoulder to shoulder in
one row behind a polished dark teak table …, soft daylight from a window on the left …, uneven natural skin with
visible pores and fine lines, no retouching, ordinary documentary photograph."
