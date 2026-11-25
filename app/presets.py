"""Ready-made scenarios (served by GET /presets in M4.6). Units: G = 1, nondimensional."""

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
