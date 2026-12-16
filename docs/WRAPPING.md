# How Roblox wraps the classic clothing template

Measured in Roblox Studio 0.751 on 2026-12-16, on the default blocky R6 and R15 bodies made from a plain
`HumanoidDescription`. The numbers here feed the R15 table at the top of `js/rigs.js`, and
`tests/wrap.test.mjs` checks the preview against them.

## How it was measured

- **Test sheet.** `node tests/studio/band-sheet.mjs rcg_bands.png` writes a 585x559 sheet. Every face of the template gets:
  - 16 bands of 8 rows (bands 8-15 darker), so a band number gives the template row to within 8 rows;
  - a white stripe on its left edge, so mirroring shows;
  - black squares near its top-left (front 1, right 2, back 3, left 4), so swapped faces show.

  Top faces are magenta and bottom faces are cyan.
- **No upload.** Studio reads the sheet from its own content folder (`content\textures\rcg\`) as `rbxasset://textures/rcg/rcg_bands.png`.
  - Classic clothing set from an `EditableImage` did not draw at all.
- **Script.** `tests/studio/wrap-check.lua` builds both rigs and puts the sheet on as Shirt, Pants or both.
  - It can hide all R15 parts but one group (upper parts, lower parts, hands and feet), so each part's rows can be read alone.
- **Camera.** The camera was 60 studs away with a 6 degree field of view, so the view is almost flat. That gives about 172 px per stud on a 1080 px tall viewport.
- **Reading.** The band runs were read down pixel columns through the torso, the right arm and the right leg. One pixel is about 0.006 stud, or about half a template row.

## R6

Every face shows where the template puts it, from the front, back and both sides:

- the squares show front 1, back 3, right 2, left 4;
- the white stripe is on the viewer's left of each front face;
- all 16 bands show on the torso, arms and legs;
- the tops are magenta and the bottoms are cyan.

## R15 (default blocky body)

Each R15 part shows a slice of its template face, cut across the face at the same rows on the front, back and sides. A few rows at each joint fall on a part that the next part covers, so they never show.

| Part | Template rows shown (of 128) | Visible height (studs) | Part size (studs) |
|---|---|---|---|
| UpperTorso | 0-94 (94-96 hidden under LowerTorso) | 1.671 | 1.943 x 1.698 x 1.004 |
| LowerTorso | 96-128 | 0.378 | 1.991 x 0.401 x 1.004 |
| UpperArm | 0-63 (63-64 hidden) | 0.968 | 1.001 x 1.242 x 1.002 |
| LowerArm | 64-110 (110-112 hidden under the hand) | 0.754 | 1.001 x 1.118 x 1.002 |
| Hand | 112-128 | 0.275 | 0.984 x 0.316 x 1.028 |
| UpperLeg | 19-61 (0-19 hidden inside LowerTorso, 61-64 hidden) | 0.840 | 0.993 x 1.363 x 0.973 |
| LowerLeg | 64-108 (108-112 hidden under the foot) | 0.966 | 0.993 x 1.301 x 0.973 |
| Foot | 112-128 | 0.210 | 1.009 x 0.312 x 1.001 |

- **Cut rows.** By rows, arms and legs are cut at 64 and 112 (50 / 37.5 / 12.5 %), and the torso at 96 (75 / 25 %).
  - The often-quoted 60/30/10 arm split did not match.
  - Roblox's own R15 shirt template draws a dotted line across the torso at row 96, which agrees.
- **Pants.** Pants on the torso split the same way as a shirt.
- **Heights.** These are measured from the top of each R6 part. The R15 torso starts 0.049 stud higher and the arms 0.011 stud lower; the legs start at the same place.

## What this means for a design

- **Leg tops.** On R15 the top 19 rows (15 %) of every leg face never show: the lower torso covers them. R6 shows them, so a design can put pants detail there, but nothing that has to be seen on R15.
- **Hands and feet.** They show rows 112-128 of the arm and leg faces. A sleeve or glove that should reach the hand must paint those rows. Transparent rows there show skin.
- **Cut lines.** A logo or stripe that crosses rows 61-64, 108-112 (legs) or 63-64, 110-112 (arms) loses those rows on R15.

## Not measured

- The R15 top and bottom faces; the camera never saw them.
- The R15 left arm and leg; they are taken as mirrors of the right ones (same part sizes).
- Any body other than the default blocky one: Rthro, other body packages, dynamic heads and layered clothing.
