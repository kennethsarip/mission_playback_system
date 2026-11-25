# MODELING & SIMULATION
#
# Units are nondimensional with G = 1. Each body is advanced with a drift-kick-drift leapfrog step,
# a second-order symplectic integrator: energy errors stay bounded instead of growing, which is why
# it is the standard choice for orbits. Every body reads the same snapshot of the universe and
# derives the same timestep from it, so all bodies advance in lockstep.

from math import inf, sqrt

# Fraction of the local free-fall time used as the timestep. For a circular orbit this gives
# 2π / ETA (≈ 314) steps per orbit; halving it roughly quarters the energy error.
ETA = 0.02
DT_MIN = 1e-6
DT_MAX = 1e3

# The physics uses plain float arithmetic, not numpy: with 3-vectors and at most 32 bodies, numpy's
# fixed cost per call outweighed the arithmetic (measured in M4.3: 2-body runs got 1.5x slower).


def propagate_velocity(time_step, position, velocity, *others) -> dict:
    """Kick: advance velocity over `time_step` with the gravity of every other body, evaluated at
    the half-step positions.

    `others` are the other agents' states from the shared snapshot, so every pair of bodies
    computes an equal and opposite force and total momentum is conserved.
    """
    half = time_step / 2
    x = position["x"] + velocity["x"] * half
    y = position["y"] + velocity["y"] * half
    z = position["z"] + velocity["z"] * half
    ax = ay = az = 0.0
    for other in others:
        p, u = other["position"], other["velocity"]
        dx = x - (p["x"] + u["x"] * half)
        dy = y - (p["y"] + u["y"] * half)
        dz = z - (p["z"] + u["z"] * half)
        r2 = dx * dx + dy * dy + dz * dz
        pull = other["mass"] / (r2 * sqrt(r2))
        ax -= pull * dx
        ay -= pull * dy
        az -= pull * dz
    return {
        "x": velocity["x"] + ax * time_step,
        "y": velocity["y"] + ay * time_step,
        "z": velocity["z"] + az * time_step,
    }


def propagate_position(time_step, position, velocity, new_velocity) -> dict:
    """Drift: advance position over `time_step` with the old velocity for the first half and the new
    velocity for the second half (drift-kick-drift)."""
    half = time_step / 2
    return {k: position[k] + (velocity[k] + new_velocity[k]) * half for k in ("x", "y", "z")}


def propagate_mass(mass):
    return mass


def timestep_manager(position, mass, *others) -> float:
    """Length of the next timestep: a fraction of the shortest free-fall time sqrt(r³ / (G·M))
    over every pair of bodies, including pairs this body isn't part of.

    Close encounters get small steps and distant bodies get large ones. Each pair's value is
    computed bit-identically whichever body computes it (dx only changes sign, and the sum of
    squares and the mass sum don't depend on order), and min() doesn't depend on order either, so
    every body gets exactly the same dt from the shared snapshot: that keeps them in lockstep.
    """
    bodies = [(position["x"], position["y"], position["z"], mass)]
    bodies += [
        (o["position"]["x"], o["position"]["y"], o["position"]["z"], o["mass"]) for o in others
    ]
    shortest = inf
    n = len(bodies)
    for i in range(n - 1):
        xi, yi, zi, mi = bodies[i]
        for j in range(i + 1, n):
            xj, yj, zj, mj = bodies[j]
            dx, dy, dz = xi - xj, yi - yj, zi - zj
            r2 = dx * dx + dy * dy + dz * dz
            free_fall = r2 * sqrt(r2) / (mi + mj)  # r³ / M
            if free_fall < shortest:
                shortest = free_fall
    if shortest == inf:  # a single body: nothing pulls on it
        return DT_MAX
    return float(min(max(ETA * sqrt(shortest), DT_MIN), DT_MAX))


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


def body_state_managers(others: list[str]) -> list[dict]:
    """State managers for a body attracted by every agent in `others`.

    Every input from the previous step (`prev!`, `agent!`) comes from the same snapshot of the
    universe. Only `timeStep` and the new `velocity` come from the current step, which orders the
    managers: timeStep → velocity → position. Each other body is consumed whole (`agent!(X)`), one
    query per body rather than one per field.
    """
    other_states = "".join(f"agent!({other}), " for other in others)
    return [
        {
            "consumed": f"(prev!(position), prev!(mass), {other_states})",
            "produced": "timeStep",
            "function": timestep_manager,
        },
        {
            "consumed": f"(timeStep, prev!(position), prev!(velocity), {other_states})",
            "produced": "velocity",
            "function": propagate_velocity,
        },
        {
            "consumed": "(timeStep, prev!(position), prev!(velocity), velocity,)",
            "produced": "position",
            "function": propagate_position,
        },
        {
            "consumed": "(prev!(mass),)",
            "produced": "mass",
            "function": propagate_mass,
        },
        {
            "consumed": "(prev!(time), timeStep,)",
            "produced": "time",
            "function": time_manager,
        },
    ]


def body_agents(agent_ids: list[str]) -> dict[str, list[dict]]:
    """Every agent is a gravitating body attracted by all the others."""
    return {a: body_state_managers(sorted(set(agent_ids) - {a})) for a in agent_ids}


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
