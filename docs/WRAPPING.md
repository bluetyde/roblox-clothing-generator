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
  - The heights and positions in this table are the first camera readings. The preview now uses the mesh readings below; the template rows still come from this table.

## Bevels and the head (mesh readings)

Also measured on 2026-12-16 in Studio 0.751. The default R15 body was built from a plain `HumanoidDescription` through the Studio MCP server (`execute_luau`). Then the vertex positions and texture coordinates of its meshes were read with `AssetService:CreateEditableMeshAsync` and scaled to each part's size. Nothing was saved or copied: only the numbers below were kept.

- **Frame.** The R15 preview stands with its feet at 0, as Studio places it.
  - The torso top is 4.291 studs up, 0.291 above the R6 torso top.
  - The camera table had the R15 body 0.24 stud lower, because it was read against R6 with the root parts lined up.
  - The arms are centred 1.4721 studs from the middle of the body, so they touch the torso, and the legs 0.4979.
- **Edges.** Every vertical edge of every piece is cut off flat, at about 45 degrees. How far the cut runs along each face, in studs:
  - arms 0.0668, hands 0.067;
  - upper torso 0.0595 along the front and 0.0495 along the side, lower torso 0.061 and 0.0495;
  - legs 0.0664 and 0.065, feet 0.0624 and 0.0493.
- **Columns on a bevel strip.** In the mesh's texture coordinates, each face's template columns run over its flat part and half of each strip next to it. A half strip holds about 2 to 2.5 template columns of the face:
  - arm 3.3 %, hand 2.6 % of the face width;
  - torso front 1.96 %, torso side 3.9 %;
  - leg 2.9 %, foot 2.7 %.

  So a white line on a face's edge column shows on the bevel, not on the flat front.
- **Ends.** With the feet at 0, the ends of the pieces are sloped:

  | Piece | Slope | Height, inset (studs) | Share of the piece's rows on the slope |
  |---|---|---|---|
  | UpperArm | top (the shoulder) | 0.074, 0.0455 | 5.2 % |
  | LowerArm | bottom, down to the wrist groove | 0.0653, 0.0385 (it goes on 0.0127 inside the hand) | 6.9 % |
  | Hand | top, up to the wrist groove | 0.0254, 0.0384 (it goes on 0.0176 inside the lower arm) | 5.8 % |
  | Hand | bottom | 0.043, 0.0675 | 12.5 % |
  | UpperTorso | top (the shoulders) | 0.074, 0.0618 x / 0.0682 z | 5.96 % |
  | UpperTorso | bottom, down to the waist groove | 0.072, 0.0618 x / 0.0682 z | 5.06 % |
  | LowerTorso | top, up to the waist groove | 0.036, 0.0634 x / 0.0682 z | 15.3 % |
  | LowerTorso | bottom | 0.041, 0.0634 x / 0.0682 z | 14.3 % |
  | UpperLeg | top: the hip curves back under the torso (drawn as one slope) | 0.11, 0 x / 0.075 z (it goes on 0.04 inside the torso) | 15.1 % |
  | LowerLeg | bottom, down to the ankle groove | 0.0576, 0.0328 x / 0.032 z (it goes on 0.0224 inside the foot) | 5.8 % |
  | Foot | top, up to the ankle groove | 0.0334, 0.0328 x / 0.0268 z (it goes on 0.0296 inside the lower leg) | 8.4 % |

  - The elbows and knees have no groove: the pieces meet flush.
  - The waist, wrists and ankles have a V groove where two slopes meet.
  - The feet have flat soles, with no slope.
- **Heights from the meshes.** With the slopes included:

  | Piece | Height (studs) |
  |---|---|
  | UpperTorso | 1.698 |
  | LowerTorso | 0.4007 |
  | UpperArm | 0.976 |
  | LowerArm | 0.8211, to the bottom of the wrist groove |
  | Hand | 0.2754 |
  | UpperLeg | 0.919, from the bottom of the torso |
  | LowerLeg | 1.0426, to the bottom of the ankle groove |
  | Foot | 0.2304 |

  - The camera table is shorter because it mostly counted the flat parts.
  - The arm top is 0.0494 below the torso top.
  - The template rows are those of the camera table. Inside one piece the texture coordinates run evenly down the side faces, so a slope's share of the rows is its share of the piece's texture height.
- **Head.** The default head is a MeshPart of 1.159 x 1.182 x 1.1606 studs. It sinks 0.0152 into the top of the upper torso. Its mesh is not readable (Studio refuses to load it), so the preview draws it as a box of that size.
  - The old preview head (1.1875 cube, on the torso top) was within 2 px of this.
  - R6 keeps its own head.
- **Gaps.** The two legs are separate parts. At the ankle groove there is a small gap between the inner sides of the two legs, and the background shows through it from the front. The Studio meshes have the same gap.

## What this means for a design

- **Leg tops.** On R15 the top 19 rows (15 %) of every leg face never show: the lower torso covers them. R6 shows them, so a design can put pants detail there, but nothing that has to be seen on R15.
- **Hands and feet.** They show rows 112-128 of the arm and leg faces. A sleeve or glove that should reach the hand must paint those rows. Transparent rows there show skin.
- **Cut lines.** A logo or stripe that crosses rows 61-64, 108-112 (legs) or 63-64, 110-112 (arms) loses those rows on R15.

## Not measured

- How the R15 top and bottom faces are textured, beyond the arm, torso and foot ends above; the camera never saw them.
- The R15 left arm and leg; they are taken as mirrors of the right ones (same part sizes).
- Any body other than the default blocky one: Rthro, other body packages, dynamic heads and layered clothing.
