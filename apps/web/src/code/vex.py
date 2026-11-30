# EVO simulator implementation of the VEX V5 Python API, written from the
# public reference at https://api.vex.com/v5/home/python/ (no VEX code used).
# Every call goes to the simulation bridge `_evo` (packages/core/src/code/v5-bridge.ts).
# Unsupported features raise NotImplementedError naming the feature.

import _evo

_competition = None

# ---------- events (cooperative) ----------
# Pyodide runs Python on one thread with no stack switching, so V5 callbacks
# cannot run in their own threads. Instead the bridge records edges every
# simulation step, and callbacks run to completion inside wait() and the
# blocking commands (every dispatchInterval_ms of simulated time).
# APPROXIMATION: a callback that never returns blocks the main program.

_handlers = {}      # "source:kind" -> [(callback, args)]
_motions = []       # background control loops (SmartDrive turns with wait=False)
_broadcasts = []    # Events broadcast since the last dispatch
_dispatching = False


def _on(source, kind, callback, arg=()):
    if not callable(callback):
        raise TypeError("callback must be a function defined earlier in the program")
    _evo.subscribe(source)
    _handlers.setdefault(source + ":" + kind, []).append((callback, tuple(arg)))


def _has_handlers():
    return bool(_handlers) or bool(_motions)


def _dispatch():
    global _dispatching
    if _dispatching:
        return
    _dispatching = True
    try:
        for motion in list(_motions):
            if motion():
                _motions.remove(motion)
        while _broadcasts:
            _broadcasts.pop(0)._run()
        if _handlers:
            events = _evo.takeEvents()
            if events:
                for key in events.split("\n"):
                    for callback, args in _handlers.get(key, ()):
                        callback(*args)
    finally:
        _dispatching = False


def _tick():
    """Advance one dispatch interval and run callbacks (used by blocking commands)."""
    _evo.waitSteps(_evo.dispatchSteps())
    _dispatch()

# ---------- constants ----------

class _Const:
    def __init__(self, name):
        self.name = name

    def __repr__(self):
        return self.name


FORWARD = _Const("FORWARD")
REVERSE = _Const("REVERSE")
LEFT = _Const("LEFT")
RIGHT = _Const("RIGHT")
PERCENT = _Const("PERCENT")
RPM = _Const("RPM")
DEGREES = _Const("DEGREES")
TURNS = _Const("TURNS")
MSEC = _Const("MSEC")
SECONDS = _Const("SECONDS")
MM = _Const("MM")
INCHES = _Const("INCHES")
BRAKE = _Const("BRAKE")
COAST = _Const("COAST")
HOLD = _Const("HOLD")


class DistanceUnits:
    MM = MM
    INCHES = INCHES
    CM = _Const("CM")


class AxisType:
    XAXIS = _Const("XAXIS")
    YAXIS = _Const("YAXIS")
    ZAXIS = _Const("ZAXIS")
    PITCH = _Const("PITCH")
    ROLL = _Const("ROLL")
    YAW = _Const("YAW")


class VelocityUnits:
    PERCENT = PERCENT
    RPM = RPM
    DPS = _Const("DPS")


class RotationUnits:
    DEG = DEGREES
    REV = TURNS


class TimeUnits:
    MSEC = MSEC
    SECONDS = SECONDS


class BrakeType:
    BRAKE = BRAKE
    COAST = COAST
    HOLD = HOLD


class DirectionType:
    FORWARD = FORWARD
    REVERSE = REVERSE


class GearSetting:
    # Cartridge names used by VEXcode V5 programs; the simulated motor uses the robot's data.
    RATIO_36_1 = _Const("RATIO_36_1")
    RATIO_18_1 = _Const("RATIO_18_1")
    RATIO_6_1 = _Const("RATIO_6_1")
    RATIO_1_1 = _Const("RATIO_1_1")
    RATIO_2_1 = _Const("RATIO_2_1")
    RATIO_3_1 = _Const("RATIO_3_1")


class Ports:
    pass


for _n in range(1, 22):
    setattr(Ports, "PORT%d" % _n, _n)


def _ms(value, units):
    if units is SECONDS:
        return value * 1000.0
    if units is None or units is MSEC:
        return float(value)
    raise ValueError("time units must be MSEC or SECONDS")


def wait(time, units=MSEC):
    """Pause the program (simulated time advances; callbacks run meanwhile)."""
    steps = _evo.stepsFor(_ms(time, units))
    if not (_handlers or _motions or _broadcasts):
        _evo.waitSteps(steps)
        return
    chunk = _evo.dispatchSteps()
    _dispatch()
    while steps > 0:
        n = min(chunk, steps)
        _evo.waitSteps(n)
        steps -= n
        _dispatch()


def _not_simulated(name):
    raise NotImplementedError(name + " is not simulated yet in EVO (see docs/CODING.md)")


# ---------- Brain ----------

class _Timer:
    def __init__(self):
        self._start = 0.0

    def time(self, units=MSEC):
        ms = _evo.timeMs() - self._start
        return ms / 1000.0 if units is SECONDS else ms

    def value(self):
        return self.time(SECONDS)

    def clear(self):
        self._start = _evo.timeMs()

    def reset(self):
        self.clear()


class _Screen:
    def print(self, *values, sep=" ", precision=None):
        parts = []
        for v in values:
            if precision is not None and isinstance(v, float):
                parts.append(("%." + str(precision) + "f") % v)
            else:
                parts.append(str(v))
        _evo.screenPrint(sep.join(parts))

    def next_row(self):
        _evo.screenNextRow()

    def new_line(self):
        _evo.screenNextRow()

    def set_cursor(self, row, column):
        _evo.screenSetCursor(int(row), int(column))

    def clear_screen(self, color=None):
        _evo.screenClear()

    def draw_rectangle(self, x, y, width, height, color=None):
        _evo.screenRect(x, y, width, height)

    def draw_circle(self, x, y, radius, color=None):
        _evo.screenCircle(x, y, radius)

    def draw_line(self, x1, y1, x2, y2):
        _evo.screenLine(x1, y1, x2, y2)

    def render(self):
        pass

    # Touch (https://api.vex.com/v5/home/python/Screen.html): the Brain panel is the screen.
    def pressing(self):
        return _evo.screenPressing()

    def x_position(self):
        return _evo.screenX()

    def y_position(self):
        return _evo.screenY()

    def pressed(self, callback, arg=()):
        _on("screen", "pressed", callback, arg)

    def released(self, callback, arg=()):
        _on("screen", "released", callback, arg)


class _Battery:
    def voltage(self, units=None):
        return 12.8

    def capacity(self):
        return 100


class _ThreeWirePort:
    def __init__(self, letter):
        self._letter = letter

    def __repr__(self):
        return "brain.three_wire_port." + self._letter


class _ThreeWirePorts:
    def __init__(self):
        for letter in "abcdefgh":
            setattr(self, letter, _ThreeWirePort(letter))


class Brain:
    def __init__(self):
        self.screen = _Screen()
        self.timer = _Timer()
        self.battery = _Battery()
        self.three_wire_port = _ThreeWirePorts()

    def program_stop(self):
        raise SystemExit(0)


# ---------- motors ----------

def _pct(value, units):
    """Velocity to percent of free speed (the 18:1 cartridge runs 200 rpm free)."""
    if units is None or units is PERCENT:
        return float(value)
    if units is RPM:
        return float(value) / _evo.freeSpeedRpm() * 100.0
    if units is VelocityUnits.DPS:
        return float(value) / 6.0 / _evo.freeSpeedRpm() * 100.0
    raise ValueError("velocity units must be PERCENT, RPM or DPS")


def _deg(value, units):
    if units is None or units is DEGREES:
        return float(value)
    if units is TURNS:
        return float(value) * 360.0
    raise ValueError("rotation units must be DEGREES or TURNS")


def _sign(direction):
    if direction is FORWARD:
        return 1
    if direction is REVERSE:
        return -1
    raise ValueError("direction must be FORWARD or REVERSE")


class Motor:
    def __init__(self, port, gears=None, reverse=False):
        if not isinstance(port, int) or not 1 <= port <= 21:
            raise ValueError("Motor port must be Ports.PORT1 to Ports.PORT21")
        self._port = port
        self._reverse = bool(reverse)
        self._stopping = BRAKE
        _evo.registerMotor(port, self._reverse)

    def set_velocity(self, velocity, units=RPM):
        _evo.setVelocityPct(self._port, _pct(velocity, units))

    def set_stopping(self, mode):
        self._stopping = mode

    def set_reversed(self, value):
        self._reverse = bool(value)
        _evo.registerMotor(self._port, self._reverse)

    def set_timeout(self, value, units=MSEC):
        self._timeout = _ms(value, units)

    def set_max_torque(self, value, units=None):
        pass

    def set_position(self, position, units=DEGREES):
        _evo.setMotorPositionDeg(self._port, _deg(position, units))

    def reset_position(self):
        self.set_position(0)

    def spin(self, direction, velocity=None, units=RPM):
        pct = _evo.velocitySettingPct(self._port) if velocity is None else _pct(velocity, units)
        _evo.spin(self._port, _sign(direction) * pct)

    def spin_for(self, direction, angle, units=DEGREES, velocity=None, units_v=RPM, wait=True):
        target = self.position(DEGREES) + _sign(direction) * _deg(angle, units)
        self.spin_to_position(target, DEGREES, velocity, units_v, wait)
        return True

    def spin_to_position(self, rotation, units=DEGREES, velocity=None, units_v=RPM, wait=True):
        pct = _evo.velocitySettingPct(self._port) if velocity is None else _pct(velocity, units_v)
        _evo.spinTo(self._port, _deg(rotation, units), pct)
        if wait:
            while not _evo.isDone(self._port):
                _tick()
            self.stop(HOLD)
        return True

    def stop(self, mode=None):
        m = mode if mode is not None else self._stopping
        _evo.stop(self._port, "coast" if m is COAST else "hold" if m is HOLD else "brake")

    def is_done(self):
        return _evo.isDone(self._port)

    def is_spinning(self):
        return not _evo.isDone(self._port) or abs(self.velocity(PERCENT)) > 1

    def position(self, units=DEGREES):
        deg = _evo.motorPositionDeg(self._port)
        return deg / 360.0 if units is TURNS else deg

    def velocity(self, units=RPM):
        rpm = _evo.motorVelocityRpm(self._port)
        if units is PERCENT:
            return rpm / _evo.freeSpeedRpm() * 100.0
        if units is VelocityUnits.DPS:
            return rpm * 6.0
        return rpm

    def current(self, units=None):
        _not_simulated("Motor.current")

    def torque(self, units=None):
        _not_simulated("Motor.torque")

    def temperature(self, units=None):
        _not_simulated("Motor.temperature")


class MotorGroup:
    def __init__(self, *motors):
        if not motors:
            raise ValueError("MotorGroup needs at least one Motor")
        self._motors = list(motors)

    def __getattr__(self, name):
        # Actions apply to every motor; getters report the first motor.
        def call(*args, **kwargs):
            if name in ("spin_for", "spin_to_position"):
                wait_flag = kwargs.pop("wait", True)
                for m in self._motors:
                    getattr(m, name)(*args, wait=False, **kwargs)
                if wait_flag:
                    while not all(m.is_done() for m in self._motors):
                        _tick()
                    for m in self._motors:
                        m.stop(HOLD)
                return True
            if name.startswith(("spin", "stop", "set_", "reset")):
                for m in self._motors:
                    getattr(m, name)(*args, **kwargs)
                return None
            return getattr(self._motors[0], name)(*args, **kwargs)
        return call

    def count(self):
        return len(self._motors)

    def is_done(self):
        return all(m.is_done() for m in self._motors)


# ---------- controller ----------

class _Axis:
    def __init__(self, n):
        self._n = n

    def position(self, units=PERCENT):
        return _evo.controllerAxis(self._n)

    def value(self):
        return _evo.controllerAxis(self._n)

    def changed(self, callback, arg=()):
        _on("axis:%d" % self._n, "changed", callback, arg)


class _Button:
    def __init__(self, name):
        self._name = name

    def pressing(self):
        return _evo.controllerButton(self._name)

    def pressed(self, callback, arg=()):
        _on("button:" + self._name, "pressed", callback, arg)

    def released(self, callback, arg=()):
        _on("button:" + self._name, "released", callback, arg)


class _ControllerScreen:
    def print(self, *values, sep=" "):
        _evo.controllerPrint(sep.join(str(v) for v in values))

    def clear_screen(self):
        _evo.controllerClear()

    def set_cursor(self, row, column):
        _evo.controllerSetCursor(int(row), int(column))

    def next_row(self):
        _evo.controllerNextRow()

    def clear_row(self, row=None):
        _evo.controllerClear()


class Controller:
    def __init__(self, kind=None):
        if kind is not None and repr(kind) == "PARTNER":
            _not_simulated("Partner controller")
        for n in (1, 2, 3, 4):
            setattr(self, "axis%d" % n, _Axis(n))
        for name in ("L1", "L2", "R1", "R2", "A", "B", "X", "Y", "Up", "Down", "Left", "Right"):
            setattr(self, "button" + name, _Button(name))
        self.screen = _ControllerScreen()

    def rumble(self, pattern):
        _evo.controllerRumble(str(pattern))


PRIMARY = _Const("PRIMARY")
PARTNER = _Const("PARTNER")


class ControllerType:
    PRIMARY = PRIMARY
    PARTNER = PARTNER


# ---------- competition ----------

class Competition:
    """Registers driver_control and autonomous; the simulator calls them in each match period."""

    def __init__(self, driver_control, autonomous):
        # Kept on the Python side; the runtime reads vex._competition after the program's setup.
        global _competition
        _competition = (driver_control, autonomous)
        _evo.registerCompetition()

    def is_enabled(self):
        return _evo.matchPhase() in ("autonomous", "driver")

    def is_driver_control(self):
        return _evo.matchPhase() == "driver"

    def is_autonomous(self):
        return _evo.matchPhase() == "autonomous"

    def is_competition_switch(self):
        return False

    def is_field_control(self):
        return _evo.matchPhase() != "free"


class Thread:
    """Not available: see the message."""

    def __init__(self, callback, args=()):
        raise NotImplementedError(
            "Thread is not available in EVO: the simulator runs Python (Pyodide) on one thread and "
            "cannot pause one function to run another, so two loops cannot run side by side. "
            "Use button or screen callbacks or an Event (they run at each wait()), "
            "or put both tasks in one loop with wait(). See docs/CODING.md.")


class Event:
    """Event() (https://api.vex.com/v5/home/python/Logic/Events.html).

    APPROXIMATION: registered functions run one after another, each to completion,
    instead of in parallel threads: broadcast() runs them at the next wait(),
    broadcast_and_wait() runs them immediately.
    """

    def __init__(self, callback=None, args=()):
        self._callbacks = []
        if callback is not None:
            self(callback, args)

    def __call__(self, callback, args=()):
        if not callable(callback):
            raise TypeError("Event needs a function defined earlier in the program")
        self._callbacks.append((callback, tuple(args)))

    def _run(self):
        for callback, args in list(self._callbacks):
            callback(*args)

    def broadcast(self):
        _broadcasts.append(self)

    def broadcast_and_wait(self):
        self._run()


# ---------- Inertial Sensor ----------
# https://api.vex.com/v5/home/python/Inertial.html

def _angle_out(deg, units):
    if units is None or units is DEGREES:
        return deg
    if units is TURNS:
        return deg / 360.0
    raise ValueError("angle units must be DEGREES or TURNS")


class Inertial:
    def __init__(self, port):
        if not isinstance(port, int) or not 1 <= port <= 21:
            raise ValueError("Inertial port must be Ports.PORT1 to Ports.PORT21")
        self._port = port
        _evo.registerInertial(port)

    def heading(self, units=DEGREES):
        return _angle_out(_evo.headingDeg(), units)

    def rotation(self, units=DEGREES):
        return _angle_out(_evo.rotationDeg(), units)

    def set_heading(self, value, units=DEGREES):
        _evo.setHeadingDeg(_deg(value, units))

    def set_rotation(self, value, units=DEGREES):
        _evo.setRotationDeg(_deg(value, units))

    def reset_heading(self):
        self.set_heading(0)

    def reset_rotation(self):
        self.set_rotation(0)

    def calibrate(self):
        # The robot is still during calibration; heading and rotation restart at 0.
        wait(_evo.inertialCalibrationMs(), MSEC)
        self.reset_heading()
        self.reset_rotation()

    def is_calibrating(self):
        return False

    def gyro_rate(self, axis=None, units=None):
        # APPROXIMATION: flat field, so only the vertical (Z) axis turns.
        dps = _evo.gyroRateDps() if axis is None or axis is AxisType.ZAXIS else 0.0
        if units is None or units is VelocityUnits.DPS:
            return dps
        if units is RPM:
            return dps / 6.0
        raise ValueError("gyro_rate units must be VelocityUnits.DPS or RPM")

    def orientation(self, type, units=DEGREES):
        if type is AxisType.YAW:
            yaw = (_evo.rotationDeg() + 180.0) % 360.0 - 180.0
            return _angle_out(yaw, units)
        if type is AxisType.PITCH or type is AxisType.ROLL:
            return 0.0
        raise ValueError("orientation type must be AxisType.PITCH, ROLL or YAW")

    def changed(self, callback, arg=()):
        _on("inertial", "changed", callback, arg)

    def installed(self):
        return True

    def acceleration(self, axis=None):
        _not_simulated("Inertial.acceleration")

    def collision(self, callback, arg=()):
        _not_simulated("Inertial.collision")

    def set_turn_type(self, turn_type):
        _not_simulated("Inertial.set_turn_type")

    def get_turn_type(self):
        _not_simulated("Inertial.get_turn_type")


# ---------- 3-wire sensors ----------
# https://api.vex.com/v5/home/python/3-wire/index.html

def _three_wire(port, kind):
    if not isinstance(port, _ThreeWirePort):
        raise ValueError("3-wire devices need a port such as brain.three_wire_port.a (a to h)")
    _evo.registerThreeWire(port._letter, kind)
    return port._letter


class Bumper:
    """Bumper Switch. APPROXIMATION: mounted across the robot's front."""

    def __init__(self, port):
        self._letter = _three_wire(port, "bumper")

    def pressing(self):
        return _evo.bumperPressing(self._letter)

    def pressed(self, callback, arg=()):
        _on("bumper:" + self._letter, "pressed", callback, arg)

    def released(self, callback, arg=()):
        _on("bumper:" + self._letter, "released", callback, arg)


class Sonar:
    """Ultrasonic Range Finder. APPROXIMATION: at the robot's front centre, facing forward."""

    def __init__(self, port):
        self._letter = _three_wire(port, "sonar")

    def distance(self, units=MM):
        mm = _evo.sonarDistanceMm(self._letter)
        # Out of range: EVO returns None (see docs/CODING.md); found_object() is False.
        if mm is None:
            return None
        if units is None or units is MM:
            return mm
        if units is INCHES:
            return mm / 25.4
        raise ValueError("distance units must be MM or INCHES")

    def found_object(self):
        return _evo.sonarDistanceMm(self._letter) is not None


class Potentiometer:
    """Potentiometer (0 to 250 degrees). APPROXIMATION: on the shaft of the motor chosen in the Ports table."""

    _version = "v1"

    def __init__(self, port):
        self._letter = _three_wire(port, "potentiometer")
        ranges = _evo.potentiometerRanges()
        self._range = ranges.v2 if self._version == "v2" else ranges.v1

    def angle(self, units=DEGREES):
        deg = _evo.potentiometerDeg(self._letter, self._range)
        if units is None or units is DEGREES:
            return deg
        if units is PERCENT:
            return deg / self._range * 100.0
        raise ValueError("angle units must be DEGREES or PERCENT")

    def changed(self, callback, arg=()):
        _on("pot:" + self._letter, "changed", callback, arg)


class PotentiometerV2(Potentiometer):
    """Potentiometer V2 (0 to 330 degrees)."""

    _version = "v2"


# ---------- Drivetrain ----------
# https://api.vex.com/v5/home/python/Drivetrain.html

def _mm(value, units):
    if units is None or units is MM:
        return float(value)
    if units is INCHES:
        return float(value) * 25.4
    if units is DistanceUnits.CM:
        return float(value) * 10.0
    raise ValueError("distance units must be MM, INCHES or DistanceUnits.CM")


def _turn_sign(direction):
    if direction is RIGHT:
        return 1
    if direction is LEFT:
        return -1
    raise ValueError("turn direction must be LEFT or RIGHT")


def _group(m):
    return m if isinstance(m, MotorGroup) else MotorGroup(m)


class DriveTrain:
    """Left and right motors (or groups) driven from wheel geometry; turns use the encoders."""

    def __init__(self, lm, rm, wheelTravel=300, trackWidth=320, wheelBase=320, units=MM, externalGearRatio=1.0):
        self._left = _group(lm)
        self._right = _group(rm)
        self._travel = _mm(wheelTravel, units)
        self._track = _mm(trackWidth, units)
        self._base = _mm(wheelBase, units)
        self._ratio = float(externalGearRatio)
        if self._travel <= 0 or self._track <= 0 or self._ratio <= 0:
            raise ValueError("wheelTravel, trackWidth and externalGearRatio must be positive")
        self._drive_pct = 50.0
        self._turn_pct = 50.0
        self._stopping = BRAKE
        self._timeout_ms = 0.0

    def _motor_deg(self, mm):
        # Motor degrees for a wheel travel of `mm` (motor turns externalGearRatio times per wheel turn).
        return mm / self._travel * 360.0 * self._ratio

    def _speed(self, velocity, units, default):
        return default if velocity is None else abs(_pct(velocity, units))

    def _spin(self, left_pct, right_pct):
        self._left.spin(FORWARD, left_pct, PERCENT)
        self._right.spin(FORWARD, right_pct, PERCENT)

    def _move(self, left_deg, right_deg, pct, wait_flag):
        self._left.spin_for(FORWARD, left_deg, DEGREES, pct, PERCENT, wait=False)
        self._right.spin_for(FORWARD, right_deg, DEGREES, pct, PERCENT, wait=False)
        return self._finish() if wait_flag else True

    def _finish(self):
        start = _evo.timeMs()
        while not self.is_done():
            if self._timeout_ms > 0 and _evo.timeMs() - start >= self._timeout_ms:
                self.stop()
                return False
            _tick()
        self.stop()
        return True

    # actions
    def drive(self, direction, velocity=None, units=RPM):
        pct = _sign(direction) * self._speed(velocity, units, self._drive_pct)
        self._spin(pct, pct)

    def drive_for(self, direction, distance, units=INCHES, velocity=None, units_v=RPM, wait=True):
        deg = _sign(direction) * self._motor_deg(_mm(distance, units))
        return self._move(deg, deg, self._speed(velocity, units_v, self._drive_pct), wait)

    def turn(self, direction, velocity=None, units=RPM):
        pct = _turn_sign(direction) * self._speed(velocity, units, self._turn_pct)
        self._spin(pct, -pct)

    def turn_for(self, direction, angle, units=DEGREES, velocity=None, units_v=RPM, wait=True):
        # Turning in place: each side travels an arc of trackWidth / 2 about the centre.
        arc = 3.141592653589793 * self._track * _deg(angle, units) / 360.0
        deg = _turn_sign(direction) * self._motor_deg(arc)
        return self._move(deg, -deg, self._speed(velocity, units_v, self._turn_pct), wait)

    def stop(self, mode=None):
        m = self._stopping if mode is None else mode
        self._left.stop(m)
        self._right.stop(m)

    # mutators
    def set_drive_velocity(self, velocity, units=RPM):
        self._drive_pct = abs(_pct(velocity, units))

    def set_turn_velocity(self, velocity, units=RPM):
        self._turn_pct = abs(_pct(velocity, units))

    def set_stopping(self, mode):
        self._stopping = mode

    def set_timeout(self, value, units=MSEC):
        self._timeout_ms = _ms(value, units)

    def get_timeout(self):
        return self._timeout_ms

    # getters
    def is_done(self):
        return self._left.is_done() and self._right.is_done()

    def is_moving(self):
        return not self.is_done() or abs(self.velocity(PERCENT)) > 1

    def velocity(self, units=RPM):
        return (self._left.velocity(units) + self._right.velocity(units)) / 2.0

    def current(self, units=None):
        _not_simulated("Drivetrain.current")

    def power(self):
        _not_simulated("Drivetrain.power")

    def torque(self, units=None):
        _not_simulated("Drivetrain.torque")

    def efficiency(self):
        _not_simulated("Drivetrain.efficiency")

    def temperature(self, units=None):
        _not_simulated("Drivetrain.temperature")

    def _needs_sensor(self, name):
        raise NotImplementedError(name + " needs a SmartDrive (a drivetrain with an Inertial Sensor)")

    def heading(self, units=DEGREES):
        self._needs_sensor("heading")

    def rotation(self, units=DEGREES):
        self._needs_sensor("rotation")

    def turn_to_heading(self, *args, **kwargs):
        self._needs_sensor("turn_to_heading")

    def turn_to_rotation(self, *args, **kwargs):
        self._needs_sensor("turn_to_rotation")


class SmartDrive(DriveTrain):
    """DriveTrain with an Inertial Sensor: turns use the measured heading (closed loop)."""

    def __init__(self, lm, rm, g, wheelTravel=300, trackWidth=320, wheelBase=320, units=MM, externalGearRatio=1.0):
        DriveTrain.__init__(self, lm, rm, wheelTravel, trackWidth, wheelBase, units, externalGearRatio)
        if not isinstance(g, Inertial):
            raise NotImplementedError("SmartDrive in EVO needs an Inertial sensor (GPS and Gyro are not simulated yet)")
        self._gyro = g
        self._threshold = 1.0
        self._constant = 1.0
        self._turn_dir = 1
        self._turning = None
        self._tuning = _evo.programTuning()

    def _turn_step(self):
        """One step of the heading loop; returns True when the turn is over."""
        t = self._turning
        if t is None:
            return True
        error = t["target"] - self._gyro.rotation()
        rate = abs(self._gyro.gyro_rate())
        timed_out = self._timeout_ms > 0 and _evo.timeMs() - t["start"] >= self._timeout_ms
        if timed_out or (abs(error) <= self._threshold and rate < self._tuning.settleRate_deg_s):
            self._turning = None
            self.stop()
            return True
        speed = self._tuning.gain_pct_per_deg * self._constant * abs(error)
        speed = max(self._tuning.minimumSpeed_pct, min(t["speed"], speed))
        s = (1 if error > 0 else -1) * self._turn_dir
        self._spin(s * speed, -s * speed)
        return False

    def turn_to_rotation(self, angle, units=DEGREES, velocity=None, units_v=RPM, wait=True):
        self._turning = {"target": _deg(angle, units), "speed": self._speed(velocity, units_v, self._turn_pct), "start": _evo.timeMs()}
        if self._turn_step():
            return True
        if not wait:
            if self._turn_step not in _motions:
                _motions.append(self._turn_step)
            return True
        while not self._turn_step():
            _tick()
        return True

    def turn_to_heading(self, angle, units=DEGREES, velocity=None, units_v=RPM, wait=True):
        # Shortest way round from the current heading.
        delta = (_deg(angle, units) - self._gyro.heading() + 180.0) % 360.0 - 180.0
        return self.turn_to_rotation(self._gyro.rotation() + delta, DEGREES, velocity, units_v, wait)

    def turn_for(self, direction, angle, units=DEGREES, velocity=None, units_v=RPM, wait=True):
        target = self._gyro.rotation() + _turn_sign(direction) * _deg(angle, units)
        return self.turn_to_rotation(target, DEGREES, velocity, units_v, wait)

    def is_done(self):
        return self._turning is None and DriveTrain.is_done(self)

    def stop(self, mode=None):
        DriveTrain.stop(self, mode)

    def calibrate_drivetrain(self):
        self._gyro.calibrate()

    def heading(self, units=DEGREES):
        return self._gyro.heading(units)

    def rotation(self, units=DEGREES):
        return self._gyro.rotation(units)

    def set_heading(self, value, units=DEGREES):
        self._gyro.set_heading(value, units)

    def set_rotation(self, value, units=DEGREES):
        self._gyro.set_rotation(value, units)

    def set_turn_threshold(self, value):
        self._threshold = abs(float(value))

    def set_turn_constant(self, value):
        self._constant = max(0.1, min(4.0, float(value)))

    def set_turn_direction_reverse(self, value):
        self._turn_dir = -1 if value else 1


def _unsupported(name):
    class _U:
        def __init__(self, *args, **kwargs):
            _not_simulated(name)
    _U.__name__ = name
    return _U


AiVision = _unsupported("AiVision")
Pneumatics = _unsupported("Pneumatics")
DigitalOut = _unsupported("DigitalOut")
Vision = _unsupported("Vision")
Distance = _unsupported("Distance")
Optical = _unsupported("Optical")
Rotation = _unsupported("Rotation")
Gps = _unsupported("Gps")
Gyro = _unsupported("Gyro")
Limit = _unsupported("Limit")
Encoder = _unsupported("Encoder")
