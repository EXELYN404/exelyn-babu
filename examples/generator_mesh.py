units("mm")

# EXELYN / Joint B-12 procedural actuator
# Clearance is kept at 0.15 mm for the bearing seat.
radius = 22.0
clearance = 0.15
teeth = 24

_hub = cyl(radius, 18, segs=64)
_ring = gear(teeth, m=1.8, h=10, bore=12)
_body = add(_hub, _ring)
_bore = cyl(10 + clearance, 40, segs=64)
_seat = radial(cyl(3, 12, at=(radius - 4, 0, 0)), 6)

joint_b12 = cut(cut(_body, _bore), _seat) 
