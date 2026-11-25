"""Ready-made scenarios served by GET /presets. Units: G = 1, nondimensional."""

import math

from modsim import DEFAULT_SCENARIO

# Chenciner & Montgomery's figure-8 choreography: three equal masses chasing each other along one
# figure-8 curve. Initial conditions from C. Simó's numerical solution (Chenciner & Montgomery,
# Annals of Mathematics 152, 2000).
_X1, _Y1 = 0.97000436, -0.24308753
_VX3, _VY3 = -0.93240737, -0.86473146
FIGURE_EIGHT = {
    "A": {
        "position": {"x": _X1, "y": _Y1, "z": 0.0},
        "velocity": {"x": -_VX3 / 2, "y": -_VY3 / 2, "z": 0.0},
        "mass": 1.0,
    },
    "B": {
        "position": {"x": -_X1, "y": -_Y1, "z": 0.0},
        "velocity": {"x": -_VX3 / 2, "y": -_VY3 / 2, "z": 0.0},
        "mass": 1.0,
    },
    "C": {
        "position": {"x": 0.0, "y": 0.0, "z": 0.0},
        "velocity": {"x": _VX3, "y": _VY3, "z": 0.0},
        "mass": 1.0,
    },
}
FIGURE_EIGHT_PERIOD = 6.32591398


def _inner_solar_system() -> dict:
    """The Sun and the four rocky planets on circular orbits, with real mass ratios.

    Distances in AU and the Sun's mass as 1, so G·M_sun = 1: a planet at radius a moves at
    sqrt(1 / a), and one Earth year is 2π time units. The planets start spread around their
    orbits; the Sun gets the opposite momentum, so the system's centre of mass stays put.
    """
    planets = [  # name, orbit radius (AU), mass (Sun = 1), starting angle (degrees)
        ("Mercury", 0.387, 1.660e-7, 0.0),
        ("Venus", 0.723, 2.448e-6, 90.0),
        ("Earth", 1.0, 3.003e-6, 180.0),
        ("Mars", 1.524, 3.227e-7, 270.0),
    ]
    bodies = {}
    for name, a, mass, degrees in planets:
        angle, speed = math.radians(degrees), math.sqrt(1.0 / a)
        bodies[name] = {
            "position": {"x": a * math.cos(angle), "y": a * math.sin(angle), "z": 0.0},
            "velocity": {"x": -speed * math.sin(angle), "y": speed * math.cos(angle), "z": 0.0},
            "mass": mass,
        }
    momentum = {
        axis: sum(b["mass"] * b["velocity"][axis] for b in bodies.values()) for axis in "xyz"
    }
    sun = {
        "position": {"x": 0.0, "y": 0.0, "z": 0.0},
        "velocity": {axis: -momentum[axis] for axis in "xyz"},
        "mass": 1.0,
    }
    return {"Sun": sun, **bodies}


PRESETS = [
    {
        "id": "earth-moon",
        "name": "Earth–Moon",
        "description": "Two bodies with the real Moon/Earth mass ratio "
        "on a slightly elliptical orbit.",
        "scenario": {"agents": DEFAULT_SCENARIO},
    },
    {
        "id": "figure-eight",
        "name": "Three-body figure-8",
        "description": "Three equal masses chasing each other along one figure-8 curve "
        "(Chenciner & Montgomery). Period ≈ 6.33.",
        "scenario": {"agents": FIGURE_EIGHT},
    },
    {
        "id": "inner-solar-system",
        "name": "Inner solar system",
        "description": "The Sun, Mercury, Venus, Earth and Mars on circular orbits. "
        "One Earth year ≈ 6.28.",
        "scenario": {"agents": _inner_solar_system()},
    },
]
