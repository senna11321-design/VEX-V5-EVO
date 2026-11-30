# EVO simulator implementation of the VEX V5 Python API, written from the
# public reference at https://api.vex.com/v5/home/python/ (no VEX code used).
# Every call goes to the simulation bridge `_evo` (packages/core/src/code/v5-bridge.ts).
# Unsupported features raise NotImplementedError naming the feature.

import _evo

_competition = None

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
    """Pause the program (simulated time advances)."""
    _evo.waitMs(_ms(time, units))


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


class _Battery:
    def voltage(self, units=None):
        return 12.8

    def capacity(self):
        return 100


class Brain:
    def __init__(self):
        self.screen = _Screen()
        self.timer = _Timer()
        self.battery = _Battery()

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
                _evo.waitMs(10)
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
                        _evo.waitMs(10)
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


# ---------- controller ----------

class _Axis:
    def __init__(self, n):
        self._n = n

    def position(self, units=PERCENT):
        return _evo.controllerAxis(self._n)

    def value(self):
        return _evo.controllerAxis(self._n)


class _Button:
    def __init__(self, name):
        self._name = name

    def pressing(self):
        return _evo.controllerButton(self._name)

    def pressed(self, callback):
        _not_simulated("Controller button callbacks")

    def released(self, callback):
        _not_simulated("Controller button callbacks")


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
    def __init__(self, callback, args=()):
        _not_simulated("Thread")


class Event:
    def __init__(self, *args):
        _not_simulated("Event")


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
Inertial = _unsupported("Inertial")
Distance = _unsupported("Distance")
Optical = _unsupported("Optical")
Rotation = _unsupported("Rotation")
Bumper = _unsupported("Bumper")
Sonar = _unsupported("Sonar")
Potentiometer = _unsupported("Potentiometer")
DriveTrain = _unsupported("DriveTrain")
SmartDrive = _unsupported("SmartDrive")
