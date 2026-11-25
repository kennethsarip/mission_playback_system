# DATA STRUCTURE

from bisect import bisect_left, bisect_right


class QRangeStore:
    """
    A Q-Range KV Store mapping left-inclusive, right-exclusive ranges [low, high) to values.
    Reading from the store returns the collection of values whose ranges contain the query.
    ```
    0  1  2  3  4  5  6  7  8  9
    [A      )[B)            [E)
    [C   )[D   )
           ^       ^        ^  ^
    ```
    >>> store = QRangeStore()
    >>> store[0, 3] = 'Record A'
    >>> store[3, 4] = 'Record B'
    >>> store[0, 2] = 'Record C'
    >>> store[2, 4] = 'Record D'
    >>> store[8, 9] = 'Record E'
    >>> store[2, 0] = 'Record F'
    Traceback (most recent call last):
    IndexError: Invalid Range.
    >>> store[2.1]
    ['Record A', 'Record D']
    >>> store[8]
    ['Record E']
    >>> store[5]
    Traceback (most recent call last):
    IndexError: Not found.
    >>> store[9]
    Traceback (most recent call last):
    IndexError: Not found.
    """

    # Records are kept sorted by start, with `_reach[i]` = the latest end among records 0..i.
    # A lookup binary-searches to the last record that starts early enough, then scans back only
    # while an earlier record could still reach the key. The simulator always looks up "now", so
    # it touches the last few records instead of the whole run: O(log n + k), not O(n).

    def __init__(self):
        self._lows = []  # record starts, sorted (ties stay in insertion order)
        self._recs = []  # (low, high, insertion number, value), parallel to _lows
        self._reach = []  # _reach[i] = max(high of _recs[0..i]); never decreases
        self._inserted = 0

    @property
    def store(self):
        """Every record as (low, high, value), in insertion order."""
        return [(low, high, v) for low, high, _, v in sorted(self._recs, key=lambda r: r[2])]

    def __setitem__(self, rng, value):
        try:
            (low, high) = rng
        except (TypeError, ValueError) as err:
            raise IndexError("Invalid Range: must provide a low and high value.") from err
        if not low < high:
            raise IndexError("Invalid Range.")
        i = bisect_right(self._lows, low)
        self._lows.insert(i, low)
        self._recs.insert(i, (low, high, self._inserted, value))
        self._inserted += 1
        self._reach.insert(i, max(self._reach[i - 1], high) if i else high)
        # Only an out-of-order insert can raise the reach of later records; stop once unchanged.
        for j in range(i + 1, len(self._reach)):
            reach = max(self._reach[j - 1], self._recs[j][1])
            if reach == self._reach[j]:
                break
            self._reach[j] = reach

    def _collect(self, upto, may_reach, covers):
        """Values of records `_recs[:upto]` that `covers` accepts, in insertion order.

        Scans backwards and stops at the first index whose reach can't get to the key: every
        earlier record ends even sooner.
        """
        found = []
        j = upto - 1
        while j >= 0 and may_reach(self._reach[j]):
            low, high, n, value = self._recs[j]
            if covers(low, high):
                found.append((n, value))
            j -= 1
        if not found:
            raise IndexError("Not found.")
        found.sort(key=lambda f: f[0])
        return [value for _, value in found]

    def __getitem__(self, key):
        return self._collect(
            bisect_right(self._lows, key),
            lambda reach: reach > key,
            lambda low, high: low <= key < high,
        )

    def before(self, key):
        """Values in effect immediately before `key`: ranges with low < key <= high.

        This is the exact limit of `store[key - ε]` as ε → 0, without picking an ε. A range that
        ends at `key` is included and one that starts at `key` is not, which is how the simulator
        reads every agent's last committed state at time `key`, however small the timesteps get.

        >>> store = QRangeStore()
        >>> store[0, 1] = 'first'
        >>> store[1, 1.0000001] = 'tiny step'
        >>> store.before(1)
        ['first']
        >>> store.before(1.0000001)
        ['tiny step']
        >>> store.before(0)
        Traceback (most recent call last):
        IndexError: Not found.
        """
        return self._collect(
            bisect_left(self._lows, key),
            lambda reach: reach >= key,
            lambda low, high: low < key <= high,
        )

    def discard_ended_before(self, key):
        """Forget records that ended before `key`; lookups at `key` or later are unaffected.

        Records are dropped from the front while their reach is below `key`, so this is cheap
        when called regularly. A record ending exactly at `key` is kept: `before(key)` needs it.
        """
        cut = bisect_left(self._reach, key)
        del self._lows[:cut], self._recs[:cut], self._reach[:cut]

    def __len__(self):
        return len(self._recs)


if __name__ == "__main__":
    # Imported here, not at the top: doctest pulls in pdb and friends, which every process that
    # imports the store (API, worker) would otherwise pay for at start-up.
    import doctest

    doctest.testmod()
