"""QRangeStore lookups must match a brute-force scan exactly, whatever the insertion order."""

import random

import pytest

from store import QRangeStore


def naive_get(records, key):
    return [v for low, high, v in records if low <= key < high]


def naive_before(records, key):
    return [v for low, high, v in records if low < key <= high]


def lookup(fn, key):
    try:
        return fn(key)
    except IndexError:
        return []


@pytest.mark.parametrize("seed", range(20))
def test_lookups_match_brute_force(seed):
    rng = random.Random(seed)  # seeded: deterministic
    store, records = QRangeStore(), []
    for i in range(300):
        low = rng.choice([rng.randint(0, 50), rng.uniform(0, 50)])  # ints force ties
        high = low + rng.choice([rng.uniform(0.01, 3), rng.uniform(5, 40)])
        store[low, high] = i
        records.append((low, high, i))
    # `records` stays in insertion order: lookups return matches in that order, as they always have.
    keys = {r[0] for r in records} | {r[1] for r in records}
    keys |= {rng.uniform(-5, 95) for _ in range(200)}
    for key in sorted(keys):
        assert lookup(store.__getitem__, key) == naive_get(records, key), key
        assert lookup(store.before, key) == naive_before(records, key), key


def test_lockstep_pattern_matches_brute_force():
    """The simulator's pattern: a sentinel initial range, then agents stepping in lockstep."""
    store, records = QRangeStore(), []
    store[-999999999, 0] = "init"
    records.append((-999999999, 0, "init"))
    t = 0.0
    for step in range(200):
        dt = 0.5 + (step % 7) * 0.1
        for agent in "ABC":
            store[t, t + dt] = (agent, step)
            records.append((t, t + dt, (agent, step)))
        t += dt
    for key in [r[0] for r in records] + [r[1] for r in records]:
        assert lookup(store.before, key) == naive_before(records, key)
        assert lookup(store.__getitem__, key) == naive_get(records, key)


def test_len_counts_records():
    store = QRangeStore()
    store[0, 1] = "a"
    store[0, 2] = "b"
    assert len(store) == 2


class CountingList(list):
    """A list that counts item reads, to measure how much of the store a lookup touches."""

    reads = 0

    def __getitem__(self, index):
        CountingList.reads += 1
        return super().__getitem__(index)


def test_lookups_at_the_latest_time_touch_only_the_last_records():
    """The simulator reads "now" every step; that must not scan the whole run (it was O(n))."""
    store = QRangeStore()
    store[-999999999, 0] = "init"
    t = 0.0
    for _ in range(5000):
        for agent in "AB":
            store[t, t + 1.0] = agent
        t += 1.0
    store._recs = CountingList(store._recs)
    CountingList.reads = 0
    assert store.before(t) == ["A", "B"]
    assert store[t - 0.5] == ["A", "B"]
    assert CountingList.reads <= 10  # 10,001 records stored
