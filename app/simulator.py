# SIMULATOR

import json
import subprocess
from collections.abc import Callable, Iterable
from functools import reduce
from operator import __or__

from modsim import body_agents
from settings import query_parser_bin
from store import QRangeStore

# on_frame(t_start, t_end, state): one committed step of one agent.
OnFrame = Callable[[float, float, dict], None]


class QueryParseError(Exception):
    """A query didn't parse, or the parser binary misbehaved."""


def parse_queries(queries: Iterable[str]) -> dict[str, dict]:
    """Parse queries into JSON ASTs with the Rust binary: every unique query in one process.

    One process per build instead of one per query (10 per body), so build time no longer grows
    with the number of process starts. The output crosses a process boundary, so its shape is
    checked before the simulator trusts it.
    """
    unique = sorted(set(queries))
    if not unique:
        return {}
    binary = query_parser_bin()
    result = subprocess.run(
        [binary, "--batch"], input=json.dumps(unique), capture_output=True, text=True, check=False
    )
    if result.returncode:
        raise QueryParseError(f"Parsing query failed: {result.stderr.strip()}")
    try:
        asts = json.loads(result.stdout)
    except json.JSONDecodeError as err:
        raise QueryParseError(f"{binary} gave unexpected output: {err}") from err
    if (
        not isinstance(asts, list)
        or len(asts) != len(unique)
        or not all(isinstance(ast, dict) and "kind" in ast for ast in asts)
    ):
        raise QueryParseError(
            f"{binary} gave unexpected output for {len(unique)} queries: {result.stdout[:200]!r}"
        )
    return dict(zip(unique, asts, strict=True))


class Simulator:
    """
    A Simulator is used to simulate the propagation of agents in the universe.
    This class is *not* pure. It mutates the data store in place and maintains internal state.

    It is given an initial state of the following form:
    ```
    {
        'agentId': {
            'time': <time of instantiation>,
            'timeStep': <time step for propagation>,
            **otherSimulatedProperties,
        },
        **otherAgents,
    }
    ```

    Args:
        store (QRangeStore): The data store in which to save the simulation results.
        init (dict): The initial state of the universe.
        agents (dict): State managers per agent ID. Defaults to a gravitating body for every agent
            in `init`.
        keep_history (bool): Keep every step in `store` (default). False drops steps that no agent
            can read any more, so memory stays constant however long the run: for callers that
            consume steps through `on_frame` instead of reading the store afterwards.
    """

    def __init__(
        self,
        store: QRangeStore,
        init: dict,
        agents: dict | None = None,
        keep_history: bool = True,
    ):
        # NOTE: Creating a Simulator object does all the simulation "building"
        self.store = store
        self.keep_history = keep_history
        store[-999999999, 0] = init
        self.init = init
        self.times = {agentId: state["time"] for agentId, state in init.items()}
        self.sim_graph = {}
        if agents is None:
            agents = body_agents(list(init))
        asts = parse_queries(
            q for sms in agents.values() for sm in sms for q in (sm["consumed"], sm["produced"])
        )
        for agentId, sms in agents.items():
            agent = []
            for sm in sms:
                consumed = asts[sm["consumed"]]["content"]
                produced = asts[sm["produced"]]
                func = sm["function"]
                agent.append({"func": func, "consumed": consumed, "produced": produced})
            self.sim_graph[agentId] = agent

    def read(self, t):
        """Every agent's last committed state at time `t` (ranges ending at `t`), merged."""
        try:
            data = self.store.before(t)
        except IndexError:
            data = []
        return reduce(__or__, data, {})  # combine all data into one dictionary

    def step(self, agentId, universe):
        """Run an Agent for a single step."""
        state = dict()
        sms = []
        for sm in self.sim_graph[agentId]:
            sms.append((agentId, sm))
        while sms:
            next_sms = []
            for agentId, sm in sms:
                if self.run_sm(agentId, sm, universe, state) is None:
                    next_sms.append((agentId, sm))
            if len(sms) == len(next_sms):
                remaining = [sm["func"].__name__ for (agentId, sm) in sms]
                raise Exception(
                    f"No progress made while evaluating statemanagers for agent {agentId}. "
                    f"Remaining statemanagers: {remaining}"
                )
            sms = next_sms
        return state

    def run_sm(self, agentId, sm, universe, newState):
        """Run a State Manager for a single step."""
        inputs = []
        for q in sm["consumed"]:
            found = self.find(agentId, q, universe, newState)
            if found is None:
                return None
            inputs.append(found)
        res = sm["func"](*inputs)
        self.put(agentId, sm["produced"], universe, newState, res)
        return res

    def find(self, agentId, query, universe, newState: dict, prev=False):
        """Find consumed data to pass to a State Manager."""
        # NOTE: queries are interpreted at runtime here
        match query["kind"]:
            case "Base":
                if prev:
                    return universe[agentId][query["content"]]
                agentState = newState.get(agentId)
                if agentState is None:
                    return None
                return agentState.get(query["content"])
            case "Prev":
                return self.find(agentId, query["content"], universe, newState, prev=True)
            case "Root":
                if prev:
                    return universe[agentId]
                return newState
            case "Agent":
                # agent always gets the previous state
                return universe[query["content"]]
            case "Access":
                base = self.find(agentId, query["content"]["base"], universe, newState, prev)
                if base is None:
                    return None
                return base.get(query["content"]["field"])
            case "Tuple":
                res = []
                for q in query["content"]:
                    found = self.find(agentId, q, universe, newState, prev)
                    if found is None:
                        return None
                    res.append(found)
                return res
            case _:
                return None

    def put(self, agentId, query, universe, newState: dict, data):
        """Put produced data into the universe."""
        match query["kind"]:
            case "Base":
                agentState = newState.get(agentId)
                if agentState is None:
                    agentState = {}
                    newState[agentId] = agentState
                agentState[query["content"]] = data
            case "Prev":
                raise Exception(f"Cannot produce prev query {query}")
            case "Root":
                pass
            case "Agent":
                res = universe[query["content"]]
                if res is None:
                    res = {}
                    universe[query["content"]] = res
                return res
            case "Access":
                baseQuery = query["content"]["base"]
                base = self.find(agentId, baseQuery, universe, newState)
                if base is None:
                    base = {}
                    self.put(agentId, baseQuery, universe, newState, base)
                base[query["content"]["field"]] = data
            case "Tuple":
                raise Exception("Tuple production not yet implemented")

    def simulate(self, iterations: int = 500, on_frame: OnFrame | None = None):
        """Simulate the universe for a given number of iterations.

        `on_frame(t_start, t_end, state)` is called once per committed step, in commit order, right
        after the step is stored. It lets callers stream results while the run is computing; an
        exception it raises stops the run.
        """
        for _ in range(iterations):
            for agentId in self.init:
                t = self.times[agentId]
                universe = self.read(t)
                if set(universe) == set(self.init):
                    newState = self.step(agentId, universe)
                    t_next = newState[agentId]["time"]
                    self.store[t, t_next] = newState
                    self.times[agentId] = t_next
                    if on_frame is not None:
                        on_frame(t, t_next, newState)
            if not self.keep_history:
                # Every agent reads the universe at its own time or later from now on.
                self.store.discard_ended_before(min(self.times.values()))
