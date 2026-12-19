---
name: sculta-cad-precision
description: Build a 3D model that matches the real object, not a generic shape. Research and record the object's verified spec first, build one exported part per spec part, then rebuild until the numeric verification passes. Use for every sculta_model call, for product/device/enclosure/mechanical requests, and whenever the user names an object without giving dimensions.
tags: [3d, cad, sculta, engineering, modeling, precision, reference]
version: 2.0.0
author: exelyn
sources:
- https://github.com/wrong-nebula/sculta (engine and language)
- https://github.com/craftlab-ai/forma-skill (strict verify loop, pitfalls)
- https://github.com/laszapens/Atta (spec-driven features, fillet rule, measured facts)
triggers:
- 3d
- model 3d
- sculta
- cad
- glb
- stl
- printable
- enclosure
- casing
---

> **The iPhone 11 example is syntax only.** It shows how a reference is written
> and built. Never build the example object, and never reuse its numbers for a
> different object: research the object the user asked for and write its own
> measurements.


# Sculta CAD Precision

The model must match the object the user named, not a shape you already know.
An iPhone 11 is not an iPhone 18 Pro Max: different size, different camera
layout, different display cutout. Every number in the script has to come from a
reference you recorded, never from a previous model and never from a recipe.

## Pipeline, in order

1. **Identify** the exact object: brand, model, generation, variant. If the name
   is ambiguous ("model 3d hp"), ask before guessing.
2. **Research** its real data: `web_search` for the official spec page, `fetch_url`
   to read it. Collect the overall size, then every visible part with its size,
   position and material, plus colors, ports, buttons and camera layout. Numbers
   or photos from the user win over your memory.
3. **Record** it with `model_reference action=save`. The build cannot start
   before this exists; the runtime gate enforces it. `source=user` only when the
   user really gave numbers. Then `model_reference action=skeleton` returns a
   starter script built from the spec (one box per part, already named).
4. **Build** with `sculta_model reference="<object>"`: the tool turns the saved
   spec into Sculta-Pipe (rounded body, screen pocket, one part per reference
   part at its position). Pass a custom `script` only when the shape needs
   geometry the spec cannot describe.
5. **Verify**: the tool returns `payload.verify` (overall size, per-part size,
   part coverage, watertight). Rebuild until `verify.ok` is true. If the spec
   itself was wrong, correct the reference first.
6. **Report** the object, overall size, parts, sources, and mark any number you
   had to estimate.

## Reference schema

```json
{
  "size": [0, 0, 0],
  "parts": [
    { "name": "part_name", "role": "body|display|lens|button|port|panel", "size": [0, 0, 0], "pos": [0, 0, 0], "material": "", "color": "" }
  ],
  "colors": [{ "name": "", "hex": "" }],
  "features": ["visible feature you must model"],
  "notes": "what the sources say, and what you estimated"
}
```

Rules the store enforces: `size` is three positive millimetres, at least three
parts, every part has a unique simple name (`^[a-z][a-z0-9_]*$`), `source` is
`web`, `user` or `model`, and `web` needs at least one URL.

## Mapping the spec to Sculta-Pipe

- `W`, `H`, `T` come from `spec.size`; the corner radius comes from the object
  (a rounded-rect body is `box(W,H,T,z0=0) | bevel(vertical, R, segs=8)`).
- A part that protrudes is `add()`ed; an opening is `cut()` with a cutter that
  overshoots the wall by at least 1 mm; a flush part overlaps its neighbour by
  about 0.3 mm.
- Export each part with its exact spec name; prefix helpers with `_` so they do
  not appear in the scene.
- Materials start as PBR scalars: `mat("name", color=(r,g,b), metallic=, roughness=)`.
  End each exported part with `smooth(35) | unwrap(45, 0.01)`; the runtime then
  adds a base-colour map, a roughness/metallic map and a normal map to the GLB.
  Surface identity comes from the material plus those maps, not only from colour.

## Kernel facts that cost builds

- `bevel` on an `extrude2d` polygon self-intersects; build rounded bodies from a
  box instead.
- `bevel` segs above 8 is clamped; use 8.
- A cutter that stops inside the wall leaves a blind pocket; one that only grazes
  the surface leaves a `GRAZING_GAP`. Overshoot.
- Disjoint solids inside one part are reported as `FLOATING_SHELL`; make them
  separate named parts instead.
- `shell(t, open_top=true)` hollows a body; a hollow shell plus a separate glass
  part is usually better than one fused solid.

## What the runtime enforces

- A 3D request without a saved reference may only research and save the reference.
- After the reference, only `sculta_model` (plus reference and skill reads) runs
  until a build exists.
- After the build, size or part mismatches block the final answer until they are
  fixed (up to four rebuilds).
- No object recipe is injected into the prompt: the shape you must follow is the
  spec you recorded.
