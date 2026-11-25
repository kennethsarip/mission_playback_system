# SIMULATOR

import json
import subprocess
from collections.abc import Callable, Iterable
from dataclasses import dataclass
from functools import reduce
from operator import __or__
from typing import Any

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


# A query compiled to a function. Getters return the query's value from the step's inputs (the
# shared snapshot `universe`, and `state`, what this step has produced so far), or None when it
# isn't produced yet. Setters store a state manager's result into `state`.
Getter = Callable[[dict, dict], Any]
Setter = Callable[[dict, dict, Any], None]
FieldPath = tuple[str, ...]


def compile_get(agent_id: str, query: dict, prev: bool = False) -> Getter:
    """Turn a consumed query's AST into a getter, so steps stop walking the AST on every read."""
    match query["kind"]:
        case "Base":
            name = query["content"]
            if prev:
                return lambda universe, state: universe[agent_id][name]
            return lambda universe, state: state.get(agent_id, {}).get(name)
        case "Prev":
            return compile_get(agent_id, query["content"], prev=True)
        case "Root":
            if prev:
                return lambda universe, state: universe[agent_id]
            return lambda universe, state: state
        case "Agent":
            other = query["content"]
            return lambda universe, state: universe[other]
        case "Access":
            base, field = (
                compile_get(agent_id, query["content"]["base"], prev),
                query["content"]["field"],
            )

            def access(universe: dict, state: dict) -> Any:
                value = base(universe, state)
                return None if value is None else value.get(field)

            return access
        case "Tuple":
            parts = [compile_get(agent_id, q, prev) for q in query["content"]]

            def items(universe: dict, state: dict) -> list | None:
                values = []
                for part in parts:
                    value = part(universe, state)
                    if value is None:
                        return None
                    values.append(value)
                return values

            return items
    raise ValueError(f"unknown query kind {query['kind']!r}")


def compile_put(agent_id: str, query: dict) -> Setter:
    """Turn a produced query's AST into a setter: only this agent's current fields are writable."""
    match query["kind"]:
        case "Base":
            name = query["content"]

            def put_field(universe: dict, state: dict, value: Any) -> None:
                state.setdefault(agent_id, {})[name] = value

            return put_field
        case "Access":
            base_query, field = query["content"]["base"], query["content"]["field"]
            get_base, put_base = (
                compile_get(agent_id, base_query),
                compile_put(agent_id, base_query),
            )

            def put_nested(universe: dict, state: dict, value: Any) -> None:
                base = get_base(universe, state)
                if base is None:
                    base = {}
                    put_base(universe, state, base)
                base[field] = value

            return put_nested
        case "Root" | "Agent":
            return lambda universe, state, value: None
        case "Prev":
            raise ValueError(f"Cannot produce prev query {query}")
        case "Tuple":
            raise ValueError("Tuple production not yet implemented")
    raise ValueError(f"unknown query kind {query['kind']!r}")


def needed_paths(query: dict, prev: bool = False) -> set[FieldPath]:
    """The current-step fields a query reads, as paths like ("pos", "x"). `prev!`, `agent!` and
    `root!` read the snapshot or whatever exists, so they never wait on another state manager."""
    match query["kind"]:
        case "Base":
            return set() if prev else {(query["content"],)}
        case "Prev":
            return needed_paths(query["content"], prev=True)
        case "Access":
            field = query["content"]["field"]
            return {p + (field,) for p in needed_paths(query["content"]["base"], prev)}
        case "Tuple":
            return set().union(*(needed_paths(q, prev) for q in query["content"]))
    return set()


def produced_path(query: dict) -> FieldPath | None:
    match query["kind"]:
        case "Base":
            return (query["content"],)
        case "Access":
            base = produced_path(query["content"]["base"])
            return None if base is None else base + (query["content"]["field"],)
    return None


def overlaps(a: FieldPath, b: FieldPath) -> bool:
    """Producing one path makes the other readable when one is a prefix of the other: producing
    `pos` provides `pos.x`, and producing `pos.x` makes `pos` exist."""
    n = min(len(a), len(b))
    return a[:n] == b[:n]


@dataclass(frozen=True, slots=True)
class CompiledStateManager:
    name: str
    func: Callable[..., Any]
    queries: tuple[str, ...]  # the consumed queries' source, for error messages
    inputs: tuple[Getter, ...]
    put: Setter
    needs: frozenset[FieldPath]
    provides: FieldPath | None


def compile_state_manager(agent_id: str, sm: dict, asts: dict[str, dict]) -> CompiledStateManager:
    name = getattr(sm["function"], "__name__", repr(sm["function"]))
    consumed = asts[sm["consumed"]]
    if consumed["kind"] != "Tuple":
        raise ValueError(
            f"agent {agent_id}: consumed query of {name} ({sm['consumed']!r}) must be a tuple,"
            " e.g. (x,)"
        )
    produced = asts[sm["produced"]]
    return CompiledStateManager(
        name=name,
        func=sm["function"],
        queries=tuple(_source(q) for q in consumed["content"]),
        inputs=tuple(compile_get(agent_id, q) for q in consumed["content"]),
        put=compile_put(agent_id, produced),
        needs=frozenset(needed_paths(consumed)),
        provides=produced_path(produced),
    )


def _source(query: dict) -> str:
    """A compact rendering of a query AST, for error messages."""
    match query["kind"]:
        case "Base":
            return query["content"]
        case "Agent":
            return f"agent!({query['content']})"
        case "Prev":
            return f"prev!({_source(query['content'])})"
        case "Root":
            return "root!"
        case "Access":
            return f"{_source(query['content']['base'])}.{query['content']['field']}"
        case "Tuple":
            return "(" + ", ".join(_source(q) for q in query["content"]) + ",)"
    return str(query)


def schedule(agent_id: str, sms: list[CompiledStateManager]) -> list[CompiledStateManager]:
    """The order a step runs its state managers in, fixed once at build.

    This is the dependency fixpoint each step used to re-run: sweep the list in order, running every
    manager whose inputs are available (including ones produced earlier in the same sweep), until
    all have run. Same order as before, so results are bit-identical; a sweep that runs nothing is
    a dependency cycle or a field nobody produces.
    """
    order: list[CompiledStateManager] = []
    produced: list[FieldPath] = []
    remaining = list(sms)
    while remaining:
        waiting = []
        for sm in remaining:
            if all(any(overlaps(need, p) for p in produced) for need in sm.needs):
                order.append(sm)
                if sm.provides is not None:
                    produced.append(sm.provides)
            else:
                waiting.append(sm)
        if len(waiting) == len(remaining):
            raise Exception(
                f"No progress made while evaluating statemanagers for agent {agent_id}. "
                f"Remaining statemanagers: {[sm.name for sm in remaining]}"
            )
        remaining = waiting
    return order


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
        if agents is None:
            agents = body_agents(list(init))
        asts = parse_queries(
            q for sms in agents.values() for sm in sms for q in (sm["consumed"], sm["produced"])
        )
        # Each agent's state managers, compiled and in the order a step runs them.
        self.sim_graph: dict[str, list[CompiledStateManager]] = {
            agent_id: schedule(agent_id, [compile_state_manager(agent_id, sm, asts) for sm in sms])
            for agent_id, sms in agents.items()
        }

    def read(self, t):
        """Every agent's last committed state at time `t` (ranges ending at `t`), merged."""
        try:
            data = self.store.before(t)
        except IndexError:
            data = []
        return reduce(__or__, data, {})  # combine all data into one dictionary

    def step(self, agentId: str, universe: dict) -> dict:
        """Run an agent for a single step: its state managers in their scheduled order."""
        state: dict = {}
        for sm in self.sim_graph[agentId]:
            args = []
            for i, get in enumerate(sm.inputs):
                value = get(universe, state)
                if value is None:
                    raise LookupError(
                        f"agent {agentId}: {sm.name} input {i} ({sm.queries[i]}) has no value"
                    )
                args.append(value)
            result = sm.func(*args)
            if result is None:
                raise ValueError(f"agent {agentId}: {sm.name} returned None")
            sm.put(universe, state, result)
        return state

    def simulate(self, iterations: int = 500, on_frame: OnFrame | None = None):
        """Simulate the universe for a given number of iterations.

        `on_frame(t_start, t_end, state)` is called once per committed step, in commit order, right
        after the step is stored. It lets callers stream results while the run is computing; an
        exception it raises stops the run.
        """
        everyone = set(self.init)
        for _ in range(iterations):
            # In lockstep (every agent at the same t) one read serves the whole round: a step
            # committed this round covers [t, t_next), which a read at t excludes (low < t), so
            # every agent would read the same snapshot. Off lockstep, an agent that is behind can
            # commit a step spanning another's t mid-round, so each agent reads for itself.
            times = set(self.times.values())
            shared = self.read(times.pop()) if len(times) == 1 else None
            for agentId in self.init:
                t = self.times[agentId]
                universe = shared if shared is not None else self.read(t)
                if universe.keys() == everyone:
                    newState = self.step(agentId, universe)
                    t_next = newState[agentId]["time"]
                    self.store[t, t_next] = newState
                    self.times[agentId] = t_next
                    if on_frame is not None:
                        on_frame(t, t_next, newState)
            if not self.keep_history:
                # Every agent reads the universe at its own time or later from now on.
                self.store.discard_ended_before(min(self.times.values()))
