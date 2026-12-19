---
name: universal-3d-architect
description: Rancang model 3D yang mengikuti bentuk nyata objek, bukan primitif generik. Riset spesifikasi, pecah menjadi 6-15 komponen dengan bentuk kurva yang benar, sintesis parametrik, lalu validasi visual sebelum menyerahkan hasil. Gunakan untuk setiap permintaan model 3D, objek lengkung atau organik, dan saat pengguna menyebut benda tanpa dimensi.
tags: [3d, cad, modeling, sculta, curved, research, validation]
version: 1.0.0
author: exelyn
sources:
- https://github.com/wrong-nebula/sculta (engine and language)
triggers:
- 3d
- model 3d
- mesh
- cad
- sculta
- glb
- stl
- render 3d
---

# Universal 3D Architect

A model is finished only when its numbers match the real object and its parts
match the real form. A smooth, plausible-looking box is a failed build.

## Three stages, in order

1. **Research** the object: brand, model, generation, variant. Read the official
   spec page and collect the overall size plus every visible part with size,
   position, shape, material and color. Numbers or photos from the user win over
   memory.
2. **Synthesize** the parts: save the spec with `model_reference action=save`,
   then build with `sculta_model`. One exported part per spec part, each seated
   at its real position.
3. **Validate** visually: compare the render with the real object. Fix the spec,
   not the render. Rebuild until the numeric verification passes.

## Shape vocabulary

| Shape | Use for | Required fields |
| --- | --- | --- |
| `box` | slabs, panels, frames, screens | size, pos |
| `cyl` | round body, knob, button | size, pos, axis |
| `rod` | straight bar or handle | size, pos, axis |
| `loop` | closed handle or ring | size, pos |
| `sphere` | ball | size, pos |
| `ellipsoid` | bowl, spoon head, head | size, pos |
| `dome` | helmet, cap, half sphere | size, pos |
| `cone` | spout, lampshade, taper | size, pos, radius_bottom, radius_top |
| `profile` | vase, bottle, cup, teapot | size, pos, profile [r,z], hollow, wall |
| `sweep` | ergonomic handle, strap, cable | size, pos, path [x,y,z], thickness |
| `loft` | shoe, wing, guitar body | size, pos, sections [{z, points}] |

## Surface realism (all objects)

- Add form-appropriate detail, not one object's recipe: flat mechanical bodies
  get panel lines, vents and fasteners; curved bodies get trim rings and seams;
  soft goods get stitched seams. Keep every detail inside the envelope.
- Finish every exported part with `smooth(35) | unwrap(45, 0.01)`. The runtime
  adds PBR base-colour, roughness/metallic and normal maps after the build.
- Prefer the curved shape vocabulary over boxes whenever the real silhouette is
  curved. A textured box is still a box.

## Context-aware shape pass

- Choose the form from the object, not from the word "model": organic bodies
  use ellipsoid/loft, limbs and necks use cyl, heads/helmets use sphere/dome,
  flat devices stay box with bevel.
- Indonesian and English object names both matter: kucing, sepatu, vas, ponsel,
  kursi, pohon must select the same context as cat, shoe, vase, phone, chair, tree.
- If the spec model returns boxes for a curved object, convert them before the
  build. A textured cube is still a cube.

## Non-negotiable rules

- **Never box a curved body.** A helmet is `dome`, a bottle, cup or teapot is
  `profile`, a shoe is `loft`, a handle is `sweep` or `loop`, a ball is `sphere`.
  If the object is curved or organic, at least one part must use `dome`,
  `ellipsoid`, `profile`, `sweep` or `loft`.
- Declare a shape for every part from its real function, never from its name.
- Use 6-15 parts: the body plus every visible part that defines the silhouette.
  Merge tiny details instead of exceeding 15.
- Millimetres and real product dimensions. `size` is the full bounding box and
  `pos` is the part centre relative to the object centre. Z is up.
- Every part must fit inside the envelope. The body must equal the envelope.
- Parts may touch; they must not interpenetrate. Overlapping detail parts are
  merged by the engine and disappear from verification.
- Record a source URL for web research. Mark every estimated number in `notes`.

## Spec schema

```text
{
  "object": "name",
  "size": [width, depth, height],
  "parts": [
    { "name": "snake_case", "role": "body|display|button|handle|...", "shape": "one of the shapes",
      "size": [x, y, z], "pos": [x, y, z], "material": "", "color": "#rrggbb" }
  ],
  "colors": [{ "name": "", "hex": "#rrggbb" }],
  "features": ["visible feature you must model"],
  "notes": "what the sources say and what you estimated"
}
```

## Worked specs

Each example is syntax and proportion only. Research the object the user asked
for; never reuse these numbers for a different object.

Bicycle helmet, curved shell:

```json
{
  "object": "Bicycle Helmet",
  "size": [270, 210, 160],
  "parts": [
    { "name": "shell", "role": "body", "shape": "dome", "size": [270, 210, 160], "pos": [0, 0, 0], "material": "polycarbonate" },
    { "name": "liner", "role": "liner", "shape": "dome", "size": [250, 190, 140], "pos": [0, 0, 4], "material": "eps foam" },
    { "name": "visor", "role": "visor", "shape": "sweep", "size": [200, 40, 12], "pos": [0, -85, 20], "material": "polycarbonate", "path": [[0, 0, 0], [0.5, 0.15, 0], [1, 0, 0]], "thickness": 4 },
    { "name": "chin_strap", "role": "strap", "shape": "sweep", "size": [160, 60, 20], "pos": [0, 0, -70], "material": "nylon", "path": [[0, 0, 0], [0.5, -0.4, 0], [1, 0, 0]], "thickness": 2 },
    { "name": "buckle", "role": "buckle", "shape": "box", "size": [30, 10, 8], "pos": [0, -70, -74], "material": "plastic" },
    { "name": "rear_light", "role": "light", "shape": "box", "size": [40, 10, 15], "pos": [0, 100, 10], "material": "plastic" }
  ],
  "colors": [{ "name": "matte black", "hex": "#1c1c1e" }],
  "features": ["vent channels", "adjustable chin strap", "rear light"],
  "notes": "size from a size-M helmet spec; vent count estimated"
}
```

Teapot, revolved silhouette:

```json
{
  "object": "Ceramic Teapot",
  "size": [160, 160, 140],
  "parts": [
    { "name": "body", "role": "body", "shape": "profile", "size": [160, 160, 140], "pos": [0, 0, 0], "material": "ceramic", "hollow": true, "wall": 4, "profile": [[0, 0], [1, 0.12], [0.95, 0.6], [0.7, 0.9], [0.35, 1], [0, 1]] },
    { "name": "lid", "role": "lid", "shape": "dome", "size": [120, 120, 24], "pos": [0, 0, 55], "material": "ceramic" },
    { "name": "knob", "role": "knob", "shape": "sphere", "size": [16, 16, 16], "pos": [0, 0, 62], "material": "ceramic" },
    { "name": "spout", "role": "spout", "shape": "cone", "size": [40, 40, 80], "pos": [65, 0, 20], "material": "ceramic", "radius_bottom": 12, "radius_top": 6 },
    { "name": "handle", "role": "handle", "shape": "loop", "size": [30, 60, 90], "pos": [-65, 0, 20], "material": "ceramic" },
    { "name": "foot", "role": "foot", "shape": "cyl", "size": [80, 80, 8], "pos": [0, 0, -66], "material": "ceramic", "axis": "z" }
  ],
  "colors": [{ "name": "glazed white", "hex": "#f2efe9" }],
  "features": ["spout opening", "fitted lid", "loop handle"],
  "notes": "1.2 L teapot; wall thickness estimated at 4 mm"
}
```

Sneaker, lofted outline:

```json
{
  "object": "Running Sneaker",
  "size": [280, 105, 110],
  "parts": [
    { "name": "upper", "role": "body", "shape": "loft", "size": [280, 105, 92], "pos": [0, 0, 9], "material": "mesh", "sections": [{ "z": 0, "points": [[0.08, 0.5], [0.3, 0.05], [0.8, 0.1], [0.95, 0.5], [0.8, 0.95], [0.3, 0.9]] }, { "z": 0.55, "points": [[0.15, 0.5], [0.35, 0.15], [0.7, 0.2], [0.85, 0.5], [0.7, 0.85], [0.35, 0.8]] }, { "z": 1, "points": [[0.3, 0.5], [0.45, 0.3], [0.55, 0.35], [0.6, 0.5], [0.55, 0.65], [0.45, 0.7]] }] },
    { "name": "outsole", "role": "sole", "shape": "box", "size": [280, 105, 18], "pos": [0, 0, -46], "material": "rubber" },
    { "name": "midsole", "role": "sole", "shape": "box", "size": [270, 100, 22], "pos": [0, 0, -28], "material": "foam" },
    { "name": "tongue", "role": "tongue", "shape": "box", "size": [90, 30, 40], "pos": [0, 10, 30], "material": "mesh" },
    { "name": "laces", "role": "lace", "shape": "sweep", "size": [60, 20, 40], "pos": [0, 0, 42], "material": "polyester", "path": [[0, 0, 0], [0.5, 0.2, 0], [1, 0, 0]], "thickness": 2 },
    { "name": "heel_counter", "role": "counter", "shape": "profile", "size": [80, 60, 50], "pos": [0, 20, 10], "material": "tpu", "profile": [[0, 0], [1, 0.2], [0.9, 0.8], [0, 1]] }
  ],
  "colors": [{ "name": "graphite", "hex": "#3a3a3c" }, { "name": "white", "hex": "#f5f5f7" }],
  "features": ["toe cap", "lace panel", "heel counter"],
  "notes": "US size 9; exact last shape estimated from product photos"
}
```

Spoon, ellipsoid bowl and swept handle:

```json
{
  "object": "Dessert Spoon",
  "size": [200, 40, 20],
  "parts": [
    { "name": "bowl", "role": "body", "shape": "ellipsoid", "size": [40, 34, 18], "pos": [-75, 0, 0], "material": "stainless steel" },
    { "name": "bowl_rim", "role": "rim", "shape": "loop", "size": [42, 36, 6], "pos": [-75, 0, 4], "material": "stainless steel" },
    { "name": "neck", "role": "neck", "shape": "sweep", "size": [60, 10, 8], "pos": [-30, 0, 0], "material": "stainless steel", "path": [[0, 0, 0], [0.5, 0.2, 0], [1, 0, 0]], "thickness": 3 },
    { "name": "handle", "role": "handle", "shape": "sweep", "size": [120, 16, 10], "pos": [40, 0, 0], "material": "stainless steel", "path": [[0, 0, 0], [0.5, -0.1, 0], [1, 0, 0]], "thickness": 4 },
    { "name": "ferrule", "role": "ferrule", "shape": "box", "size": [16, 18, 10], "pos": [10, 0, 0], "material": "stainless steel" },
    { "name": "end_cap", "role": "cap", "shape": "sphere", "size": [14, 14, 14], "pos": [92, 0, 0], "material": "stainless steel" }
  ],
  "colors": [{ "name": "polished steel", "hex": "#c7c9cc" }],
  "features": ["shallow bowl", "tapered neck", "rounded end"],
  "notes": "dessert spoon about 200 mm; bowl depth estimated"
}
```

## Build and verify loop

1. `model_reference action=save` with the researched spec. The build gate rejects
   a build that has no saved reference.
2. `model_reference action=skeleton` returns a starter script from the spec.
3. `sculta_model` builds and returns `payload.verify`: overall size, per-part
   size, part coverage and watertightness.
4. If `verify.ok` is false, fix the spec numbers and rebuild. Never patch the
   render or hide a mismatch.
5. Report the object, overall size, part count, sources, and every estimate.

## Pitfalls

- A single box with a few bumps is not a model. Decompose the silhouette.
- A curved body declared as `box` fails review even when the numbers pass.
- Parts that float inside the body are invisible; seat them on a surface.
- A part larger than the envelope breaks coverage; clamp it or fix the size.
- A `loft` needs at least two sections, a `profile` at least three points, and a
  `sweep` at least two path points; otherwise the builder downgrades the shape.
