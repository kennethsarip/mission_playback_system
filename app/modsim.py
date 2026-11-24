# MODELING & SIMULATION
#
# Units are nondimensional with G = 1. Each body is advanced with a drift-kick-drift leapfrog step,
# a second-order symplectic integrator: energy errors stay bounded instead of growing, which is why
# it is the standard choice for orbits. Every body reads the same snapshot of the universe and
# derives the same timestep from it, so all bodies advance in lockstep.

import numpy as np

# Fraction of the local free-fall time used as the timestep. For a circular orbit this gives
# 2π / ETA (≈ 314) steps per orbit; halving it roughly quarters the energy error.
ETA = 0.02
DT_MIN = 1e-6
DT_MAX = 1e3


def _vec(v: dict) -> np.ndarray:
    return np.array([v["x"], v["y"], v["z"]], dtype=float)


def _dict(v: np.ndarray) -> dict:
    return {"x": float(v[0]), "y": float(v[1]), "z": float(v[2])}


def _gravity(r_self: np.ndarray, r_other: np.ndarray, m_other: float) -> np.ndarray:
    """Acceleration on a body at `r_self` due to a mass `m_other` at `r_other`."""
    r = r_self - r_other
    return -m_other * r / np.linalg.norm(r) ** 3


def propagate_velocity(
    time_step, position, velocity, other_position, other_velocity, m_other
) -> dict:
    """Kick: advance velocity over `time_step` using gravity evaluated at the half-step positions.

    Both bodies' half-step positions come from the same snapshot, so every body computes a
    consistent (equal and opposite) force and total momentum is conserved.
    """
    half = time_step / 2
    r_half = _vec(position) + _vec(velocity) * half
    r_other_half = _vec(other_position) + _vec(other_velocity) * half
    return _dict(_vec(velocity) + _gravity(r_half, r_other_half, m_other) * time_step)


def propagate_position(time_step, position, velocity, new_velocity) -> dict:
    """Drift: advance position over `time_step` with the old velocity for the first half and the new
    velocity for the second half (drift-kick-drift)."""
    return _dict(_vec(position) + (_vec(velocity) + _vec(new_velocity)) * (time_step / 2))


def propagate_mass(mass):
    return mass


def timestep_manager(position, mass, other_position, other_mass) -> float:
    """Length of the next timestep: a fraction of the free-fall time sqrt(r³ / (G·M)).

    Close encounters get small steps and distant bodies get large ones. The result depends only on
    the shared snapshot and is symmetric in the two bodies, so both compute exactly the same value.
    """
    r = np.linalg.norm(_vec(position) - _vec(other_position))
    dt = ETA * np.sqrt(r**3 / (mass + other_mass))
    return float(min(max(dt, DT_MIN), DT_MAX))


def time_manager(time, timeStep):
    """Compute the time for the next simulation step for the agent"""
    return time + timeStep


"""
NOTE: Declare what agents should exist, what functions should be run to update their state,
    and bind the consumed arguments and produced results to each other.

Query syntax:
- `<variableName>` will do a dictionary lookup of `variableName` in the current state of the agent
   the query is running for.
- prev!(<query>)` will get the value of `query` from the previous step of simulation.
- `agent!(<agentId>)` will get the most recent state produced by `agentId`.
- `<query>.<name>` will evaluate `query` and then look up `name` in the resulting dictionary.
"""


def body_state_managers(other: str) -> list[dict]:
    """State managers for a body attracted by the body `other`.

    Every input from the previous step (`prev!`, `agent!`) comes from the same snapshot of the
    universe. Only `timeStep` and the new `velocity` come from the current step, which orders the
    managers: timeStep → velocity → position.
    """
    return [
        {
            "consumed": f"""(
                prev!(position),
                prev!(mass),
                agent!({other}).position,
                agent!({other}).mass,
            )""",
            "produced": "timeStep",
            "function": timestep_manager,
        },
        {
            "consumed": f"""(
                timeStep,
                prev!(position),
                prev!(velocity),
                agent!({other}).position,
                agent!({other}).velocity,
                agent!({other}).mass,
            )""",
            "produced": "velocity",
            "function": propagate_velocity,
        },
        {
            "consumed": """(
                timeStep,
                prev!(position),
                prev!(velocity),
                velocity,
            )""",
            "produced": "position",
            "function": propagate_position,
        },
        {
            "consumed": """(
                prev!(mass),
            )""",
            "produced": "mass",
            "function": propagate_mass,
        },
        {
            "consumed": """(
                prev!(time),
                timeStep,
            )""",
            "produced": "time",
            "function": time_manager,
        },
    ]


agents = {
    "Body1": body_state_managers(other="Body2"),
    "Body2": body_state_managers(other="Body1"),
}

# NOTE: initial values are set here.
# We intentionally separate the data from the functions operating on it.
# The single definition of the default scenario: an Earth-Moon-like pair with the real Moon/Earth
# mass ratio. The velocities are chosen so total momentum is ~0 (the centre of mass stays put).
DEFAULT_SCENARIO = {
    "Body1": {
        "position": {"x": -0.73, "y": 0.0, "z": 0.0},
        "velocity": {"x": 0.0, "y": -0.0015, "z": 0.0},
        "mass": 1.0,
    },
    "Body2": {
        "position": {"x": 60.34, "y": 0.0, "z": 0.0},
        "velocity": {"x": 0.0, "y": 0.13, "z": 0.0},
        "mass": 0.0123,
    },
}


def initial_state(scenario: dict, t0: float = 0.0) -> dict:
    """Turn a scenario ({agentId: {position, velocity, mass}}) into the simulator's initial state.

    `timeStep` starts at 0: the first real step length is computed by `timestep_manager`.
    """
    return {agent_id: {**body, "time": t0, "timeStep": 0.0} for agent_id, body in scenario.items()}
