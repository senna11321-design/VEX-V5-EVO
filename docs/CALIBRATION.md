# Calibration: measuring your robot and field

Many physics values in the simulator are placeholders or derived from
published figures (see `packages/core/data/games/override-sim.json` and
[`LIMITATIONS.md`](LIMITATIONS.md)). Calibration mode lets you replace them
with values measured on your own robot, motors and field tiles.

1. Measure each value with the procedure below.
2. Open the **Calibrate** page (`#/calibrate`, linked from the home page).
3. Type each value, the date, and a short note on how you measured it
   (equipment, number of repeats, spread). Leave a box empty to keep the
   built-in value.
4. Select **Save measured values**. The Play and Code pages use them the next
   time they load.

Values are saved in this browser only, through the StoragePort, under the key
`evo.calibration.v1` (format: [`schemas/calibration.schema.json`](schemas/calibration.schema.json)).
They are shown with the status **measured by user**. Expert-mode changes on
the Code page's Physics tab still apply on top of them. **Clear all measured
values** brings back the built-in values.

## General rules

- **Repeats.** Measure every value at least 3 times (5 for friction). Write
  down every reading, enter the **median**, and put the lowest and highest
  reading in the note, for example `5 runs, 0.86–0.93`.
- **Spread.** If the readings differ by more than about 10 % of the median,
  look for the cause (a loose screw, a dusty tile, a low battery) and measure
  again.
- **Battery.** Use a fully charged V5 battery for motor tests, and note its
  charge from the Brain's battery screen.
- **Same conditions.** Use field tiles like the ones you compete on, clean and
  dry. Friction on a new tile differs from a worn one.
- **Units.** The page takes kg, rpm and N·m. To convert: pounds × 0.45359237 =
  kg (exact by definition); inch-pounds × 0.112985 = N·m.
- **Safety.** A stalled motor gets hot. Keep stall tests short and let the
  motor cool between them.

## Where each value goes

| Calibrate page field | Entry unit | Stored as (SI) | Replaces |
| --- | --- | --- | --- |
| Robot weight | kg | `robotMass`, kg | The summed part mass of **your builder robot** (`driveSpecFromAssembly` → `mass_kg`). The sample drive base and the scripted opponent keep their part-sum mass. |
| Motor free speed (18:1 cartridge) | rpm | `motorFreeSpeed`, rad/s (rpm × 2π / 60) | `motor.freeSpeed_rad_s` in `override-sim.json` (status *derived*) |
| Motor stall torque (18:1 cartridge) | N·m | `motorStallTorque`, N·m | `motor.stallTorque_Nm` in `override-sim.json` (status *derived*) |
| Wheel on tile, static friction | coefficient | `wheelStaticFriction` | `friction.wheelOnTile.staticCoefficient` (status *placeholder*) |
| Wheel on tile, sliding friction | coefficient | `wheelKineticFriction` | `friction.wheelOnTile.kineticCoefficient` (status *placeholder*) |
| Pin and Cup sliding on tile | coefficient | `objectSlideFriction` | `friction.objectOnTile` (status *placeholder*) |

The list of fields, their entry units and sanity limits are data, in
`packages/core/data/calibration.json`. The limits only catch typing mistakes
(for example a weight in pounds typed as kg); they are not physical truths.

## Procedures

<a id="robot-weight"></a>
### Robot weight

**Equipment:** a kitchen, postal or luggage scale that reads to 10 g or better
and up to at least the robot's weight. A bathroom scale works as a fallback
(weigh yourself holding the robot, then without it, and subtract), but it is
much less precise; say so in the note.

**Method:**
1. Build the robot exactly as it competes: battery in, radio, all
   mechanisms, no game objects held.
2. Zero (tare) the scale with nothing on it.
3. Place the robot so it rests fully on the platform, nothing touching the
   table. A large robot can sit on a light board on the scale; tare with the
   board on.
4. Read the weight once the display is steady.

**Repeats:** 3, lifting the robot off and re-zeroing between readings.

**Enter:** the median, in kg. It applies to your builder robot only, so keep
your builder model in step with the real robot.

<a id="motor-free-speed"></a>
### Motor free speed (18:1 cartridge)

The simulator models the green 18:1 (200 rpm) cartridge. Measure with that
cartridge.

**Equipment:** a V5 Brain, a V5 Smart Motor with the 18:1 cartridge, a fully
charged battery, and a short shaft in the motor with nothing attached.

**Method:**
1. Plug the motor into the Brain. Open **Devices**, select the motor's port.
2. Run the motor forward at full command (100 %) from the device screen, or
   with a short VEXcode program that spins it at 100 % and prints
   `motor.velocity(RPM)` to the Brain screen.
3. Wait 3 seconds for the speed to settle, then read the speed in rpm.
4. Repeat in reverse; the two directions should agree within a few rpm.

**Repeats:** 3 in each direction, on the same motor. If you have several drive
motors, measure each and use the median of all of them.

**Enter:** the median in rpm. The page converts it to rad/s
(rpm × 2π / 60; 200 rpm = 20.94 rad/s).

<a id="motor-stall-torque"></a>
### Motor stall torque (18:1 cartridge)

**Equipment:** the motor with the 18:1 cartridge, a rigid mount (a C-channel
clamped to a table), a stiff lever arm (a short C-channel or bar) on the
output shaft, a ruler, a kitchen scale reading to 1 g, and a block to raise
the scale to the lever's height.

**Method:**
1. Clamp the motor so its shaft is horizontal and cannot move.
2. Fix the lever arm to the shaft. Measure the distance **L** in metres from
   the shaft's centre to the point where the arm will press on the scale
   (use a screw head as the contact point so L is well defined).
3. Put the scale under the contact point so the arm lies horizontal and just
   touches it. With the motor unpowered, tare the scale (this removes the
   arm's own weight).
4. Command the motor at 100 % so the arm presses down, for **no more than 2
   seconds**. Read the highest steady reading **m** in kg (grams ÷ 1000).
5. Let the motor cool for at least a minute before the next try. The V5 motor
   reduces its current when hot, so later readings drop if it is not cooled.

**Calculation:** torque = m × g × L, with g = 9.80665 m/s² (the standard
gravity a kitchen scale assumes when it shows kg). Example: 0.700 kg at
L = 0.150 m gives 0.700 × 9.80665 × 0.150 = 1.03 N·m.

**Repeats:** 3, with cooling between.

**Enter:** the median in N·m. This is the torque the motor actually delivers
with its built-in current limit, which is what the simulation needs.

<a id="wheel-friction"></a>
### Wheel on tile: static and sliding friction

Measure the wheel type your robot drives on (for example the 4 in traction
wheel). Omni wheels slide sideways on their rollers; the simulator handles
that with `friction.omniLateralScale`, which is not part of calibration.

**Equipment:** a field tile, a flat board at least 60 cm long, a ruler, a
wheel locked so it cannot turn (a screw through the wheel and a C-channel, or
a zip tie), a small sled that holds the wheel against the tile with a load
close to your robot's weight per wheel, and a spring or luggage scale that
reads to 10 g.

**Static friction (tilt method):**
1. Lay the tile on the board. Place the sled so only the locked wheel's tread
   and a smooth skid touch the tile, wheel facing downhill.
2. Raise one end of the board slowly (about 1 cm per second) until the sled
   starts to slide. Stop and measure the height **h** of the raised end above
   the low end and the board's length **d** between the two support points.
3. The angle θ = asin(h / d), and **μs = tan θ**. Example: h = 0.40 m,
   d = 0.60 m gives θ = 41.8°, μs = 0.89.

**Sliding (kinetic) friction (pull method):**
1. Put the tile flat. Weigh the sled with the wheel: **W** in kg.
2. Hook the spring scale to the sled and pull it horizontally at a slow,
   steady walking pace (about 5 cm/s) for at least 20 cm.
3. Read the steady pull **F** in kg (ignore the jump at the start).
4. **μk = F / W** (both in kg, so g cancels). Example: F = 1.30 kg,
   W = 2.00 kg gives μk = 0.65.

**Repeats:** 5 of each, turning the wheel a little between runs so a
different part of the tread touches.

**Enter:** the two medians. Sliding friction is normally a little lower than
static friction; if yours is higher, check that the pull was horizontal and
steady.

<a id="object-slide-friction"></a>
### Pin and Cup sliding on tile

The simulator uses one coefficient for Pins and Cups on the tile.

**Equipment:** a field tile, the flat board and ruler from the wheel test, a
Pin and a Cup from the game element kit.

**Method (tilt):**
1. Lay the tile on the board. Place a Pin on its side, as it lies on the field
   after it falls, with its length pointing down the slope so it slides
   rather than rolls. If it still rolls, tape a second Pin beside it so the
   pair cannot roll.
2. Raise one end slowly until the Pin starts to slide. Measure h and d as in
   the wheel test; **μ = tan(asin(h / d))**.
3. Repeat with a Cup standing upright on its base.

**Repeats:** 5 for the Pin and 5 for the Cup.

**Enter:** the median of all 10 readings, and put the Pin and Cup medians in
the note (for example `Pin 0.45, Cup 0.38`). If they differ by more than
about 20 %, mention it in an issue so a later version can model them
separately.

## Sharing measurements

The values stay in your browser. To help everyone, open an issue with your
readings, the note, and the equipment you used; measured values backed by a
procedure like this one can replace the placeholders in the data files for
all users.
