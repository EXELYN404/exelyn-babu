---
name: sculta-cad-precision
description: Turn a one-line 3D request into a multi-part, dimensioned Sculta-Pipe model instead of a plain box. Use for every sculta_model call, for product/device/enclosure/mechanical requests, and whenever the user names an object without giving dimensions.
tags: [3d, cad, sculta, engineering, modeling, precision]
version: 1.0.0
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
- iphone
---

# Sculta CAD Precision

A one-line request still has to become a real object. "buatkan model 3d iphone 18
promax" means a phone with a rounded shell, a camera island in the corner, three
lenses, a bezel, side buttons and a USB-C port — not a rounded box.

These four rules are mandatory for every `sculta_model` call.

## a. Spec-Driven Decomposition

Before writing code, expand the request into **6–12 named sub-components** with
real millimetre sizes. If the user gave no dimensions, pick published reference
dimensions for that class of object and keep them as named scalars.

| Object class | Reference envelope (mm) | Typical parts |
|---|---|---|
| Phone | 78 × 163 × 8.3, corner R12 | shell, screen pocket, glass, camera island, 3 lenses, flash, 4 buttons, USB-C, speaker holes |
| ESP32 / dev-board case | 30 × 60 × 20 | body, lid, wall ribs, USB-C slot, antenna window, 4 bosses, vents |
| Gear | module × teeth | gear body, hub, bore, keyway, lightening holes |
| Bracket | from load | plate, gusset, fillets, 2–4 bolt holes, counterbores |

Write the decomposition as comments at the top of the script, then build each
part. Every part gets a name; helpers and cutters start with `_`.

## b. Anti-Primitive-Box Rule

A single `box` or a single `cyl` is a failed deliverable. Every model needs:

- rounded edges: `bevel(vertical, R, segs=8)` for corners, `bevel(top_rim, r, segs=3)`
  and `bevel(bottom_rim, r, segs=3)` for rims (this is the fillet/chamfer step);
- real material thickness: `shell(t, open_top=true)` for hollow bodies;
- proportional detail: recesses (`inset` + `extrude(faces, -d)`), raised bosses,
  holes with a matching rim, and a separate part for glass/lens/screen surfaces;
- `segs` of 48–64 on any visible cylinder, `segs=8` on bevels (max allowed).

## c. Exact Coordinates and Boolean Rules

Compute positions from the bounding box, never from a guess:

- centre of a feature on the +X face: `x = W / 2 - depth / 2`, and overlap the
  body by 0.3–0.5 mm so the union is solid;
- top-left corner feature: `x = -(W / 2 - island / 2 - margin)`, `y = H / 2 - island / 2 - margin`;
- cutters must be **longer than the wall** they pass through (cut an 8.3 mm body
  with a 3 mm pocket that starts at `z = T - 1.1`, or a 4.2 mm-deep port slot);
- `add()` for anything that protrudes (camera island, lenses, buttons, bosses);
- `cut()` only for openings (screen pocket, USB-C, speaker holes, vents);
- `intersect()` for trims. Never cut a shape you meant to add, and never place a
  part that only touches another at a zero-thickness plane.

## d. Self-Verification Gate

Check the script before calling the tool and the result after:

1. Before: every statement parses, `units("mm")` is the first line, every solid
   is named, no floating parts, no coplanar kissing faces.
2. After: read `ok`, `tris`, `parts`, `size` and `quality` from the tool result.
   - `quality.findings` with `FLOATING_SHELL`, `PART_INTERSECTION` or
     `GRAZING_GAP` → fix the script and run again;
   - `tris` below 1500 for a curved consumer product → raise `segs`, add detail;
   - `parts` of 1 → the decomposition was skipped;
   - `size` that does not match the spec → a coordinate is wrong.
3. Only then report the file paths. Never claim a model is done while a finding
   is open.

## Sculta-Pipe cheat sheet (engine 0.4.x)

```
units("mm")                      # first line, scalars become millimetres
box(sx,sy,sz, at=, z0=)          cyl(r,h,segs=32, axis=z|x|y, at=, z0=)
cone(r0,r1,h)  sphere(r)  torus(R,r)  pipe(ro,ri,h)  gear(z,m=,h=,bore=)
extrude2d([(x,y),...], z0, z1)   revolve([(r,z),...])   loft([(z,[(x,y),...]),...])
add(b, at=)  cut(b, at=)  intersect(b)
bevel(vertical|top_rim|bottom_rim|outer_rim|sharp|all, w, segs=1..8)
shell(t, open_top=true)   inset(top|bottom|sides|all, amt, depth=0)   extrude(faces, d)
move(x,y,z)  rot(rx,ry,rz)  scale(sx,sy,sz)  mirror(x|y|z)  array(n,step)  radial(n,r=)
mat("name", color=(r,g,b), metallic=, roughness=, transmission=)
def name(a,b=1) = expr           [expr for i in range(n)]        # list = union
```

`_name` locals are excluded from scene export; the tool exports with `--scene`,
so every non-underscore name becomes a part with its own material.

## Verified recipe — phone-class object

This exact script builds watertight (3 parts, ~3000 faces) on Sculta 0.4.x and is
covered by `test/sculta-cad-precision.test.js`. Adapt the numbers, keep the order.

```sculta
# verified-recipe: phone
units("mm")
W = 77.6
H = 163.0
T = 8.3
R = 12.0
_shell = box(W, H, T, z0=0)
  | bevel(vertical, R, segs=8)
  | bevel(top_rim, 1.1, segs=3)
  | bevel(bottom_rim, 1.1, segs=3)
_scr = box(73.4, 159.1, 3.0, z0=T - 1.1) | bevel(vertical, 9.0, segs=8)
_shell = cut(_shell, _scr)
_cx = -(W / 2 - 18.5 - 3.2)
_cy = H / 2 - 18.5 - 3.2
_island = box(37, 37, 2.0, at=(_cx, _cy, -0.9))
  | bevel(vertical, 9.5, segs=8)
  | bevel(bottom_rim, 0.45, segs=2)
def lens(dx, dy) = cyl(7.2, 1.8, segs=64, at=(_cx + dx, _cy + dy, -2.1)) | bevel(top_rim, 0.35, segs=2)
_lenses = union([lens(-8.2, 8.2), lens(-8.2, -8.2), lens(8.2, 0)])
_lens_glass = union([cyl(5.5, 0.9, segs=64, at=(_cx - 8.2, _cy + 8.2, -2.9)), cyl(5.5, 0.9, segs=64, at=(_cx - 8.2, _cy - 8.2, -2.9)), cyl(5.5, 0.9, segs=64, at=(_cx + 8.2, _cy, -2.9))])
_flash = cyl(2.1, 1.4, segs=48, at=(_cx + 8.2, _cy + 9.0, -2.1))
_cam = add(add(_island, _lenses), _flash)
_power = box(1.5, 20, 3.4, at=(W / 2 - 0.25, 16, T / 2))
_volup = box(1.5, 11, 3.4, at=(-W / 2 + 0.25, 30, T / 2))
_voldn = box(1.5, 11, 3.4, at=(-W / 2 + 0.25, 16, T / 2))
_action = box(1.5, 6, 3.4, at=(-W / 2 + 0.25, 44, T / 2))
_usb = add(box(9.0, 4.2, 3.4, at=(0, -H / 2 + 1.2, T / 2)), union([cyl(1.7, 4.2, segs=48, axis=y, at=(3.3, -H / 2 + 1.2, T / 2)), cyl(1.7, 4.2, segs=48, axis=y, at=(-3.3, -H / 2 + 1.2, T / 2))]))
_spk = union([cyl(0.6, 4.0, segs=24, axis=y, at=(x, -H / 2 + 1.0, T / 2 + 2.3)) for x in range(-4, 5)])
_frame = add(add(add(_shell, _cam), _power), add(_volup, _voldn))
iphone_18_pro_max = cut(cut(add(_frame, _action), _usb), _spk) | mat("titanium", color=(0.55, 0.58, 0.62), metallic=0.9, roughness=0.28)
screen_glass = box(73.2, 158.9, 0.95, z0=T - 1.05) | bevel(vertical, 8.8, segs=8) | mat("glass", color=(0.03, 0.05, 0.08), roughness=0.08)
camera_glass = _lens_glass | mat("lens", color=(0.02, 0.03, 0.05), roughness=0.05)
```

## Pitfalls that cost a build

- `bevel(...)` on an `extrude2d` polygon self-intersects. Build the rounded body as
  `box(...) | bevel(vertical, R, segs=8)` instead.
- `bevel` `segs` above 8 is clamped with a warning; use 8.
- `loft` between rounded rectangles can self-intersect; prefer box + bevel.
- A cutter that stops inside the wall leaves a blind pocket; a cutter that only
  grazes the surface leaves a `GRAZING_GAP`. Always overshoot by 1 mm.
- Two parts that only touch produce `PART_INTERSECTION`/`GRAZING_GAP` findings;
  overlap 0.3 mm when a part must be flush.
- A union of disjoint solids inside one part is reported as `FLOATING_SHELL`;
  make them separate named parts or overlap them.

## How the runtime enforces this

- A 3D request keeps `sculta_model` in the tool list even when the token budget is tight.
- `write_file` on a `.sculta` path builds and validates the model immediately, so a wrong script returns its error instead of becoming the deliverable.
- The turn cannot finish while a 3D request has no `sculta_model` result, and a phone/case/enclosure build with one fused part is sent back for splitting.
