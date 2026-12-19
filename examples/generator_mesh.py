# EXELYN / Realistic Robotic Hand Model
# Anthropometric dimensions based on average adult hand size
# Palm: 85mm width × 75mm depth × 50mm height
# Fingers: 4 fingers + thumb, each with segments

units("mm")

# Palm base body
palm = box(85, 75, 50)

# Thumb metacarpal (base)
thumb_base = cyl(20, 8, 8)

# Index finger (longest)
index_finger = cyl(60, 8, 8)

# Middle finger
middle_finger = cyl(62, 8, 8)

# Ring finger
ring_finger = cyl(60, 8, 8)

# Pinky finger (shortest)
pinky_finger = cyl(55, 8, 8)

# Thumb tip
thumb_tip = cyl(15, 8, 8)

# Finger joints/segments - small cylinders for knuckle joints
joint_index = cyl(5, 8, 4)
joint_middle = cyl(5, 8, 4)
joint_ring = cyl(5, 8, 4)
joint_pinky = cyl(5, 8, 4)
joint_thumb = cyl(5, 8, 4)

# Palm texture/grasp features
palm_grasp = box(80, 70, 8)

# Assemble the robotic hand using add() - nest calls pairwise
hand = add(palm, thumb_base)
hand = add(hand, index_finger)
hand = add(hand, middle_finger)
hand = add(hand, ring_finger)
hand = add(hand, pinky_finger)
hand = add(hand, thumb_tip)
hand = add(hand, joint_index)
hand = add(hand, joint_middle)
hand = add(hand, joint_ring)
hand = add(hand, joint_pinky)
hand = add(hand, joint_thumb)
hand = add(hand, palm_grasp)

# Finger holes/cutouts for movement
index_hole = cyl(7, 8, 50)
middle_hole = cyl(7, 8, 50)
ring_hole = cyl(7, 8, 50)
pinky_hole = cyl(7, 8, 50)
thumb_hole = cyl(7, 8, 50)

# Cut holes through the hand pairwise
hand = cut(hand, index_hole)
hand = cut(hand, middle_hole)
hand = cut(hand, ring_hole)
hand = cut(hand, pinky_hole)
hand = cut(hand, thumb_hole)

# Final hand model - export
robotic_hand = hand